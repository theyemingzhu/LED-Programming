import test from 'node:test';
import assert from 'node:assert/strict';
import {
  writePendingCardSave, readPendingCardSave, clearPendingCardSave, pendingSaveHeldByCard, pendingDraftFingerprint, PENDING_CARD_SAVE_MAX_AGE_MS,
} from './pendingCardSave.js';

function memory() {
  const map = new Map();
  return { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) };
}
const entry = { projectId: 'lwproj-a', generation: 2, cardId: 'lw-aabbccddeeff', projectFingerprint: 'C8FA0374EE20844E', patchBoard: { p: 1 }, standaloneController: { c: 1 } };

test('a pending save is kept across pages and recognised only from the card itself', () => {
  const store = memory();
  assert.equal(writePendingCardSave(entry, { store, now: 1000 }), true);
  const pending = readPendingCardSave({ store, now: 2000 });
  assert.equal(pending.projectFingerprint, 'c8fa0374ee20844e');
  assert.deepEqual(pending.standaloneController, { c: 1 });
  const evidence = { cardId: 'lw-aabbccddeeff', projectFingerprint: 'c8fa0374ee20844e' };
  assert.equal(pendingSaveHeldByCard(pending, evidence, { projectId: 'lwproj-a' }), pending);
  for (const override of [{ cardId: 'lw-000000000000' }, { projectFingerprint: 'ffffffffffffffff' }, { projectFingerprint: '' }]) {
    assert.equal(pendingSaveHeldByCard(pending, { ...evidence, ...override }, { projectId: 'lwproj-a' }), null, JSON.stringify(override));
  }
  assert.equal(pendingSaveHeldByCard(pending, evidence, { projectId: 'lwproj-other' }), null);
});

test('a pending save expires, refuses malformed input, and clears', () => {
  const store = memory();
  assert.equal(writePendingCardSave({ ...entry, projectFingerprint: 'not-hex' }, { store }), false);
  writePendingCardSave(entry, { store, now: 0 });
  assert.equal(readPendingCardSave({ store, now: PENDING_CARD_SAVE_MAX_AGE_MS + 1 }), null);
  writePendingCardSave(entry, { store, now: 0 });
  clearPendingCardSave({ store });
  assert.equal(readPendingCardSave({ store, now: 1 }), null);
});

const attempt = { ...entry, attemptId: 'one', projectRevision: 7, draftFingerprint: 'a'.repeat(64) };
const live = { ...attempt, projectFingerprint: attempt.projectFingerprint.toLowerCase() };
const local = { projectId: entry.projectId, attemptId: 'one', generation: 2, editedRevision: 7, draftFingerprint: attempt.draftFingerprint };

test('two simultaneous card saves keep independent receipts through a late first clear', () => {
  const store = memory();
  const other = { ...attempt, attemptId: 'two', cardId: 'lw-112233445566', projectId: 'lwproj-b' };
  writePendingCardSave(attempt, { store });
  writePendingCardSave(other, { store });
  assert.equal(readPendingCardSave({ store, cardId: attempt.cardId }).attemptId, 'one');
  clearPendingCardSave({ store, pending: attempt });
  assert.equal(readPendingCardSave({ store, cardId: attempt.cardId }), null);
  assert.equal(readPendingCardSave({ store, cardId: other.cardId }).attemptId, 'two');
});

test('an old clear cannot race a newer attempt for the same card, even with identical contents', () => {
  const store = memory();
  const second = { ...attempt, attemptId: 'two' };
  writePendingCardSave(attempt, { store, now: 1 });
  const first = readPendingCardSave({ store, cardId: attempt.cardId, now: 2 });
  writePendingCardSave(second, { store, now: 3 });
  clearPendingCardSave({ store, pending: first });
  assert.equal(readPendingCardSave({ store, cardId: attempt.cardId, now: 4 })?.attemptId, 'two');
});

