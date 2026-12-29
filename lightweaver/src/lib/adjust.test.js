import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustOwnLook, adjustRows, carryLooks, ownSwatchIdOf, patternOwnerRef, playOnRows, readAdjust, rowsInWords, setFlowOnLayers, uncoverRows } from './adjust.js';
import { addLayer, layerRef, normalizeGroupings, playLayerLook, playStripLook, setLayerMirror, stripRef, swatchOf } from './groupings.js';
import { addColumn } from './compColumns.js';

const strips = ['a', 'b', 'c', 'd'].map(id => ({ id, pixelCount: 5 }));
const ids = strips.map(strip => strip.id);
// Left[a, b] and Right[c, d].
function piece() {
  const left = addLayer(normalizeGroupings(null, strips), 'g1', { name: 'Left', refs: [stripRef('a'), stripRef('b')] });
  const right = addLayer(left.state, 'g1', { name: 'Right', refs: [stripRef('c'), stripRef('d')] });
  return { state: right.state, left: layerRef(left.layerId), right: layerRef(right.layerId) };
}
const g = state => state.groupings[0];
const plays = (state, ref) => readAdjust(state, 'g1', [ref], { stripIds: ids }).swatchIds[0];
const speedOf = (state, ref) => swatchOf(state, plays(state, ref))?.speed;

test('one click fills every selected row, layers and strips alike', () => {
  const { state, left } = piece();
  const next = playOnRows(state, 'g1', [stripRef('c'), left], 'ocean');
  assert.equal(ownSwatchIdOf(g(next), left), 'ocean');
  assert.equal(ownSwatchIdOf(g(next), stripRef('c')), 'ocean');
  assert.equal(ownSwatchIdOf(g(next), stripRef('d')), '');
});

test('only these: the selected rows move to a copy, everything else keeps its speed', () => {
  const { state, left, right } = piece();
  let next = playOnRows(state, 'g1', [left, right], 'ocean');
  next = adjustRows(next, 'g1', [left], { speed: 0.5 }, { stripIds: ids, place: 'Left' });
  assert.equal(speedOf(next, left), 0.5);
  assert.equal(speedOf(next, right), 1);
  assert.equal(swatchOf(next, plays(next, left)).name, 'Ocean, Left');
  // The next step of the same slider changes that copy instead of making another.
  const again = adjustRows(next, 'g1', [left], { speed: 0.4 }, { stripIds: ids });
  assert.equal(plays(again, left), plays(next, left));
  assert.equal(Object.keys(again.swatches).length, Object.keys(next.swatches).length);
});

test('a strip that follows its layer is adjusted by itself', () => {
  const { state, left } = piece();
  let next = playOnRows(state, 'g1', [left], 'ocean');
  assert.equal(plays(next, stripRef('a')), 'ocean');
  next = adjustRows(next, 'g1', [stripRef('a')], { hueShift: 20 }, { stripIds: ids });
  assert.equal(swatchOf(next, plays(next, stripRef('a'))).hueShift, 20);
  assert.equal(swatchOf(next, plays(next, stripRef('b'))).hueShift, 0);
});

test('a pattern nothing else plays is changed itself, with no copy', () => {
  const { state, left } = piece();
  const next = adjustRows(playOnRows(state, 'g1', [left], 'ocean'), 'g1', [left], { speed: 2 }, { stripIds: ids });
  assert.equal(plays(next, left), 'ocean');
  assert.equal(readAdjust(next, 'g1', [left], { stripIds: ids }).elsewhere, false);
});

test('every Ocean: all of them change, copies made by "only these" too, other patterns do not', () => {
  const { state, left, right } = piece();
  let next = playOnRows(playOnRows(state, 'g1', [left, right], 'ocean'), 'g1', [stripRef('d')], 'fire');
  next = adjustRows(next, 'g1', [left], { speed: 0.5 }, { stripIds: ids });
  next = adjustRows(next, 'g1', [right], { brightness: 0.4 }, { stripIds: ids, scope: 'every' });
  assert.equal(swatchOf(next, plays(next, left)).brightness, 0.4);
  assert.equal(swatchOf(next, plays(next, left)).speed, 0.5);
  assert.equal(swatchOf(next, plays(next, stripRef('c'))).brightness, 0.4);
  assert.equal(swatchOf(next, 'fire').brightness, 1);
});

