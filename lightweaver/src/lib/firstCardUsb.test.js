import assert from 'node:assert/strict';
import test from 'node:test';
import { findFirstCardOverUsb } from './firstCardUsb.js';
import * as guide from './firstCardUsb.js';

function bench() {
  const calls = [];
  const port = { getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) };
  const card = { cardId: 'lw-001122aa4455', bootId: 'b', wifi: { transition: 'station', stationIp: '192.168.10.20' } };
  const link = { disconnectGeneration: 0 };
  const setup = {
    state: () => link, held: () => false, readUpdate: () => null, readPair: () => null, forgot: () => false,
    serial: {
      getPorts: async () => [port],
      requestPort: async () => { calls.push('choose'); return port; },
    },
    hello: async options => { assert.equal(options.port, port); calls.push('hello'); return card; },
    connect: async reply => { assert.equal(reply, card); calls.push('connect'); return { ok: true }; },
    handoff: ({ hello, port: held }) => {
      assert.equal(hello, card); assert.equal(held, port); calls.push('setup'); return true;
    },
  };
  return { setup, card, link, port, calls };
}

test('Find my card and setup on a single grant read one hello and pair once', async () => {
  for (const choose of [true, false]) {
    const { setup, calls } = bench();
    assert.equal(await findFirstCardOverUsb({ ...setup, choose }), 'connected');
    assert.deepEqual(calls, ['hello', 'connect']);
  }
});

test('only an explicit USB press can call the chooser on a new or ambiguous browser', async () => {
  for (const count of [0, 2]) {
    const { setup, port, calls } = bench();
    setup.serial.getPorts = async () => Array(count).fill(port);
    assert.equal(await findFirstCardOverUsb(setup), 'options');
    assert.deepEqual(calls, []);
    assert.equal(await findFirstCardOverUsb({ ...setup, choose: true }), 'connected');
    assert.deepEqual(calls, ['choose', 'hello', 'connect']);
  }
});

test('closing the chooser stops and an occupied cable stays untouched', async () => {
  const { setup, port, calls } = bench();
  port.readable = {};
  assert.equal(await findFirstCardOverUsb(setup), 'options');
  setup.serial.getPorts = async () => [];
  setup.serial.requestPort = async () => { throw new DOMException('Dismissed', 'NotFoundError'); };
  assert.equal(await findFirstCardOverUsb({ ...setup, choose: true }), 'cancelled');
  assert.deepEqual(calls, []);
});

test('an explicit retry can replace a bad grant without reusing it or losing permission focus', async () => {
  const { setup, port, calls } = bench();
  const issues = [];
  setup.hello = async ({ requireOpen }) => {
    assert.equal(requireOpen, true);
    return null;
  };
  assert.equal(await findFirstCardOverUsb({ ...setup, choose: true, onProblem: issue => issues.push(issue) }), 'options');
  assert.deepEqual(issues.map(issue => [issue.choosePort, issue.showOptions]), [[true, true]]);
  setup.serial.getPorts = () => assert.fail('a deliberate change must not reuse a grant');
  setup.hello = async ({ port: chosen }) => {
    assert.equal(port, chosen);
    return { cardId: 'lw-001122aa4455', bootId: 'b', wifi: { stationIp: '192.168.10.20', transition: 'station' } };
  };
  setup.connect = async () => ({ ok: false, reason: 'boot-changed', message: 'Card restarted.' });
  assert.equal(await findFirstCardOverUsb({
    ...setup, choose: true, chooseAnother: true, onProblem: issue => issues.push(issue),
  }), 'options');
  assert.deepEqual(calls, ['choose']);
  assert.deepEqual(issues[1], { message: 'Card restarted.', choosePort: false, showOptions: false });
});

test('a silent port cannot grant a later inspection after the session changes', async () => {
  const { setup, link, calls } = bench();
  let owner = null;
  let recovery = null;
  let issue;
  const controller = new AbortController();
  await findFirstCardOverUsb({
    ...setup, signal: controller.signal, hello: async () => null,
    readPair: () => owner, readUpdate: () => recovery, onProblem: result => { issue = result; },
  });
  assert.equal(issue.canInspect(), true);
  owner = { id: 'lw-another' };
  assert.equal(issue.canInspect(), false);
  owner = null;
  recovery = { mode: 'usb', phase: 'verification-unknown' };
  assert.equal(issue.canInspect(), false);
  recovery = null;
  link.disconnectGeneration++;
  assert.equal(issue.canInspect(), false);
  link.disconnectGeneration--;
  controller.abort();
  assert.equal(issue.canInspect(), false);
  assert.deepEqual(calls, []);
});

