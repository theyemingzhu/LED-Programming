import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { confirmsInstalledLook, editorPaused, guardSwitchedEditor, resumeEditor, resumeSharedPreview, supersedeOtherEdits, withInstalledLook } from './installedLook.js';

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

test('opening a library version parks only the replaced picture, even when its playback matches', () => {
  const control = { state: 'owned', reason: 'take', generation: 5 };
  const readiness = { ...piece, projectRevision: 18, projectFingerprint: 'a'.repeat(64) };
  const installation = { cardId: piece.cardId, projectRevision: 18, projectFingerprint: readiness.projectFingerprint, verified: true };
  let document = { generation: 1, editedRevision: 0 };
  const guard = () => guardSwitchedEditor({ readiness }, () => document, () => control);
  const applied = guard();
  assert.equal(paused(), false, 'the current picture keeps playing during the read');
  applied({ untilEdit: true });
  assert.equal(paused(), false, 'no replacement on a refused open');
  document = { ...document, generation: 2, installedRevision: 0, installation };
  applied({ untilEdit: true });
  assert.ok(paused(), 'an installed match does not grant a preview for Open library version');
  assert.equal(editorPaused('c1', 'other'), false);
  assert.equal(editorPaused('c2', 'tree'), false);
  assert.equal(control.reason, 'take');
  edit();
  assert.equal(paused(), false, 'a deliberate edit resumes the same grant');

  const switched = guard();
  document = { generation: 3, editedRevision: 0 };
  switched();
  assert.ok(paused());
  const next = guard();
  document = { ...document, generation: 4 };
  next({ untilEdit: true });
  document = { ...document, installedRevision: 0, installation };
  assert.ok(paused(), 'a prior switch receipt cannot release the explicit library hold');
  control.generation++;
  assert.equal(paused(), false, 'a later grant is independent');
});

test('a delayed exact receipt releases a replacement once, never a missing or stale receipt', () => {
  const control = { state: 'owned', reason: 'tap', generation: 5 };
  const readiness = { ...piece, projectId: undefined, piece: { id: 'tree' }, projectRevision: 18, projectFingerprint: 'a'.repeat(64) };
  let document = { generation: 1, editedRevision: 0 };
  const check = guardSwitchedEditor({ readiness }, () => document, () => control);
  document = { generation: 2, editedRevision: 0 };
  check();
  assert.ok(paused());
  document = { generation: 3, editedRevision: 0 };
  assert.ok(paused(), 'another replacement grants no authority');
  const receipt = { cardId: piece.cardId, projectRevision: 18, projectFingerprint: readiness.projectFingerprint, verified: true };
  for (const change of [{ verified: false }, { cardId: 'c2' }, { projectRevision: 17 }, { projectFingerprint: 'b'.repeat(64) }]) {
    document = { ...document, installedRevision: 0, installation: { ...receipt, ...change } };
    assert.ok(paused());
  }
  document = { ...document, installation: receipt, installedRevision: 1 };
  assert.ok(paused(), 'a receipt from another edit cannot confirm this document');
  document = { ...document, installedRevision: 0 };
  assert.equal(paused(), false);
  document = { ...document, editedRevision: 1 };
  assert.equal(paused(), false, 'an ordinary edit cannot resurrect the old pause');
});

test('switch checks never claim a card, park a shared document or transfer a pause to another grant', () => {
  const owned = { state: 'owned', reason: 'take', generation: 8 };
  let control = owned;
  let document = { generation: 0 };
  const guard = () => guardSwitchedEditor(link, () => document, () => control);
  guardSwitchedEditor(null, () => document, () => assert.fail('no target'))();
  guard()();
  assert.equal(paused(), false, 'the same open document was kept');
  for (const after of [{ state: 'free' }, { state: 'view' }, { state: 'other' }, { reason: 'group' },
    { reason: 'test' }, { reason: 'save' }, { generation: 9 }]) {
    control = owned;
    const check = guard();
    document = { generation: document.generation + 1 };
    control = { ...owned, ...after };
    check();
    assert.equal(paused(), false);
  }
  control = owned;
  const check = guard();
  document = { generation: document.generation + 1 };
  check();
  assert.ok(paused());
  control = { ...owned, generation: 9 };
  assert.equal(paused(), false);
});

test('Wiring holds passive markers on a paused draft and preserves deliberate tests', () => {
  const source = readFileSync(new URL('../components/layout/layers/WiringPanel.jsx', import.meta.url), 'utf8');
  const held = new Function('guide', 'pinTest', 'testLights', 'powerHold', 'useEditorPaused', 'cardId', 'projectId',
    source.slice(source.indexOf('const testing = Boolean(guide'), source.indexOf('const live = useLiveFrameStream(')) + 'return held;');
  const hold = (guide, pin, lights, power = '') => held(guide, pin, lights, power, editorPaused, 'c1', 'tree');
  let document = { generation: 1 };
  const check = guardSwitchedEditor(link, () => document, () => ({ state: 'owned', reason: 'take', generation: 8 }));
  assert.equal(hold(), '');
  document = { generation: 2 };
  check();
  assert.equal(hold(), 'paused');
  assert.equal(hold(null, null, false, 'lights-off'), 'lights-off');
  assert.equal(hold({}, null, false), '');
  assert.equal(hold(null, {}, false), '');
  assert.equal(hold(null, null, true), '');
  assert.equal(hold(), 'paused');
});

