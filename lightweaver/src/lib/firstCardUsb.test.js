import assert from 'node:assert/strict';
import test from 'node:test';
import { findFirstCardOverUsb } from './firstCardUsb.js';
import * as guide from './firstCardUsb.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { disconnectCardLink, getCardLinkState, getSharedCardLink, resumeCardLink } from './cardLink.js';
import { getActiveCardTransportAuthority, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { clearCardActionTrail, readCardActionTrail } from './cardActionTrail.js';
import { connectedUsbIdentity } from './connectedUsbCard.js';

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
  // The diagnostic trail belongs to the surrounding page, not the fake
  // session-storage map used to count this test's transient station hints.
  clearCardActionTrail();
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

// One real picker operation, with only Web Serial and the LAN read substituted.
// USB may end on the old boot. A changed Wi-Fi reply alone proves no new cable.
function restartingCable(t, change, finalRead) {
  guestTab(t);
  globalThis.window.localStorage = globalThis.window.sessionStorage;
  t.after(() => {
    revokeActiveCardTransportAuthority();
    // Each case represents a new Guest, including after a successful pairing.
    getSharedCardLink().dispatch({ type: 'user-disconnect', expectedCard: {} });
    resumeCardLink();
    resetCardWriteLeaseRegistryForTests();
  });
  const history = [];
  const shared = {
    cardId: 'lw-001122aa4455', firmwareVersion: '1.9.1', buildNumber: 3500, buildId: 'a'.repeat(40),
    projectId: 'garden', projectFingerprint: 'a'.repeat(16), projectRevision: 4,
    wifi: { transition: 'station', stationIp: '192.168.42.73', transitionPending: false },
  };
  const reply = { ...shared, hasProject: true, projectName: 'Garden', bootId: 'first' };
  const status = {
    ...shared, bootId: 'second', app: 'Lightweaver', provisioningContractVersion: 1,
    capabilities: { exactWrites: { version: 1 } }, runtimePhase: 'ready', commandReady: true,
    outputReady: true, knownGoodProject: true, projectHead: 'b'.repeat(64),
  };
  const port = { connected: true, getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) };
  const grants = [port], reads = [status, { ...status }], answers = [reply, { ...reply, bootId: status.bootId }];
  const releases = [];
  let issue;
  const controller = new AbortController();
  const options = {
    choose: true, signal: controller.signal, serial: { getPorts: async () => grants },
    onProblem: problem => { issue = problem; },
    hello: async options => {
      assert.equal(options.port, port);
      assert.equal(options.requireOpen, true);
      const next = answers.shift();
      history.push('hello ' + (next?.bootId || 'silent'));
      if (!answers.length) {
        assert.equal(options.singleRequest, true);
        if (change === 'cancel') controller.abort();
      }
      if (next && options.nativeReleaseCurrent?.(next)) releases.push(next.bootId);
      history.push('closed');
      return next;
    },
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    history.push(init.method + ' ' + url);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(readPersistedCardIdentity(), null);
    assert.equal(getActiveCardTransportAuthority(), null);
    if (reads.length === 2 && change === 'second port') grants.push({ ...port });
    if (reads.length === 2 && change === 'revoked') grants.length = 0;
    if (reads.length === 1 && change === 'removed') port.connected = false;
    if (reads.length === 1 && change === 'grant lost') grants.length = 0;
    if (reads.length === 1 && change === 'choice changed') disconnectCardLink();
    const next = reads.shift();
    if (change === 'lost reply' && !reads.length) throw new TypeError('lost');
    if (!reads.length && finalRead) await finalRead({ signal: init.signal, next, grants, controller });
    return { ok: true, json: async () => next };
  });
  return { options, port, answers, reads, history, releases, issue: () => issue };
}

test('first Find hands Card settings only the verified cable and the final matching boot', async t => {
  for (const kind of ['same boot', 'restarted', 'changed cable', 'wrong card', 'silent cable', 'disconnected']) {
    await t.test(kind, async t => {
      const { options, port, answers, reads } = restartingCable(t, kind === 'disconnected' ? 'removed' : '');
      if (kind === 'same boot') reads[0].bootId = answers[0].bootId;
      if (kind === 'changed cable') answers[1].cardId = 'lw-112233445566';
      if (kind === 'wrong card') reads[0].cardId = 'lw-112233445566';
      if (kind === 'silent cable') answers[0] = null;
      const proofs = [];
      const result = await findFirstCardOverUsb({ ...options, onVerifiedCable: proof => proofs.push(proof) });
      if (kind !== 'same boot' && kind !== 'restarted') {
        assert.notEqual(result, 'connected');
        assert.deepEqual(proofs, []);
        return;
      }
      assert.equal(result, 'connected');
      assert.equal(proofs.length, 1);
      const [proof] = proofs;
      assert.equal(proof.port, port);
      assert.equal(proof.bootId, kind === 'same boot' ? 'first' : 'second');
      const link = getCardLinkState();
      assert.equal(connectedUsbIdentity(link, proof)?.id, 'lw-001122aa4455');
      assert.equal(connectedUsbIdentity({ ...link, card: { id: 'lw-112233445566' } }, proof), null);
      port.connected = false;
      assert.equal(connectedUsbIdentity(link, proof), null);
    });
  }
});

