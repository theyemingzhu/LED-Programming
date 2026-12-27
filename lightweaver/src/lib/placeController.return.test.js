import assert from 'node:assert/strict';
import test from 'node:test';
import { canControlCard, controllerLink, getCardController, noteSeenCard } from './cardController.js';
import { pieceFromReads, sendToAll } from './placeSession.js';

test('an accepted All press after reopening renews both original grants before their last idle timer', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  const cards = ['Tree', 'Mandala'].map((name, i) => {
    const cardId = 'lw-57100000000' + i;
    const host = '192.168.1.' + (70 + i);
    const status = { cardId, bootId: 'boot', projectId: name, projectHead: 'a'.repeat(64),
      capabilities: { controllerLease: 1, exactWrites: { version: 1 } },
      controller: { active: false, generation: 0, busy: false, expiresInMs: 0 } };
    const piece = pieceFromReads({ id: name, name, cardId }, host, status,
      { patterns: [{ id: 'fire-' + i, label: 'Fire' }] });
    return { status, piece, host, calls: [], expires: 0 };
  });
  // The cards accept the renewal before the deadline, but the replies
  // arrive after the old timer would have retired their grants.
  const confirmation = Promise.withResolvers();
  const fetchImpl = async (url, init) => {
    const { host, pathname } = new URL(url);
    const card = cards.find(row => row.host === host);
    const { status, calls } = card;
    const { cardId, bootId, controller } = status;
    if (pathname === '/api/status') {
      return Response.json({ ...status, controller: { ...controller, expiresInMs: Math.max(0, card.expires - Date.now()) } });
    }
    const body = JSON.parse(init.body);
    calls.push(body.action || body.patternId);
    if (pathname === '/api/controller') {
      assert.equal(body.expectedGeneration, controller.generation);
      if (body.action === 'claim') {
        assert.equal(controller.active, false);
        controller.active = true;
        controller.generation++;
        card.owner = body.controllerId;
      } else {
        assert.equal(body.action, 'renew');
        assert.equal(body.controllerId, card.owner);
        assert.ok(Date.now() < card.expires);
      }
      controller.expiresInMs = 15000;
      card.expires = Date.now() + controller.expiresInMs;
      if (body.action === 'renew') await confirmation.promise;
      return Response.json({ ok: true, controller, cardId, bootId });
    }
    assert.equal(pathname, '/api/exact/v1/control');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('X-Lightweaver-Controller'), card.owner);
    assert.equal(headers.get('X-Lightweaver-Controller-Generation'), String(controller.generation));
    return Response.json({ ok: true, cardId, bootId, appliedPatternId: body.patternId });
  };
  const play = async panel => {
    const result = await sendToAll(cards.map(row => row.piece), { kind: 'look', name: 'Fire' },
      { assignment: panel.signal, fetchImpl });
    assert.equal(result.summary.accepted, 2);
  };
  const first = new AbortController();
  await play(first);
  first.abort();
  await tick(5000);
  await tick(5000);
  const second = new AbortController();
  for (const { piece } of cards) noteSeenCard(piece);
  await tick(3200);
  for (const [i, card] of cards.entries()) {
    assert.deepEqual(card.calls, ['claim', 'fire-' + i], 'opening and finding cards is read-only');
  }
  await play(second);
  await tick(2000);
  for (const [i, { status, calls }] of cards.entries()) {
    assert.deepEqual(calls, ['claim', 'fire-' + i, 'fire-' + i, 'renew']);
    assert.equal(canControlCard(controllerLink(status.cardId)), false, 'a reply is needed beyond the original deadline');
  }
  confirmation.resolve();
  await tick(0);
  for (const { status } of cards) {
    assert.equal(getCardController(status.cardId).state, 'owned');
    assert.equal(canControlCard(controllerLink(status.cardId)), true);
  }
  second.abort();
  await tick(5000);
  for (const card of cards) assert.equal(card.calls.length, 4, 'no heartbeat after closing');
});
