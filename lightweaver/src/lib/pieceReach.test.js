import test from 'node:test';
import assert from 'node:assert/strict';
import { notePieceReach, pieceAnsweredLately } from './pieceReach.js';

test('a piece that answered counts for ten minutes, and one that stopped answering does not', () => {
  assert.equal(pieceAnsweredLately('lotus', 0), false);
  notePieceReach('lotus', true, 1000);
  assert.equal(pieceAnsweredLately('lotus', 1000 + 9 * 60 * 1000), true);
  assert.equal(pieceAnsweredLately('tree', 2000), false);
  assert.equal(pieceAnsweredLately('lotus', 1000 + 11 * 60 * 1000), false);
  notePieceReach('lotus', true, 1000);
  notePieceReach('lotus', false, 2000);
  assert.equal(pieceAnsweredLately('lotus', 2000), false);
});
