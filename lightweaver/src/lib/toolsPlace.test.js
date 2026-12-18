import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsDropTarget } from './toolsPlace.js';

const rail = { left: 0, right: 60, top: 40, bottom: 900 };
const body = { left: 100, right: 1200, top: 40, bottom: 860 };

test('a drop on the left bar docks the tools there', () => {
  assert.deepEqual(toolsDropTarget({ x: 30, y: 400 }, { rail, body, at: { x: 10, y: 380 } }), { mode: 'rail', x: 0, y: 0 });
});

test('a drop at the canvas edge docks them beside the canvas', () => {
  assert.deepEqual(toolsDropTarget({ x: 120, y: 400 }, { rail, body, at: { x: 100, y: 380 } }), { mode: 'strip', x: 0, y: 0 });
});

test('a drop anywhere else floats them where they were let go', () => {
  assert.deepEqual(toolsDropTarget({ x: 600, y: 400 }, { rail, body, at: { x: 588.4, y: 381.6 } }), { mode: 'float', x: 588, y: 382 });
});
