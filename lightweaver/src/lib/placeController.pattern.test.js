import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCardController, getCardController, requestCardControl, selectCardController,
} from './cardController.js';
import { pieceFromReads, reservePlace, sendToAll } from './placeSession.js';
import { withPlaceDispatch } from './placeController.js';
import { sendRipple } from './placeRipple.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

// The first window uses the real room registry. Only storage, locks, the
// cross-window channel and the two cards are simulated.
const values = new Map(), channels = new Set();
const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key) };
const locks = { request: async (_, options, run) => run({}) };
const events = () => Object.assign(new EventTarget(), {
  localStorage: storage, document: { hidden: false, hasFocus: () => true },
  BroadcastChannel: class {
    constructor() { channels.add(this); }
    postMessage(data) {
      for (const other of channels) if (other !== this) queueMicrotask(() => other.onmessage?.({ data }));
    }
    close() { channels.delete(this); }
  },
});

const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const win = globalThis.window;
const now = Date.now;
test.before(() => {
  Date.now = () => 100;
  globalThis.window = events();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
});
test.after(() => {
  window.dispatchEvent(new Event('pagehide'));
  resetCardWriteLeaseRegistryForTests();
  Date.now = now;
  if (win === undefined) delete globalThis.window;
  else globalThis.window = win;
  if (nav) Object.defineProperty(globalThis, 'navigator', nav);
  else delete globalThis.navigator;
});

async function room(t, number) {
  const cards = ['Mandala', 'Tree'].map((name, index) => {
    const id = 'lw-' + String(10 * number + index).padStart(12, '0');
    const host = name.toLowerCase() + '.local';
    const status = { app: 'Lightweaver', ok: true, cardId: id, bootId: 'B1', firmwareVersion: '1.9.1',
      buildId: 'b'.repeat(40), provisioningContractVersion: 1, runtimePhase: 'ready', commandReady: true,
      outputReady: true, knownGoodProject: true, projectId: name, projectRevision: 4,
      projectFingerprint: 'a'.repeat(32), projectHead: 'd'.repeat(64), capabilities: { exactWrites: { version: 1 } } };
    const piece = pieceFromReads({ id: name, name, cardId: id }, host, status,
      { patterns: [{ id: 'fire', label: 'Fire' }] });
    return { id, host, status, piece };
  });
  const { id, host, status } = cards[1];
  const paired = { id, pickerSelectionId: 'tree-first' };
  const link = { card: { id }, expectedCard: paired, host, state: 'connected-direct', transport: 'direct',
    validatedBootId: status.bootId, readiness: status };
  selectCardController(link);
  assert.ok((await requestCardControl(link, { screen: 'Patterns', editor: true })).ok);
  assert.equal(getCardController(id).reason, 'tap');
  const viewer = createCardController({ storage, locks, events: events() });
  t.after(viewer.close);
  viewer.select(link);
  assert.equal(viewer.get(id).state, 'other');
  const choose = () => viewer.request(link, { patternChoice: {
    event: { type: 'click', isTrusted: true }, paired, projectId: status.projectId, current: () => true,
    installation: { verified: true, cardId: id, projectRevision: 4, projectFingerprint: status.projectFingerprint },
  } });
  const writes = [];
  const fetchImpl = async (url, init) => {
    const { host, pathname } = new URL(url);
    const { status } = cards.find(card => card.host === host);
    if (pathname === '/api/status') return Response.json(status);
    assert.equal(pathname, '/api/exact/v1/control');
    writes.push(status.projectId);
    return Response.json({ ok: true, cardId: status.cardId, bootId: status.bootId,
      appliedPatternId: JSON.parse(init.body).patternId });
  };
  const pieces = cards.map(card => card.piece);
  const panel = new AbortController();
  t.after(() => panel.abort());
  const options = { guardControllers: true, fetchImpl, assignment: panel.signal };
  const reservation = await reservePlace(pieces, options);
  assert.equal(reservation.stopped, false);
  const look = { kind: 'look', name: 'Fire' };
  const ripple = (wait, signal) => sendRipple(pieces, () => look,
    { ...options, reservation, startArtworkId: 'Mandala', wait, signal });
  const all = withLook => sendToAll(pieces, look, { ...options, reservation, withLook });
  return { choose, writes, ripple, panel, reservation, all,
    take: () => viewer.request(link, { take: true, screen: 'Patterns' }) };
}

test('a pattern in another window cannot take the second member between the first two ripple rings', async t => {
  const { choose, writes, ripple, panel } = await room(t, 1);
  let handoff;
  const result = await ripple(async ms => {
    assert.equal(ms, 600);
    assert.deepEqual(writes, ['Mandala']);
    handoff = await choose();
  });
  assert.equal(handoff.ok, false);
  assert.deepEqual(writes, ['Mandala', 'Tree']);
  assert.deepEqual(result.results.map(row => row.status), ['changed', 'changed']);
  panel.abort();
  assert.equal((await choose()).ok, true);
});

test('a cancelled ripple or failed wait cannot strand a previously owned second member', async t => {
  const cancelled = await room(t, 2);
  const stop = new AbortController();
  const result = await cancelled.ripple(() => stop.abort(), stop.signal);
  assert.equal(result.results[1].status, 'skipped');
  assert.deepEqual(cancelled.writes, ['Mandala']);
  assert.equal((await cancelled.choose()).ok, true);

  const failed = await room(t, 3);
  await assert.rejects(failed.ripple(() => { throw new Error('wait failed'); }), /wait failed/);
  assert.equal((await failed.choose()).ok, true);
});

test('an earlier dispatch finishing cannot clear a newer unresolved dispatch', async t => {
  const { choose, reservation, writes } = await room(t, 4);
  const first = Promise.withResolvers();
  const next = Promise.withResolvers();
  const a = withPlaceDispatch(reservation, () => first.promise);
  const b = withPlaceDispatch(reservation, () => next.promise);
  first.resolve();
  await a;
  assert.equal((await choose()).ok, false);
  next.resolve();
  await b;
  assert.equal((await choose()).ok, true);
  assert.deepEqual(writes, []);
});

test('a deliberate Take control still retires a queued command on that member', async t => {
  const { take, ripple, writes } = await room(t, 5);
  const result = await ripple(async () => assert.equal((await take()).ok, true));
  assert.equal(result.results[1].reason, 'controller-changed');
  assert.deepEqual(writes, ['Mandala']);
});

test('a simultaneous look also protects a member waiting for its editor preview to stop', async t => {
  const { all, choose, writes } = await room(t, 6);
  let handoff;
  const result = await all(async (piece, write) => {
    if (piece.name === 'Tree') handoff = await choose();
    return write();
  });
  assert.equal(handoff.ok, false);
  assert.equal(result.summary.accepted, 2);
  assert.deepEqual(writes, ['Mandala', 'Tree']);
});
