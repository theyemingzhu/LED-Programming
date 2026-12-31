import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  looksDroppedBySave, saveWouldLoseLooks, lookLossMessage, mergeCardLooksIntoController,
  noteLooksRemovedByOwner, takeLookRemoval, clearLooksRemovedByOwner,
} from './lookLossGuard.js';
import { deleteSavedLookFromController } from './sectionLookModel.js';
import { reconstructInstalledCardState } from './cardProjectAdoption.js';
import { derivePlaylistLookIds, patternPickerPlaylist } from './cardPlaylist.js';

const CARD_SIX = { patterns: ['fire', 'combo-sparkle', 'combo-x', 'combo-aurora', 'combo-twinkle', 'combo-sections'].map(id => ({ id })) };

function editor() {
  const status = { cardId: 'lw-112233445566', bootId: 'a', projectId: 'tree', projectRevision: 0, projectFingerprint: 'a'.repeat(32) };
  const link = { state: 'connected-direct', transport: 'direct', host: 'fixture.invalid', card: { id: status.cardId },
    operationGeneration: 3, disconnectGeneration: 0, validatedBootId: 'a', readiness: { ...status } };
  const lifecycle = { generation: 1, editedRevision: 0, installation: { ...status, verified: true } };
  const readLifecycle = () => ({ ...lifecycle, installation: { ...lifecycle.installation } });
  const target = { host: link.host, transport: link.transport, projectId: status.projectId };
  const edit = { projectId: status.projectId, generation: 1, revision: 0, playlist: CARD_SIX.patterns.map(item => ({ ...item })) };
  const remove = (after, removedIds) => {
    noteLooksRemovedByOwner({ before: edit.playlist, after, removedIds, projectId: edit.projectId,
      lifecycle: readLifecycle(), readLifecycle, readLink: () => link });
    edit.playlist = after;
    edit.revision = ++lifecycle.editedRevision;
  };
  const removeLast = () => remove(edit.playlist.slice(0, -1), [edit.playlist.at(-1).id]);
  const take = () => takeLookRemoval(edit, target);
  return { edit, status, target, link, lifecycle, remove, removeLast, take };
}

test('six looks on the card and a save carrying only Fire is stopped, in plain words (L1)', () => {
  const dropped = looksDroppedBySave(CARD_SIX, { config: { looks: [{ id: 'fire' }] } });
  assert.deepEqual(dropped.missing, ['combo-sparkle', 'combo-x', 'combo-aurora', 'combo-twinkle', 'combo-sections']);
  assert.equal(saveWouldLoseLooks(dropped), true);
  assert.equal(lookLossMessage(dropped), 'Not saved: the card holds 6 looks, and this save would send 1. 5 looks would be removed from the card. Nothing was sent.');
});

test('a save keeping every look, or adding looks, is not stopped', () => {
  const all = { config: { looks: CARD_SIX.patterns.map(p => ({ id: p.id })).concat([{ id: 'combo-new' }]) } };
  assert.equal(saveWouldLoseLooks(looksDroppedBySave(CARD_SIX, all)), false);
  assert.equal(saveWouldLoseLooks(looksDroppedBySave({ patterns: [{ id: 'blackout' }] }, { config: { looks: [] } })), false, 'blackout is not a look');
});

test('six to five after the owner deleted one look in this tab saves without a wall', () => {
  const { removeLast, take, status } = editor();
  const five = { config: { looks: CARD_SIX.patterns.slice(0, 5).map(p => ({ id: p.id })) } };
  const dropped = looksDroppedBySave(CARD_SIX, five);
  assert.equal(saveWouldLoseLooks(dropped), true, 'not deleted by the owner: stopped');
  removeLast();
  const removedByOwner = take()(status);
  assert.equal(saveWouldLoseLooks(dropped, { removedByOwner }), false, 'deleted by the owner: saves');
  assert.equal(saveWouldLoseLooks({ missing: ['combo-sparkle'] }, { removedByOwner }), true, 'a different single loss is protected');
  // One deliberate delete does not license losing five.
  const one = looksDroppedBySave(CARD_SIX, { config: { looks: [{ id: 'fire' }] } });
  assert.equal(saveWouldLoseLooks(one, { removedByOwner }), true);
  assert.equal(take(), null, 'the same removal is not reused by a later save');
});

