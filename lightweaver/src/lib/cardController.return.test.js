import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canControlCard, getCardController, observeCardController, requestCardControl, selectCardController,
} from './cardController.js';
import { createTransportAuthority } from './cardTransport.js';
import { getSharedCardLink } from './cardLink.js';
import { getLightsDirector } from './lightsDirector.js';
import { claimEditor } from './editorControl.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

test('reopening the first saved layout just before its idle expiry permits only the next deliberate edit', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 3696 });
  const at = ms => t.mock.timers.tick(ms - Date.now());
  const values = new Map();
  const win = globalThis.window;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { localStorage: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: async (key, options, grant) => {
      // Chrome delivered the lock 15ms after the original request.
      if (Date.now() === 3696) at(3711);
      return grant({});
    },
  } } });
  t.after(() => {
    resetCardWriteLeaseRegistryForTests();
    if (win === undefined) delete globalThis.window;
    else globalThis.window = win;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    else delete globalThis.navigator;
  });
  const link = (id, host, projectId) => ({ host, card: { id }, readiness: {
    cardId: id, bootId: projectId + '-after-save', projectId, projectHead: 'a'.repeat(64), capabilities: {},
  } });
  const tree = link('lw-40402bad4f7c', '192.168.18.70', 'tree');
  const mandala = link('lw-283e4e8fee68', '192.168.18.22', 'mandala');
  const id = tree.card.id;
  selectCardController(tree);
  assert.ok((await requestCardControl(tree, { screen: 'Wiring', save: true })).ok);
  const original = getCardController(id).generation;
  at(8488);
  selectCardController(null);
  selectCardController(mandala);
  at(8711);
  at(11749);
  assert.ok((await requestCardControl(mandala, { screen: 'Wiring', save: true })).ok);
  at(13711);
  at(16749);
  await new Promise(resolve => setImmediate(resolve));
  at(17771);
  selectCardController(null);
  selectCardController(tree);
  const paths = [];
  const authority = createTransportAuthority({
    transport: 'direct-lna', host: tree.host, status: tree.readiness, card: tree.card, link: { getState: () => tree },
    fetchImpl: async url => {
      paths.push(new URL(url).pathname);
      return Response.json({ ok: true, cardId: id, bootId: tree.readiness.bootId, capability: 'owner' });
    },
  });
  await authority.issueOwnerCapability({ commissioningProof: 'read', layoutRead: true });
  const headers = { 'X-Lightweaver-Capability': authority.ownerCapability };
  await authority.request('/api/projects/list', { headers });
  await authority.request('/api/projects/read?id=tree', { headers });
  at(18698);
  assert.equal(canControlCard(tree), false);
  at(19850);
  observeCardController(tree);
  assert.equal(getCardController(id).state, 'free');
  assert.equal(authority.ownerCapability, '');
  assert.equal(canControlCard(tree), false);
  at(21432);
  assert.ok((await requestCardControl(tree, { screen: 'Layout', editor: true })).ok);
  assert.equal(getCardController(id).reason, 'tap');
  assert.ok(getCardController(id).generation > original);
  assert.equal(getCardController(mandala.card.id).reason, 'save');
  assert.deepEqual(paths, ['/api/owner/capability', '/api/projects/list', '/api/projects/read']);

  // Coming back to an earlier pattern edit has the same deadline. The
  // editor already leads, but the last heartbeat was deliberately skipped.
  const generation = getCardController(id).generation;
  t.mock.method(getSharedCardLink(), 'getState', () => tree);
  t.mock.method(getLightsDirector(), 'getFrontScreen', () => 'layout');
  selectCardController(mandala);
  at(26432);
  at(31432);
  at(35432);
  selectCardController(tree);
  assert.equal(await claimEditor(id, 'tree', 'layout'), generation);
  at(36500);
  assert.equal(canControlCard(tree), true);
  assert.equal(getCardController(id).generation, generation);
});
