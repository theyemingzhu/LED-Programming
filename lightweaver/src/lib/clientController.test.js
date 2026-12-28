import assert from 'node:assert/strict';
import test from 'node:test';
import { connectClient } from '../client/clientTransport.js';
import { createPlaySender } from '../client/clientPlay.js';
import { CARD_TRANSPORTS, createTransportAuthority } from './cardTransport.js';

const host = '192.168.1.51';
async function player(id, held = false, dayReply = {}) {
  const status = { app: 'Lightweaver', cardId: id, bootId: 'boot-1', playbackReady: true,
    projectId: 'mandala', projectHead: 'a'.repeat(64), capabilities: { controllerLease: 1, dayLight: 1 },
    day: { on: true, known: false }, controller: { active: held, generation: 2, busy: false, expiresInMs: held ? 15000 : 0 } };
  const sent = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(init.body);
    if (path === '/api/status') return Response.json(status);
    sent.push({ path, body, headers: new Headers(init.headers) });
    if (path === '/api/day') return Response.json({ ok: true, cardId: id,
      report: { on: true, known: true, epoch: body.time.epoch, offset: body.time.offsets[0][1] }, ...dayReply });
    if (path === '/api/controller') status.controller = {
      ...status.controller, active: true, generation: status.controller.generation + 1, expiresInMs: 15000,
    };
    return Response.json({ ok: true, cardId: id, bootId: status.bootId, controller: status.controller, capability: 'session' });
  };
  const authority = createTransportAuthority({ host, status: { ...status }, card: { id }, transport: CARD_TRANSPORTS.DIRECT, fetchImpl });
  const session = await connectClient(host, { expectedCardId: id, authority });
  return { session, status, sent };
}

test('opening the phone player and passive clock sync do not claim; the first chosen look does', async () => {
  const { session, status, sent } = await player('lw-012345678901');
  await session.keepTime(status);
  assert.deepEqual(sent, []);
  await session.write('/api/control', { patternId: 'fire' });
  assert.deepEqual(sent.map(x => x.path), ['/api/controller', '/api/control']);
  assert.equal(sent[0].body.action, 'claim');
  assert.equal(sent[0].body.screen, 'Player');
  assert.equal(sent[1].headers.get('X-Lightweaver-Controller-Generation'), '3');
});

test('a deliberate time repair uses one free grant and only the time, then an owned visit may restore a lost clock', async () => {
  const { session, status, sent } = await player('lw-012345678911');
  const answer = await session.keepTime(status, { deliberate: true });
  assert.deepEqual(sent.map(x => x.path), ['/api/controller', '/api/day']);
  assert.equal(sent[0].body.action, 'claim');
  assert.equal(sent[0].body.screen, 'Day');
  assert.deepEqual(Object.keys(sent[1].body).sort(), ['expectedCardId', 'time']);
  assert.equal(sent[1].body.expectedCardId, status.cardId);
  assert.equal(sent[1].headers.get('X-Lightweaver-Controller-Generation'), '3');
  assert.equal(answer.known, true);
  assert.equal((await session.keepTime(status)).known, true);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].path, '/api/day');
});

test('a time repair cannot take another controller, change a busy card or revive an old selection', async () => {
  const held = await player('lw-012345678912', true);
  await assert.rejects(held.session.keepTime(held.status, { deliberate: true }), /control/i);
  assert.deepEqual(held.sent, []);
  const { session, status, sent } = await player('lw-012345678913');
  status.controller.busy = true;
  await assert.rejects(session.keepTime(status, { deliberate: true }), /finish|busy/i);
  status.controller.busy = false;
  await assert.rejects(session.keepTime({ ...status, bootId: 'old' }, { deliberate: true }));
  await assert.rejects(session.keepTime({ ...status, projectHead: 'stale' }, { deliberate: true }));
  await assert.rejects(session.keepTime(status, { deliberate: true, signal: AbortSignal.abort() }));
  const original = { ...status };
  status.day = { on: true, known: true, epoch: Math.floor(Date.now() / 1000), offset: -new Date().getTimezoneOffset() };
  assert.deepEqual(await session.keepTime(original, { deliberate: true }), JSON.parse(JSON.stringify(status.day)));
  status.day = { on: false, known: false };
  assert.deepEqual(await session.keepTime(original, { deliberate: true }), status.day);
  assert.deepEqual(sent, []);
});

test('a lost time reply cannot confirm another card or trigger a second send', async () => {
  const { session, status, sent } = await player('lw-012345678914', false, { cardId: 'wrong' });
  await assert.rejects(session.keepTime(status, { deliberate: true }), /confirm/);
  assert.equal(sent.filter(request => request.path === '/api/day').length, 1);
});

test('the phone cannot take a held card or claim after a different project appears', async () => {
  const held = await player('lw-012345678902', true);
  await assert.rejects(held.session.write('/api/control', { patternId: 'fire' }), { reason: 'controller-held' });
  assert.deepEqual(held.sent, []);
  const changed = await player('lw-012345678903');
  changed.status.projectHead = 'b'.repeat(64);
  await assert.rejects(changed.session.write('/api/control', { patternId: 'fire' }), /project changed/i);
  assert.deepEqual(changed.sent, []);
});

test('the phone Play gesture claims only on the first permission, never during a refresh', async () => {
  const calls = [];
  const sender = createPlaySender({ host, authority: {
    async issueOwnerCapability(options) { calls.push(options.controllerIntent); },
  }, createTransport: async () => ({ sendFrame: async () => ({ ok: true }) }) });
  await sender.send(['ffffff']);
  await sender.send(['000000']);
  assert.deepEqual(calls, ['Play', undefined]);
});
