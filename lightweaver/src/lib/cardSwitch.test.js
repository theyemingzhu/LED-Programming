import assert from 'node:assert/strict';
import test from 'node:test';
import { beginCardSwitch, cardSwitchPending, currentCardSwitch } from './cardSwitch.js';
import { captureCardMutation, createTransportAuthority, fetchCardMutation } from './cardTransport.js';

test('the switch stays closed to save prompts until the replacement actually renders', () => {
  const before = { generation: 8, editedRevision: 3 };
  const next = { generation: 9, editedRevision: 0 };
  const finish = beginCardSwitch('sky', 'Opening Tree on Sky…');
  assert.equal(cardSwitchPending(before, before), true);
  finish();
  assert.equal(cardSwitchPending(), false);
  assert.equal(cardSwitchPending(before, next), true);
  assert.equal(cardSwitchPending(next, next), false);
  // An ordinary edit does not replace the open project.
  assert.equal(cardSwitchPending(next, { ...next, editedRevision: 1 }), false);
});

test('only the active switch may hand the controls back', () => {
  const finish = beginCardSwitch('spirit', 'Opening Mandala on Spirit…');
  assert.equal(beginCardSwitch('sky', 'Opening Tree on Sky…'), null);
  assert.equal(currentCardSwitch().cardId, 'spirit');
  finish();
  const second = beginCardSwitch('sky', 'Opening Tree on Sky…');
  finish();
  assert.equal(currentCardSwitch().cardId, 'sky');
  second();
  assert.equal(cardSwitchPending(), false);
});

test('during project loading the target allows reads but no control, save or stale deferred write', async () => {
  const host = '192.168.18.71';
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init.method || 'GET']);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const authority = createTransportAuthority({
    transport: 'direct', host, card: { id: 'spirit' }, status: { bootId: 'boot' }, fetchImpl,
  });
  const finish = beginCardSwitch('spirit', 'Opening Mandala on Spirit…');
  const post = { method: 'POST', body: { patternId: 'plasma' } };
  let delayed;
  try {
    await authority.request('/api/patterns');
    for (const path of ['/api/control', '/api/config', '/api/projects/commit']) {
      await assert.rejects(authority.request(path, post), { reason: 'card-switching', requestSent: false });
    }
    delayed = captureCardMutation(host, 'spirit');
    assert.throws(() => fetchCardMutation('http://' + host + '/api/control', post, fetchImpl, delayed), { reason: 'card-switching' });
  } finally {
    finish();
  }
  assert.throws(() => fetchCardMutation('http://' + host + '/api/control', post, fetchImpl, delayed), { reason: 'card-switching' });
  await authority.request('/api/control', post);
  assert.deepEqual(calls.map(([, method]) => method), ['GET', 'POST']);
});
