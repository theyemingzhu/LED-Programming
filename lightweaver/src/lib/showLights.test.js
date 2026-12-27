import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { getSharedCardLink } from './cardLink.js';
import { createDirectFrameTransport } from './cardFrameStream.js';
import { createCardController, observeCardController, getCardController, releaseCardControl, requestCardControl } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { createLightsDirector } from './lightsDirector.js';
import { beginScreenPlayback } from './screenPlayback.js';
import { claimShowLights, showLightDelivery, stopShowLights, SHOW_LIGHTS_CLAIM_ID } from './showLights.js';

const previous = globalThis.window;
const values = new Map();
const storage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key),
};
globalThis.window = Object.assign(new EventTarget(), { location: { search: '' }, localStorage: storage });
after(() => {
  getSharedCardLink().destroy();
  resetCardWriteLeaseRegistryForTests();
  if (previous) globalThis.window = previous;
  else delete globalThis.window;
});

let sequence = 0;
function session(t) {
  const id = 'lw-57ad1010' + String(++sequence).padStart(4, '0');
  const readiness = { cardId: id, bootId: 'one', projectId: 'tree', projectFingerprint: 'a'.repeat(64),
    projectRevision: 2, playbackReady: true, capabilities: { physicalFrameOrder: { version: 1 } } };
  const link = { host: 'card.local', transport: 'direct', state: 'connected-direct', card: { id },
    validatedBootId: readiness.bootId, readiness };
  let current = link;
  storage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id }));
  t.mock.method(getSharedCardLink(), 'getState', () => current);
  const listeners = new Set();
  t.mock.method(getSharedCardLink(), 'subscribe', listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  observeCardController(link);
  t.after(() => releaseCardControl(link));
  const posts = [];
  const frames = [];
  const cancels = [];
  let frameIsCurrent;
  let report;
  const director = createLightsDirector({
    setIntervalImpl: () => null,
    createSession({ host, canRelease, onStateChange }) {
      report = onStateChange;
      const wire = createDirectFrameTransport(host, {
        fetchImpl: async (url, init) => {
          if (init.method !== 'POST') return Response.json(readiness);
          posts.push([url, JSON.parse(init.body)]);
          return Response.json({ ok: true });
        },
        WebSocketImpl: class {
          constructor() { this.readyState = 1; queueMicrotask(() => this.onopen()); }
          send() { frames.push(host); }
          close() { this.readyState = 3; }
        },
      });
      return {
        start(first, tag) {
          frameIsCurrent = tag.valid;
          return wire.sendFrame(first, 0, { physicalOrder: true, isCurrent: tag.valid });
        },
        status: () => ({ state: 'live', delivered: true }),
        async stop() {
          try {
            if (canRelease()) {
              cancels.push(host);
              await wire.sendCancel();
            }
          }
          finally { wire.close(); }
        },
      };
    },
  });
  director.setFrontScreen('show');
  const play = (options = {}) => claimShowLights({ director, link, projectId: 'tree', getFrame: () => ['010203'],
    mayStart: () => true, generation: getCardController(id).generation, ...options });
  return { id, link, director, play, posts, frames: () => frames.length, valid: () => frameIsCurrent(),
    routes: frames, cancels, listeners, report: status => report(status),
    change(patch) {
      current = { ...link, ...patch };
      listeners.forEach(listener => listener());
    },
  };
}

test('Live sound first Play on a free older card can Stop its own stream exactly once', async t => {
  const s = session(t);
  const claim = await s.play();
  await s.director.whenSettled();
  assert.equal(s.frames(), 1);
  assert.equal(s.valid(), true);
  await stopShowLights(claim, s.director);
  assert.equal(s.valid(), false);
  assert.deepEqual(s.posts, [['http://card.local/api/control', { cancelStream: true }]]);
  assert.equal(s.director.getState().driver, null);
});

test('Live sound cannot open a socket or cancel when another window has control', async t => {
  const s = session(t);
  const other = createCardController({ storage, events: null, schedule: false });
  t.after(() => other.close());
  other.observe(s.link);
  assert.equal((await other.request(s.link, { screen: 'Layout' })).ok, true);
  await assert.rejects(s.play(), { reason: 'controller-held' });
  await s.director.whenSettled();
  assert.equal(s.frames(), 0);
  assert.equal(s.posts.length, 0);
});

