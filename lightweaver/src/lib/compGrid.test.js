import test from 'node:test';
import assert from 'node:assert/strict';
import { addColumn, columnView, selectColumn, setCellLook, setOverlayCell } from './compColumns.js';
import { addOverlay, MAX_OVERLAYS } from './overlays.js';
import { normalizeGroupings, setLayerLook } from './groupings.js';
import { registerTakes } from './paintTake.js';
import { patternRowOf,
  FULL_OVERLAYS_SENTENCE, compChoices, firstEmptyOverlayRow, gridLayerRows, gridOverlayRows, gridSummary, headerDropIndex, layerCell, overlayCellNote, placeTakeCell,
} from './compGrid.js';

const STRIPS = [{ id: 'a', pixelCount: 4 }, { id: 'b', pixelCount: 4 }, { id: 'c', pixelCount: 4 }];
const tree = () => ({ id: 'g1', name: 'Tree', layers: [
  { id: 'l1', name: 'Top', children: [{ stripId: 'a' }, { id: 'l1a', name: 'Inner', children: [{ stripId: 'b' }] }] },
  { id: 'l2', name: 'Kal', effect: 'kaleidoscope', sides: 4, children: [{ stripId: 'c' }] },
] });
const fresh = () => normalizeGroupings({ groupings: [tree()] }, STRIPS);
const picture = { mode: 'sweep', speed: 0 };
const cell = { picture, blend: 'add', amount: 1 };

test('layer rows follow the panel order, skip strips, tag kaleidoscopes and name the parent', () => {
  const rows = gridLayerRows(fresh().groupings[0]);
  assert.deepEqual(rows.map(row => [row.id, row.depth, row.parentName, row.sides]), [['l1', 0, '', 0], ['l1a', 1, 'Top', 0], ['l2', 0, '', 4]]);
});

test('a layer cell is a look, off, follows its parent or plays as wired', () => {
  let state = fresh();
  const rows = gridLayerRows(state.groupings[0]);
  assert.deepEqual(layerCell(state.groupings[0], rows[1]), { kind: 'follows', name: 'Top' });
  state = setLayerLook(state, 'g1', 'l1', { swatchId: 'fire' });
  assert.deepEqual(layerCell(state.groupings[0], rows[0]), { kind: 'look', swatchId: 'fire' });
  state = setCellLook(state, 'g1', 'c1', 'l1', 'off');
  assert.equal(layerCell(state.groupings[0], rows[0]).kind, 'off');
});

test('another comp has its own look for a layer', () => {
  let state = setLayerLook(fresh(), 'g1', 'l1', { swatchId: 'fire' });
  const made = addColumn(state, 'g1', { name: 'Night' });
  state = setCellLook(made.state, 'g1', made.columnId, 'l1', { swatchId: 'ocean' });
  const rows = gridLayerRows(state.groupings[0]);
  assert.equal(layerCell(columnView(state, 'g1', 'c1'), rows[0]).swatchId, 'fire');
  assert.equal(layerCell(columnView(state, 'g1', made.columnId), rows[0]).swatchId, 'ocean');
});

test('overlay notes: blend unless Add, fold that differs, repeat', () => {
  registerTakes({ t1: { id: 't1', name: 'T', fold: 4, colour: [255, 255, 255], brush: 'trail', durationMs: 1000, events: [{ kind: 'tap', t: 100, x: 1, y: 1 }] } });
  assert.equal(overlayCellNote({ blend: 'add', picture: { mode: 'take', takeId: 't1', fold: 4, every: 0 } }), '');
  assert.equal(overlayCellNote({ blend: 'cover', picture: { mode: 'take', takeId: 't1', fold: 8, every: 30 } }), 'Cover \u00B7 fold 8 \u00B7 every 30 s');
  assert.equal(overlayCellNote({ blend: 'add', picture }), '');
});

