import test from 'node:test';
import assert from 'node:assert/strict';
import { ideasFor } from './ideas.js';
import { starterRecipe, withPalette } from './patternBuilder.js';

const parent = starterRecipe('sea-mist');
const colors = tiles => tiles.map(tile => tile.recipe.palette.join());

test('six ideas, the same six for the same turn, and six others for the next', () => {
  const first = ideasFor({ parent });
  assert.equal(first.length, 6);
  assert.equal(new Set(first.map(tile => tile.id)).size, 6);
  assert.deepEqual(ideasFor({ parent }), first);
  const next = ideasFor({ parent, turn: 1 }).map(tile => tile.id);
  assert.ok(next.every(id => !first.some(tile => tile.id === id)));
});

test('keep its colors keeps every color, keep its motion every speed', () => {
  for (const palette of colors(ideasFor({ parent, keepColors: true }))) assert.equal(palette, parent.palette.join());
  for (const tile of ideasFor({ parent, keepMotion: true })) assert.equal(tile.recipe.layers[0].source.speed, parent.layers[0].source.speed);
});

test('colors of any kind can be kept, also ones the generator would never pick', () => {
  const white = withPalette(parent, ['#ffffff', '#ff0000', '#ffffff']);
  assert.equal(ideasFor({ parent: white, keepColors: true }).length, 6);
});

test('calmer moves slower and livelier faster than the pattern they start from', () => {
  const pace = way => Math.abs(ideasFor({ parent, way, keepMotion: true })[0].recipe.layers[0].source.speed);
  assert.ok(pace('calmer') < pace(''));
  assert.ok(pace('livelier') > pace(''));
});

test('warmer turns blue toward amber: more red than blue', () => {
  const sum = (tiles, at) => tiles.flatMap(tile => tile.recipe.palette).reduce((total, color) => total + parseInt(color.slice(at, at + 2), 16), 0);
  const warm = ideasFor({ parent, way: 'warmer' });
  assert.ok(sum(warm, 1) > sum(warm, 5));
});

test('without one pattern to start from, a mood still gives six', () => {
  for (const way of ['', 'calmer', 'warmer', 'livelier', 'surprise']) assert.equal(ideasFor({ way }).length, 6, way);
});
