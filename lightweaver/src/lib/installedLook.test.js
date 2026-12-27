import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmsInstalledLook, editorPaused, resumeEditor, withInstalledLook } from './installedLook.js';

const piece = { cardId: 'c1', bootId: 'first', projectId: 'tree', host: 'tree.local', exact: true };
const link = { state: 'connected-direct', host: piece.host, card: { id: piece.cardId }, validatedBootId: piece.bootId, readiness: piece };
const options = {
  getLink: () => link,
  director: { releaseEditorForLook: () => null },
  readStatus: () => { throw new Error('a plain control should not probe'); },
};
const paused = () => editorPaused('c1', 'tree');
const edit = () => resumeEditor('c1', 'tree');
test.afterEach(edit);

test('refresh settles a lost reply only for the intended look on the same project and boot', () => {
  const status = { ...piece, currentPatternId: 'fire', currentLookId: 'fire' };
  assert.ok(confirmsInstalledLook(piece, 'fire', status));
  for (const change of [
    { bootId: 'new' }, { cardId: 'other' }, { projectId: 'other' }, { currentPatternId: 'aurora' },
    { streaming: true }, { blackout: true }, { currentLookId: 'aurora' }, { lwOutput: { sourceClass: 'external' } },
  ]) assert.equal(confirmsInstalledLook(piece, 'fire', { ...status, ...change }), false);
});

test('only a paired older direct card with fresh matching identity can take over its own preview', async t => {
  const previous = globalThis.window;
  const paired = { version: 1, id: piece.cardId };
  globalThis.window = { localStorage: {
    getItem: key => key === 'lw_card_identity_v1' ? JSON.stringify(paired) : null,
  } };
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  const older = { ...piece, exact: false };
  const current = { ...link, expectedCard: { id: piece.cardId }, readiness: older, transport: 'direct' };
  const legacy = {
    getLink: () => current,
    director: { releaseEditorForLook: target => {
      if (!target.projectId) throw new Error('not the editor');
      return Promise.resolve(() => true);
    } },
    readStatus: async () => older,
  };
  let writes = 0;
  const send = () => withInstalledLook(older, () => ++writes, legacy);
  await send();
  assert.ok(paused());
  edit();
  paired.exactWritesRequired = true;
  await assert.rejects(send());
  paired.exactWritesRequired = false;
  paired.id = 'other';
  await assert.rejects(send());
  paired.id = piece.cardId;
  legacy.readStatus = async () => ({ ...older, bootId: 'newer' });
  await assert.rejects(send());
  assert.equal(writes, 1);
  assert.equal(paused(), false);
});

test('an unconfirmed pattern command cannot let a quiet save overtake a requested refresh', async () => {
  await assert.rejects(withInstalledLook(piece, () => {
    throw Object.assign(new Error('Result not confirmed'), { reason: 'installed-look-uncertain' });
  }, options));
  assert.ok(paused());
});

test('an installed look holds the unchanged draft and quiet save only for its card and project until an edit', async () => {
  const result = await withInstalledLook(piece, () => {
    assert.ok(paused());
    assert.ok(!editorPaused('c2', 'tree'));
    assert.ok(!editorPaused('c1', 'other'));
    return 'accepted';
  }, options);
  assert.equal(result, 'accepted');
  assert.ok(paused());
  resumeEditor('c2', 'tree');
  await assert.rejects(withInstalledLook(piece, () => { throw new Error('refused'); }, options), /refused/);
  assert.ok(paused());
  edit();
  assert.equal(paused(), false);
});

test('a failed command does not leave a new pause, a late reply never re-pauses a newer edit', async () => {
  await assert.rejects(withInstalledLook(piece, () => { throw new Error('refused'); }, options), /refused/);
  assert.equal(paused(), false);
  let finish;
  const reply = new Promise(resolve => { finish = resolve; });
  const command = withInstalledLook(piece, () => reply, options);
  assert.ok(paused());
  edit();
  finish('accepted');
  await command;
  assert.equal(paused(), false);
});

test('a stopped editor requires a fresh match of the same card, boot and project before a write', async () => {
  const director = { releaseEditorForLook: () => Promise.resolve(() => true) };
  let writes = 0;
  for (const change of [{ cardId: 'c2' }, { bootId: 'restarted' }, { projectId: 'other' }, { bootId: '' }]) {
    await assert.rejects(withInstalledLook(piece, () => ++writes, {
      ...options, director, readStatus: async () => ({ ...piece, ...change }),
    }), /changed/i);
    assert.equal(paused(), false);
  }
  assert.equal(writes, 0);
  await withInstalledLook(piece, () => ++writes, { ...options, director, readStatus: async () => piece });
  assert.equal(writes, 1);
});

test('a changed selection, claim or edit while the preview is stopping cancels the old write', async () => {
  let writes = 0;
  for (const change of ['edit', 'claim', 'selection']) {
    let current = link;
    await assert.rejects(withInstalledLook(piece, () => ++writes, {
      getLink: () => current,
      director: { releaseEditorForLook: () => Promise.resolve(() => change !== 'claim') },
      readStatus: async () => {
        if (change === 'edit') edit();
        if (change === 'selection') current = { ...link, operationGeneration: 2 };
        return piece;
      },
    }), /changed/i);
    assert.equal(paused(), false);
  }
  assert.equal(writes, 0);
});