test('first Find refuses a changed installed project even without a restart', async t => {
  for (const [what, patch] of [
    ['revision', { projectRevision: 5 }],
    ['fingerprint', { projectFingerprint: 'c'.repeat(16) }],
    ['missing revision', { projectRevision: undefined }],
    ['missing fingerprint', { projectFingerprint: undefined }],
    ['different project', { projectId: 'different' }],
    ['different title', { piece: { name: 'Other' } }],
    ['removed project', { knownGoodProject: false }],
  ]) await t.test(what, async t => {
    const { options, answers, reads, issue, history } = restartingCable(t);
    Object.assign(reads[0], { bootId: answers[0].bootId }, patch);
    assert.equal(await findFirstCardOverUsb(options), 'options');
    assert.match(issue().message, /card or installed project changed/i);
    assert.equal(readPersistedCardIdentity(), null);
    assert.equal(getActiveCardTransportAuthority(), null);
    assert.deepEqual(history, ['hello first', 'closed', 'GET http://192.168.42.73/api/status']);
  });
});

test('first Find keeps a matching project, a blank card and older USB replies usable on the original boot', async t => {
  for (const what of ['matching', 'blank', 'older']) await t.test(what, async t => {
    const { options, answers, reads, history, issue } = restartingCable(t);
    reads[0].bootId = answers[0].bootId;
    if (what === 'blank') {
      Object.assign(answers[0], { hasProject: false, projectId: '', projectName: '', projectRevision: 0, projectFingerprint: '' });
      Object.assign(reads[0], { knownGoodProject: false, mode: 'factory-flash', commandReady: false, outputReady: false,
        projectId: '', projectRevision: 0, projectFingerprint: '' });
    } else if (what === 'older') {
      Object.assign(answers[0], { hasProject: null, projectId: '', projectName: '', projectRevision: null, projectFingerprint: '' });
    }
    assert.equal(await findFirstCardOverUsb(options), 'connected', issue()?.message);
    assert.equal(getCardLinkState().validatedBootId, 'first');
    assert.deepEqual(history, ['hello first', 'closed', 'GET http://192.168.42.73/api/status']);
  });
});

test('first Find compares the firmware’s 48-byte USB title on both restart reads', async t => {
  for (const [what, full, usb] of [
    ['ends at a character boundary', 'é'.repeat(25), 'é'.repeat(24)],
    ['cuts inside a four-byte character', 'a'.repeat(46) + '🌲Tree', 'a'.repeat(46)],
    ['ends on a space trimmed by the USB reader', 'a'.repeat(47) + ' Tree', 'a'.repeat(47)],
  ]) await t.test(what, async t => {
    const { options, answers, reads, history, issue } = restartingCable(t);
    for (const answer of answers) answer.projectName = usb;
    for (const read of reads) read.piece = { id: read.projectId, name: full };
    assert.equal(await findFirstCardOverUsb(options), 'connected', issue()?.message);
    assert.equal(getCardLinkState().validatedBootId, 'second');
    assert.equal(history.filter(item => item.startsWith('GET')).length, 2);
  });
});