test('two contiguous accepted deletes carry their actual enabled runtime IDs across editor screens', () => {
  const { edit, status, remove, removeLast, take } = editor();
  const playlist = [...edit.playlist, { id: 'alias-one', lookId: 'internal', label: 'Red' },
    { id: 'alias-two', lookId: 'internal', label: 'Red' }, { id: 'unused', enabled: false, lookId: 'internal' }];
  edit.playlist = playlist;
  const next = deleteSavedLookFromController({ playlist }, 'internal');
  remove(next.playlist, ['alias-one', 'alias-two', 'unused']);
  removeLast();
  assert.deepEqual(take()(status), new Set(['alias-one', 'alias-two', 'combo-sections']));
});

test('each deliberate six-to-five deletion from a reconstructed card uses the original runtime ID', () => {
  const patterns = JSON.parse(readFileSync(new URL('./fixtures/real-card-bench-2026-11-23-patterns.json', import.meta.url), 'utf8'));
  const controller = reconstructInstalledCardState({ patterns }).devices.standaloneController;
  const playlist = patternPickerPlaylist(controller.playlist, { savedLooks: controller.looks });
  const combos = playlist.filter(item => item.type === 'combo');
  assert.equal(combos.length, 5);
  for (const item of combos) {
    const { edit, status, remove, take } = editor();
    edit.playlist = controller.playlist;
    const next = deleteSavedLookFromController(controller, item.lookId);
    remove(next.playlist, derivePlaylistLookIds(combos.filter(entry => entry.lookId === item.lookId)));
    const dropped = looksDroppedBySave(patterns, { looks: next.playlist });
    assert.equal(next.playlist.length, 5);
    assert.deepEqual(dropped.missing, [item.id]);
    assert.equal(saveWouldLoseLooks(dropped, { removedByOwner: take()(status) }), false);
  }
});

test('a copied, stale or wrong-project save cannot claim the edit or consume a newer deletion', () => {
  const { edit, status, target, removeLast, take } = editor();
  removeLast();
  for (const wrong of [{ revision: 0 }, { generation: 2 }, { projectId: 'other' }, { playlist: structuredClone(edit.playlist) }]) {
    assert.equal(takeLookRemoval({ ...edit, ...wrong }, target), null);
  }
  assert.deepEqual(take()(status), new Set(['combo-sections']));
});

test('undo, unsuccessful storage, adding a look back and later unrelated edits invalidate the delete', () => {
  const { edit, removeLast, remove, take } = editor();
  const original = edit.playlist;
  removeLast();
  remove(original, []);
  assert.equal(take(), null);
  removeLast();
  clearLooksRemovedByOwner(edit.playlist);
  assert.equal(take(), null);
  removeLast();
  const checking = take();
  clearLooksRemovedByOwner(edit.playlist);
  assert.equal(checking(editor().status), null, 'late cancellation while checking the card');
  const other = editor();
  other.removeLast();
  other.lifecycle.editedRevision++;
  other.removeLast();
  assert.deepEqual(other.take()(other.status), new Set(['combo-twinkle']), 'no chain past another edit');
  const incidental = editor();
  incidental.remove(incidental.edit.playlist.slice(0, -2), ['combo-sections']);
  assert.deepEqual(incidental.take()(incidental.status), new Set(['combo-sections']), 'ignore incidental normalization');
});

