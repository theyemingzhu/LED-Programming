import test from 'node:test';
import assert from 'node:assert/strict';
import { drawnStrips, fitView, stripAt, stripBox } from './piecePick.js';
import { besidePart } from './besidePart.js';

const ring = (stripId, cx, cy, r, n = 24) => Array.from({ length: n }, (_, i) => ({ stripId, x: cx + r * Math.cos(i / n * 2 * Math.PI), y: cy + r * Math.sin(i / n * 2 * Math.PI) }));
// One layer that plays as one line holds both petals; the outer ring is a line of its own.
const segments = [
  { id: 'layer-petals', pixels: [...ring('petal-1', 30, 50, 10), ...ring('petal-2', 70, 50, 10)] },
  { id: 'layer-ring', pixels: ring('ring', 50, 50, 48, 120) },
];
const drawn = drawnStrips(segments);
const view = fitView('0 0 100 100', 800, 400);

test('the piece is fitted and centred in its box', () => {
  assert.deepEqual(view, { scale: 4, left: 200, top: 0 });
});

test('a layer that plays as one line is still made of its strips', () => {
  assert.deepEqual(drawn.map(strip => strip.stripId), ['petal-1', 'petal-2', 'ring']);
});

test('lights, the inside of a petal, and the ground between', () => {
  assert.equal(stripAt(drawn, view, { x: 200 + 40 * 4, y: 200 }, 10), 'petal-1');
  assert.equal(stripAt(drawn, view, { x: 200 + 70 * 4, y: 200 }, 10), 'petal-2', 'the middle of a petal is the petal');
  assert.equal(stripAt(drawn, view, { x: 400, y: 60 }, 10), null, 'the ground inside the outer ring is not the ring');
  assert.equal(stripAt(drawn, view, { x: 200 + 98 * 4, y: 200 }, 10), 'ring');
  assert.equal(stripAt(drawn, view, { x: 5, y: 5 }, 10), null);
});

test('a mirrored strip opens beside the side that was touched', () => {
  const both = drawnStrips([{ id: 'a', pixels: ring('s', 20, 50, 5) }, { id: 'b', pixels: ring('s', 80, 50, 5) }]);
  assert.equal(Math.round(stripBox(both, view, 's', { x: 500, y: 200 }).left), 500);
  assert.equal(Math.round(stripBox(both, view, 's').left), 260);
});

test('the panel leaves its part in sight', () => {
  const own = { width: 256, height: 200 };
  const bounds = { left: 0, top: 0, width: 1000, height: 700 };
  assert.equal(besidePart({ left: 300, right: 400, top: 300, bottom: 400 }, own, bounds).left, 414);
  assert.equal(besidePart({ left: 700, right: 900, top: 300, bottom: 400 }, own, bounds).left, 430);
  const phone = besidePart({ left: 100, right: 200, top: 150, bottom: 300 }, own, { left: 0, top: 0, width: 390, height: 844 });
  assert.equal(phone.top, 314);
});