test('Live sound abandons a stale Play if the card, project, boot or visible screen changed', async t => {
  const s = session(t);
  for (const next of [{ card: { id: 'lw-112233445566' } }, { readiness: { ...s.link.readiness, projectRevision: 3 } },
    { validatedBootId: 'two', readiness: { ...s.link.readiness, bootId: 'two' } }, { host: 'other.local' }]) {
    s.change(next);
    await assert.rejects(s.play(), { reason: 'binding-changed' });
  }
  s.change({});
  await assert.rejects(s.play({ mayStart: () => false }), { reason: 'binding-changed' });
  assert.equal(getCardController(s.id).state, 'free');
  assert.equal(s.frames(), 0);
});

test('a takeover after Play retires the old frames and makes its late Stop harmless', async t => {
  const s = session(t);
  const claim = await s.play();
  await s.director.whenSettled();
  const other = createCardController({ storage, events: null, schedule: false });
  t.after(() => other.close());
  other.observe(s.link);
  assert.equal((await other.request(s.link, { screen: 'Layout', take: true })).ok, true);
  assert.equal(s.valid(), false);
  await stopShowLights(claim, s.director);
  assert.equal(s.frames(), 1);
  assert.equal(s.posts.length, 0);
});

test('an ownership reply after the selection changed cannot create a Live sound claim', async t => {
  const s = session(t);
  const pending = s.play();
  s.change({ readiness: { ...s.link.readiness, projectId: 'mandala' } });
  await assert.rejects(pending, { reason: 'binding-changed' });
  await s.director.whenSettled();
  assert.equal(s.director.getState().driver, null);
  assert.equal(s.frames(), 0);
  assert.equal(s.posts.length, 0);
});

test('a dismissed Play while ownership was pending cannot start the stream', async t => {
  const s = session(t);
  const start = new AbortController();
  const pending = s.play({ signal: start.signal });
  start.abort();
  await assert.rejects(pending);
  await s.director.whenSettled();
  assert.equal(s.director.getState().driver, null);
  assert.equal(s.frames(), 0);
  assert.equal(s.posts.length, 0);
});

test('a verified direct address change keeps the same Live sound grant and retires the old route before Stop', async t => {
  const s = session(t);
  const claim = await s.play();
  await s.director.whenSettled();
  const generation = getCardController(s.id).generation;
  s.change({ host: '192.168.4.1' });
  assert.equal(s.valid(), false, 'the old frame is stale immediately');
  await s.director.whenSettled();
  assert.deepEqual(s.routes, ['card.local', '192.168.4.1']);
  assert.equal(getCardController(s.id).generation, generation);
  assert.equal(s.valid(), true);
  assert.deepEqual(s.cancels, []);
  await stopShowLights(claim, s.director);
  assert.deepEqual(s.cancels, ['192.168.4.1']);
  assert.deepEqual(s.posts, [['http://192.168.4.1/api/control', { cancelStream: true }]]);
  assert.equal(s.listeners.size, 0);
});

for (const difference of ['identity', 'boot', 'project', 'revision', 'fingerprint', 'transport', 'unverified', 'owner', 'generation']) {
  test('Live sound cannot follow a new route with changed ' + difference, async t => {
    const s = session(t);
    const claim = await s.play();
    await s.director.whenSettled();
    const next = { host: '192.168.4.1', readiness: { ...s.link.readiness } };
    if (difference === 'identity') {
      next.card = { id: 'lw-112233445566' };
      next.readiness.cardId = next.card.id;
    }
    if (difference === 'boot') next.validatedBootId = next.readiness.bootId = 'two';
    if (difference === 'project') next.readiness.projectId = 'changed';
    if (difference === 'revision') next.readiness.projectRevision++;
    if (difference === 'fingerprint') next.readiness.projectFingerprint = 'b'.repeat(64);
    if (difference === 'transport') Object.assign(next, { transport: 'bridge', state: 'connected-bridge' });
    if (difference === 'unverified') next.validatedBootId = '';
    if (difference === 'owner') {
      const other = createCardController({ storage, events: null, schedule: false });
      t.after(() => other.close());
      other.observe(s.link);
      assert.equal((await other.request(s.link, { screen: 'Layout', take: true })).ok, true);
    }
    if (difference === 'generation') {
      assert.equal((await releaseCardControl(s.link)).ok, true);
      observeCardController(s.link);
      assert.equal((await requestCardControl(s.link, { screen: 'Layout', take: true })).ok, true);
    }
    s.change(next);
    await s.director.whenSettled();
    assert.equal(s.valid(), false);
    await stopShowLights(claim, s.director);
    assert.deepEqual(s.routes, ['card.local']);
    assert.deepEqual(s.cancels, []);
    assert.equal(s.posts.length, 0);
  });
}

