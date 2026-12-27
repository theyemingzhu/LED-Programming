import assert from 'node:assert/strict';
import test from 'node:test';
import { connectClient } from '../client/clientTransport.js';
import { createPlaySender } from '../client/clientPlay.js';
import { CARD_TRANSPORTS, createTransportAuthority } from './cardTransport.js';

const host = '192.168.1.51';
async function player(id, held = false) {
  const status = { app: 'Lightweaver', cardId: id, bootId: 'boot-1', playbackReady: true,
    projectId: 'mandala', projectHead: 'a'.repeat(64), capabilities: { controllerLease: 1, dayLight: 1 },
    day: { on: true, known: false }, controller: { active: held, generation: 2, busy: false, expiresInMs: held ? 15000 : 0 } };
  const sent = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(init.body);
    if (path === '/api/status') return Response.json(status);
    sent.push({ path, body, headers: new Headers(init.headers) });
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
