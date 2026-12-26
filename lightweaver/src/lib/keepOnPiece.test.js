import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_TRIES, keepIsDue, readKeepOwed, writeKeepOwed } from './keepOnPiece.js';
import { followOf, followRetryDelay } from './followState.js';

const due = { pending: true, owed: 'a', projectId: 'a', held: false, saving: false, tries: 0 };

test('a design is stored only after an edit here, on the piece that already holds it', () => {
  assert.equal(keepIsDue(due), true);
  assert.equal(keepIsDue({ ...due, owed: '' }), false, 'opening a design stores nothing');
  assert.equal(keepIsDue({ ...due, owed: 'b' }), false, 'another design is not this one');
  assert.equal(keepIsDue({ ...due, pending: false }), false, 'the piece already has it, or holds something else');
  assert.equal(keepIsDue({ ...due, held: true }), false);
  assert.equal(keepIsDue({ ...due, saving: true }), false);
  assert.equal(keepIsDue({ ...due, tries: KEEP_TRIES }), false);
});

test('an unstored edit is remembered over a reload', () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  writeKeepOwed('a', storage);
  assert.equal(readKeepOwed(storage), 'a');
  writeKeepOwed('', storage);
  assert.equal(readKeepOwed(storage), '');
});

test('a fault reads as reconnecting, and retries slow down without ending', () => {
  assert.equal(followOf({ tone: 'live' }), 'follows');
  assert.equal(followOf(null, 'no answer'), 'reconnecting');
  assert.equal(followOf({ tone: 'refused' }), '');
  assert.deepEqual([1, 2, 3, 4, 40].map(followRetryDelay), [3000, 6000, 12000, 30000, 30000]);
});
