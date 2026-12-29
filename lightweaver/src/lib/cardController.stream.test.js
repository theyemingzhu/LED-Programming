import test from 'node:test';
import assert from 'node:assert/strict';
import { canControlCard, getCardController, observeCardController, requestCardControl, selectCardController } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { createCardFrameStream } from './cardFrameStream.js';
import { createLeanLightsSession } from './lightsDirectorSession.js';
import { editorLeads } from './editorControl.js';

test('a different profile taking the named stream prevents an idle editor remount from taking it back', async t => {
  const values = new Map();
  const old = globalThis.window;
  globalThis.window = { localStorage: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } };
  t.mock.method(globalThis, 'fetch', () => assert.fail('only the in-memory authority may be used'));
  t.after(() => {
    resetCardWriteLeaseRegistryForTests();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  const cardId = 'lw-010203040516', bootId = 'boot-1', host = 'bench.local';
  const readiness = { cardId, bootId, projectId: 'mandala', projectRevision: 1,
    capabilities: { physicalFrameOrder: { version: 1 }, studioStreamPriority: 1 } };
  const link = { host, card: { id: cardId }, transport: 'direct', state: 'connected-direct', validatedBootId: bootId, readiness };
  selectCardController(link);
  assert.ok((await requestCardControl(link, { editor: true, screen: 'Patterns' })).ok);
  const mayStart = () => editorLeads(getCardController(cardId)) && canControlCard(link);
  const posts = [];
  let competing = false, pump;
  const authority = {
    transport: 'direct-lna', host, cardId, bootId, ownerSessionId: 'session', operationGeneration: 1,
    exactWritesRequired: true, ownerCapability: 'test', request: async (path, options) => {
      if (options.method === 'POST') posts.push(path);
      if (path === '/api/status') return { ...readiness, streamWindow: competing ? 'stage-pc' : '' };
      if (path === '/api/stream/lease') return { ok: true, leaseId: 'first', nextSequence: 1, expiresInMs: 6000 };
      if (path === '/api/stream/frame' && competing) throw Object.assign(new Error('lease changed'), { reason: 'http', status: 409 });
      return { ok: true, expiresInMs: 6000 };
    },
  };
  const session = createLeanLightsSession({
    host, authority, validateCurrent: mayStart, canRelease: mayStart,
    createStream: options => createCardFrameStream({ ...options, ownershipCoordinator: null,
      setIntervalImpl: fn => { pump = fn; return 1; }, clearIntervalImpl: () => {} }),
  });
  await session.start(['ff0000']);
  await pump();
  assert.ok(session.status().delivered);
  competing = true;
  session.push(['00ff00']);
  await pump();
  await session.stop();
  assert.equal(session.status().otherWindow, true);
  selectCardController(link);
  observeCardController(link);
  assert.equal(mayStart(), false, 'Layout must not reuse the Patterns grant');
  assert.equal(getCardController(cardId).state, 'view');
  assert.match(getCardController(cardId).message, /another Studio window.*take control/i);
  assert.equal((await requestCardControl(link, { editor: true })).ok, false);
  assert.deepEqual(posts, ['/api/stream/lease', '/api/stream/frame', '/api/stream/frame']);
  assert.ok((await requestCardControl(link, { take: true, screen: 'Layout' })).ok);
  assert.equal(mayStart(), true);
});
