import { test } from 'node:test';
import assert from 'node:assert/strict';
import { twoFingerView } from './twoFingerView.js';
import { zoomBy } from './layoutGeometry.js';

const vb = { x: 0, y: 0, w: 600, h: 400 };
// 1 unit is 1 pixel at zoom 1, and the canvas is centred at 300, 200.
const screenOf = (point, view) => ({
  x: 300 + (point.x - (300 + view.panX)) * view.zoom,
  y: 200 + (point.y - (200 + view.panY)) * view.zoom,
});
const gesture = { start: { x: 200, y: 150, distance: 100 }, view: { zoom: 1, panX: 0, panY: 0 }, point: { x: 200, y: 150 }, middle: { x: 300, y: 200 }, scale: 1, scaleY: 1 };

test('two fingers moving together carry the artwork with them', () => {
  const view = twoFingerView(gesture, { x: 240, y: 130, distance: 100 }, vb, zoomBy);
  assert.equal(view.zoom, 1);
  assert.deepEqual(screenOf(gesture.point, view), { x: 240, y: 130 });
});

test('spreading zooms, and the point between the fingers stays between them', () => {
  const view = twoFingerView(gesture, { x: 260, y: 170, distance: 250 }, vb, zoomBy);
  assert.equal(view.zoom, 2.5);
  const at = screenOf(gesture.point, view);
  assert.ok(Math.abs(at.x - 260) < 1e-9 && Math.abs(at.y - 170) < 1e-9);
});

test('a mirrored view follows the fingers the same way round', () => {
  const mirrored = { ...gesture, scale: -1, point: { x: 400, y: 150 } };
  const view = twoFingerView(mirrored, { x: 240, y: 150, distance: 100 }, vb, zoomBy);
  assert.equal(300 - (400 - (300 + view.panX)), 240);
});
