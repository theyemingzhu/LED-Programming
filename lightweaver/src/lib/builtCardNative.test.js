import test from 'node:test';
import assert from 'node:assert/strict';
import {
  builtCarrierLook, builtCarrierLooks, builtRouteId, builtRoutesInZones, cardPlaysBuiltNatively,
  isBuiltRouteId, normalizeLayeredNativeRecipe,
} from './builtCardNative.js';
import { builtPatternId, sealBuiltPattern } from './builtPattern.js';
import { addBuiltSwatch, normalizeGroupings, setLayerLook } from './groupings.js';
import { exploreWall } from './exploreGenerator.js';
import { compRecordingReason } from './compOverlayRecording.js';
import { resolveGrouping } from './groupings.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const strips = [
  { id: 'a', name: 'a', pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 0 })) },
  { id: 'b', name: 'b', pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 40 })) },
];
const wiring = makeDefaultWiring(strips);
const compiledWiring = compileWiring({ wiring, strips });
const recipes = exploreWall({ seed: 7, count: 2 }).map(item => item.recipe);

function groupingsWith(...recipeList) {
  let state = normalizeGroupings({
    activeId: 'g1',
    groupings: [{ id: 'g1', name: 'Fence', layers: [
      { id: 'l1', name: 'Top', look: { patternId: 'aurora' }, children: [{ stripId: 'a' }] },
      { id: 'l2', name: 'Bottom', look: { patternId: 'aurora' }, children: [{ stripId: 'b' }] },
    ] }],
  }, strips);
  const ids = [];
  recipeList.forEach((recipe, index) => {
    const made = addBuiltSwatch(state, recipe, `Ember ${index}`);
    state = setLayerLook(made.state, 'g1', index ? 'l2' : 'l1', { swatchId: made.swatchId });
    ids.push(made.swatchId);
  });
  return state;
}

const build = (groupings, cardCapabilities, extra = {}) => buildCardRuntimePackageFromProject({
  projectId: 'built-native', projectName: 'Built', strips, wiring, compiledWiring, groupings, cardCapabilities,
  standaloneController: { playlist: [] }, ...extra,
});

test('the route id is lw- plus the content hash, and matches the sealed recipe id', () => {
  const sealed = sealBuiltPattern(recipes[0]);
  assert.equal(builtRouteId(builtPatternId(sealed)), sealed.id);
  assert.equal(isBuiltRouteId(sealed.id), true);
  assert.equal(builtRouteId('aurora'), '');
});

test('only a card that reports shapePatterns plays built patterns itself', () => {
  assert.equal(cardPlaysBuiltNatively({ shapePatterns: 1 }), true);
  assert.equal(cardPlaysBuiltNatively({}), false);
  assert.equal(cardPlaysBuiltNatively(null), false);
});

test('the carrier look is a procedural look whose recipe is the sealed layered recipe', () => {
  const carrier = builtCarrierLook(recipes[0]);
  const sealed = sealBuiltPattern(recipes[0]);
  assert.equal(carrier.id, sealed.id);
  assert.equal(carrier.preset, sealed.id);
  assert.equal(carrier.mode, 'procedural');
  assert.deepEqual(carrier.nativeRecipe, sealed);
  assert.equal(carrier.nativeRecipe.kind, undefined, 'a layered recipe has no kind');
});

