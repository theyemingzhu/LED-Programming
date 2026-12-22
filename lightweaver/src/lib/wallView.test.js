import test from 'node:test';
import assert from 'node:assert/strict';
import { cutPaths, hasOuterEdge, isClosedPath, lightPool } from './wallView.js';

test('a path is a cut only when it closes', () => {
  assert.equal(isClosedPath('M0 0 L10 0 L10 10 Z'), true);
  assert.equal(isClosedPath('M0,0 L10,0 L10,10 L0,0'), true);
  assert.equal(isClosedPath('M0 0 L10 0 L10 10'), false);
  assert.equal(isClosedPath('M0 0'), false);
  assert.equal(isClosedPath(''), false);
});

test('strips, hidden layers and repeated paths are not cuts', () => {
  const closed = n => `M${n} 0 L10 0 L10 10 Z`;
  const layers = [
    { layerId: 'a', subPaths: [{ pathId: 'a1', pathData: closed(1) }, { pathId: 'a2', pathData: closed(1) }, { pathId: 'a3', pathData: closed(2) }] },
    { layerId: 'b', subPaths: [{ pathId: 'b1', pathData: closed(3) }] },
    { layerId: 'c', subPaths: [{ pathId: 'c1', pathData: closed(4) }] },
    { layerId: 'd', pathData: closed(5) },
  ];
  const strips = [{ sourceLayerId: 'a', sourcePathId: 'a3' }, { sourceLayerId: 'b', sourcePathId: null }];
  assert.deepEqual(cutPaths(layers, { hidden: { c: true }, strips }), [closed(1), closed(5)]);
});

test('the wood edge is a cut line that goes round the rest', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  assert.equal(hasOuterEdge([box(0, 0, 100, 100), box(10, 10, 20, 20)]), true);
  assert.equal(hasOuterEdge([box(0, 0, 20, 20), box(60, 60, 20, 20)]), false);
  assert.equal(hasOuterEdge([box(0, 0, 20, 20)]), false);
});

test('dense strips give each LED less light, and the pool never shrinks below the wood gap', () => {
  const dense = lightPool(4, 4);
  const sparse = lightPool(200, 4);
  assert.ok(dense.strength < sparse.strength);
  assert.ok(dense.reach >= 100 && sparse.reach > 200);
});
