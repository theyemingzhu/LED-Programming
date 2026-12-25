import test from 'node:test';
import assert from 'node:assert/strict';
import { carvedGeometry } from './carvedPiece.js';
import { fullMoment, tilePiece } from './carvedTile.js';

const ring = (count, radius, cx = 0, cy = 0) => Array.from({ length: count }, (_, i) => ({
  x: cx + radius * Math.cos((i / count) * Math.PI * 2),
  y: cy + radius * Math.sin((i / count) * Math.PI * 2),
}));
const row = (count, y = 0) => Array.from({ length: count }, (_, x) => ({ x, y }));

test('a ring is drawn closed, in a round panel', () => {
  const geometry = carvedGeometry([ring(40, 100)]);
  assert.equal(geometry.round, true);
  assert.equal(geometry.lines.length, 1);
  const [line] = geometry.lines;
  assert.deepEqual([line.at(-1).x, line.at(-1).y], [line[0].x, line[0].y]);
});

test('a line is cut where the wire jumps to another shape, and lights keep their number', () => {
  const geometry = carvedGeometry([[...row(20), ...row(20, 30)], row(5, 60)]);
  assert.equal(geometry.lines.length, 3);
  assert.equal(geometry.round, false);
  assert.deepEqual(geometry.lights.map(light => light.i), Array.from({ length: 45 }, (_, i) => i));
  assert.equal(geometry.lines[2][0].a, 40);
});

test('no line is drawn across the jump', () => {
  const geometry = carvedGeometry([[...row(20), ...row(20, 30)]]);
  for (const line of geometry.lines) {
    for (let k = 1; k < line.length; k += 1) assert.ok(Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y) < 0.1);
  }
});

test('a small picture thins the lights and still starts and ends where the line does', () => {
  const geometry = carvedGeometry([row(1000)], { most: 100 });
  assert.ok(geometry.lights.length <= 101);
  assert.equal(geometry.lights[0].i, 0);
  assert.equal(geometry.lights.at(-1).i, 999);
});

test('without places there is nothing to draw', () => {
  assert.equal(carvedGeometry([]), null);
  assert.equal(carvedGeometry([[{ x: 5, y: 5 }, { x: 5, y: 5 }]]), null);
  assert.equal(carvedGeometry([[{ x: NaN, y: 1 }, { x: 2, y: 3 }]]), null);
  assert.equal(tilePiece(null), null);
  assert.equal(tilePiece([{ x: null, y: null }, { x: null, y: null }]), null);
});

test('a tile leaves out the lights that are off', () => {
  assert.equal(tilePiece(row(20), { offIndexes: [0, 1, 2] }).points.length, 17);
});

test('a still is taken while the pattern is lit, and is the same every time', () => {
  const piece = tilePiece(ring(44, 10));
  const look = { patternId: 'lightning', palette: ['#ffffff', '#8899ff', '#223366'] };
  const moment = fullMoment(look, piece);
  assert.equal(typeof moment, 'number');
  assert.equal(fullMoment(look, piece), moment);
});
