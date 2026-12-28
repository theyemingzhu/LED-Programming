import test from 'node:test';
import assert from 'node:assert/strict';
import { blockSerialPort, serialPortCleanupState } from './flashConnection.js';
import { answerForCable, askOtherWindowsForCable, freeUsbPort, holdQuietly } from './usbPortHold.js';
import { clearActiveUsbInspection, registerActiveUsbInspection } from './usbInspection.js';
import { releaseUartLines } from './serialPortSelection.js';
import { chooseUsbCard } from './usbCards.js';

const stream = (locked = false) => ({ locked });
const makePort = (more = {}) => {
  const port = {
    connected: true, readable: null, writable: null, closes: 0,
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    close: async () => { port.closes += 1; port.readable = port.writable = null; }, ...more,
  };
  return port;
};
const quick = { waitMs: 400, idleMs: 120 };

test('a quiet check of this page gives way to a press', async () => {
  const port = makePort({ readable: stream(true) });
  let ended = 0;
  const done = holdQuietly(port, () => { ended += 1; setTimeout(() => { port.readable = null; }, 10); });
  assert.equal(await freeUsbPort(port, quick), true);
  assert.ok(ended >= 1);
  done();
});

test('a port left open with nobody on it is closed; one in use is only waited for', async () => {
  const left = makePort({ readable: stream(), writable: stream() });
  assert.equal(await freeUsbPort(left, quick), true);
  assert.equal(left.closes, 1);
  const used = makePort({ readable: stream(true), writable: stream(true) });
  assert.equal(await freeUsbPort(used, quick), false);
  assert.equal(used.closes, 0);
});

test('an old failed close no longer bars a port that can be closed now', async () => {
  const port = makePort({ readable: stream(), writable: stream() });
  blockSerialPort(port);
  assert.equal(await freeUsbPort(port, quick), true);
  assert.equal(serialPortCleanupState(port), '');
});

test('an install keeps its cable', async () => {
  const port = makePort({ readable: stream(), writable: stream() });
  const token = registerActiveUsbInspection({ cardId: 'lw-283e4e8fee68', release: () => true });
  try {
    assert.equal(await freeUsbPort(port, quick), false);
    assert.equal(port.closes, 0);
  } finally { clearActiveUsbInspection(token); }
});

for (const action of ['install', 'cancel']) {
  test('a queued port close yields before it runs on ' + action, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const port = makePort({ readable: stream(), writable: stream() });
    const controller = new AbortController();
    blockSerialPort(port);
    const pending = freeUsbPort(port, { ...quick, signal: controller.signal });
    if (action === 'cancel') controller.abort();
    else {
      const token = registerActiveUsbInspection({ cardId: 'lw-112233aabbcc', release: () => true });
      t.after(() => clearActiveUsbInspection(token));
    }
    assert.equal(await pending, false);
    assert.equal(port.closes, 0);
  });
}

// Windows of one browser, on one channel.
function windows() {
  const ends = new Set();
  return () => {
    const end = { onmessage: null, close: () => ends.delete(end), postMessage: data => { for (const other of ends) if (other !== end) setTimeout(() => other.onmessage?.({ data }), 1); } };
    ends.add(end);
    return end;
  };
}
const asked = { heardMs: 40, waitMs: 1_500 };

function cableWindows(t, heardMs = asked.heardMs) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const channel = windows();
  async function ask(waitMs = asked.waitMs) {
    const pending = askOtherWindowsForCable({ channel: channel(), heardMs, waitMs });
    let settled = false;
    const finish = () => { settled = true; };
    pending.then(finish, finish);
    // Let getPorts and close finish between the channel's 1 ms deliveries.
    for (let ms = 0; ms < heardMs + waitMs; ms++) {
      t.mock.timers.tick(1);
      await new Promise(resolve => setImmediate(resolve));
      if (settled) return pending;
    }
    assert.fail('Cable check did not settle within the listening and release windows');
  }
  return { channel, ask };
}

test('another window lets go, keeps an install, or is not there at all', async t => {
  const { channel, ask } = cableWindows(t);
  const port = makePort({ readable: stream(), writable: stream() });
  const serial = { getPorts: async () => [port] };
  assert.equal(await ask(), 'none');
  const stop = answerForCable({ channel: channel(), serial, waitMs: 3_000 });
  t.after(stop);
  const token = registerActiveUsbInspection({ cardId: 'lw-283e4e8fee68', release: () => true });
  try { assert.equal(await ask(), 'busy'); }
  finally { clearActiveUsbInspection(token); }
  assert.equal(await ask(4_000), 'freed');
  assert.equal(await ask(), 'none');
});

for (const install of [false, true]) {
  test('a 600 ms USB list in another window ' + (install ? 'protects an install' : 'releases a quiet check'), async t => {
    const { channel, ask } = cableWindows(t, 400);
    const port = makePort({ readable: stream(true) });
    let releases = 0;
    t.after(holdQuietly(port, () => { releases++; port.readable = null; }));
    t.after(answerForCable({ channel: channel(), serial: {
      getPorts: () => new Promise(resolve => setTimeout(() => resolve([port]), 600)),
    } }));
    if (install) {
      const token = registerActiveUsbInspection({ cardId: 'lw-112233aabbcc', release: () => true });
      t.after(() => clearActiveUsbInspection(token));
    }
    assert.equal(await ask(), install ? 'busy' : 'freed');
    assert.equal(releases, install ? 0 : 1);
    assert.equal(port.closes, 0);
  });
}

