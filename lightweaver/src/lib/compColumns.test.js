import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeColumnId, addColumn, addOverlayRow, columnView, columnsOf, mergeEqualComps, moveColumn, removeColumn, renameColumn,
  selectColumn, setCellLook, setOverlayCell, compRecordingKey, parseCompRecordingKey,
} from './compColumns.js';
import { addGrouping, groupingsForProject, normalizeGroupings, setLayerLook, setStripLook, insertStripAfter, removeLayer } from './groupings.js';
import { addOverlay, moveOverlay, removeOverlay, updateOverlay, MAX_OVERLAYS } from './overlays.js';

const STRIPS = [{ id: 'a', pixelCount: 4 }, { id: 'b', pixelCount: 4 }];
const tree = () => ({ id: 'g1', name: 'Tree', layers: [
  { id: 'l1', name: 'Top', children: [{ stripId: 'a' }] },
  { id: 'l2', name: 'Bottom', children: [{ stripId: 'b' }] },
] });
const fresh = () => normalizeGroupings({ groupings: [tree()] }, STRIPS);
const picture = { mode: 'sweep', speed: 0 };
const lookOf = (state, layerId, groupingId = 'g1', columnId) => {
  const view = columnView(state, groupingId, columnId);
  return view.layers.find(layer => layer.id === layerId).look?.swatchId || null;
};
const stored = state => JSON.parse(JSON.stringify(groupingsForProject(state, STRIPS)));

test('a grouping without columns carries no new keys and saves byte-identical', () => {
  let state = fresh();
  state = setLayerLook(state, 'g1', 'l1', { swatchId: 'fire' });
  state = addOverlay(state, 'g1', { picture }).state;
  const json = JSON.stringify(state);
  for (const key of ['columns', 'columnId', 'overlayRows']) assert.ok(!json.includes(`"${key}"`));
  assert.equal(JSON.stringify(normalizeGroupings(JSON.parse(json), STRIPS)), json);
  assert.deepEqual(columnsOf(state.groupings[0]), [{ id: 'c1', name: 'Tree' }]);
  assert.equal(columnView(state, 'g1'), state.groupings[0]);
});

test('add, select and rename columns; each keeps its own looks', () => {
  let state = setLayerLook(fresh(), 'g1', 'l1', { swatchId: 'fire' });
  const made = addColumn(state, 'g1', { name: 'Night' });
  state = made.state;
  assert.equal(activeColumnId(state.groupings[0]), made.columnId);
  assert.equal(lookOf(state, 'l1'), 'fire', 'the new comp starts as a copy');
  state = setLayerLook(state, 'g1', 'l1', { swatchId: 'ocean' });
  assert.equal(lookOf(state, 'l1', 'g1', 'c1'), 'fire');
  assert.equal(lookOf(state, 'l1', 'g1', made.columnId), 'ocean');
  state = selectColumn(state, 'g1', 'c1');
  assert.equal(state.groupings[0].layers[0].look.swatchId, 'fire');
  state = selectColumn(state, 'g1', made.columnId);
  assert.equal(state.groupings[0].layers[0].look.swatchId, 'ocean', 'unsaved looks of the column left are kept');
  state = renameColumn(state, 'g1', 'c1', 'Day');
  assert.deepEqual(columnsOf(state.groupings[0]).map(c => c.name), ['Day', 'Night']);
});

test('strip looks and layer on/off live in the column', () => {
  let state = addColumn(setStripLook(fresh(), 'g1', 'a', { swatchId: 'fire' }), 'g1', { name: 'B' }).state;
  state = setStripLook(state, 'g1', 'a', null);
  assert.deepEqual(columnView(state, 'g1', 'c1').stripLooks, { a: { swatchId: 'fire' } });
  assert.deepEqual(columnView(state, 'g1', 'c2').stripLooks, {});
  state = setCellLook(state, 'g1', 'c1', 'l2', { swatchId: 'ocean' });
  state = setCellLook(state, 'g1', 'c1', 'l2', 'off');
  assert.equal(activeColumnId(state.groupings[0]), 'c2', 'the open comp stays open');
  assert.equal(columnView(state, 'g1', 'c1').layers[1].lookOn, false);
  assert.equal(columnView(state, 'g1', 'c2').layers[1].look, null);
  state = setCellLook(state, 'g1', 'c1', 'l2', null);
  assert.equal(lookOf(state, 'l2', 'g1', 'c1'), null);
});