test('changes before dispatch to the open editor, card, boot, route or verified install fail closed', () => {
  for (const change of [
    ({ lifecycle }) => lifecycle.generation++, ({ lifecycle }) => lifecycle.editedRevision++,
    ({ lifecycle }) => { lifecycle.installation.verified = false; },
    ({ link }) => { link.card.id = 'lw-223344556677'; }, ({ link }) => { link.state = 'offline'; },
    ({ link }) => { link.host = 'different.invalid'; }, ({ link }) => { link.transport = 'bridge'; },
    ({ link }) => link.operationGeneration++, ({ link }) => link.disconnectGeneration++,
    ({ link }) => { link.validatedBootId = link.readiness.bootId = 'b'; },
    ({ link }) => { link.readiness.projectId = 'changed'; },
    ({ link }) => { link.readiness.projectFingerprint = 'b'.repeat(32); },
    ({ link }) => link.readiness.projectRevision++,
  ]) {
    const state = editor();
    state.removeLast();
    const save = state.take();
    change(state);
    assert.equal(save(state.status), null, String(change));
  }
  for (const change of [{ cardId: 'lw-223344556677' }, { bootId: 'b' }, { projectId: 'other' },
    { piece: { id: 'other' } }, { projectFingerprint: '' }, { projectRevision: 1 }]) {
    const state = editor();
    state.removeLast();
    const save = state.take();
    assert.equal(save({ ...state.status, ...change }), null);
    assert.equal(save(state.status, change), null);
  }
});

test('keeping the card\'s looks adds what the draft lacks and keeps the owner\'s edits', () => {
  const draft = { defaultLook: { patternId: 'fire', speed: 1.08 }, looks: [{ id: 'sparkle', label: 'Mine' }], playlist: [{ id: 'combo-sparkle' }] };
  const card = { looks: [{ id: 'sparkle', label: 'Card' }, { id: 'aurora' }], playlist: [{ id: 'combo-sparkle' }, { id: 'combo-aurora' }] };
  const merged = mergeCardLooksIntoController(draft, card);
  assert.deepEqual(merged.looks.map(l => l.id), ['sparkle', 'aurora']);
  assert.equal(merged.looks[0].label, 'Mine', 'the draft\'s own version wins');
  assert.deepEqual(merged.playlist.map(e => e.id), ['combo-sparkle', 'combo-aurora']);
  assert.equal(merged.defaultLook.speed, 1.08);
});

test('a stock pattern on the card is not owner work: the first playlist may replace it (three-gpio)', () => {
  const card = { patterns: [{ id: 'aurora', mode: 'procedural', runtimePatternId: 'aurora' }] };
  const dropped = looksDroppedBySave(card, { config: { looks: [{ id: 'combo-combo-1' }] } });
  assert.deepEqual(dropped.missing, []);
  assert.equal(saveWouldLoseLooks(dropped), false);
  const made = { patterns: [{ id: 'combo-sparkle', mode: 'combo', runtimePatternId: 'aurora' }, { id: 'fire', mode: 'procedural', runtimePatternId: 'fire' }] };
  assert.deepEqual(looksDroppedBySave(made, { config: { looks: [{ id: 'fire' }] } }).missing, ['combo-sparkle'], 'a combo the owner made is protected');
});

test('the look Studio writes from the layers is not owner work: one pattern over the whole piece saves without it', () => {
  const card = { patterns: [
    { id: 'aurora', mode: 'procedural', runtimePatternId: 'aurora' },
    { id: 'lightweaver-section-layout', mode: 'combo', runtimePatternId: 'aurora' },
  ] };
  assert.deepEqual(looksDroppedBySave(card, { config: { looks: [{ id: 'aurora' }] } }).missing, []);
  const withMine = { patterns: [...card.patterns, { id: 'combo-mine', mode: 'combo', runtimePatternId: 'aurora' }] };
  assert.deepEqual(looksDroppedBySave(withMine, { config: { looks: [{ id: 'aurora' }] } }).missing, ['combo-mine'], 'a look the owner made still stops the save');
});
