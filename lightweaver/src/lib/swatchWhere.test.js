import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { swatchWhere, swatchWhereList } from './swatchWhere.js';

const state = {
  groupings: [
    { id: 'g1', name: 'Main', stripLooks: { s1: { swatchId: 'x' }, s2: { swatchId: 'y' } }, layers: [
      { id: 'a', name: 'Left bars', look: { swatchId: 'x' }, children: [{ id: 'sub', name: 'Sub', look: { swatchId: 'x' }, children: [] }] },
      { id: 'b', name: 'Right', look: { swatchId: 'y' }, children: [] },
    ] },
    { id: 'g2', name: 'Other', stripLooks: {}, layers: [{ id: 'c', name: 'Top', look: { swatchId: 'x' }, children: [] }] },
  ],
};
const playlist = [
  { id: 'm1', label: 'Dawn', groupingId: 'g1', changes: [{ layerId: 'a', swatchId: 'x' }, { layerId: 'b', swatchId: 'x' }] },
  { id: 'm2', label: 'Dusk', groupingId: 'g1', changes: [{ layerId: 'a', swatchId: 'y' }] },
  { id: 'm3', label: 'Plain', groupingId: 'g1' },
];

describe('swatchWhere', () => {
  it('finds layers across comps, strips and Moments by name', () => {
    const where = swatchWhere(state, playlist, 'x', { stripNames: { s1: 'Strip one' } });
    assert.deepEqual(where.layers.map(item => item.name), ['Left bars', 'Sub', 'Top']);
    assert.deepEqual(where.strips.map(item => item.name), ['Strip one']);
    assert.deepEqual(where.moments.map(item => item.label), ['Dawn']);
    assert.equal(where.total, 5);
  });
  it('counts a Moment once however many changes use the swatch', () => {
    assert.equal(swatchWhere(state, playlist, 'x').moments.length, 1);
  });
  it('is empty for an unused swatch, missing input or no id', () => {
    assert.equal(swatchWhere(state, playlist, 'zzz').total, 0);
    assert.equal(swatchWhere(null, null, 'x').total, 0);
    assert.equal(swatchWhere(state, playlist, '').total, 0);
  });
  it('does not change what it reads', () => {
    const before = JSON.stringify([state, playlist]);
    swatchWhere(state, playlist, 'x');
    assert.equal(JSON.stringify([state, playlist]), before);
  });
});

describe('swatchWhereList', () => {
  it('lists up to four names and counts the rest', () => {
    const list = swatchWhereList(swatchWhere(state, playlist, 'x'));
    assert.equal(list.shown.length, 4);
    assert.equal(list.more, 1);
    assert.deepEqual(list.shown.map(item => item.kind), ['layer', 'layer', 'layer', 'strip']);
  });
});