test('no windows or unused ports take only the initial listening period, and an old busy peer wins', async t => {
  const { channel, ask } = cableWindows(t);
  const started = Date.now();
  assert.equal(await ask(), 'none');
  assert.equal(Date.now() - started, asked.heardMs);
  t.after(answerForCable({ channel: channel(), serial: { getPorts: async () => [makePort()] } }));
  assert.equal(await ask(), 'none');
  assert.equal(Date.now() - started, 2 * asked.heardMs);
  const port = makePort({ readable: stream(true) });
  t.after(holdQuietly(port, () => { port.readable = null; }));
  t.after(answerForCable({ channel: channel(), serial: { getPorts: async () => [port] } }));
  const old = channel();
  t.after(old.close);
  old.onmessage = ({ data }) => {
    if (!data.ask) return;
    old.postMessage({ id: data.id, from: 'old', state: 'holding' });
    setTimeout(() => old.postMessage({ id: data.id, from: 'old', state: 'busy' }), 160);
  };
  assert.equal(await ask(), 'busy');
  assert.equal(port.readable, null);
});

test('an unanswered cable check stays bounded and a late lookup cannot release a cable', async t => {
  const { channel, ask } = cableWindows(t);
  const port = makePort({ readable: stream(true) });
  let resolvePorts, releases = 0;
  t.after(holdQuietly(port, () => { releases++; port.readable = null; }));
  const stop = answerForCable({ channel: channel(), serial: { getPorts: () => new Promise(resolve => { resolvePorts = resolve; }) } });
  t.after(stop);
  const start = Date.now();
  assert.equal(await ask(275), 'busy');
  assert.equal(Date.now() - start, asked.heardMs + 275);
  resolvePorts([port]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases, 0);
  assert.equal(port.closes, 0);
});

test('a peer closed during its lookup never releases or publishes a late cable result', async t => {
  const { channel, ask } = cableWindows(t);
  const port = makePort({ readable: stream(true) });
  let releases = 0;
  t.after(holdQuietly(port, () => { releases++; port.readable = null; }));
  const responder = channel();
  const send = responder.postMessage;
  let closed = false;
  responder.postMessage = data => { assert.equal(closed, false); send(data); };
  const stop = answerForCable({ channel: responder, serial: { getPorts: async () => {
    await new Promise(resolve => setTimeout(resolve, 60));
    return [port];
  } } });
  setTimeout(() => { closed = true; stop(); }, 15);
  assert.equal(await ask(200), 'busy');
  assert.equal(releases, 0);
});

test('an older Studio asking about a cable hears only the original holding and freed messages', async t => {
  const { channel } = cableWindows(t);
  const old = channel();
  t.after(old.close);
  const messages = [];
  old.onmessage = ({ data }) => messages.push(data.state);
  const port = makePort({ readable: stream(true) });
  t.after(holdQuietly(port, () => { port.readable = null; }));
  t.after(answerForCable({ channel: channel(), serial: { getPorts: async () => [port] } }));
  t.after(answerForCable({ channel: channel(), serial: { getPorts: async () => [] } }));
  old.postMessage({ ask: true, id: 'original' });
  for (const ms of [1, 100, 1]) {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(messages, ['holding', 'freed']);
});

const refused = () => Object.assign(new Error('x'), { code: 'usb-open-failed', cause: { name: 'NetworkError' } });
const hello = { cardId: 'lw-283e4e8fee68', wifi: {} };

test('a press says who has the cable, and never blames another program for this page', async () => {
  const serial = { requestPort: async () => makePort() };
  const stuck = await chooseUsbCard({ serial, free: async () => false });
  assert.equal(stuck.reload, true);
  assert.doesNotMatch(stuck.message, /program/);
  const fails = async () => { throw refused(); };
  const busy = await chooseUsbCard({ serial, hello: fails, askOthers: async () => 'busy' });
  assert.match(busy.message, /window/);
  assert.match(busy.message, /installation.*finish/i);
  assert.doesNotMatch(busy.message, /close|unplug/i);
  assert.match((await chooseUsbCard({ serial, hello: fails, askOthers: async () => 'none' })).message, /program/);
  let tries = 0;
  const second = async () => { tries += 1; if (tries === 1) throw refused(); return hello; };
  assert.equal((await chooseUsbCard({ serial, hello: second, askOthers: async () => 'freed' })).ok, true);
});

test('on a bridge socket the lines that hold a card down are let go, reset first', async () => {
  const sent = [];
  const setSignals = async lines => { sent.push(lines); };
  await releaseUartLines(makePort({ setSignals }));
  assert.deepEqual(sent, []);
  await releaseUartLines(makePort({ setSignals, getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) }));
  assert.deepEqual(sent, [{ requestToSend: false }, { dataTerminalReady: false }]);
  await releaseUartLines(makePort({ setSignals: async () => { throw new Error('x'); }, getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) }));
});