test('the recipe JSON has exactly the keys the firmware parser reads', () => {
  const recipe = builtCarrierLook(recipes[0]).nativeRecipe;
  assert.deepEqual(Object.keys(recipe).sort(), ['id', 'layers', 'palette', 'seed', 'version']);
  assert.equal(recipe.version, 1);
  assert.ok(recipe.id.length >= 1 && recipe.id.length <= 64);
  assert.ok(recipe.palette.length >= 2 && recipe.palette.length <= 8);
  assert.ok(recipe.palette.every(color => /^#[0-9a-f]{6}$/.test(color)));
  assert.ok(recipe.layers.length >= 1 && recipe.layers.length <= 3);
  for (const layer of recipe.layers) {
    assert.ok(['solid', 'palette', 'wave', 'fastled-noise', 'hash-sparkle'].includes(layer.source.node));
    assert.deepEqual(Object.keys(layer.source).sort(),
      ['brightness', 'colorIndex', 'density', 'frequency', 'node', 'phase', 'scale', 'speed']);
    assert.ok(['add', 'max', 'multiply', 'crossfade'].includes(layer.blend));
    assert.ok(layer.opacity >= 0 && layer.opacity <= 1);
    assert.ok(layer.transforms.length <= 4 && layer.modulators.length <= 2);
    for (const modulator of layer.modulators) assert.deepEqual(Object.keys(modulator).sort(), ['depth', 'node', 'offset', 'rate', 'seed']);
  }
  assert.ok(JSON.stringify(recipe).length <= 3968, 'fits the card recipe byte limit');
  assert.deepEqual(normalizeLayeredNativeRecipe(recipe), recipe, 'normalising the sealed recipe changes nothing');
});

test('a recipe that cannot be sealed is refused', () => {
  assert.throws(() => normalizeLayeredNativeRecipe({ version: 1, palette: ['#ff0000'], layers: [] }), RangeError);
  assert.equal(builtCarrierLook({ palette: [], layers: [] }), null);
});

test('carriers are made once per distinct route, and a route already a look is not repeated', () => {
  const state = groupingsWith(recipes[0], recipes[1]);
  const built = state.built;
  const ids = Object.keys(built).map(hash => `lw-${hash}`);
  const result = builtCarrierLooks({ routes: [...ids, ids[0]].filter((id, i, all) => all.indexOf(id) === i), built, existingLooks: [] });
  assert.equal(result.ok, true);
  assert.equal(result.looks.length, 2);
  const again = builtCarrierLooks({ routes: ids, built, existingLooks: [{ id: ids[0] }] });
  assert.equal(again.looks.length, 1);
});

test('too many looks, or an unknown recipe, is a refusal the caller falls back from', () => {
  const state = groupingsWith(recipes[0]);
  const route = Object.keys(state.built).map(hash => `lw-${hash}`)[0];
  const full = Array.from({ length: 32 }, (_, i) => ({ id: `look-${i}` }));
  assert.deepEqual(builtCarrierLooks({ routes: [route], built: state.built, existingLooks: full }), { ok: false, reason: 'limit' });
  assert.deepEqual(builtCarrierLooks({ routes: [route], built: {}, existingLooks: [] }), { ok: false, reason: 'recipe' });
});

test('builtRoutesInZones finds route ids across zone lists and ignores everything else', () => {
  const route = sealBuiltPattern(recipes[0]).id;
  assert.deepEqual(builtRoutesInZones([{ patternId: route }, { patternId: 'aurora' }], [{ patternId: route }], undefined), [route]);
});

test('with the capability: zones name the carrier and the project holds one deduplicated carrier per recipe', () => {
  const state = groupingsWith(recipes[0], recipes[1]);
  const pkg = build(state, { shapePatterns: 1 });
  const routes = Object.keys(state.built).map(hash => `lw-${hash}`);
  const zoneIds = pkg.config.zones.map(zone => zone.patternId);
  for (const route of routes) assert.ok(zoneIds.includes(route), `${route} in ${zoneIds}`);
  assert.equal(zoneIds.includes('aurora') && zoneIds.some(id => id.startsWith('built')), false);
  const carriers = pkg.config.looks.filter(look => look.nativeRecipe);
  assert.deepEqual(carriers.map(look => look.id).sort(), [...routes].sort());
  for (const carrier of carriers) {
    assert.equal(carrier.mode, 'procedural');
    assert.equal(carrier.preset, carrier.id);
    assert.equal(carrier.nativeRecipe.id, carrier.id);
    assert.equal(carrier.nativeRecipe.kind, undefined);
  }
  assert.equal(pkg.config.looks.length, new Set(pkg.config.looks.map(look => look.id)).size, 'no duplicate look ids');
  assert.ok(!pkg.config.looks[0].nativeRecipe, 'a carrier never takes the first look');
});

test('the same recipe on two layers makes one carrier', () => {
  let state = groupingsWith(recipes[0]);
  const swatchId = Object.keys(state.swatches).find(id => state.swatches[id].patternId?.startsWith('built:'));
  state = setLayerLook(state, 'g1', 'l2', { swatchId });
  const pkg = build(state, { shapePatterns: 1 });
  assert.equal(pkg.config.looks.filter(look => look.nativeRecipe).length, 1);
});

test('without the capability: the old stand-in pattern, and no carrier', () => {
  const state = groupingsWith(recipes[0]);
  const pkg = build(state, {});
  assert.equal(pkg.config.looks.some(look => look.nativeRecipe), false);
  assert.equal(pkg.config.zones.some(zone => /^lw-/.test(zone.patternId)), false);
  assert.equal(pkg.config.zones.some(zone => zone.patternId.startsWith('built')), false);
});

test('carriers that would not fit fall back to the stand-in instead of failing the save', () => {
  const state = groupingsWith(recipes[0], recipes[1]);
  const many = Array.from({ length: 31 }, (_, i) => ({ id: `p${i}`, type: 'pattern', patternId: 'aurora', label: `P${i}`, enabled: true }));
  const pkg = build(state, { shapePatterns: 1 }, { standaloneController: { playlist: many } });
  assert.equal(pkg.config.looks.some(look => look.nativeRecipe), false);
  assert.equal(pkg.config.zones.some(zone => /^lw-/.test(zone.patternId)), false);
});

test('a comp that only has an Explore pattern needs no recording when the card plays it, a flow still does', () => {
  const state = groupingsWith(recipes[0]);
  const grouping = resolveGrouping(state, state.groupings[0]);
  assert.equal(compRecordingReason(grouping), 'a pattern from Explore');
  assert.equal(compRecordingReason(grouping, { builtNative: true }), '');
});
