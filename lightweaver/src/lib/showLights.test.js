import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { getSharedCardLink } from './cardLink.js';
import { createDirectFrameTransport } from './cardFrameStream.js';
import { createCardController, observeCardController, getCardController, releaseCardControl } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { createLightsDirector } from './lightsDirector.js';
import { claimShowLights, stopShowLights } from './showLights.js';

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
  observeCardController(link);
  t.after(() => releaseCardControl(link));
  const posts = [];
  let frames = 0;
  let frameIsCurrent;
  const director = createLightsDirector({
    setIntervalImpl: () => null,
    createSession({ canRelease }) {
      const wire = createDirectFrameTransport(link.host, {
        fetchImpl: async (url, init) => {
          if (init.method !== 'POST') return Response.json(readiness);
          posts.push([url, JSON.parse(init.body)]);
          return Response.json({ ok: true });
        },
        WebSocketImpl: class {
          constructor() { this.readyState = 1; queueMicrotask(() => this.onopen()); }
          send() { ++frames; }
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
          try { if (canRelease()) await wire.sendCancel(); }
          finally { wire.close(); }
        },
      };
    },
  });
  director.setFrontScreen('show');
  const play = (options = {}) => claimShowLights({ director, link, projectId: 'tree', getFrame: () => ['010203'],
    mayStart: () => true, generation: getCardController(id).generation, ...options });
  return { id, link, director, play, posts, frames: () => frames, valid: () => frameIsCurrent(),
    change: patch => { current = { ...link, ...patch }; } };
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
