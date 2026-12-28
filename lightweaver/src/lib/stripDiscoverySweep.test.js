import test from 'node:test';
import assert from 'node:assert/strict';
import { createCardController } from './cardController.js';
import { discoverCardStatus, VERIFIED_CARD_HEAD_START_MS } from './cardConnection.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { consumeDiscoverySweep, countBridgeBlocker, countSetupMatches, discoveryResumeBlocker, discoveryTarget, requestDiscoverySweep, startDiscoveryTest } from './stripDiscoverySweep.js';

const id = 'lw-d15c0ae00001';
const other = 'lw-d15c0ae00002';
test('old card pages give an update action before the first write, direct cards keep their physical checks', () => {
  assert.match(countBridgeBlocker('bridge', 6), /Update the card software.*wiring order/);
  assert.equal(countBridgeBlocker('bridge', 8), '');
  assert.equal(countBridgeBlocker('bridge', 0), '');
  assert.equal(countBridgeBlocker('direct', 6), '');
});
const blank = {
  state: 'connected-direct', host: 'lightweaver.local', transport: 'direct',
  card: { id }, validatedBootId: 'boot-a', operationGeneration: 1,
  readiness: { cardId: id, bootId: 'boot-a' },
};
const restarted = (link, bootId) => ({ ...link, validatedBootId: bootId, readiness: { ...link.readiness, bootId } });
const changed = [
  { ...blank, state: 'revalidating' }, { ...blank, host: '192.168.1.12' },
  { ...blank, card: { id: other }, readiness: { ...blank.readiness, cardId: other } },
  restarted(blank, 'boot-b'), { ...blank, operationGeneration: 2 },
  { ...blank, readiness: { ...blank.readiness, projectId: 'different' } },
];

test('setup can start one pin sweep on the exact card, passive opens and stale entries cannot', () => {
  const target = discoveryTarget(blank);
  assert.ok(target);
  assert.equal(consumeDiscoverySweep(target, 0), false);
  requestDiscoverySweep(blank, 20);
  assert.equal(consumeDiscoverySweep(target, 900), true);
  assert.equal(consumeDiscoverySweep(target, 901), false);
  requestDiscoverySweep(blank, 20);
  assert.equal(consumeDiscoverySweep(target, 30000), false);
  for (const link of changed) {
    requestDiscoverySweep(blank, 20);
    assert.equal(consumeDiscoverySweep(discoveryTarget(link), 21), false);
    assert.equal(consumeDiscoverySweep(target, 22), false);
  }
});

test('a pending sweep cannot light or release a different test on a changed selection', async () => {
  for (const link of [...changed, null]) {
    let selected = blank;
    let ended = 0;
    let active = true;
    const test = await startDiscoveryTest(discoveryTarget(blank), {
      readLink: () => selected, active: () => active, screen: 'Find strips',
      begin: async () => {
        if (link) selected = link;
        else active = false;
        return { ok: true, current: () => true, end: () => { ended++; } };
      },
    });
    assert.equal(test.ok, false);
    assert.equal(ended, 1);
  }
});

test('a refused grant is not retried and losing control retires an active sweep', async () => {
  let owned = true;
  let claims = 0;
  let selected = blank;
  const options = { readLink: () => selected, active: () => true, screen: 'Find strips',
    begin: async () => { claims++; return { ok: false, message: 'Another window has control.' }; } };
  const target = discoveryTarget(blank);
  assert.equal((await startDiscoveryTest(target, options)).message, 'Another window has control.');
  assert.equal(claims, 1);
  const held = await startDiscoveryTest(target, { ...options,
    begin: async () => ({ ok: true, current: () => owned, end: () => {} }) });
  assert.equal(held.current(), true);
  owned = false;
  assert.equal(held.current(), false);
  owned = true;
  selected = restarted(blank, 'boot-b');
  assert.equal(held.current(), false);
});

function countFixture() {
  const link = restarted({ ...blank, readiness: { ...blank.readiness,
    capabilities: { exactWrites: { version: 1 } } } }, 'count-boot');
  const state = {
    link, active: true, owned: true, ended: 0, lost: 0, calls: [],
    authority: { exactWritesRequired: true, cardId: id, bootId: 'count-boot',
      operationGeneration: link.operationGeneration, ownerCapability: 'permission', ownerCapabilityRemainingMs: 60000 },
  };
  const start = (request = () => true) => startDiscoveryTest(discoveryTarget(state.link), {
    readLink: () => state.link, active: () => state.active, screen: 'Count lights',
    begin: async () => ({ ok: true, current: () => state.owned, end: () => { state.ended++; } }),
    stream: {
      permission: async (host, options) => { state.calls.push([host, options]); return request(); },
      readAuthority: () => state.authority, lost: () => { state.lost++; },
    },
  });
  return { state, start };
}

