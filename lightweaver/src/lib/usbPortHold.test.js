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

// Two windows of one browser, on one channel.
function windows() {
  const ends = new Set();
  return () => {
    const end = { onmessage: null, close: () => ends.delete(end), postMessage: data => { for (const other of ends) if (other !== end) setTimeout(() => other.onmessage?.({ data }), 1); } };
    ends.add(end);
    return end;
  };
}
const asked = { heardMs: 40, waitMs: 1_500 };

test('another window lets go, keeps an install, or is not there at all', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const channel = windows();
  const port = makePort({ readable: stream(), writable: stream() });
  const serial = { getPorts: async () => [port] };
  async function ask(waitMs = asked.waitMs) {
    const pending = askOtherWindowsForCable({ channel: channel(), ...asked, waitMs });
    let settled = false;
    const finish = () => { settled = true; };
    pending.then(finish, finish);
    // Let getPorts and close finish between the channel's 1 ms deliveries.
    for (let ms = 0; ms < asked.heardMs + waitMs; ms++) {
      t.mock.timers.tick(1);
      await new Promise(resolve => setImmediate(resolve));
      if (settled) return pending;
    }
    assert.fail('Cable check did not settle within the listening and release windows');
  }
  assert.equal(await ask(), 'none');
  const stop = answerForCable({ channel: channel(), serial, waitMs: 3_000 });
  t.after(stop);
  const token = registerActiveUsbInspection({ cardId: 'lw-283e4e8fee68', release: () => true });
  try { assert.equal(await ask(), 'busy'); }
  finally { clearActiveUsbInspection(token); }
  assert.equal(await ask(4_000), 'freed');
  assert.equal(await ask(), 'none');
});

const refused = () => Object.assign(new Error('x'), { code: 'usb-open-failed', cause: { name: 'NetworkError' } });
const hello = { cardId: 'lw-283e4e8fee68', wifi: {} };

test('a press says who has the cable, and never blames another program for this page', async () => {
  const serial = { requestPort: async () => makePort() };
  const stuck = await chooseUsbCard({ serial, free: async () => false });
  assert.equal(stuck.reload, true);
  assert.doesNotMatch(stuck.message, /program/);
  const fails = async () => { throw refused(); };
  assert.match((await chooseUsbCard({ serial, hello: fails, askOthers: async () => 'busy' })).message, /window/);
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
