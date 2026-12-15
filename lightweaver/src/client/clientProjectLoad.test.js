import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCanLoadProject, NEEDS_CARD_UPDATE_SENTENCE } from './clientProjectGate.js';
import { ClientLoadError, loadFailure, loadVersionOntoCard, prepareClientLoad } from './clientProjectLoad.js';

test('only a card that says it takes a project is ever written to', () => {
  assert.equal(cardCanLoadProject({ capabilities: { clientProjectLoad: 1 } }), true);
  assert.equal(cardCanLoadProject({ capabilities: { clientProjectLoad: { version: 2 } } }), true);
  assert.equal(cardCanLoadProject({ capabilities: { clientProjectLoad: 0 } }), false);
  assert.equal(cardCanLoadProject({ capabilities: { clientPlaylist: { version: 1 } } }), false);
  assert.equal(cardCanLoadProject({}), false);
  assert.equal(cardCanLoadProject(null), false);
});

test('without the ability nothing is prepared and nothing is sent', async () => {
  let sent = 0;
  const session = {
    status: { cardId: 'lw-0123456789ab', capabilities: {} },
    request: async () => { sent += 1; return {}; },
    writeConfig: async () => { sent += 1; },
  };
  await assert.rejects(
    loadVersionOntoCard({ session, project: { id: 'p' }, revision: 2 }),
    error => error instanceof ClientLoadError && error.code === 'needs-card-update' && error.message === NEEDS_CARD_UPDATE_SENTENCE,
  );
  assert.equal(sent, 0);
  await assert.rejects(
    prepareClientLoad({ project: { id: 'p' }, revision: 2, status: { cardId: 'lw-0123456789ab', capabilities: {} }, current: {} }),
    error => error.code === 'needs-card-update',
  );
});

test('a different card answering is refused before anything is prepared', async () => {
  await assert.rejects(
    prepareClientLoad({
      project: { id: 'p' }, revision: 2,
      status: { cardId: 'lw-0123456789ab', capabilities: { clientProjectLoad: 1 } },
      current: { cardId: 'lw-ffffffffffff' },
    }),
    error => error.code === 'wrong-card',
  );
});

test('an unreadable project is refused', async () => {
  await assert.rejects(
    prepareClientLoad({ project: null, revision: 2, status: { cardId: 'lw-0123456789ab', capabilities: { clientProjectLoad: 1 } }, current: {} }),
    error => error.code === 'invalid-project',
  );
});

test('failures become plain sentences with no banned words and no dashes', () => {
  const causes = [
    { reason: 'restart-timeout' }, { reason: 'save-not-applied' }, { reason: 'other' },
    new Error('nvs write failed'), new Error('client operation unavailable'), new Error('boom'),
  ];
  for (const cause of causes) {
    const error = loadFailure(cause);
    assert.ok(error instanceof ClientLoadError);
    assert.ok(error.message.length > 10);
    assert.doesNotMatch(error.message, /[–—]/);
    assert.doesNotMatch(error.message, /\b(token|keeper|grant|publish|poll|sync|scene|pair|install)\b/i);
  }
  assert.equal(loadFailure(new Error('client operation unavailable')).code, 'needs-card-update');
  const own = new ClientLoadError('x', 'Mine.');
  assert.equal(loadFailure(own), own);
});