test('direct count keeps a slow post-restart poll on the selected address until exit, without reclaiming', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prior = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (prior === undefined) delete globalThis.window; else globalThis.window = prior; });
  const address = '192.168.18.70';
  const poll = async () => {
    const result = discoverCardStatus({
      expectedCard: { id, address, hostname: blank.host }, preferredHost: blank.host, activeLink: blank,
      pinLiveRoute: hasStudioHardwareOperation(), persist: false, timeoutMs: 12000,
      fetchImpl: async url => {
        if (url.includes(blank.host)) await new Promise(resolve => setTimeout(resolve, 2000));
        else if (!url.includes(address)) throw new Error('no such card');
        return { ok: true, json: async () => ({ ok: true, ...blank.readiness,
          wifi: { transport: 'station', transition: 'none', transitionPending: false, ip: address } }) };
      },
    });
    t.mock.timers.tick(VERIFIED_CARD_HEAD_START_MS);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(2000);
    return result;
  };
  assert.equal((await poll()).host, address);
  const { state, start } = countFixture();
  state.link = blank; // the legacy direct stream uses the same address throughout the walk
  const held = await start();
  assert.equal((await poll()).host, blank.host);
  state.link = restarted(blank, 'some-other-boot');
  assert.equal(held.current(), false);
  held.end();
  assert.equal((await poll()).host, address);
  assert.equal(state.ended, 1);
  assert.deepEqual(state.calls, []);
  const refused = countFixture();
  assert.equal((await refused.start(() => false)).ok, false);
  assert.equal(hasStudioHardwareOperation(), false);
});

test('count frames obtain and renew permission only for the activated setup boot, then drain without renewing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, start } = countFixture();
  const held = await start();
  const request = [blank.host, { socketOpen: false, expectedCardId: id, expectedBootId: 'count-boot' }];
  assert.deepEqual(state.calls, [request]);
  assert.equal(held.authority, state.authority);
  assert.equal(held.current(), true);
  t.mock.timers.tick(30000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.calls, [request, request]);
  held.stopRenewing();
  assert.equal(held.current(), true, 'the same owner can finish its pending frame and stop');
  t.mock.timers.tick(60000);
  held.end();
  assert.equal(state.calls.length, 2);
  assert.equal(state.ended, 1);
  assert.equal(state.lost, 0);
});

test('count frames cannot start with refused, stale or read-only permission, or after leaving the screen', async () => {
  for (const change of ['refused', 'timeout', 'read-only', 'other-card', 'older-boot', 'late', 'unmounted', 'control']) {
    const { state, start } = countFixture();
    const held = await start(() => {
      if (change === 'refused') return false;
      if (change === 'timeout') throw new Error('timeout');
      if (change === 'read-only') state.authority.readOnlyPermission = true;
      if (change === 'other-card') state.authority.cardId = other;
      if (change === 'older-boot') state.authority.bootId = 'boot-a';
      if (change === 'late') state.link = restarted(state.link, 'restarted');
      if (change === 'unmounted') state.active = false;
      if (change === 'control') state.owned = false;
      return true;
    });
    assert.equal(held.ok, false, change);
    assert.equal(state.ended, 1);
    assert.equal(state.calls.length, 1);
  }
});

test('count frames never renew a replacement session or repeat a refused request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const change of ['renewal refused', 'retired', 'restarted', 'new controller']) {
    const { state, start } = countFixture();
    const held = await start(() => state.calls.length === 1);
    if (change === 'retired') state.authority = { ...state.authority };
    if (change === 'restarted') state.link = restarted(state.link, 'boot-c');
    if (change === 'new controller') state.owned = false;
    t.mock.timers.tick(30000);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(60000);
    assert.equal(state.lost, 1, change);
    assert.equal(state.calls.length, change === 'renewal refused' ? 2 : 1);
    held.end();
  }
});

test('count frames preserve the working legacy socket and bridge paths', async () => {
  for (const bridge of [true, false]) {
    const { state, start } = countFixture();
    state.link = bridge ? { ...state.link, state: 'connected-bridge', transport: 'bridge' } : blank;
    const held = await start();
    assert.equal(held.ok, true);
    assert.deepEqual(state.calls, []);
    held.end();
  }
});

