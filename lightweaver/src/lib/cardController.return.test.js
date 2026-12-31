import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canControlCard, getCardController, observeCardController, requestCardControl, selectCardController,
} from './cardController.js';
import { createTransportAuthority } from './cardTransport.js';
import { getSharedCardLink } from './cardLink.js';
import { getLightsDirector } from './lightsDirector.js';
import { claimEditor, registerEditorInput } from './editorControl.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

test('reopening the first saved layout just before its idle expiry permits only the next deliberate edit', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 3696 });
  const at = ms => t.mock.timers.tick(ms - Date.now());
  const values = new Map();
  let waitForLock = 0;
  let held = false;
  let requests = 0;
  let interruption;
  const win = globalThis.window;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { localStorage: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: async (key, options, grant) => {
      // Chrome delivered the lock 15ms after the original request.
      if (Date.now() === 3696) at(3711);
      if (waitForLock) {
        assert.equal(options.ifAvailable, true);
        requests++;
        if (held) return grant(null);
        held = true;
        try {
          // Browser lock callbacks run after both the tile handler and the
          // editor's save effect have had a chance to request this grant.
          await Promise.resolve();
          if (interruption === 'rejected') throw new Error('Unavailable');
          t.mock.timers.setTime(Date.now() + waitForLock);
          return await grant(interruption === 'contested' ? null : {});
        } finally { held = false; }
      }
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
  let live = { ...tree, expectedCard: tree.card, validatedBootId: tree.readiness.bootId };
  t.mock.method(getSharedCardLink(), 'getState', () => live);
  let screen = 'layout';
  t.mock.method(getLightsDirector(), 'getFrontScreen', () => screen);
  selectCardController(mandala);
  at(26432);
  at(31432);
  at(35432);
  selectCardController(tree);
  assert.equal(await claimEditor(id, 'tree', 'layout'), generation);
  at(36500);
  assert.equal(canControlCard(tree), true);
  assert.equal(getCardController(id).generation, generation);

  // The DOM input is delivered just before expiry. Its React edit reaches
  // the controller after expiry but before Chrome runs the pending timer.
  selectCardController(mandala);
  at(40432);
  at(45432);
  at(47432);
  selectCardController(tree);
  at(50289);
  assert.equal(canControlCard(tree), true);
  t.mock.timers.setTime(50515);
  assert.equal(canControlCard(tree), false);
  assert.equal(getCardController(id).state, 'owned', 'the idle timer has not fired yet');
  assert.equal(await claimEditor(id, 'tree', 'layout'), null, 'a render alone cannot recover an overdue grant');
  const doc = globalThis.document;
  const handlers = {};
  globalThis.document = { addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener() {} };
  let unregister = registerEditorInput(screen);
  t.after(() => {
    unregister();
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
  });
  const click = () => handlers.click({ isTrusted: true, target: { closest: () => ({ dataset: { roomPane: screen } }) } });
  const verified = live;
  for (const change of [{ activity: 'pending' }, { cardBlank: true }, { validatedBootId: undefined }, { missedPings: 1 }]) {
    live = { ...verified, ...change };
    click();
    assert.equal(await claimEditor(id, 'tree', 'layout'), null, 'the returning card must still be verified');
  }
  live = verified;
  click();
  const next = await claimEditor(id, 'tree', 'layout');
  assert.ok(next > generation, 'the deliberate edit needs a new grant, never the expired one');
  assert.equal(getCardController(id).generation, next);
  assert.equal(getCardController(id).reason, 'tap');
  assert.equal(canControlCard(tree), true);
  t.mock.timers.tick(1);
  assert.equal(getCardController(id).generation, next, 'the old timer cannot revoke the fresh edit');

  // Click before expiry, with the lock delivered just after it. Both the
  // old local grant and its controller generation must be retired.
  const start = Date.now();
  selectCardController(mandala);
  at(start + 5000);
  at(start + 10000);
  at(start + 13000);
  selectCardController(tree);
  at(start + 14900);
  click();
  waitForLock = 125;
  const renewed = await claimEditor(id, 'tree', 'layout');
  assert.equal(renewed, next + 2, 'the same press acquired one fresh grant');
  assert.equal(getCardController(id).generation, renewed);
  assert.equal(canControlCard(tree), true);

  // One Ocean click on a returned piece made three requests before Chrome
  // granted the first lock. Preview and useKeepOnPiece need the same grant.
  unregister();
  screen = 'pattern';
  unregister = registerEditorInput(screen);
  let inputTime = 0;
  t.mock.method(performance, 'now', () => inputTime);
  const cases = ['renew', 'reclaim', 'contested', 'rejected', 'later press', 'superseded', 'hidden',
    'visibility', 'stale', 'boot', 'picker', 'project', 'other card', 'switch back', 'other owner',
    'new generation', 'no locks after expiry'];
  for (const [index, change] of cases.entries()) {
    const target = link('lw-123456789' + String(index).padStart(3, '0'), tree.host, 'tree');
    const cardId = target.card.id;
    waitForLock = 0;
    const savedAt = Date.now();
    selectCardController(target);
    assert.ok((await requestCardControl(target, { screen: 'Wiring', save: true })).ok);
    const before = getCardController(cardId).generation;
    selectCardController(mandala);
    at(savedAt + 5000);
    at(savedAt + 10000);
    at(savedAt + 13000);
    selectCardController(target);
    at(savedAt + 14900);
    live = { ...target, expectedCard: target.card, validatedBootId: target.readiness.bootId };
    assert.equal(getCardController(cardId).reason, 'save');
    interruption = change;
    waitForLock = change === 'reclaim' ? 125 : 25;
    requests = 0;
    click();
    const locks = navigator.locks;
    const request = locks.request;
    if (change === 'no locks after expiry') {
      // Legacy clients can renew without Web Locks before the deadline,
      // but a queued timer must never let them reclaim an expired grant.
      delete locks.request;
      t.mock.timers.setTime(savedAt + 15001);
    }
    const previewRequest = claimEditor(cardId, 'tree', screen);
    if (change === 'later press') click();
    if (change === 'picker') live = { ...live, expectedCard: { id: cardId, pickerSelectionId: 'different' } };
    const followRequest = claimEditor(cardId, 'tree', screen);
    const saveRequest = claimEditor(cardId, 'tree', screen);
    if (change === 'superseded') click();
    if (change === 'hidden') document.hidden = true;
    if (change === 'visibility') handlers.visibilitychange();
    if (change === 'stale') inputTime += 1800;
    if (change === 'boot') live = { ...live, validatedBootId: 'new' };
    if (change === 'project') live = { ...live, readiness: { ...live.readiness, projectId: 'another' } };
    if (change === 'other card') live = mandala;
    if (change === 'switch back') { selectCardController(mandala); selectCardController(target); }
    if (change === 'other owner' || change === 'new generation') {
      const key = 'lw_card_controller_v1:' + cardId;
      const saved = JSON.parse(values.get(key));
      if (change === 'other owner') saved.owner = 'rival';
      else saved.generation++;
      values.set(key, JSON.stringify(saved));
    }
    const [preview, follow, save] = await Promise.all([previewRequest, followRequest, saveRequest]);
    document.hidden = false;
    locks.request = request;
    if (!['renew', 'reclaim'].includes(change)) {
      assert.deepEqual([preview, follow, save], [null, null, null], change);
      assert.notEqual(getCardController(cardId).reason, 'tap', change);
      if (change === 'contested') {
        interruption = null;
        click();
        assert.equal(await claimEditor(cardId, 'tree', screen), before, 'the next press tries again');
        assert.equal(requests, 2);
      }
      continue;
    }
    assert.equal(preview, before + (change === 'reclaim' ? 2 : 0));
    assert.equal(follow, preview, 'the same edit must keep following');
    assert.equal(save, preview, 'the same edit must arm the quiet save');
    assert.equal(requests, 1);
    assert.equal(getCardController(cardId).reason, 'tap');
    assert.equal(canControlCard(target), true);
  }
});
