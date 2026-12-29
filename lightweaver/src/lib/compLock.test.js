import test from 'node:test';
import assert from 'node:assert/strict';
import { activeColumnId, addColumn, columnView, columnsOf, hasColumns, removeColumn, selectColumn, setCellLook, setOverlayCell } from './compColumns.js';
import { allLayers, groupRows, groupingsForProject, normalizeGroupings, patternStateOf, playWholeLook, removeLayer, removeSwatch, resolveGrouping, setLayerLook, setStripLook, swatchOf, updateSwatch, duplicateSwatch } from './groupings.js';
import { addOverlay, removeOverlay } from './overlays.js';
import { columnLocked, guardLockedComps, keepComp, nextCompName, setColumnLocked } from './compLock.js';

const STRIPS = [{ id: 'a', pixelCount: 4 }, { id: 'b', pixelCount: 4 }];
const fresh = () => setLayerLook(normalizeGroupings({ groupings: [{ id: 'g1', name: 'Tree', layers: [
  { id: 'l1', name: 'Top', children: [{ stripId: 'a' }] }, { id: 'l2', name: 'Bottom', children: [{ stripId: 'b' }] },
] }] }, STRIPS), 'g1', 'l1', { swatchId: 'fire' });
const played = (state, columnId) => { const view = resolveGrouping(state, columnView(state, 'g1', columnId)); return JSON.stringify([view.layers.map(l => [l.look?.patternId, l.look?.speed, l.lookOn]), Object.entries(view.stripLooks).map(([k, v]) => [k, v.patternId, v.speed]), view.overlays || []]); };
const write = (state, change) => normalizeGroupings(guardLockedComps(state, change(state)), STRIPS);
const g = state => state.groupings[0];

test('New locks the comp you like and carries on in an open copy', () => {
  const made = keepComp(fresh(), 'g1');
  assert.equal(columnLocked(g(made.state), made.keptId), true);
  assert.equal(columnLocked(g(made.state), made.columnId), false);
  assert.equal(activeColumnId(g(made.state)), made.columnId);
  assert.equal(played(made.state, made.keptId), played(made.state, made.columnId));
  const again = keepComp(made.state, 'g1');
  assert.equal(columnsOf(g(again.state)).length, 3);
  assert.deepEqual(g(again.state).columns.map(c => Boolean(c.locked)), [true, true, false]);
  assert.deepEqual(normalizeGroupings(JSON.parse(JSON.stringify(groupingsForProject(again.state, STRIPS))), STRIPS), again.state, 'the lock is saved');
});

test('playing the locked whole-piece look again after saving TEST selects it without adding a comp', () => {
  const original = playWholeLook(fresh(), 'g1', { swatchId: 'aurora' });
  const { state, keptId, columnId } = keepComp(original, 'g1');
  const testLook = write(state, s => playWholeLook(s, 'g1', { swatchId: 'forge' }));
  const saved = normalizeGroupings(JSON.parse(JSON.stringify(groupingsForProject(testLook, STRIPS))), STRIPS);
  const selected = write(saved, s => selectColumn(s, 'g1', keptId));
  assert.deepEqual(g(selected).columns.map(c => c.id), [keptId, columnId]);
  assert.equal(activeColumnId(g(selected)), keptId);
  assert.equal(columnLocked(g(selected), keptId), true);
  assert.equal(g(selected).whole.look.swatchId, 'aurora');
  assert.equal(g(write(selected, s => selectColumn(s, 'g1', columnId))).whole.look.swatchId, 'forge');
  const edited = write(selected, s => playWholeLook(s, 'g1', { swatchId: 'ocean' }));
  assert.equal(g(edited).columns.length, 3, 'a real edit still needs a separate copy');
  assert.equal(g(edited).whole.look.swatchId, 'ocean');
  assert.equal(g(edited).columns.find(c => c.id === keptId).whole.look.swatchId, 'aurora');
});

test('a change to the open copy leaves the locked comp alone', () => {
  const { state, keptId, columnId } = keepComp(fresh(), 'g1');
  const next = write(state, s => setLayerLook(s, 'g1', 'l1', { swatchId: 'ocean' }));
  assert.equal(columnsOf(g(next)).length, 2);
  assert.equal(played(next, keptId), played(state, keptId));
  assert.notEqual(played(next, columnId), played(state, columnId));
});

for (const [what, change] of [
  ['a layer pattern', s => setLayerLook(s, 'g1', 'l2', { swatchId: 'ocean' })],
  ['a strip pattern', s => setStripLook(s, 'g1', 'b', { swatchId: 'ocean' })],
  ['an overlay', s => addOverlay(s, 'g1', { picture: { mode: 'sweep', speed: 0 } }).state],
  ['a cell of the sheet', s => setCellLook(s, 'g1', 'c1', 'l1', 'off')],
]) {
  test(`changing ${what} of a locked comp goes into a new copy, which opens`, () => {
    const made = keepComp(fresh(), 'g1');
    const open = selectColumn(made.state, 'g1', made.keptId);
    const next = write(open, change);
    assert.equal(played(next, made.keptId), played(open, made.keptId));
    assert.equal(columnsOf(g(next)).length, 3);
    const openId = activeColumnId(g(next));
    assert.ok(![made.keptId, made.columnId].includes(openId));
    assert.equal(columnLocked(g(next), openId), false);
    assert.equal(columnLocked(g(next), made.keptId), true);
    const wanted = change(setColumnLocked(open, 'g1', made.keptId, false));
    assert.equal(played(next, openId), played(wanted, made.keptId), 'the copy has the change');
  });
}

