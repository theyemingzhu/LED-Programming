import assert from 'node:assert/strict';
import test from 'node:test';
import { getRowSelection, setRowSelection } from '../comps/rowSelectionStore.js';

test('a Whole piece pick on a different project cannot turn section edits into comp edits', () => {
  const pick = { groupingId: 'g1', by: 'sheet', refs: ['layer:whole'] };
  setRowSelection(pick, 'mandala', 1);
  assert.deepEqual(getRowSelection('mandala', 1)?.refs, pick.refs);
  assert.equal(getRowSelection('tree', 2), null);
  assert.equal(getRowSelection('tree', 1), null);
  assert.equal(getRowSelection('mandala', 3), null);
});

test('the same layer IDs stay selected between screens only for the same open document', () => {
  const pick = { groupingId: 'g1', by: 'layout', refs: ['layer:l1', 'strip:s2'] };
  setRowSelection(pick, 'tree', 4);
  const fromLayout = getRowSelection('tree', 4);
  assert.deepEqual(fromLayout, { ...pick, picked: true });
  setRowSelection(pick, 'tree', 4);
  assert.equal(getRowSelection('tree', 4), fromLayout);
  assert.equal(getRowSelection('mandala', 5), null);
  setRowSelection(pick, 'mandala', 5);
  setRowSelection(null, 'tree', 4);
  assert.deepEqual(getRowSelection('mandala', 5), { ...pick, picked: true });
  assert.equal(getRowSelection('tree', 4), null);
  setRowSelection(null, 'mandala', 5);
  assert.equal(getRowSelection('mandala', 5), null);
});

test('opening Layout offers rows to Patterns only for the project that visited Layout', () => {
  const offered = { groupingId: 'g1', by: 'layout', refs: [], picked: false };
  setRowSelection(offered, 'tree', 6);
  assert.deepEqual(getRowSelection('tree', 6), offered);
  assert.equal(getRowSelection('another', 7), null);
});