test('relighting after a restart requires the same temporary setup and ordered outputs', () => {
  const layout = [{ pin: 16, count: 256 }, { pin: 17, count: 512 }];
  const outputs = layout.map(p => ({ pin: p.pin, pixels: p.count }));
  const expected = { cardId: id, host: blank.host, projectRevision: 1, projectFingerprint: 'abc123' };
  const ready = restarted({ ...blank, readiness: { ...blank.readiness,
    projectId: 'lightweaver-bench-discovery-v1', projectRevision: 1, projectFingerprint: 'abc123', outputs } }, 'boot-b');
  assert.equal(countSetupMatches(ready, expected, layout), true);
  assert.equal(countSetupMatches(blank, expected, layout), false);
  for (const change of [{ projectId: 'piece' }, { projectRevision: 2 }, { projectFingerprint: 'other' },
    { outputs: outputs.slice().reverse() }, { outputs: [{ pin: 16, pixels: 256 }] }, { playbackReady: false }]) {
    assert.equal(countSetupMatches({ ...ready, readiness: { ...ready.readiness, ...change } }, expected, layout), false);
  }
});

test('a saved count waits for the verified controller and never takes over a busy or viewed card', () => {
  const host = blank.host;
  const layout = [{ pin: 16, count: 256 }];
  const setup = { cardId: id, host, bootId: 'boot-a', projectFingerprint: 'abc123' };
  const link = { ...blank, readiness: { ...blank.readiness, projectFingerprint: 'abc123',
    projectId: 'lightweaver-bench-discovery-v1', outputs: [{ pin: 16, pixels: 256 }] } };
  const run = { cardId: id, session: { phase: 'end-marker', countSetup: setup, benchLayout: layout } };
  const reason = (control, card = link, observed = card) => discoveryResumeBlocker(card, run, control, observed);
  const free = { state: 'free', busy: false };
  assert.equal(reason(free), '');
  assert.equal(reason({ state: 'owned', busy: false }), '');
  assert.match(reason({ state: 'busy', busy: true, label: 'Studio A' }), /Studio A/);
  const busy = { state: 'busy', busy: true, label: 'Studio A', screen: 'Count lights' };
  assert.match(reason({ ...busy, localOnly: true }), /15 seconds/);
  assert.doesNotMatch(reason({ ...busy, localOnly: false }), /15 seconds/);
  for (const state of ['free', 'owned', 'busy', 'view', 'checking', 'other']) {
    assert.ok(reason({ state, busy: true }));
  }
  for (const state of ['view', 'checking', 'other']) assert.ok(reason({ state }));
  assert.ok(reason(free, link, null));
  assert.ok(reason(free, link, restarted(link, 'stale')));
  assert.ok(reason(free, { ...link, host: '192.168.1.22' }));
  assert.ok(reason(free, { ...link, readiness: { ...link.readiness, projectFingerprint: 'changed' } }));
  assert.ok(reason(free, { ...link, readiness: { ...link.readiness, outputs: [{ pin: 15, pixels: 256 }] } }));
  assert.ok(reason(free, { ...link, state: 'revalidating' }));
  // The same setup on a new boot can reopen. Its saved answers still need deliberate relighting.
  assert.equal(reason(free, restarted(link, 'boot-b')), '');
});

test('a reloaded count becomes available after expiry without a claim, renewal or release', async () => {
  const link = { ...blank, readiness: { ...blank.readiness, projectFingerprint: 'abc123',
    projectId: 'lightweaver-bench-discovery-v1', outputs: [{ pin: 16, pixels: 256 }] } };
  const session = { phase: 'end-marker', benchLayout: [{ pin: 16, count: 256 }],
    countSetup: { cardId: id, host: link.host, bootId: link.validatedBootId, projectFingerprint: 'abc123' } };
  const keys = new Map();
  let now = 1000;
  const shared = { now: () => now, schedule: false, storage: {
    setItem: (key, value) => keys.set(key, value), getItem: key => keys.get(key), removeItem: key => keys.delete(key),
  } };
  const events = new EventTarget();
  const first = createCardController({ ...shared, events, tabId: 'first' });
  const after = createCardController({ ...shared, tabId: 'next' });
  try {
    assert.equal((await first.setTest(link, true, 'Count lights')).ok, true);
    events.dispatchEvent(new Event('pagehide'));
    const saved = new Map(keys);
    const check = () => {
      after.observe(link);
      return discoveryResumeBlocker(link, { cardId: id, session }, after.get(id), after.lookup(id));
    };
    assert.match(check(), /strip count.*15 seconds/);
    now += 14999;
    assert.match(check(), /strip count/);
    now += 2;
    assert.equal(check(), '');
    assert.equal(after.canControl(link), false);
    assert.deepEqual(keys, saved);
  } finally {
    first.close();
    after.close();
  }
});
