import test from 'node:test';
import assert from 'node:assert/strict';
import { oneOf, repeatCount, repeatMark } from './repeats.js';

const shape = (id, r, turn = 0, n = 24) => ({ id, pixelCount: n, pixels: Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI; const x = r * Math.cos(a); const y = r * 0.5 * Math.sin(a); return { x: x * Math.cos(turn) - y * Math.sin(turn), y: x * Math.sin(turn) + y * Math.cos(turn) }; }) });

test('turned copies of one shape are a repeat; different sizes are not', () => {
  assert.equal(repeatCount(Array.from({ length: 8 }, (_, i) => shape(`p${i}`, 10, i * Math.PI / 4))), 8);
  assert.equal(repeatCount([shape('a', 10), shape('b', 10), shape('c', 20)]), 0);
  assert.equal(repeatCount([shape('a', 10), shape('b', 10)]), 0, 'two are a pair, not a repeat');
  assert.equal(repeatCount([shape('a', 10), shape('b', 10), shape('c', 10, 0, 40)]), 0);
});

test('one petal of the petals', () => {
  assert.equal(oneOf('Petals'), 'Petal');
  assert.equal(oneOf('Inner petals'), 'Inner petal');
  assert.equal(oneOf('Leaves'), 'Leaf');
  assert.equal(oneOf('Branches'), 'Branch');
  assert.equal(oneOf('Berries'), 'Berry');
  for (const name of ['Front', 'Moss', 'Layer 1', 'Strips 2', '']) assert.equal(oneOf(name), '');
});

test('a name that already counts is left alone', () => {
  assert.equal(repeatMark('Petals', 8), '× 8');
  assert.equal(repeatMark('8 petals', 8), '');
  assert.equal(repeatMark('Petals', 0), '');
});
