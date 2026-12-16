import test from 'node:test';
import assert from 'node:assert/strict';
import { menuTarget } from './menuNav.js';

const labels = ['Options...', 'Rename', 'Duplicate', 'Delete', 'Group'];

test('arrows wrap and Home and End jump', () => {
  assert.equal(menuTarget(labels, 4, 'ArrowDown'), 0);
  assert.equal(menuTarget(labels, 0, 'ArrowUp'), 4);
  assert.equal(menuTarget(labels, 2, 'Home'), 0);
  assert.equal(menuTarget(labels, 2, 'End'), 4);
});

test('a letter jumps to the next item that starts with it, and cycles', () => {
  assert.equal(menuTarget(labels, 0, 'd', 'd'), 2);
  assert.equal(menuTarget(labels, 2, 'd', 'd'), 3);
  assert.equal(menuTarget(labels, 3, 'd', 'd'), 2);
  assert.equal(menuTarget(labels, 0, 'g', 'g'), 4);
});

test('a run of letters narrows to the whole prefix', () => {
  assert.equal(menuTarget(labels, 0, 'e', 'del'), 3);
  assert.equal(menuTarget(labels, 0, 'u', 'dup'), 2);
});

test('unknown keys and no match answer -1', () => {
  assert.equal(menuTarget(labels, 0, 'x', 'x'), -1);
  assert.equal(menuTarget(labels, 0, 'Enter'), -1);
  assert.equal(menuTarget([], 0, 'a', 'a'), -1);
});