test('overlays are rows shared by columns; cells belong to one column', () => {
  let state = addOverlay(fresh(), 'g1', { picture, name: 'Rings' }).state;
  state = addColumn(state, 'g1', { name: 'B' }).state;
  assert.equal(columnView(state, 'g1', 'c2').overlays.length, 1);
  state = setOverlayCell(state, 'g1', 'c2', 'o1', null);
  assert.equal(columnView(state, 'g1', 'c2').overlays, undefined);
  assert.equal(columnView(state, 'g1', 'c1').overlays[0].name, 'Rings');
  const row = addOverlayRow(state, 'g1', { name: 'Glow', cell: { picture, blend: 'add' }, columnId: 'c1' });
  assert.ok(row.rowId);
  assert.equal(columnView(row.state, 'g1', 'c1').overlays.length, 2);
  assert.equal(columnView(row.state, 'g1', 'c2').overlays, undefined);
  assert.equal(activeColumnId(row.state.groupings[0]), 'c2');
  // renaming a row renames it for everyone
  let renamed = updateOverlay(addColumn(row.state, 'g1', { copyFrom: 'c1' }).state, 'g1', 'o1', { name: 'Ember' });
  assert.equal(columnView(renamed, 'g1', 'c1').overlays.find(o => o.id === 'o1').name, 'Ember');
  // removing a row removes every cell
  renamed = removeOverlay(renamed, 'g1', 'o1');
  for (const id of ['c1', 'c2', 'c3']) assert.ok(!(columnView(renamed, 'g1', id).overlays || []).some(o => o.id === 'o1'));
  assert.ok(!renamed.groupings[0].overlayRows.some(r => r.id === 'o1'));
});

test('rows are limited, and moving an overlay moves its row', () => {
  let state = addColumn(fresh(), 'g1').state;
  for (let i = 0; i < MAX_OVERLAYS; i += 1) state = addOverlay(state, 'g1', { picture }).state;
  assert.equal(addOverlay(state, 'g1', { picture }).overlayId, null);
  const before = state.groupings[0].overlayRows.map(r => r.id);
  state = moveOverlay(state, 'g1', before[0], 3);
  assert.deepEqual(state.groupings[0].overlayRows.map(r => r.id), [...before.slice(1), before[0]]);
});

test('move and remove columns; the last cannot go; one left collapses to a plain grouping', () => {
  let state = addColumn(addColumn(fresh(), 'g1', { name: 'B' }).state, 'g1', { name: 'C' }).state;
  state = moveColumn(state, 'g1', 'c3', 0);
  assert.deepEqual(columnsOf(state.groupings[0]).map(c => c.id), ['c3', 'c1', 'c2']);
  state = removeColumn(state, 'g1', 'c3');
  assert.equal(activeColumnId(state.groupings[0]), 'c1');
  state = removeColumn(state, 'g1', 'c1');
  assert.equal(state.groupings[0].columns, undefined);
  assert.equal(removeColumn(state, 'g1', 'c2'), state);
});

test('harvest round trip: normalising a saved record gives the same record', () => {
  let state = setLayerLook(fresh(), 'g1', 'l1', { swatchId: 'fire' });
  state = addOverlay(state, 'g1', { picture }).state;
  state = addColumn(state, 'g1', { name: 'B' }).state;
  state = setLayerLook(state, 'g1', 'l2', { swatchId: 'ocean' });
  const once = stored(state);
  assert.deepEqual(stored(once), once);
  assert.deepEqual(once.groupings[0].columns.map(c => Object.keys(c.looks)), [['l1'], ['l1', 'l2']]);
});

test('a layer removed leaves every column; split strips follow in every column', () => {
  let state = setStripLook(fresh(), 'g1', 'a', { swatchId: 'fire' });
  state = setLayerLook(state, 'g1', 'l2', { swatchId: 'ocean' });
  state = addColumn(state, 'g1').state;
  state = removeLayer(state, 'g1', 'l2');
  assert.deepEqual(state.groupings[0].columns.map(c => Object.keys(c.looks)), [[], []]);
  state = selectColumn(state, 'g1', 'c1');
  state = insertStripAfter(state, 'a', 'a2');
  assert.deepEqual(Object.keys(columnView(state, 'g1', 'c1').stripLooks).sort(), ['a', 'a2']);
  assert.deepEqual(Object.keys(columnView(state, 'g1', 'c2').stripLooks).sort(), ['a', 'a2']);
});

