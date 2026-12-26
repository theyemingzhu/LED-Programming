import test from 'node:test';
import assert from 'node:assert/strict';
import { findMirrorPartner, mirrorFit } from './mirrorPartner.js';
import { findLayer } from './groupings.js';

const line = (count, from, to) => Array.from({ length: count }, (_, k) => ({ x: from[0] + (to[0] - from[0]) * k / (count - 1), y: from[1] + (to[1] - from[1]) * k / (count - 1) }));
const mirrored = points => points.map(({ x, y }) => ({ x: 800 - x, y }));
const high = line(44, [420, 200], [540, 100]);
const mid = line(32, [420, 260], [580, 220]);
const low = line(26, [420, 330], [560, 300]);
const lowest = line(25, [420, 400], [550, 380]);
// As on the tree: the left side cuts the high branch in two and is wired in another order.
const strips = [
  ['r1', high], ['r2', mid], ['r3', low], ['r4', lowest],
  ['l1', mirrored(high.slice(0, 28))], ['l2', mirrored(high.slice(28))], ['l3', mirrored(mid)], ['l4', mirrored(lowest)], ['l5', mirrored(low)],
  ['trunk', line(145, [400, 30], [400, 470])], ['outline', line(155, [410, 20], [640, 470])],
];
const stripById = new Map(strips.map(([id, pixels]) => [id, { id, pixels }]));
const layer = (id, ids, extra = {}) => ({ id, name: id, mirrorOf: null, look: null, children: ids.map(stripId => ({ stripId })), ...extra });
const grouping = { layers: [layer('p15', ['r1', 'r2', 'r3', 'r4']), layer('p16', ['outline']), layer('p17', ['trunk']), layer('p18', ['l1', 'l2', 'l3', 'l4', 'l5'])] };

test('finds the other side from the drawing, either way round', () => {
  assert.equal(findMirrorPartner(grouping, 'p15', stripById).layerId, 'p18');
  assert.equal(findMirrorPartner(grouping, 'p18', stripById).layerId, 'p15');
});

test('says nothing when a layer has no other side', () => {
  assert.equal(findMirrorPartner(grouping, 'p16', stripById), null);
  assert.equal(findMirrorPartner(grouping, 'p17', stripById), null);
  assert.equal(findMirrorPartner(grouping, 'missing', stripById), null);
});

test('lines the strips up with the source when they are wired in another order', () => {
  assert.deepEqual(mirrorFit(findLayer(grouping, 'p15'), findLayer(grouping, 'p18'), stripById), { flip: false, order: ['l1', 'l2', 'l3', 'l5', 'l4'] });
});

test('keeps the order that already lines up, and reverses a side that runs backwards', () => {
  const back = new Map([...stripById, ['b', { id: 'b', pixels: mirrored(high).reverse() }]]);
  assert.deepEqual(mirrorFit(layer('s', ['r1']), layer('c', ['b']), back), { flip: true, order: null });
  assert.deepEqual(mirrorFit(layer('s', ['r1', 'r2']), layer('c', ['l1', 'l2', 'l3']), stripById), { flip: false, order: null });
});

test('two layers on the same centre have no fold line', () => {
  assert.deepEqual(mirrorFit(layer('s', ['trunk']), layer('c', ['trunk']), stripById), { flip: false, order: null });
});