test('first Find refuses mismatched or unverified evidence before and after a native USB restart', async t => {
  for (const [change, allowedHellos, allowedReads] of [
    ['not explicit', 1, 1], ['installer', 1, 1], ['second port', 1, 1], ['revoked', 1, 1], ['UART', 1, 1],
    ['moved', 1, 1], ['different card', 1, 1], ['incomplete', 1, 1], ['different revision', 1, 1],
    ['pending', 1, 1], ['not ready', 1, 1], ['provisional', 1, 1], ['missing USB project', 1, 1],
    ['same old boot', 2, 1], ['different cable', 2, 1], ['USB project changed', 2, 1], ['silent USB', 2, 1],
    ['USB firmware changed', 2, 1], ['USB address changed', 2, 1], ['cancel', 2, 1],
    ['restarted again', 2, 2], ['later head', 2, 2], ['later project', 2, 2], ['later address', 2, 2],
    ['removed', 2, 2], ['grant lost', 2, 2], ['lost reply', 2, 2], ['choice changed', 2, 2],
  ]) await t.test(change, async t => {
    const { options, port, answers, reads, history, releases, issue } = restartingCable(t, change);
    if (change === 'not explicit') options.choose = false;
    if (change === 'installer') globalThis.window.location.hash = '#screen=flash&mode=install';
    if (change === 'UART') port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    if (change === 'moved') reads[0].wifi = { ...reads[0].wifi, stationIp: '192.168.42.74' };
    if (change === 'different card') reads[0].cardId = 'lw-112233445566';
    if (change === 'incomplete') delete reads[0].projectFingerprint;
    if (change === 'different revision') reads[0].projectRevision++;
    if (change === 'pending') reads[0].wifi = { ...reads[0].wifi, transitionPending: true };
    if (change === 'not ready') reads[0].commandReady = false;
    if (change === 'provisional') reads[0].provisionalSetup = true;
    if (change === 'missing USB project') delete answers[0].projectRevision;
    if (change === 'same old boot') answers[1].bootId = answers[0].bootId;
    if (change === 'silent USB') answers[1] = null;
    if (change === 'different cable') answers[1].cardId = 'lw-112233445566';
    if (change === 'USB project changed') answers[1].projectId = 'other';
    if (change === 'USB firmware changed') answers[1].buildNumber++;
    if (change === 'USB address changed') answers[1].wifi = { ...answers[1].wifi, stationIp: '192.168.42.74' };
    if (change === 'restarted again') reads[1].bootId = 'third';
    if (change === 'later head') reads[1].projectHead = 'different';
    if (change === 'later project') reads[1].projectFingerprint = 'stale';
    if (change === 'later address') reads[1].wifi = { ...reads[1].wifi, stationIp: '192.168.42.74' };
    assert.notEqual(await findFirstCardOverUsb(options), 'connected');
    assert.equal(readPersistedCardIdentity(), null);
    assert.equal(getActiveCardTransportAuthority(), null);
    assert.equal(history.filter(item => item.startsWith('hello')).length, allowedHellos);
    assert.equal(history.filter(item => item.startsWith('GET')).length, allowedReads);
    if (['installer', 'not explicit'].includes(change)) assert.deepEqual(releases, []);
    if (allowedHellos === 2 && allowedReads === 1) assert.deepEqual(releases, ['first']);
    if (change === 'restarted again') assert.match(issue().message, /restarted again/i);
    if (change === 'later head' || change === 'same old boot') assert.match(issue().message, /could not verify/i);
    if (['revoked', 'second port', 'removed', 'grant lost'].includes(change)) assert.match(issue().message, /same USB port/i);
    if (change === 'silent USB') assert.match(issue().message, /no reply over USB/i);
    if (change === 'same old boot' || change === 'USB project changed') assert.match(issue().message, /over USB/i);
    if (change === 'lost reply') assert.match(issue().message, /stopped answering over Wi-Fi/i);
    if (change === 'later head' || change === 'later project') assert.match(issue().message, /over Wi-Fi/i);
  });
});

test('first Find can verify one restart only after the same granted native cable and a fresh post-close status agree', async t => {
  const { options, history, releases, issue } = restartingCable(t);
  const result = await findFirstCardOverUsb(options);
  assert.equal(result, 'connected', issue()?.message);
  const get = 'GET http://192.168.42.73/api/status';
  assert.deepEqual(history, ['hello first', 'closed', get, 'hello second', 'closed', get]);
  assert.deepEqual(releases, ['first', 'second']);
  assert.equal(readPersistedCardIdentity().id, 'lw-001122aa4455');
  assert.equal(getCardLinkState().validatedBootId, 'second');
  assert.equal(getCardLinkState().readiness.projectId, 'garden');
});

test('first Find records one USB action through the two boot proofs without copying addresses or names', async t => {
  const { options } = restartingCable(t);
  assert.equal(await findFirstCardOverUsb(options), 'connected');
  const { recent } = readCardActionTrail();
  assert.deepEqual(recent.map(row => row.step), ['start', 'port', 'identity', 'wifi', 'startup', 'return', 'verify', 'project', 'ok']);
  assert.ok(recent.every(row => row.kind === 'usb' && row.click === recent[0].click));
  const first = recent.find(row => row.step === 'identity');
  const second = recent.find(row => row.step === 'return');
  const checked = recent.find(row => row.step === 'project');
  assert.equal(first.cardId, second.cardId);
  assert.notEqual(first.bootId, second.bootId);
  assert.equal(checked.bootId, second.bootId);
  assert.equal(checked.revision, 4);
  assert.equal(checked.transport, 'wifi');
  assert.doesNotMatch(JSON.stringify(recent), /garden|192\.168|lw-001122aa4455|\bfirst\b|\bsecond\b/i);
});