test('a late answer from the original boot cannot unfreeze Live sound after another boot appeared', async t => {
  const s = session(t);
  const claim = await s.play();
  await s.director.whenSettled();
  s.change({ validatedBootId: 'two', readiness: { ...s.link.readiness, bootId: 'two' } });
  s.change({ host: '192.168.4.1' });
  await s.director.whenSettled();
  assert.equal(s.valid(), false);
  await stopShowLights(claim, s.director);
  assert.deepEqual(s.routes, ['card.local']);
  assert.equal(s.cancels.length, 0);
});

test('Live sound reports waiting when an open session stalls, then streaming only after delivery', async t => {
  const s = session(t);
  const claim = await s.play();
  await s.director.whenSettled();
  const current = () => s.director.statusFor(SHOW_LIGHTS_CLAIM_ID);
  assert.equal(showLightDelivery(current()), 'streaming');
  s.report({ state: 'live', delivered: false, stalledMs: 1800 });
  assert.equal(current().state, 'live');
  assert.equal(showLightDelivery(current()), 'waiting');
  assert.equal(s.director.getState().driver, SHOW_LIGHTS_CLAIM_ID);
  s.report({ state: 'live', delivered: true });
  assert.equal(showLightDelivery(current()), 'streaming');
  s.report({ state: 'live', delivered: false, stalledMs: 4400 });
  await stopShowLights(claim, s.director);
  assert.equal(showLightDelivery(current()), 'idle');
  assert.equal(s.director.getState().driver, null);
  assert.deepEqual(s.cancels, ['card.local']);
});

test('Live sound keeps retrying distinct from waiting on the first frame', () => {
  assert.equal(showLightDelivery({ state: 'reconnecting', delivered: false }), 'waiting');
  assert.equal(showLightDelivery({ state: 'live', delivered: false, stalledMs: 0 }), 'idle');
  assert.equal(showLightDelivery({ state: 'starting', delivered: false }), 'idle');
  assert.equal(showLightDelivery(null), 'idle');
});

function lab(s, options = {}) {
  s.director.setFrontScreen('pattern-lab');
  return beginScreenPlayback({ director: s.director, link: s.link, generation: getCardController(s.id).generation,
    projectId: 'tree', screen: 'pattern-lab', label: 'Pattern Lab', mayStart: () => true, ...options });
}

test('leaving Pattern Lab releases its legacy socket with exactly one Stop and no look write', async t => {
  const s = session(t);
  const preview = await lab(s);
  const claim = preview.claimFrames({ id: 'lab', getFrame: () => ['010203'] });
  await s.director.whenSettled();
  assert.equal(s.frames(), 1);
  s.director.setFrontScreen('pattern');
  claim.release({ immediate: true });
  await s.director.whenSettled();
  assert.deepEqual(s.posts, [['http://card.local/api/control', { cancelStream: true }]]);
  assert.equal(s.listeners.size, 0);
});

test('Pattern Lab ends on an editor change but can release the previous card playback', async t => {
  const s = session(t);
  let sameProject = true;
  const preview = await lab(s, { mayStart: () => sameProject });
  const claim = preview.claimFrames({ id: 'lab', getFrame: () => ['010203'], validate: () => sameProject });
  await s.director.whenSettled();
  sameProject = false;
  assert.equal(s.valid(), false);
  claim.release({ immediate: true });
  await s.director.whenSettled();
  assert.deepEqual(s.posts, [['http://card.local/api/control', { cancelStream: true }]]);
  assert.throws(() => preview.claimFrames({ id: 'next', getFrame: () => ['010203'] }));
});

test('Pattern Lab cannot begin on an unrelated editor project or acquire again after a takeover', async t => {
  const s = session(t);
  await assert.rejects(lab(s, { projectId: 'mandala' }), { reason: 'binding-changed' });
  assert.equal(getCardController(s.id).state, 'free');
  const preview = await lab(s);
  assert.equal(preview.currentLink()?.host, s.link.host);
  const other = createCardController({ storage, events: null, schedule: false });
  t.after(() => other.close());
  other.observe(s.link);
  assert.equal((await other.request(s.link, { screen: 'Layout', take: true })).ok, true);
  assert.equal(preview.currentLink(), null);
  assert.throws(() => preview.claimFrames({ id: 'lab', getFrame: () => ['010203'] }));
  assert.equal(s.frames(), 0);
  assert.deepEqual(s.posts, []);
});

test('Pattern Lab cannot acquire from a status missing the verified boot', async t => {
  const s = session(t);
  s.change({ validatedBootId: '' });
  await assert.rejects(lab(s), { reason: 'binding-changed' });
  assert.equal(getCardController(s.id).state, 'free');
});