test('placeTakeCell fills the open comp\'s first empty row before making a new one', () => {
  let state = addOverlay(fresh(), 'g1', { picture }).state;
  const made = addColumn(state, 'g1', { name: 'Two' });
  state = setOverlayCell(made.state, 'g1', made.columnId, gridOverlayRows(made.state.groupings[0])[0].id, null);
  assert.equal(gridOverlayRows(state.groupings[0]).length, 1, 'the row stays while comp one has a cell');
  const row = firstEmptyOverlayRow(state, 'g1');
  assert.equal(row.id, gridOverlayRows(state.groupings[0])[0].id);
  const placed = placeTakeCell(state, 'g1', cell);
  assert.equal(placed.rowId, row.id);
  assert.equal(placed.columnId, made.columnId);
  assert.equal(gridOverlayRows(placed.state.groupings[0]).length, 1, 'no new row');
  assert.equal(columnView(placed.state, 'g1', 'c1').overlays.length, 1);
  assert.equal(columnView(placed.state, 'g1', made.columnId).overlays[0].picture.mode, 'sweep');
});

test('placeTakeCell makes a new row, and says full at the limit without changing anything', () => {
  let state = fresh();
  for (let n = 0; n < MAX_OVERLAYS; n += 1) {
    const placed = placeTakeCell(state, 'g1', cell);
    assert.ok(placed.rowId && !placed.full);
    state = placed.state;
  }
  const full = placeTakeCell(state, 'g1', cell);
  assert.equal(full.full, true);
  assert.equal(full.rowId, null);
  assert.equal(full.state, state);
  assert.match(FULL_OVERLAYS_SENTENCE, /^This comp has 4 overlays\. Remove one to add this take; it is saved in Yours\.$/);
});

test('compChoices lists one entry for one comp and Arrangement > Comp for several', () => {
  let state = fresh();
  assert.deepEqual(compChoices(state), [{ id: 'g1', name: 'Tree' }]);
  const made = addColumn(state, 'g1', { name: 'Night' });
  state = selectColumn(made.state, 'g1', 'c1');
  assert.deepEqual(compChoices(state).map(item => [item.id, item.columnId, item.name]), [['g1', 'c1', 'Tree \u203A Tree'], ['g1', made.columnId, 'Tree \u203A Night']]);
});

test('summary and header drop index', () => {
  assert.equal(gridSummary({ takes: 1, comps: 4 }), '1 take \u00B7 4 comps');
  const rects = [0, 100, 200].map(left => ({ left, width: 100 }));
  assert.equal(headerDropIndex(rects, 260, 0), 2);
  assert.equal(headerDropIndex(rects, 10, 2), 0);
  assert.equal(headerDropIndex(rects, 120, 1), 1);
});

test('a comp with columns keeps its overlay rows through a save and read (the tree copy is not read twice)', () => {
  const state = placeTakeCell(addColumn(fresh(), 'g1', { name: 'Night' }).state, 'g1', cell);
  assert.ok(state.rowId);
  const again = normalizeGroupings(JSON.parse(JSON.stringify(state.state)), STRIPS);
  assert.deepEqual(gridOverlayRows(again.groupings[0]).map(row => row.id), [state.rowId]);
  assert.equal(columnView(again, 'g1', state.columnId).overlays.length, 1);
  assert.equal((columnView(again, 'g1', 'c1').overlays || []).length, 0);
});

test('a pattern dropped on a mirrored layer goes to the layer it copies', () => {
  const grouping = { layers: [{ id: 'a', children: [] }, { id: 'b', mirrorOf: 'a', children: [] }, { id: 'c', mirrorOf: 'gone', children: [] }] };
  assert.equal(patternRowOf(grouping, 'b'), 'a');
  assert.equal(patternRowOf(grouping, 'a'), 'a');
  assert.equal(patternRowOf(grouping, 'c'), 'c');
  assert.equal(patternRowOf(grouping, 'whole'), 'whole');
});
