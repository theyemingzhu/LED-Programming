import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_TRIES, cardHoldsDesign, keepIsDue, readKeepOwed, setKeepOwed } from './keepOnPiece.js';
import { followOf, followRetryDelay } from './followState.js';

const due = { pending: true, owed: ['a'], projectId: 'a', held: false, saving: false, tries: 0 };

test('a failed renderer or a changed controller parks an owed save even when the card answers', () => {
  const underControl = { ...due, generation: 2, editGeneration: 2 };
  assert.equal(keepIsDue(underControl), true);
  for (const follow of ['preview-stopped', 'preview-waiting', 'viewing', 'window', 'paused']) {
    assert.equal(keepIsDue({ ...underControl, follow }), false, follow);
  }
  assert.equal(keepIsDue({ ...underControl, generation: 3 }), false);
  assert.equal(keepIsDue({ ...underControl, editGeneration: null }), false);
});

test('a design is stored only after an edit here, on the piece that already holds it', () => {
  assert.equal(keepIsDue(due), true);
  assert.equal(keepIsDue({ ...due, owed: [] }), false, 'opening a design stores nothing');
  assert.equal(keepIsDue({ ...due, owed: ['b'] }), false, 'another design is not this one');
  assert.equal(keepIsDue({ ...due, pending: false }), false, 'the piece already has it, or holds something else');
  assert.equal(keepIsDue({ ...due, held: true }), false);
  assert.equal(keepIsDue({ ...due, saving: true }), false);
  assert.equal(keepIsDue({ ...due, tries: KEEP_TRIES }), false);
});

test('an unstored edit is remembered over a reload', () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  setKeepOwed('a', true, storage);
  assert.deepEqual(readKeepOwed(storage), ['a']);
  setKeepOwed('b', true, storage);
  setKeepOwed('b', false, storage);
  assert.deepEqual(readKeepOwed(storage), ['a'], 'work on another piece in between does not lose it');
  setKeepOwed('a', false, storage);
  assert.deepEqual(readKeepOwed(storage), []);
});

test('a fault reads as reconnecting, and retries slow down without ending', () => {
  assert.equal(followOf({ tone: 'live' }), 'follows');
  assert.equal(followOf(null, 'no answer'), 'reconnecting');
  assert.equal(followOf({ tone: 'refused' }), '');
  assert.deepEqual([1, 2, 3, 4, 40].map(followRetryDelay), [3000, 6000, 12000, 30000, 30000]);
});

test('only the card this design was saved to, and that still says so, is written without a press', () => {
  const tree = { installation: { cardId: 'c1' }, readiness: { projectId: 'tree' }, cardId: 'c1', projectId: 'tree' };
  assert.equal(cardHoldsDesign(tree), true);
  assert.equal(cardHoldsDesign({ ...tree, cardId: 'c2' }), false, 'another card');
  assert.equal(cardHoldsDesign({ ...tree, readiness: { projectId: '' } }), false, 'an erased card');
  assert.equal(cardHoldsDesign({ ...tree, readiness: null }), false);
  assert.equal(cardHoldsDesign({ ...tree, readiness: { projectId: 'mandala' } }), false, 'another piece was put on it');
  assert.equal(cardHoldsDesign({ ...tree, installation: null }), false, 'never saved from here');
});