test('writing a locked comp that is not open keeps it, and opens the new copy', () => {
  const made = keepComp(fresh(), 'g1');
  const next = write(made.state, s => setCellLook(s, 'g1', made.keptId, 'l1', { swatchId: 'ocean' }));
  assert.equal(played(next, made.keptId), played(made.state, made.keptId));
  assert.equal(played(next, made.columnId), played(made.state, made.columnId));
  assert.equal(g(next).layers[0].look.swatchId, 'ocean');
});

test('taking the last overlay off a locked comp keeps its row', () => {
  const start = addOverlay(fresh(), 'g1', { picture: { mode: 'sweep', speed: 0 } });
  const made = keepComp(start.state, 'g1');
  let state = write(made.state, s => setOverlayCell(s, 'g1', made.columnId, start.overlayId, null));
  state = selectColumn(state, 'g1', made.keptId);
  const next = write(state, s => removeOverlay(s, 'g1', start.overlayId));
  assert.equal(played(next, made.keptId), played(state, made.keptId));
  assert.equal(g(next).overlays, undefined);
});

test('tuning a pattern changes the open comp, not the locked one', () => {
  const made = keepComp(fresh(), 'g1');
  let next = made.state;
  for (const speed of [0.9, 0.7, 0.5]) next = write(next, s => updateSwatch(s, 'fire', { speed }));
  assert.equal(played(next, made.keptId), played(made.state, made.keptId));
  assert.equal(resolveGrouping(next, columnView(next, 'g1', made.columnId)).layers[0].look.speed, 0.5);
  assert.equal(columnsOf(g(next)).length, 2, 'no extra comp');
  assert.equal(Object.values(next.swatches).filter(s => s.name).length, 1, 'one kept swatch, not one per step');
});

test('tuning while the locked comp is open carries on in a copy', () => {
  const made = keepComp(fresh(), 'g1');
  const open = selectColumn(made.state, 'g1', made.keptId);
  const next = write(open, s => updateSwatch(s, 'fire', { speed: 0.5 }));
  assert.equal(played(next, made.keptId), played(open, made.keptId));
  assert.notEqual(activeColumnId(g(next)), made.keptId);
  assert.equal(resolveGrouping(next, g(next)).layers[0].look.speed, 0.5);
});

test('deleting a swatch a locked comp plays keeps it there', () => {
  const copy = duplicateSwatch(fresh(), 'fire', 'Mine');
  const base = updateSwatch(setLayerLook(copy.state, 'g1', 'l1', { swatchId: copy.swatchId }), copy.swatchId, { speed: 0.4 });
  const made = keepComp(base, 'g1');
  const next = write(made.state, s => removeSwatch(s, copy.swatchId));
  assert.ok(swatchOf(next, copy.swatchId));
  assert.equal(played(next, made.keptId), played(made.state, made.keptId));
});

test('an unlocked comp changes again, and the last locked comp stays locked', () => {
  const made = keepComp(fresh(), 'g1');
  const open = setColumnLocked(selectColumn(made.state, 'g1', made.keptId), 'g1', made.keptId, false);
  const next = write(open, s => setLayerLook(s, 'g1', 'l1', { swatchId: 'ocean' }));
  assert.equal(columnsOf(g(next)).length, 2);
  assert.equal(g(next).layers[0].look.swatchId, 'ocean');
  const alone = removeColumn(made.state, 'g1', made.columnId);
  assert.equal(hasColumns(g(alone)), true);
  assert.equal(columnLocked(g(alone), made.keptId), true);
});

test('deleting a layer is for every comp, and makes no copy', () => {
  const made = keepComp(setLayerLook(fresh(), 'g1', 'l2', { swatchId: 'ocean' }), 'g1');
  const next = write(made.state, s => removeLayer(s, 'g1', 'l2'));
  assert.equal(columnsOf(g(next)).length, 2);
});

test('a project with no locked comp passes through untouched', () => {
  const state = addColumn(fresh(), 'g1').state;
  const changed = setLayerLook(state, 'g1', 'l1', { swatchId: 'ocean' });
  assert.equal(guardLockedComps(state, changed), changed);
  assert.equal(nextCompName(state), 'Comp 3');
});

test('a pattern on the whole piece of a locked comp goes into a copy', () => {
  const made = keepComp(fresh(), 'g1');
  const open = selectColumn(made.state, 'g1', made.keptId);
  const next = write(open, s => playWholeLook(s, 'g1', { swatchId: 'ocean' }));
  assert.equal(g(next).columns.find(c => c.id === made.keptId).whole, undefined);
  assert.equal(g(next).whole.look.swatchId, 'ocean');
  assert.equal(patternStateOf(g(next), 'layer:l1'), 'waiting');
});

test('grouping layers while a locked comp is open leaves its picture alone', () => {
  const made = keepComp(setLayerLook(fresh(), 'g1', 'l2', { swatchId: 'ocean' }), 'g1');
  const open = selectColumn(made.state, 'g1', made.keptId);
  const next = write(open, s => groupRows(s, 'g1', { refs: ['layer:l1', 'layer:l2'], name: 'Both' }).state);
  const kept = columnView(next, 'g1', made.keptId);
  const layers = Object.fromEntries(allLayers(kept.layers).map(l => [l.id, l]));
  assert.equal(patternStateOf(kept, 'layer:l1'), 'playing');
  assert.equal(patternStateOf(kept, 'layer:l2'), 'playing');
  assert.equal(layers.l1.look.swatchId, 'fire');
  assert.equal(columnsOf(g(next)).length, 3);
});