test('merge: structure-equal comps become columns, the playlist follows, and it is idempotent', () => {
  let state = setLayerLook(fresh(), 'g1', 'l1', { swatchId: 'fire' });
  state = addOverlay(state, 'g1', { picture, name: 'Rings', targets: ['layer:l1'] }).state;
  const copy = addGrouping(state, 'Night');
  let night = setLayerLook(copy, 'g2', copy.groupings[1].layers[0].id, { swatchId: 'ocean' });
  const nightLayer = night.groupings[1].layers[1].id;
  const other = { id: 'g9', name: 'Different', layers: [{ id: 'z1', name: 'Only', children: [{ stripId: 'a' }] }] };
  night = normalizeGroupings({ ...night, groupings: [...night.groupings, other] }, STRIPS);
  const playlist = [
    { id: 'comp-g1', type: 'comp', groupingId: 'g1' },
    { id: 'comp-g2', type: 'comp', groupingId: 'g2', changes: [{ id: 'c1', at: 1, layerId: nightLayer, swatchId: 'fire' }] },
    { id: 'comp-g9', type: 'comp', groupingId: 'g9' },
  ];
  const merged = mergeEqualComps(night, playlist);
  assert.deepEqual(merged.state.groupings.map(g => g.id), ['g1', 'g9']);
  assert.deepEqual(columnsOf(merged.state.groupings[0]).map(c => c.name), ['Tree', 'Night']);
  assert.equal(lookOf(merged.state, 'l1', 'g1', 'c1'), 'fire');
  assert.equal(lookOf(merged.state, 'l1', 'g1', 'c2'), 'ocean');
  assert.equal(columnView(merged.state, 'g1', 'c2').overlays[0].targets[0], 'layer:l1');
  assert.deepEqual(merged.playlist.map(e => [e.groupingId, e.columnId || null]), [['g1', null], ['g1', 'c2'], ['g9', null]]);
  assert.equal(merged.playlist[1].changes[0].layerId, 'l2');
  const again = mergeEqualComps(merged.state, merged.playlist);
  assert.equal(JSON.stringify(again.state), JSON.stringify(merged.state));
  assert.deepEqual(again.playlist, merged.playlist);
  assert.deepEqual(stored(merged.state), stored(stored(merged.state)));
});

test('merge leaves comps that differ in structure alone', () => {
  const state = normalizeGroupings({ groupings: [tree(), { id: 'g2', name: 'Other', layers: [{ id: 'm1', name: 'All', children: [{ stripId: 'a' }, { stripId: 'b' }] }] }] }, STRIPS);
  const result = mergeEqualComps(state, []);
  assert.equal(result.state, state);
});

test('recording keys name the comp', () => {
  const state = addColumn(fresh(), 'g1').state;
  assert.equal(compRecordingKey(columnView(state, 'g1', 'c2')), 'g1#c2');
  assert.equal(compRecordingKey(fresh().groupings[0]), 'g1');
  assert.deepEqual(parseCompRecordingKey('g1#c2'), { groupingId: 'g1', columnId: 'c2' });
});

test('a comp entry keeps its column through the playlist, the timeline and the card key', async () => {
  const { normalizeCardPlaylist, makeCompPlaylistItem } = await import('./cardPlaylist.js');
  const { timelineMoments } = await import('./timeline.js');
  const state = addColumn(setLayerLook(fresh(), 'g1', 'l1', { swatchId: 'fire' }), 'g1', { name: 'Night' }).state;
  const item = makeCompPlaylistItem(state.groupings[0], 'c2');
  assert.equal(item.columnId, 'c2');
  assert.equal(item.label, 'Tree Night');
  const list = normalizeCardPlaylist([item, { ...item, id: 'plain', columnId: undefined }], { groupingIds: ['g1'], allowEmpty: true });
  assert.deepEqual(list.map(e => e.columnId || null), ['c2', null]);
  const moments = timelineMoments(list, {}, { groupings: state });
  assert.equal(moments.moments[0].columnId, 'c2');
});
