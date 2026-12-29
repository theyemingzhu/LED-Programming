import test from 'node:test';
import assert from 'node:assert/strict';
import { fitParts } from './fitParts.js';

const strips = (prefix, n) => Array.from({ length: n }, (_, i) => ({ stripId: `${prefix}${i}` }));
const piece = () => ({ active: 'g', groupings: [{
  id: 'g', name: 'By GPIO',
  layers: [
    { id: 'petals', name: 'Petals', look: { swatchId: 'ember' }, children: strips('p', 8) },
    { id: 'leaves', name: 'Leaves', look: { swatchId: 'ocean' }, children: strips('l', 4) },
  ],
  stripLooks: Object.fromEntries([...strips('p', 8), ...strips('l', 2)].map(({ stripId }) => [stripId, { swatchId: 'fire' }])),
}] });

test('the layer that frees most goes back to one pattern, the rest is left alone', () => {
  const made = fitParts(piece(), 'g', 3);
  assert.deepEqual(made.layers, ['Petals']);
  assert.deepEqual(Object.keys(made.state.groupings[0].stripLooks), ['l0', 'l1']);
});

test('more layers follow only when it still does not fit', () => {
  assert.deepEqual(fitParts(piece(), 'g', 8).layers, ['Petals', 'Leaves']);
});

test('no fix is offered when it would not be enough, or there is nothing to give back', () => {
  assert.equal(fitParts(piece(), 'g', 30), null);
  const plain = piece(); plain.groupings[0].stripLooks = {};
  assert.equal(fitParts(plain, 'g', 1), null);
  assert.equal(fitParts(piece(), 'g', 0), null);
});
