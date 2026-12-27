import test from 'node:test';
import assert from 'node:assert/strict';
import { activeGrouping, addEmptyGrouping, groupingsForProject, normalizeGroupings, playLayerLook } from './groupings.js';
import { addColumn, selectColumn } from './compColumns.js';
import { arrangementPlays } from './cardArrangement.js';
import { applyGroupingToPreviewSegments } from './groupingPreview.js';
import { applyLayoutSnapshot, makeLayoutSnapshot } from '../state/layoutReducer.js';
import { editorGroupings, editGroupingView } from './editorGroupings.js';

const strips = [
  { id: 'a', sourceLayerId: 'pair' },
  { id: 'b', svgWiringLayerId: 'pair' },
  { id: 'c' },
];
const layers = [{ layerId: 'pair', name: 'Outer ring' }];
const gpioColors = { groups: [
  { output: { pin: 16 }, strips: [strips[1], strips[0]] },
  { output: { pin: 15 }, strips: [strips[2]] },
] };
const view = saved => editorGroupings(saved, strips, gpioColors, layers);
const fresh = () => normalizeGroupings(null, strips);
const rows = state => activeGrouping(state).layers.map(layer => [layer.name, ...layer.children.map(child => child.stripId)]);

test('visiting Layout offers rows without changing the saved project, card zones or plain section preview', () => {
  const saved = fresh();
  const shown = view(saved);
  assert.deepEqual(rows(shown), [['Outer ring', 'b', 'a'], ['GPIO 15', 'c']]);
  assert.equal(groupingsForProject(saved, strips), undefined);
  assert.equal(arrangementPlays(saved), false);
  const segments = strips.map(({ id }) => ({ id, patternId: id, pixels: [{ stripId: id, sourceLed: 0 }] }));
  assert.equal(applyGroupingToPreviewSegments(segments, activeGrouping(saved)), segments);
  assert.equal(editGroupingView(saved, shown, current => selectColumn(current, 'g1', 'c1')), saved);
  assert.equal(editGroupingView(saved, shown, structuredClone(shown)), saved);
});

test('a first layer edit carries the shown row IDs, undo reveals the same proposed rows, and later edits see saved comps', () => {
  const saved = fresh();
  const shown = view(saved);
  const first = activeGrouping(shown).layers[0];
  const edited = editGroupingView(saved, shown, current => playLayerLook(current, 'g1', first.id, { swatchId: 'ocean' }));
  const stored = groupingsForProject(edited, strips);
  assert.equal(activeGrouping(stored).layers[0].look.swatchId, 'ocean');
  assert.equal(arrangementPlays(stored), true);
  assert.equal(view(stored), stored);
  const before = { strips, selection: { kind: 'strip', ids: ['b'] }, groupings: null };
  const restored = applyLayoutSnapshot({ ...before, groupings: stored }, makeLayoutSnapshot(before));
  assert.equal(restored.groupings, null);
  assert.deepEqual(restored.selection.ids, ['b']);
  assert.deepEqual(view(normalizeGroupings(restored.groupings, restored.strips)), shown);
  const copied = editGroupingView(saved, shown, current => addColumn(current, 'g1', { name: 'TEST' }).state);
  assert.equal(activeGrouping(copied).columnId, 'c2');
  assert.equal(view(copied), copied);
  assert.deepEqual(rows(copied), rows(shown));
});

test('proposed layers respect vector-only names, split pins, intentionally empty comps and missing wiring', () => {
  const saved = fresh();
  assert.deepEqual(rows(editorGroupings(saved, strips, null, layers)), [['Outer ring', 'a', 'b']]);
  const split = { groups: strips.slice(0, 2).map((strip, i) => ({ output: { pin: 15 + i }, strips: [strip] })) };
  assert.deepEqual(rows(editorGroupings(saved, strips, split, layers)), [['GPIO 15', 'a'], ['GPIO 16', 'b']]);
  const empty = addEmptyGrouping(view(saved));
  assert.equal(view(empty), empty);
  assert.deepEqual(rows(view(empty)), []);
  assert.equal(editorGroupings(saved, strips, null, []), saved);
  assert.equal(editorGroupings(saved, [], gpioColors, layers), saved);
});
