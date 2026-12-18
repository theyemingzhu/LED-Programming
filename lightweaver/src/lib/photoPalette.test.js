import test from 'node:test';
import assert from 'node:assert/strict';
import { coloursFromPixels, downscaleSize, labToRgb, photoRecipe, rgbToLab } from './photoPalette.js';
import { normalizeBuiltPattern } from './builtPattern.js';

const fill = (parts) => {
  const out = [];
  for (const [rgb, n] of parts) for (let i = 0; i < n; i += 1) out.push(rgb[0], rgb[1], rgb[2], 255);
  return Uint8ClampedArray.from(out);
};
const hex = c => c.toLowerCase();

test('Lab round trip is close', () => {
  for (const rgb of [[255, 120, 0], [10, 200, 90], [128, 128, 128]]) {
    const back = labToRgb(rgbToLab(...rgb));
    back.forEach((v, i) => assert.ok(Math.abs(v - rgb[i]) <= 1));
  }
});

test('a sunset gives five colours in the same order every time', () => {
  const px = fill([[[250, 200, 60], 200], [[240, 120, 40], 200], [[200, 40, 80], 200], [[110, 40, 140], 200], [[40, 30, 90], 200]]);
  const a = coloursFromPixels(px);
  const b = coloursFromPixels(px);
  assert.deepEqual(a, b);
  assert.equal(a.length, 5);
  a.forEach(c => assert.match(c, /^#[0-9a-f]{6}$/));
});

test('near-black and near-white are dropped when colour is present', () => {
  const px = fill([[[0, 0, 0], 600], [[255, 255, 255], 300], [[220, 60, 40], 200], [[40, 90, 220], 200]]);
  const colours = coloursFromPixels(px);
  assert.equal(colours.length, 2);
  assert.ok(!colours.includes('#000000') && !colours.includes('#ffffff'));
});

test('a mostly black picture still gives colours', () => {
  const px = fill([[[0, 0, 0], 900], [[250, 250, 250], 100]]);
  assert.ok(coloursFromPixels(px).length >= 2);
});

test('one flat colour gives a darker and a lighter shade', () => {
  const colours = coloursFromPixels(fill([[[200, 80, 60], 400]]));
  assert.equal(colours.length, 2);
  assert.notEqual(colours[0], colours[1]);
});

test('transparent and empty pictures', () => {
  assert.deepEqual(coloursFromPixels(new Uint8ClampedArray(0)), []);
  assert.deepEqual(coloursFromPixels(Uint8ClampedArray.from([255, 0, 0, 0])), []);
});

test('similar colours merge', () => {
  const px = fill([[[200, 40, 40], 300], [[204, 44, 42], 300], [[30, 60, 200], 300]]);
  assert.equal(coloursFromPixels(px).length, 2);
});

test('downscale keeps the shape and never grows', () => {
  assert.deepEqual(downscaleSize(4000, 3000), { width: 96, height: 72 });
  assert.deepEqual(downscaleSize(50, 20), { width: 50, height: 20 });
});

test('photoRecipe is a valid built recipe, stable per palette', () => {
  const palette = ['#f2a33a', '#e0603a', '#b02a5a', '#6a2a8a', '#2a2a6a'];
  const recipe = photoRecipe(palette);
  assert.ok(normalizeBuiltPattern(recipe));
  assert.deepEqual(recipe.palette, palette);
  assert.deepEqual(photoRecipe(palette), recipe);
  assert.equal(photoRecipe(['#ffffff']), null);
  void hex;
});
