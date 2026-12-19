import test from 'node:test';
import assert from 'node:assert/strict';
import { pieceShape, squaredViewBox } from './pieceShape.js';

const ring = (r, n, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * Math.PI * 2), y: cy + r * Math.sin((i / n) * Math.PI * 2) }));
const square = (half, n) => {
  const pixels = [];
  for (let i = 0; i < n; i += 1) {
    const k = (i / n) * 4; const side = Math.floor(k); const f = (k - side) * 2 - 1;
    pixels.push([{ x: f * half, y: -half }, { x: half, y: f * half }, { x: -f * half, y: half }, { x: -half, y: -f * half }][side]);
  }
  return pixels;
};

test('concentric rings are round', () => {
  assert.equal(pieceShape([{ pixels: ring(100, 60) }, { pixels: ring(60, 40) }]), 'round');
});
test('a square of lights is a rectangle', () => {
  assert.equal(pieceShape([{ pixels: square(100, 80) }]), 'rect');
});
test('a wide viewBox keeps it a rectangle, and few lights say rect', () => {
  assert.equal(pieceShape([{ pixels: ring(100, 60) }], '0 0 800 400'), 'rect');
  assert.equal(pieceShape([{ pixels: ring(100, 6) }]), 'rect');
  assert.equal(pieceShape([]), 'rect');
});
test('squaredViewBox keeps the centre', () => {
  assert.equal(squaredViewBox('0 0 100 60'), '0 -20 100 100');
});
