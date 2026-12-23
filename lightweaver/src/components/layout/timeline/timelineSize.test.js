import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_HEIGHT, heightForDrag } from './timelineSize.js';

test('a drag follows the pointer between the least and the most height', () => {
  assert.equal(heightForDrag(300, 900), 300);
  assert.equal(heightForDrag(1000, 900), 630);
  assert.equal(heightForDrag(100, 900), MIN_HEIGHT);
});
test('a drag low enough shuts the Timeline', () => {
  assert.equal(heightForDrag(79, 900), 0);
  assert.equal(heightForDrag(-40, 900), 0);
});
