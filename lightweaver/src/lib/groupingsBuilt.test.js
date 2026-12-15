import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeGrouping, addBuiltSwatch, builtRecipeOfSwatch, customSwatches, groupingHasBuiltPatterns,
  groupingsAreEmpty, groupingsForProject, normalizeGroupings, resolveLook, setLayerLook, swatchOf, removeSwatch,
} from './groupings.js';
import { builtPatternId, sealBuiltPattern } from './builtPattern.js';
import { builtPatternEntry } from './builtPatternRegistry.js';
import { getPatternById } from './patternRegistry.js';
import { compile } from './patterns.js';
import { exploreWall } from './exploreGenerator.js';
import { captureOriginals, closeExplore, exploreTargets, keepTile, tryTile } from './exploreSession.js';

const strips = [{ id: 's-a' }, { id: 's-b' }, { id: 's-c' }];
const base = () => normalizeGroupings({
  activeId: 'g1',
  groupings: [{ id: 'g1', name: 'One', seeded: true, layers: [
    { id: 'l1', name: 'Top', children: [{ stripId: 's-a' }], look: { swatchId: 'aurora' } },
    { id: 'l2', name: 'Bottom', children: [{ stripId: 's-b' }] },
    { id: 'l3', name: 'Echo', mirrorOf: 'l1', children: [{ stripId: 's-c' }] },
  ], stripLooks: {} }],
}, strips);
const wall = exploreWall({ seed: 4 });
const tile = index => wall[index];

test('keeping a recipe makes a named custom swatch the preview can read', () => {
  const made = addBuiltSwatch(base(), tile(0).recipe, tile(0).name);
  const swatch = swatchOf(made.state, made.swatchId);
  assert.equal(swatch.custom, true);
  assert.equal(swatch.name, tile(0).name);
  assert.equal(swatch.patternId, tile(0).id);
  assert.deepEqual(builtRecipeOfSwatch(made.state, made.swatchId), sealBuiltPattern(tile(0).recipe));
  // the registry now resolves the id to source code that compiles
  const pattern = getPatternById(tile(0).id);
  assert.ok(pattern.code.length > 100);
  assert.equal(compile(pattern.code).error, null);
  assert.deepEqual(builtPatternEntry(tile(0).id).pal, tile(0).recipe.palette);
  // keeping it twice is the same swatch; a second name clash gets a number
  assert.equal(addBuiltSwatch(made.state, tile(0).recipe, 'x').swatchId, made.swatchId);
  const clash = addBuiltSwatch(made.state, tile(1).recipe, tile(0).name);
  assert.equal(swatchOf(clash.state, clash.swatchId).name, `${tile(0).name} 2`);
});

test('a kept recipe survives save and reload, and an unused one does not', () => {
  const made = addBuiltSwatch(base(), tile(2).recipe, tile(2).name);
  const played = setLayerLook(made.state, 'g1', 'l2', made.swatchId);
  const saved = JSON.parse(JSON.stringify(groupingsForProject(played, strips)));
  assert.ok(saved.built && Object.keys(saved.built).length === 1);
  const again = normalizeGroupings(saved, strips);
  assert.deepEqual(again, normalizeGroupings(again, strips));
  assert.equal(resolveLook(again, activeGrouping(again).layers[1].look).patternId, tile(2).id);
  // a recipe nothing points at is dropped, and a swatch whose recipe is missing is a dead link
  assert.equal(normalizeGroupings({ ...saved, swatches: {} }, strips).built, undefined);
  const noRecipe = normalizeGroupings({ ...saved, built: {} }, strips);
  assert.equal(customSwatches(noRecipe).length, 0);
  assert.equal(activeGrouping(noRecipe).layers[1].look, null);
  // a recipe filed under the wrong key is refused
  const wrong = normalizeGroupings({ ...saved, built: { zzzz: Object.values(saved.built)[0] } }, strips);
  assert.equal(customSwatches(wrong).length, 0);
  assert.equal(groupingsAreEmpty(made.state), false);
  assert.equal(base().built, undefined);
});

