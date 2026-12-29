import test from 'node:test';
import assert from 'node:assert/strict';
import { addBuiltSwatch, builtRecipeOfSwatch, customSwatches, swatchOf } from './groupings.js';
import { playOnRows, readAdjust } from './adjust.js';
import { addLayer, starterRecipe, withPalette } from './patternBuilder.js';
import { ideasFor } from './ideas.js';
import { characterOf, freeName, keepAs, playIdea, reworkRows, withCharacter, yoursOf } from './rework.js';

const layer = (id, stripId) => ({ id, name: id, mirrorOf: null, look: null, children: [{ stripId }] });
const base = () => {
  const looks = { a: { swatchId: 'ocean' }, b: { swatchId: 'ocean' } };
  return {
    version: 3, activeId: 'g', swatches: {},
    groupings: [{
      id: 'g', name: 'Piece', stripLooks: {}, overlayRows: [], columnId: 'c',
      layers: [layer('a', 's1'), layer('b', 's2')].map(item => ({ ...item, look: looks[item.id] })),
      columns: [{ id: 'c', name: 'Comp', looks, stripLooks: {}, cells: {} }],
    }],
  };
};
const playing = (state, ref) => readAdjust(state, 'g', [ref], { stripIds: ['s1', 's2'] }).swatchIds[0];
const SEA = ['#001122', '#0088aa', '#aaffff'];

test('an idea that is passed by leaves nothing behind, a kept one stays', () => {
  const [one, two, three] = ideasFor({ parent: starterRecipe('sea-mist') });
  const first = playIdea(base(), 'g', ['layer:a'], one);
  assert.equal(playing(first.state, 'layer:a'), first.swatchId);
  assert.equal(playing(first.state, 'layer:b'), 'ocean');
  const second = playIdea(first.state, 'g', ['layer:a'], two, { passing: first.swatchId });
  assert.deepEqual(customSwatches(second.state).map(swatch => swatch.name), [two.name]);
  const third = playIdea(second.state, 'g', ['layer:a'], three, { passing: null });
  assert.equal(customSwatches(third.state).length, 2);
});

test('reworking a fixed pattern makes a new version in its colors, only where it was asked', () => {
  const { state, swatchId } = reworkRows(base(), 'g', ['layer:a'], 'ocean', recipe => addLayer(recipe, 'sparkle'), { palette: SEA, stripIds: ['s1', 's2'] });
  assert.equal(playing(state, 'layer:a'), swatchId);
  assert.equal(playing(state, 'layer:b'), 'ocean');
  assert.deepEqual(builtRecipeOfSwatch(state, swatchId).palette, SEA);
});

test('reworking a pattern that plays elsewhere too leaves the other one alone', () => {
  const added = addBuiltSwatch(base(), starterRecipe('sea-mist'), 'Mist');
  const both = playOnRows(added.state, 'g', ['layer:a', 'layer:b'], added.swatchId);
  const { state, swatchId } = reworkRows(both, 'g', ['layer:a'], added.swatchId, recipe => withPalette(recipe, SEA), { stripIds: ['s1', 's2'] });
  assert.notEqual(swatchId, added.swatchId);
  assert.deepEqual(builtRecipeOfSwatch(state, swatchId).palette, SEA);
  assert.equal(playing(state, 'layer:b'), added.swatchId);
  assert.notDeepEqual(builtRecipeOfSwatch(state, added.swatchId).palette, SEA);
});

test('keep gives what plays a name of its own, which then shows under Yours', () => {
  assert.equal(yoursOf(base()).length, 0);
  const { state, swatchId } = keepAs(base(), 'g', ['layer:a'], 'ocean', 'Slow ocean', { stripIds: ['s1', 's2'] });
  assert.deepEqual(yoursOf(state).map(swatch => swatch.name), ['Slow ocean']);
  assert.equal(playing(state, 'layer:a'), swatchId);
  assert.equal(swatchOf(state, swatchId).patternId, 'ocean');
  assert.equal(freeName(state, 'slow ocean'), 'slow ocean 2');
});

test('a character is read back as the one that was picked', () => {
  const recipe = addLayer(starterRecipe('sea-mist'), 'sparkle');
  for (const id of ['quiet', 'balanced', 'bold']) assert.equal(characterOf(withCharacter(recipe, id)), id);
});