test('another comp and a Moment that play the pattern keep it as it was', () => {
  const { state, left } = piece();
  const start = playOnRows(state, 'g1', [left], 'ocean');
  const { state: two } = addColumn(start, 'g1', { name: 'Second' });
  const tuned = adjustRows(two, 'g1', [left], { speed: 0.5 }, { stripIds: ids });
  assert.equal(swatchOf(tuned, 'ocean').speed, 1);
  assert.equal(speedOf(tuned, left), 0.5);
  const moment = adjustRows(start, 'g1', [left], { speed: 0.5 }, { stripIds: ids, playlist: [{ id: 'm', changes: [{ swatchId: 'ocean' }] }] });
  assert.equal(swatchOf(moment, 'ocean').speed, 1);
});

test('the whole piece with no pattern of its own adjusts what plays inside it', () => {
  const { state, left, right } = piece();
  let next = playOnRows(playOnRows(state, 'g1', [left], 'ocean'), 'g1', [right], 'fire');
  assert.deepEqual(readAdjust(next, 'g1', ['layer:whole'], { stripIds: ids }).swatchIds, ['ocean', 'fire']);
  next = adjustRows(next, 'g1', ['layer:whole'], { speed: 0.5 }, { stripIds: ids });
  assert.equal(speedOf(next, left), 0.5);
  assert.equal(speedOf(next, right), 0.5);
});

test('a covered row says so, takes no change, and comes to the front when asked', () => {
  const { state, left } = piece();
  const strip = playStripLook(state, 'g1', 'a', 'ocean');
  const covered = playLayerLook(strip, 'g1', left.slice(6), 'fire');
  const read = readAdjust(covered, 'g1', [stripRef('a')], { stripIds: ids });
  assert.deepEqual(read.playing, []);
  assert.deepEqual(read.covered, [{ ref: 'strip:a', swatchId: 'fire', from: left, waiting: 'ocean' }]);
  assert.equal(adjustRows(covered, 'g1', [stripRef('a')], { speed: 0.5 }, { stripIds: ids }), covered);
  assert.equal(ownSwatchIdOf(g(uncoverRows(covered, 'g1', read.covered)), stripRef('a')), 'ocean');
});

test('a mirror hands its pattern to the layer it copies', () => {
  const { state, left, right } = piece();
  const mirrored = setLayerMirror(playOnRows(state, 'g1', [left], 'ocean'), 'g1', right.slice(6), left.slice(6));
  assert.equal(patternOwnerRef(g(mirrored), stripRef('c')), left);
  assert.equal(plays(mirrored, right), 'ocean');
  assert.equal(plays(playOnRows(mirrored, 'g1', [stripRef('c')], 'fire'), left), 'fire');
});

test('flow on several layers, and rows in words', () => {
  const { state, left, right } = piece();
  const next = setFlowOnLayers(playOnRows(state, 'g1', [left, right], 'ocean'), 'g1', [left.slice(6), right.slice(6)], { kind: 'centre' });
  assert.deepEqual(g(next).layers.map(layer => layer.flow?.kind), ['centre', 'centre']);
  assert.equal(rowsInWords([left, stripRef('c')]), '1 layer and 1 strip');
  assert.equal(rowsInWords([stripRef('a'), stripRef('b'), stripRef('c')]), '3 strips');
});

test("adjusting the piece's own look puts it on the rows first, with its settings", () => {
  const { state, left } = piece();
  const next = adjustOwnLook(state, 'g1', [left], { patternId: 'ocean', speed: 0.7, brightness: 0.8 }, { speed: 0.3 }, { stripIds: ids });
  const swatch = swatchOf(next, plays(next, left));
  assert.deepEqual([swatch.patternId, swatch.speed, swatch.brightness], ['ocean', 0.3, 0.8]);
});

test('looks from before the first comp move onto its rows', () => {
  const { state, left } = piece();
  const one = carryLooks(state, 'g1', ids, () => ({ patternId: 'ocean', speed: 0.5 }));
  assert.equal(g(one).whole.look.swatchId, plays(one, left));
  assert.equal(speedOf(one, left), 0.5);
  const each = carryLooks(state, 'g1', ids, id => ({ patternId: id === 'a' ? 'fire' : 'ocean' }));
  assert.equal(swatchOf(each, plays(each, stripRef('a'))).patternId, 'fire');
  assert.equal(swatchOf(each, plays(each, stripRef('d'))).patternId, 'ocean');
  assert.equal(carryLooks(state, 'g1', ids, () => null), state);
});
