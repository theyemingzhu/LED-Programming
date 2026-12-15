import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBuiltPattern, builtPatternToCode, renderBuiltPattern } from './builtPattern.js';
import {
  GRADIENTS, LAYER_KINDS, STARTERS, addLayer, layerControls, moveLayer, newLayer, recipeFromColours,
  removeLayerAt, setLayerKind, speedFromSlider, sliderFromSpeed, starterRecipe, surpriseFrom, updateLayer,
  withLayerControls, withPalette,
} from './patternBuilder.js';
import { addBuiltSwatch, buildFromSwatch, normalizeGroupings, setLayerLook, setSwatchRecipe, swatchOf } from './groupings.js';

test('every starter is a playable recipe in the card shape', () => {
  for (const starter of STARTERS) {
    const recipe = starterRecipe(starter.id);
    assert.ok(recipe, starter.id);
    assert.deepEqual(normalizeBuiltPattern(recipe), recipe, `${starter.id} is canonical`);
    assert.ok(recipe.layers.length >= 1 && recipe.layers.length <= 3);
    assert.equal(recipe.layers[0].blend, 'crossfade', 'the base covers black');
    assert.ok(builtPatternToCode(recipe).length > 0);
    const lit = renderBuiltPattern(recipe, 40, 3).reduce((sum, v) => sum + v, 0);
    assert.ok(lit > 40 * 3 * 20, `${starter.id} is not dark`);
  }
});

test('gradients have two to eight stops', () => {
  for (const g of GRADIENTS) assert.ok(g.palette.length >= 2 && g.palette.length <= 8, g.id);
});

test('controls read back what was written', () => {
  for (const kind of LAYER_KINDS) {
    if (kind.id === 'solid') continue;
    const layer = withLayerControls(newLayer(kind.id, 4), { size: 60, speed: 40, travels: 'left', amount: 55, where: { start: 0.2, end: 0.7 } });
    const recipe = normalizeBuiltPattern({ palette: ['#000000', '#ffffff'], layers: [layer] });
    const read = layerControls(recipe.layers[0]);
    assert.equal(read.kind, kind.id);
    assert.ok(Math.abs(read.size - 60) <= (kind.id === 'wave' ? 5 : 1), `${kind.id} size ${read.size}`);
    assert.ok(Math.abs(read.speed - 40) <= 1, `${kind.id} speed ${read.speed}`);
    assert.equal(read.travels, 'left');
    assert.equal(read.amount, 55);
    assert.deepEqual(read.where, { start: 0.2, end: 0.7 });
  }
});

test('travels: both ways folds the line, still stops it, whole line drops the mask', () => {
  const both = withLayerControls(newLayer('glow'), { travels: 'both' });
  assert.ok(both.transforms.some(t => t.node === 'mirror'));
  assert.ok(both.source.speed > 0);
  const still = withLayerControls(both, { travels: 'still' });
  assert.equal(still.source.speed, 0);
  assert.ok(!still.transforms.some(t => t.node === 'mirror'));
  const right = withLayerControls(still, { travels: 'right' });
  assert.ok(right.source.speed > 0, 'leaving still restores a gentle speed');
  const masked = withLayerControls(right, { where: { start: 0.3, end: 0.6 } });
  assert.equal(masked.mask.node, 'linear-mask');
  assert.equal(withLayerControls(masked, { where: { start: 0, end: 1 } }).mask, undefined);
});

test('speed slider is monotonic and round trips', () => {
  let last = -1;
  for (let v = 0; v <= 100; v += 5) {
    const s = speedFromSlider(v);
    assert.ok(s > last);
    last = s;
    assert.ok(Math.abs(sliderFromSpeed(s) - v) < 1);
  }
});

test('layer edits keep the limits and the base', () => {
  let recipe = starterRecipe('still-glow');
  recipe = addLayer(recipe, 'wave');
  recipe = addLayer(recipe, 'sparkle');
  assert.equal(recipe.layers.length, 3);
  assert.equal(addLayer(recipe, 'cloud').layers.length, 3, 'three at most');
  const moved = moveLayer(recipe, 0, 2);
  assert.equal(moved.layers[0].source.node, 'wave');
  assert.equal(moved.layers[0].blend, 'crossfade');
  assert.notEqual(moved.layers[2].blend, 'crossfade', 'the old base mixes in when moved up');
  let one = removeLayerAt(removeLayerAt(recipe, 2), 1);
  assert.equal(removeLayerAt(one, 0).layers.length, 1, 'never empty');
  one = setLayerKind(one, 0, 'cloud');
  assert.equal(one.layers[0].source.node, 'fastled-noise');
  const louder = updateLayer(one, 0, { amount: 40 });
  assert.equal(louder.layers[0].opacity, 0.4);
});

test('a new palette keeps solid colours on a stop that exists', () => {
  const recipe = starterRecipe('candle');
  const two = withPalette(recipe, ['#000000', '#ff0000']);
  assert.ok(two.layers.every(l => l.source.colorIndex <= 1));
  assert.equal(withPalette(recipe, ['#000000']), recipe, 'one colour is refused');
});

test('a coded pattern starts from its own colours', () => {
  const recipe = recipeFromColours(['#112233', '#445566', '#778899']);
  assert.deepEqual(recipe.palette, ['#112233', '#445566', '#778899']);
});

test('surprise stays a playable recipe and can keep the colours', () => {
  const recipe = starterRecipe('aurora');
  const next = surpriseFrom(recipe, 7, { keepColours: true });
  assert.ok(normalizeBuiltPattern(next));
  assert.deepEqual(next.palette, recipe.palette);
});

function project() {
  return normalizeGroupings({
    groupings: [{ id: 'g1', name: 'Comp', layers: [{ id: 'l1', name: 'Ring', children: [] }] }],
    activeId: 'g1',
  });
}

test('setSwatchRecipe swaps the recipe, keeps the swatch and drops the old recipe', () => {
  const made = addBuiltSwatch(project(), starterRecipe('aurora'), 'Mine');
  let state = setLayerLook(made.state, 'g1', 'l1', { swatchId: made.swatchId });
  const before = swatchOf(state, made.swatchId).patternId;
  state = setSwatchRecipe(state, made.swatchId, starterRecipe('starfield'));
  const after = swatchOf(state, made.swatchId);
  assert.notEqual(after.patternId, before);
  assert.equal(after.name, 'Mine');
  assert.deepEqual(Object.keys(state.built), [after.patternId.slice(6)]);
  assert.equal(state.groupings[0].layers[0].look.swatchId, made.swatchId);
  assert.ok(normalizeGroupings(state).swatches[made.swatchId], 'survives a reload');
});

test('buildFromSwatch moves the users of a coded pattern onto the new built swatch', () => {
  let state = setLayerLook(project(), 'g1', 'l1', { swatchId: 'aurora' });
  const made = buildFromSwatch(state, 'aurora', starterRecipe('aurora'), 'Aurora built');
  state = made.state;
  assert.ok(made.swatchId);
  assert.equal(state.groupings[0].layers[0].look.swatchId, made.swatchId);
  assert.equal(swatchOf(state, made.swatchId).name, 'Aurora built');
});