test('a second card edit parks a still-owned preview after its save marker was cleared', () => {
  const first = { cardId: 'c1', projectId: 'tree', documentGeneration: 4, generation: 7 };
  const previews = new Map([['c1', first]]);
  const other = { ...first, cardId: 'c2' };
  const control = { state: 'owned', generation: 7, reason: 'tap' };
  const edits = [];
  supersedeOtherEdits(edits, other, () => control, previews);
  assert.ok(paused(), 'the completed save must not authorize the other card’s picture');
  assert.deepEqual(edits, [], 'a preview alone never creates a pending save');
  assert.equal(resumeSharedPreview('c1', 'tree', 7), true);
  assert.equal(paused(), false);
  supersedeOtherEdits(edits, other, () => control, previews);
  assert.ok(paused(), 'a repeat on the same grant is still separate from saving');
  assert.deepEqual(edits, []);
});

test('a preview record never parks a different project, replacement, new grant or one-off test', () => {
  const first = { cardId: 'c1', projectId: 'tree', documentGeneration: 4, generation: 7 };
  const other = { ...first, cardId: 'c2' };
  const owned = { state: 'owned', generation: 7, reason: 'tap' };
  for (const [change, control] of [
    [{ ...other, projectId: 'another' }, owned], [first, owned],
    [{ ...other, documentGeneration: 5 }, owned], [other, { ...owned, generation: 8 }],
    [other, { ...owned, reason: 'test' }], [other, { ...owned, reason: 'group' }],
    [other, { ...owned, state: 'other' }],
  ]) {
    const previews = new Map([['c1', first]]);
    supersedeOtherEdits([], change, () => control, previews);
    assert.equal(paused(), false);
    if (change.documentGeneration !== 4 || control !== owned) assert.equal(previews.size, 0);
  }
});

test('a shared composition edit retires only the other card’s permission for this open document', () => {
  const other = { cardId: 'c2', projectId: 'tree', documentGeneration: 4 };
  const previous = { ...other, cardId: 'c1', generation: 7, token: 'unsaved' };
  const unrelated = [{ ...previous, projectId: 'mandala' }, { ...previous, documentGeneration: 3 }, { ...other }];
  let control = { state: 'owned', generation: 7, reason: 'tap' };
  supersedeOtherEdits([previous, ...unrelated], other, () => control);
  assert.equal(previous.superseded, true);
  assert.equal(previous.token, 'unsaved');
  assert.ok(unrelated.every(item => !item.superseded));
  assert.ok(paused());
  assert.equal(editorPaused('c2', 'tree'), false);
  assert.equal(editorPaused('c1', 'mandala'), false);
  assert.equal(resumeSharedPreview('c1', 'tree', 6), false);
  assert.ok(paused());
  assert.equal(resumeSharedPreview('c1', 'tree', 7), true);
  assert.equal(paused(), false);
  assert.equal(previous.superseded, true, 'an audition alone cannot authorize storing');
  supersedeOtherEdits([previous], other, () => control);
  control = { ...control, generation: 8 };
  assert.equal(paused(), false, 'a later deliberate grant does not inherit the pause');
});

test('a shared composition does not replace a deliberate installed-look pause', async () => {
  await withInstalledLook(piece, () => true, options);
  let document = { generation: 1 };
  const check = guardSwitchedEditor(link, () => document, () => ({ state: 'owned', reason: 'tap', generation: 7 }));
  document = { generation: 2 };
  check();
  supersedeOtherEdits([{ cardId: 'c1', projectId: 'tree', documentGeneration: 4, generation: 7 }],
    { cardId: 'c2', projectId: 'tree', documentGeneration: 4 }, () => ({ state: 'owned', generation: 7, reason: 'tap' }));
  assert.equal(resumeSharedPreview('c1', 'tree', 7), false);
  assert.ok(paused());
});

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

test('a fresh stream after releasing the editor blocks the look and keeps that editor paused', async () => {
  for (const source of [
    { streaming: true, frameSource: 'artnet' },
    { streaming: true, frameSource: 'wled-realtime' },
    { streaming: true, frameSource: 'studio', studioStream: true, streamWindow: 'other' },
    { studioStream: true },
  ]) {
    const calls = [];
    await assert.rejects(withInstalledLook(piece, () => calls.push('write'), {
      ...options,
      director: { releaseEditorForLook: async () => { calls.push('release'); return () => true; } },
      readStatus: async () => { calls.push('status'); return { ...piece, ...source }; },
    }), { reason: 'stream-active', requestSent: false });
    assert.deepEqual(calls, ['release', 'status']);
    assert.ok(paused());
    edit();
  }
});

test('the release check requires a clear streaming report only where the card supports it', async () => {
  let writes = 0;
  const run = (target, readiness, status) => withInstalledLook(target, () => ++writes, {
    getLink: () => ({ ...link, readiness: { ...piece, ...readiness } }),
    director: { releaseEditorForLook: async () => () => true },
    readStatus: async () => ({ ...piece, ...status }),
  });
  for (const [target, readiness, status] of [
    [{ ...piece, reportsStreaming: true }, {}, {}],
    [piece, { buildNumber: 3500 }, {}],
    [piece, {}, { capabilities: { studioStreamPriority: 1 } }],
  ]) {
    await assert.rejects(run(target, readiness, status), { reason: 'preview-stop', requestSent: false });
    assert.ok(paused());
    edit();
  }
  assert.equal(writes, 0);
  await run(piece, { buildNumber: 3500 }, { streaming: false, studioStream: false, frameSource: 'internal' });
  edit();
  await run(piece, {}, {});
  assert.equal(writes, 2);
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
