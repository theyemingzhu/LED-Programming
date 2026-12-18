import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByFamily, swatchFamily } from './swatchFamilies.js';

test('reds, oranges and yellows are warm', () => {
  assert.equal(swatchFamily(['#ff3b1d', '#ff9a1f', '#ffd23f']), 'warm');
  assert.equal(swatchFamily(['#ff0033']), 'warm');
});

test('blues and cyans are cool', () => {
  assert.equal(swatchFamily(['#0a3cff', '#18b4ff', '#00e5ff']), 'cool');
});

test('greens are nature', () => {
  assert.equal(swatchFamily(['#1f8a3a', '#7ad34a', '#2fbf71']), 'nature');
});

test('purples and pinks are twilight', () => {
  assert.equal(swatchFamily(['#6a2cff', '#c23cff', '#ff4fa8']), 'twilight');
});

test('low saturation is whites and pastels, with dark colours ignored', () => {
  assert.equal(swatchFamily(['#ffffff', '#f2eee6', '#e8e8f0']), 'pastel');
  assert.equal(swatchFamily(['#000000', '#fff6e8']), 'pastel');
});

test('a wide hue spread is rainbow', () => {
  assert.equal(swatchFamily(['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff']), 'rainbow');
});

test('warm wraps around red and bad input is quiet', () => {
  assert.equal(swatchFamily(['#ff0066', '#ff2a00']), 'warm');
  assert.equal(swatchFamily([]), 'pastel');
  assert.equal(swatchFamily(['nope', null]), 'pastel');
  assert.equal(swatchFamily(undefined), 'pastel');
});

test('groupByFamily keeps family order, leaves empty families out and keeps entry order', () => {
  const entry = (id, pal) => ({ id, pattern: { pal } });
  const groups = groupByFamily([
    entry('a', ['#0a3cff', '#18b4ff']), entry('b', ['#ff3b1d', '#ff9a1f']), entry('c', ['#ff2200']), entry('d', ['#ffffff']),
  ]);
  assert.deepEqual(groups.map(group => group.id), ['warm', 'cool', 'pastel']);
  assert.deepEqual(groups[0].items.map(item => item.id), ['b', 'c']);
});