test('an unverified or interrupted first USB check cannot offer a restart or a second port open', async () => {
  for (const [code, expected] of [['usb-hello-unverified', /replied.*verify/i], ['usb-read-interrupted', /interrupted/i]]) {
    const { setup, calls } = bench();
    setup.hello = async () => {
      calls.push('hello');
      throw Object.assign(new Error('private serial data'), { code });
    };
    let problem;
    const result = await findFirstCardOverUsb({ ...setup, onProblem: issue => { problem = issue; } });
    assert.equal(result, 'options');
    assert.deepEqual(calls, ['hello']);
    assert.match(problem.message, expected);
    assert.doesNotMatch(problem.message, /private|silent|inspect|restart|erase/i);
    assert.equal(problem.choosePort, true);
    assert.equal(problem.showOptions, false);
    assert.equal(problem.canInspect, undefined);
  }
});

test('an unconfigured card hands its exact port to Wi-Fi setup without another inspection', async () => {
  const { setup, card, calls } = bench();
  card.wifi.stationIp = '';
  card.usbWifiChange = true;
  assert.equal(await findFirstCardOverUsb(setup), 'wifi');
  assert.deepEqual(calls, ['hello', 'setup']);
});

test('a missing hello, a moving address, a wrong card and a boot change all leave pairing alone', async () => {
  for (const reply of [null, {}, { cardId: 'lw-001122aa4455', bootId: 'b', wifi: { transition: 'switching' } }]) {
    const { setup, calls } = bench();
    setup.hello = async () => reply;
    assert.equal(await findFirstCardOverUsb(setup), 'options');
    assert.deepEqual(calls, []);
  }
  for (const reason of ['wrong-card', 'boot-changed']) {
    const { setup } = bench();
    setup.connect = async () => ({ ok: false, reason });
    assert.equal(await findFirstCardOverUsb(setup), 'options');
  }
});

test('a saved identity, inspection, update, disconnect or handoff keeps its own flow', async () => {
  for (const guard of [
    { readPair: () => ({ id: 'remembered' }) }, { held: () => true }, { readUpdate: () => ({}) },
    { state: () => ({ reason: 'disconnected-by-user' }) }, { state: () => ({ handoffCorrelation: 'active' }) },
  ]) {
    const { setup, calls } = bench();
    assert.equal(await findFirstCardOverUsb({ ...setup, ...guard, choose: true }), 'options');
    assert.deepEqual(calls, []);
  }
});

test('permission cannot outlive the route, a forgotten card, a LAN hold or a recovery', async t => {
  const original = globalThis.window;
  globalThis.window = { location: { href: 'https://localhost/' } };
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  for (const reason of ['forget', 'held', 'recovery', 'route']) {
    const { setup } = bench();
    let changed = false;
    setup.readUpdate = () => changed && reason === 'recovery' ? {} : null;
    setup.held = () => changed && reason === 'held';
    setup.forgot = () => changed && reason === 'forget';
    setup.connect = async (_, { firstUse }) => {
      assert.equal(firstUse.current(), true);
      changed = true;
      if (reason === 'route') globalThis.window.location.href += '#screen=layout';
      assert.equal(firstUse.current(), false, reason);
      return { ok: false, reason: 'connection-superseded' };
    };
    assert.equal(await findFirstCardOverUsb(setup), 'cancelled', reason);
    assert.equal(changed, true);
  }
});

test('leaving the guide, forgetting a card or another pairing cancels a late USB response', async () => {
  for (const reason of ['dismiss', 'disconnect', 'pair', 'forget']) {
    const { setup, link, card, calls } = bench();
    const controller = new AbortController();
    let changed = false;
    setup.readPair = () => changed && reason === 'pair' ? { id: 'new' } : null;
    setup.forgot = () => changed && reason === 'forget';
    setup.hello = async () => {
      changed = true;
      if (reason === 'disconnect') link.disconnectGeneration++;
      if (reason === 'dismiss') controller.abort();
      return card;
    };
    assert.equal(await findFirstCardOverUsb({ ...setup, signal: controller.signal }), 'cancelled');
    assert.deepEqual(calls, []);
  }
});

function guestTab(t) {
  const original = globalThis.window;
  const entries = new Map();
  const sessionStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  globalThis.window = { location: { href: 'https://localhost/' }, sessionStorage };
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  return entries;
}