test('a refused USB restart records the failed step without a project success or a freeform error', async t => {
  const { options } = restartingCable(t, 'lost reply');
  assert.equal(await findFirstCardOverUsb(options), 'options');
  const { recent, frozen } = readCardActionTrail();
  assert.equal(recent.at(-2)?.step, 'verify');
  assert.equal(recent.at(-1)?.step, 'failed');
  assert.equal(frozen.at(-1)?.code, 'restart-wifi-lost');
  assert.ok(!recent.some(row => ['ok', 'project'].includes(row.step)));
});

test('refusing local network access stops at the USB identity without another handshake or pairing', async t => {
  const { options, history } = restartingCable(t);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { permissions: { query: () => ({ state: 'denied' }) } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  assert.equal(await findFirstCardOverUsb(options), 'options');
  assert.deepEqual(history, ['hello first', 'closed']);
  assert.equal(readPersistedCardIdentity(), null);
  assert.equal(getActiveCardTransportAuthority(), null);
  const { frozen } = readCardActionTrail();
  assert.equal(frozen.at(-1).code, 'network-denied');
  assert.equal(frozen.at(-1).step, 'blocked');
});

test('a changed USB grant requires a fresh chooser before the worker can verify the cable again', async t => {
  const { options, issue, port, answers, history } = restartingCable(t, 'revoked');
  const replacement = { ...port };
  let choices = 0;
  options.serial.requestPort = async () => { choices++; return replacement; };
  assert.equal(await findFirstCardOverUsb(options), 'options');
  assert.equal(choices, 0);
  assert.equal(issue().choosePort, true);
  assert.equal(readPersistedCardIdentity(), null);
  assert.equal(getActiveCardTransportAuthority(), null);
  options.serial.getPorts = () => assert.fail('the explicit chooser must not reuse a replacement handle');
  options.hello = async ({ port }) => {
    assert.equal(port, replacement);
    assert.equal(choices, 1);
    return answers.shift();
  };
  assert.equal(await findFirstCardOverUsb({ ...options, chooseAnother: issue().choosePort }), 'connected');
  assert.equal(history.filter(value => value.startsWith('GET')).length, 2);
  assert.equal(getCardLinkState().validatedBootId, 'second');
});

test('a slow post-close USB restart check gets one bounded station read, never an automatic retry', async t => {
  for (const change of ['same', 'new grant', 'third boot', 'project', 'superseded', 'cancelled', 'no answer']) await t.test(change, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let verifying;
    const { options, history, issue } = restartingCable(t, '', ({ signal, next, grants, controller }) => {
      verifying = signal;
      if (change === 'new grant') grants[0] = { ...grants[0] };
      if (change === 'third boot') next.bootId = 'third';
      if (change === 'project') next.projectRevision++;
      if (change === 'superseded') disconnectCardLink();
      if (change === 'cancelled') controller.abort();
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        if (change !== 'no answer') setTimeout(resolve, 3000);
      });
    });
    const run = findFirstCardOverUsb(options);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(verifying);
    assert.equal(readPersistedCardIdentity(), null);
    assert.equal(getActiveCardTransportAuthority(), null);
    if (change === 'no answer') {
      t.mock.timers.tick(4499);
      assert.equal(verifying.aborted, false);
      t.mock.timers.tick(1);
    } else t.mock.timers.tick(3000);
    const outcome = await run;
    const get = 'GET http://192.168.42.73/api/status';
    assert.deepEqual(history, ['hello first', 'closed', get, 'hello second', 'closed', get]);
    if (change === 'same') {
      assert.equal(outcome, 'connected');
      assert.equal(getCardLinkState().validatedBootId, 'second');
      assert.equal(readPersistedCardIdentity()?.id, 'lw-001122aa4455');
    } else {
      assert.notEqual(outcome, 'connected');
      assert.equal(readPersistedCardIdentity(), null);
      assert.equal(getActiveCardTransportAuthority(), null);
      if (change === 'no answer') assert.equal(verifying.aborted, true);
      if (change === 'new grant') assert.match(issue().message, /same USB port/);
      if (change === 'third boot') assert.match(issue().message, /restarted again/);
      if (change === 'project') assert.match(issue().message, /could not verify.*over Wi-Fi/);
    }
  });
});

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
