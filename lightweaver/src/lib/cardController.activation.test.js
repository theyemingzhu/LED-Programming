import assert from 'node:assert/strict';
import test from 'node:test';
import { canControlCard, getCardController, observeCardController, requestCardControl, selectCardController } from './cardController.js';
import { getSharedCardLink } from './cardLink.js';
import { fetchCardMutation } from './cardTransport.js';

test('a wiring activation near the heartbeat retires only its own verified boot', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  const id = 'lw-123456789abc';
  const host = 'lightweaver.local';
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const pairing = JSON.stringify({ version: 1, id, address: host, exactWritesRequired: true });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: key => key === 'lw_card_identity_v1' ? pairing : null } });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  });
  const free = { active: false, busy: false, generation: 0 };
  const owned = { active: true, busy: false, generation: 1, expiresInMs: 15000 };
  const makeLink = (bootId, controller = free) => ({ host, state: 'connected-direct', transport: 'direct',
    card: { id }, validatedBootId: bootId, operationGeneration: 1,
    readiness: { cardId: id, bootId, controller, projectId: 'tree', projectHead: 'a'.repeat(64),
      capabilities: { controllerLease: 1, exactWrites: { version: 1 } } } });
  let live;
  t.mock.method(getSharedCardLink(), 'getState', () => live);
  for (const outcome of ['testing', 'refused', 'lost', 'other activation', 'new boot first']) {
    await t.test(outcome, async () => {
      const before = live = makeLink(outcome);
      const activationId = 'test-id';
      const calls = [];
      let reply;
      const fetchImpl = async (url, init) => {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        if (path === '/api/controller') {
          calls.push(body.action);
          return Response.json({ ok: true, cardId: id, bootId: body.bootId, controller: owned });
        }
        assert.equal(path, '/api/exact/v1/wiring/activate');
        assert.equal(new Headers(init.headers).get('X-Lightweaver-Boot-Id'), outcome);
        calls.push('activate');
        return new Promise(resolve => { reply = resolve; });
      };
      selectCardController(before);
      await requestCardControl(before, { save: true, fetchImpl });
      const original = getCardController(id).generation;
      await tick(4900);
      const sending = fetchCardMutation('http://' + host + '/api/wiring/activate',
        { method: 'POST', body: JSON.stringify({ activationId }) }, fetchImpl);
      await tick(0);
      await tick(200);
      assert.deepEqual(calls, ['claim', 'activate'], 'no heartbeat while activation is in flight');
      if (outcome === 'new boot first') {
        live = makeLink(outcome + '-new');
        selectCardController(live);
        await requestCardControl(live, { save: true, fetchImpl });
      }
      if (outcome === 'lost') reply(Promise.reject(new Error('reply lost')));
      else if (outcome === 'refused') reply(Response.json({ ok: false, state: 'staged' }, { status: 400 }));
      else reply(Response.json({ ok: true, state: 'testing', rebooting: true,
        activationId: outcome === 'other activation' ? 'unexpected' : activationId }));
      if (outcome === 'lost') await assert.rejects(sending, /reply lost/);
      else assert.equal((await (await sending).json()).ok, outcome !== 'refused');
      await tick(5050);
      if (outcome === 'new boot first') {
        assert.equal(canControlCard(live), true);
        assert.deepEqual(calls, ['claim', 'activate', 'claim', 'renew']);
      } else if (outcome === 'testing') {
        observeCardController(makeLink(outcome, owned));
        assert.equal(canControlCard(before), false);
        assert.deepEqual(calls, ['claim', 'activate']);
        selectCardController(makeLink(outcome + '-new', { ...free, busy: true }));
        assert.equal(getCardController(id).state, 'busy');
      } else {
        if (outcome !== 'refused') {
          assert.deepEqual(calls, ['claim', 'activate']);
          observeCardController(makeLink(outcome));
          await tick(1);
          assert.deepEqual(calls, ['claim', 'activate'], 'a stale unclaimed report cannot restart the old heartbeat');
          observeCardController(makeLink(outcome, owned));
          await tick(1000);
        }
        assert.equal(getCardController(id).generation, original);
        assert.equal(canControlCard(before), true);
        assert.ok(calls.includes('renew'));
      }
    });
  }
  for (const permitted of [true, false]) {
    await t.test('activation waits for an earlier ' + (permitted ? 'renewal' : 'refusal'), async () => {
      const bootId = permitted ? 'allowed' : 'revoked';
      live = makeLink(bootId);
      selectCardController(live);
      let finish;
      const calls = [];
      const fetchImpl = async (url, init) => {
        const { action } = JSON.parse(init.body);
        calls.push(action || 'activate');
        if (action === 'claim') return Response.json({ ok: true, cardId: id, bootId, controller: owned });
        if (action === 'renew') return new Promise(resolve => { finish = resolve; });
        return Response.json({ ok: true, state: 'testing', rebooting: true, activationId: 'second' });
      };
      await requestCardControl(live, { save: true, fetchImpl });
      await tick(5001);
      const sending = fetchCardMutation('http://' + host + '/api/wiring/activate',
        { method: 'POST', body: JSON.stringify({ activationId: 'second' }) }, fetchImpl);
      await tick(1);
      assert.deepEqual(calls, ['claim', 'renew']);
      finish(Response.json({ ok: permitted, cardId: id, bootId,
        controller: permitted ? owned : { ...free, generation: 2 } }, { status: permitted ? 200 : 409 }));
      if (permitted) await sending;
      else await assert.rejects(sending, error => error.requestSent === false);
      await tick(5100);
      assert.deepEqual(calls, permitted ? ['claim', 'renew', 'activate'] : ['claim', 'renew']);
    });
  }
});