test('removing a built swatch clears the looks that played it', () => {
  const made = addBuiltSwatch(base(), tile(3).recipe, tile(3).name);
  const played = setLayerLook(made.state, 'g1', 'l2', made.swatchId);
  const removed = removeSwatch(played, made.swatchId);
  assert.equal(activeGrouping(removed).layers[1].look, null);
  assert.equal(normalizeGroupings(removed, strips).built, undefined);
});

test('groupingHasBuiltPatterns sees layer looks and strip looks', () => {
  const plain = base();
  assert.equal(groupingHasBuiltPatterns(plain, activeGrouping(plain)), false);
  const made = addBuiltSwatch(plain, tile(0).recipe, tile(0).name);
  assert.equal(groupingHasBuiltPatterns(made.state, activeGrouping(made.state)), false, 'kept but not played');
  const onLayer = setLayerLook(made.state, 'g1', 'l2', made.swatchId);
  assert.equal(groupingHasBuiltPatterns(onLayer, activeGrouping(onLayer)), true);
  const resolvedLook = { swatchId: made.swatchId };
  assert.equal(groupingHasBuiltPatterns(made.state, { layers: [], stripLooks: { 's-a': resolvedLook } }), true);
});

test('targets: selected layers, a mirror stands for its source, one strip, else the whole piece', () => {
  const grouping = activeGrouping(base());
  assert.deepEqual(exploreTargets(grouping, { layerIds: ['l2'] }), [{ kind: 'layer', id: 'l2' }]);
  assert.deepEqual(exploreTargets(grouping, { layerIds: ['l3'] }), [{ kind: 'layer', id: 'l1' }]);
  assert.deepEqual(exploreTargets(grouping, { stripIds: ['s-b'] }), [{ kind: 'strip', id: 's-b' }]);
  assert.deepEqual(exploreTargets(grouping, { looseStripIds: ['s-z'] }), [
    { kind: 'layer', id: 'l1' }, { kind: 'layer', id: 'l2' }, { kind: 'strip', id: 's-z' }]);
});

test('a visit puts everything back unless a tile is starred', () => {
  const start = base();
  const grouping = activeGrouping(start);
  const targets = exploreTargets(grouping, { layerIds: ['l1', 'l2'] });
  const originals = captureOriginals(grouping, targets);
  const first = tryTile(start, 'g1', targets, tile(0));
  const second = tryTile(first.state, 'g1', targets, tile(1));
  const layers = activeGrouping(second.state).layers;
  assert.equal(swatchOf(second.state, layers[0].look.swatchId).patternId, tile(1).id);
  assert.equal(swatchOf(second.state, layers[1].look.swatchId).patternId, tile(1).id);
  const visited = [tile(0).id, tile(1).id];
  // close without a star
  const closed = normalizeGroupings(closeExplore(second.state, 'g1', originals, { visited, kept: [], tried: tile(1).id }), strips);
  assert.deepEqual(closed, start);
  // close with the tried tile starred: it stays applied and is the only swatch left
  const starred = normalizeGroupings(closeExplore(second.state, 'g1', originals, { visited, kept: [tile(1).id], tried: tile(1).id }), strips);
  assert.equal(customSwatches(starred).length, 1);
  assert.equal(customSwatches(starred)[0].patternId, tile(1).id);
  assert.equal(swatchOf(starred, activeGrouping(starred).layers[1].look.swatchId).patternId, tile(1).id);
  // starring another tile keeps its swatch but restores the looks
  const kept = keepTile(second.state, tile(0));
  assert.ok(kept.swatchId);
  const other = normalizeGroupings(closeExplore(kept.state, 'g1', originals, { visited, kept: [tile(0).id], tried: tile(1).id }), strips);
  assert.equal(customSwatches(other).length, 1);
  assert.equal(customSwatches(other)[0].patternId, tile(0).id);
  assert.equal(activeGrouping(other).layers[0].look.swatchId, 'aurora');
  assert.equal(activeGrouping(other).layers[1].look, null);
});

test('builtPatternId matches what tiles carry', () => {
  assert.equal(builtPatternId(tile(0).recipe), tile(0).id);
});