test('a first USB network timeout can be retried in this tab without another cable open or credentials', async t => {
  const entries = guestTab(t);
  const { setup, card, calls } = bench();
  card.projectName = 'private project';
  card.wifi.password = 'private password';
  setup.connect = async () => ({ reason: 'network-prompt-timeout' });
  assert.equal(await findFirstCardOverUsb(setup), 'options');
  assert.equal(entries.size, 1);
  const hint = JSON.parse([...entries.values()][0]);
  assert.deepEqual(Object.keys(hint).sort(), ['at', 'bootId', 'cardId', 'generation', 'host']);
  assert.doesNotMatch(JSON.stringify(hint), /private/);
  globalThis.window = { ...globalThis.window }; // A refresh keeps sessionStorage only.
  const retryStation = guide.readFirstUsbStation(setup);
  assert.deepEqual(retryStation, hint);
  setup.connect = async (reply, { firstUse }) => {
    calls.push('network');
    assert.equal(firstUse.current(), true);
    assert.deepEqual(reply, { cardId: card.cardId, bootId: card.bootId, wifi: { stationIp: card.wifi.stationIp } });
    return { ok: true };
  };
  assert.equal(await findFirstCardOverUsb({ ...setup, serial: null, retryStation }), 'connected');
  assert.deepEqual(calls, ['hello', 'network']);
  assert.equal(entries.size, 0);
});

test('a pending Wi-Fi transition never starts USB setup, pairs or confirms another handoff', async t => {
  guestTab(t);
  const { setup, card, calls } = bench();
  card.wifi.transition = 'handoff-ready';
  card.usbWifiChange = true;
  let message;
  assert.equal(await findFirstCardOverUsb({ ...setup, onProblem: problem => { message = problem.message; } }), 'options');
  assert.match(message, /still joining Wi-Fi/);
  assert.deepEqual(calls, ['hello']);
  assert.equal(guide.readFirstUsbStation(setup).host, card.wifi.stationIp);
});

test('an expired, replaced or revoked address never becomes a fresh USB choice or a Wi-Fi request', async t => {
  const entries = guestTab(t);
  for (const change of ['expired', 'future', 'forgot', 'disconnect', 'new cable', 'address', 'off LAN', 'setup', 'pending update']) {
    const { setup, calls, link } = bench();
    setup.connect = async () => ({ reason: 'direct-unavailable', message: 'No reply' });
    await findFirstCardOverUsb(setup);
    assert.equal(entries.size, 1);
    const [[key, saved]] = entries;
    const retryStation = JSON.parse(saved);
    if (change === 'forgot') setup.forgot = () => true;
    if (change === 'disconnect') link.disconnectGeneration++;
    if (change === 'new cable') entries.clear();
    if (change === 'pending update') setup.readUpdate = () => ({});
    if (change === 'address') entries.set(key, JSON.stringify({ ...retryStation, host: '192.168.10.21' }));
    if (change === 'expired') retryStation.at -= 6 * 60_000;
    if (change === 'future') retryStation.at += 60_000;
    if (change === 'off LAN') retryStation.host = '203.0.113.4';
    if (change === 'setup') retryStation.host = '192.168.4.1';
    if (['expired', 'future', 'off LAN', 'setup'].includes(change)) entries.set(key, JSON.stringify(retryStation));
    setup.connect = async () => { calls.push('network'); return { ok: true }; };
    await findFirstCardOverUsb({ ...setup, retryStation });
    assert.deepEqual(calls, ['hello'], change);
    entries.clear();
  }
});

test('a retry only retains the original address for a lost response or a join still in progress', async t => {
  const entries = guestTab(t);
  for (const reason of ['wrong-card', 'boot-changed', 'identity-missing', 'invalid-status', 'status-http',
    'wifi-pending', 'direct-unavailable', 'connection-superseded']) {
    const { setup, calls } = bench();
    setup.connect = async () => ({ reason: 'direct-unavailable', message: 'No reply' });
    await findFirstCardOverUsb(setup);
    assert.equal(entries.size, 1);
    const retryStation = JSON.parse([...entries.values()][0]);
    setup.connect = async (_, { firstUse }) => {
      assert.equal(firstUse.current(), true);
      if (reason === 'connection-superseded') {
        entries.clear();
        assert.equal(firstUse.current(), false);
      }
      return { reason, message: 'Check the card.' };
    };
    await findFirstCardOverUsb({ ...setup, retryStation });
    assert.deepEqual(calls, ['hello']);
    const keep = ['wifi-pending', 'direct-unavailable'].includes(reason);
    assert.deepEqual([...entries.values()].map(value => JSON.parse(value)), keep ? [retryStation] : [], reason);
  }
});
