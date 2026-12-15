import assert from 'node:assert/strict';
import test from 'node:test';
import { builtPatternHash, normalizeBuiltPattern, sealBuiltPattern } from './builtPattern.js';
import { builtPatternToCode } from './builtPattern.js';
import { builtFromLabRecipe, labRecipeFromBuilt, lossSentence, recipeFromColours, toBuiltRecipe } from './patternConvert.js';
import { createPatternLabRecipe, normalizePatternLabRecipe } from './patternLabRecipe.js';

const COLOURS = ['#112233', '#445566', '#778899'];

test('a built source passes through with the same hash', () => {
  const recipe = recipeFromColours(COLOURS);
  const out = toBuiltRecipe({ kind: 'built', recipe });
  assert.equal(out.lossless, true);
  assert.deepEqual(out.lost, []);
  assert.equal(builtPatternHash(out.recipe), builtPatternHash(recipe));
  assert.deepEqual(out.recipe, sealBuiltPattern(recipe));
});

test('an invalid built source reports nothing carried over', () => {
  const out = toBuiltRecipe({ kind: 'built', recipe: { palette: ['#000000'], layers: [] } });
  assert.equal(out.recipe, null);
  assert.equal(out.lossless, false);
  assert.match(lossSentence(out.lost), /could not be read/);
});

test('coded, shape and journey sources keep colours and lose movement and shape', () => {
  for (const kind of ['coded', 'shape', 'journey']) {
    const out = toBuiltRecipe({ kind, patternId: 'aurora', palette: COLOURS });
    assert.equal(out.lossless, false);
    assert.deepEqual(out.lost, ['movement', 'shape']);
    assert.deepEqual(out.recipe.palette, COLOURS);
    assert.ok(normalizeBuiltPattern(out.recipe), 'recipe is playable');
    assert.ok(builtPatternToCode(out.recipe).includes('PAL'));
  }
});

test('too few colours fall back to the default palette', () => {
  const fallback = recipeFromColours(undefined).palette;
  assert.ok(fallback.length >= 2);
  assert.deepEqual(recipeFromColours(['#ffffff']).palette, fallback);
});

test('loss sentences are plain', () => {
  assert.equal(lossSentence([]), '');
  assert.equal(lossSentence(['movement', 'shape']),
    'This keeps the colours. The movement is new, because that pattern is a program.');
  const lab = lossSentence(['evolution', 'layers', 'journey']);
  assert.match(lab, /slow evolution over time, the extra Lab layers and the colour journey/);
  assert.ok(!/\u2014|\u2013/.test(lab));
});

test('a built recipe makes a valid Lab recipe and comes back losslessly', () => {
  const recipe = recipeFromColours(COLOURS);
  const lab = labRecipeFromBuilt(recipe, { name: 'Dusk' });
  assert.equal(lab.base.kind, 'built');
  assert.equal(lab.name, 'Dusk');
  assert.match(lab.base.patternId, /^built:/);
  assert.deepEqual(normalizePatternLabRecipe(lab), lab, 'normalising twice changes nothing');
  const back = builtFromLabRecipe(lab);
  assert.equal(back.lossless, true);
  assert.equal(builtPatternHash(back.recipe), builtPatternHash(recipe));
});

test('a malformed built base is rejected', () => {
  assert.throws(() => createPatternLabRecipe({ base: { kind: 'built', recipe: { palette: [], layers: [] } } }), /built/i);
});

test('Lab colour edits of the same length change what plays', () => {
  const lab = labRecipeFromBuilt(recipeFromColours(COLOURS));
  const edited = normalizePatternLabRecipe({ ...lab, palette: ['#ff0000', '#00ff00', '#0000ff'] });
  assert.notEqual(edited.base.patternId, lab.base.patternId);
  assert.deepEqual(builtFromLabRecipe(edited).recipe.palette, ['#ff0000', '#00ff00', '#0000ff']);
});

test('lossless only with no layers, evolution, journey, default macros and whole piece', () => {
  const lab = labRecipeFromBuilt(recipeFromColours(COLOURS));
  const check = change => builtFromLabRecipe({ ...lab, ...change });
  assert.deepEqual(check({ evolution: { ...lab.evolution, enabled: true } }).lost, ['evolution']);
  assert.deepEqual(check({ macros: { ...lab.macros, color: 0.9 } }).lost, ['macros']);
  assert.deepEqual(check({ targets: [{ kind: 'section', id: 'a' }] }).lost, ['sections']);
  assert.equal(check({ macros: { ...lab.macros, color: 0.9 } }).lossless, false);
});

test('a coded Lab recipe converts with the colours only', () => {
  const out = builtFromLabRecipe(createPatternLabRecipe({ palette: COLOURS }));
  assert.equal(out.lossless, false);
  assert.deepEqual(out.lost.slice(0, 2), ['movement', 'shape']);
  assert.deepEqual(out.recipe.palette, COLOURS);
});

test('short hex colours are kept, not dropped', () => {
  const out = toBuiltRecipe({ kind: 'coded', patternId: 'aurora', palette: ['#f00', '#0F0', '#00ff00'] });
  assert.deepEqual(out.recipe.palette, ['#ff0000', '#00ff00', '#00ff00']);
  assert.deepEqual(out.lost, ['movement', 'shape']);
});

test('an unreadable palette says the colours are new too', () => {
  const out = toBuiltRecipe({ kind: 'coded', patternId: 'aurora', palette: ['rgb(1,2,3)', 'tomato', '#12'] });
  assert.deepEqual(out.lost, ['colours', 'movement', 'shape']);
  assert.match(lossSentence(out.lost), /colours could not be read/);
  assert.doesNotMatch(lossSentence(out.lost), /This keeps the colours/);
});

test('Lab base settings and mixed looks are reported as lost', () => {
  const lab = createPatternLabRecipe({ palette: COLOURS });
  const withParams = builtFromLabRecipe({ ...lab, base: { ...lab.base, params: { speed: 2 } } });
  assert.ok(withParams.lost.includes('settings'));
  assert.match(lossSentence(withParams.lost), /pattern settings you changed/);
  const look = { patternId: 'aurora', speed: 1, brightness: 1 };
  const mixed = builtFromLabRecipe({ ...lab, base: { ...lab.base, sectionMix: { version: 1, defaultLook: look,
    sections: [{ id: 's', stripIds: ['a'], look }] } } });
  assert.ok(mixed.lost.includes('sectionMix'));
  assert.match(lossSentence(mixed.lost), /different looks for different parts/);
});