test('a matching fingerprint cannot confirm a different or unreported installed project or revision', () => {
  for (const mismatch of [{ projectId: 'lwproj-b' }, { projectId: '' }, { projectId: undefined },
    { projectRevision: 8 }, { projectRevision: null }, { projectRevision: undefined }]) {
    assert.equal(pendingSaveHeldByCard(live, { ...live, ...mismatch }, local), null, JSON.stringify(mismatch));
  }
  assert.equal(pendingSaveHeldByCard(live, live, local), live);
});

test('a late confirmation cannot overwrite new assignments, a newer revision or another open window', () => {
  const pending = { ...live, at: 100 };
  for (const changed of [{ draftFingerprint: 'b'.repeat(64) }, { editedRevision: 8 }, { generation: 3 },
    { attemptId: 'two' }, { attemptId: '', openedAt: 10, editedRevision: 0 }]) {
    assert.equal(pendingSaveHeldByCard(pending, live, { ...local, ...changed }), null, JSON.stringify(changed));
  }
  const reload = { ...local, attemptId: '', openedAt: 110, generation: 0, editedRevision: 0 };
  assert.equal(pendingSaveHeldByCard(pending, live, reload), pending);
  assert.equal(pendingSaveHeldByCard(pending, live, { ...reload, editedRevision: 1 }), null);
  assert.equal(pendingSaveHeldByCard(pending, live, { ...reload, draftFingerprint: 'b'.repeat(64) }), null);
});

test('clearing a receipt can be interrupted between reading and deleting without affecting its successor', () => {
  const store = memory();
  writePendingCardSave(attempt, { store });
  const remove = store.removeItem;
  store.removeItem = key => {
    store.removeItem = remove;
    writePendingCardSave({ ...attempt, attemptId: 'interleaved' }, { store });
    remove(key);
  };
  assert.equal(clearPendingCardSave({ store, pending: attempt }), false);
  const current = readPendingCardSave({ store, cardId: attempt.cardId });
  assert.equal(current.attemptId, 'interleaved');
  assert.equal(clearPendingCardSave({ store, pending: current }), true);
  assert.equal(readPendingCardSave({ store, cardId: attempt.cardId }), null);
});

test('a legacy note can only help its own untouched reload and cannot surface after a later save', () => {
  const store = memory();
  const cardId = attempt.cardId;
  store.setItem('lw_pending_card_save_v1', JSON.stringify({ ...entry, projectFingerprint: live.projectFingerprint, version: 1, at: 100 }));
  const old = readPendingCardSave({ store, cardId, now: 120 });
  const reload = { projectId: entry.projectId, openedAt: 115, editedRevision: 0 };
  assert.equal(pendingSaveHeldByCard(old, live, reload), old);
  assert.equal(readPendingCardSave({ store, cardId: 'lw-112233445566', now: 120 }), null);
  assert.equal(pendingSaveHeldByCard(old, live, { ...reload, editedRevision: 1 }), null);
  assert.equal(pendingSaveHeldByCard(old, live, { ...reload, openedAt: 95 }), null);
  assert.equal(pendingSaveHeldByCard(old, { ...live, projectId: 'new' }, reload), null);
  writePendingCardSave(attempt, { store, now: 125 });
  assert.equal(clearPendingCardSave({ store, pending: old }), false);
  assert.equal(clearPendingCardSave({ store, pending: attempt }), true);
  assert.equal(readPendingCardSave({ store, cardId, now: 130 }), null);
});

test('a late save protects local pattern, board and timeline changes even without a new project revision', () => {
  const board = { strips: ['a'] };
  const controller = { looks: ['first', 'second'] };
  const choices = { all: { patternId: 'aurora', speed: 1 } };
  const sent = { ...live, draftFingerprint: pendingDraftFingerprint(board, controller, choices) };
  const held = (...args) => pendingSaveHeldByCard(sent, live, { ...local, draftFingerprint: pendingDraftFingerprint(...args) });
  assert.equal(held(board, controller, { all: { speed: 1, patternId: 'aurora' } }), sent);
  assert.equal(held(board, controller, { all: { patternId: 'ocean', speed: 1 } }), null);
  assert.equal(held({ strips: ['b'] }, controller, choices), null);
  assert.equal(held(board, { looks: ['second', 'first'] }, choices), null);
});
