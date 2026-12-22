import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOOK_PALETTES, canRecolour, normalizeLookPalette, planCardPalettes, recolouredPreviewId,
} from './lookPalette.js';
import { getPatternById } from './patternRegistry.js';
import { compile, evalPixel } from './patterns.js';
import { addBuiltSwatch, groupingsUseBankColours, normalizeGroupings, resolveLook, swatchOf, updateSwatch } from './groupings.js';
import { starterRecipe } from './patternBuilder.js';
import { BANK2_PATTERN_BY_ID, bank2PatternCode, bank2PreviewId } from './cardPatternBank2.js';
import { builtRecipeFor } from './builtPatternRegistry.js';
import { normalizeCardRuntimeConfig } from './cardRuntimeContract.js';

const ember = { id: 'ember', stops: LOOK_PALETTES[0].stops };
const base = () => normalizeGroupings({ groupings: [], swatches: {} });

test('built-in palettes are valid and named', () => {
  for (const palette of LOOK_PALETTES) {
    assert.ok(palette.name);
    assert.deepEqual(normalizeLookPalette(palette)?.stops, palette.stops);
    assert.ok(palette.stops.length >= 3 && palette.stops.length <= 6);
  }
  assert.equal(normalizeLookPalette({ stops: ['#000000'] }), null);
  assert.equal(normalizeLookPalette(null), null);
  assert.equal(normalizeLookPalette({ stops: Array(9).fill('#AABBCC') }).stops.length, 6);
});

test('only patterns that hold their colours as data take a palette', () => {
  assert.equal(canRecolour('jellyfish'), true);
  assert.equal(canRecolour('hearth'), true);
  assert.equal(canRecolour('aurora'), false);
  const kept = updateSwatch(base(), 'aurora', { palette: ember });
  assert.equal(swatchOf(kept, 'aurora').palette, undefined);
});

test('a bank swatch keeps its id and carries the stops; Original removes them', () => {
  const set = updateSwatch(base(), 'jellyfish', { palette: ember });
  const look = resolveLook(set, { swatchId: 'jellyfish' });
  assert.equal(look.patternId, 'jellyfish');
  assert.deepEqual(look.palette, ember.stops);
  assert.deepEqual(normalizeGroupings(set).swatches.jellyfish.palette, ember);
  const cleared = updateSwatch(set, 'jellyfish', { palette: null });
  assert.equal(resolveLook(cleared, { swatchId: 'jellyfish' }).palette, undefined);
});

test('a built swatch resolves to the same recipe in the chosen colours', () => {
  const made = addBuiltSwatch(base(), starterRecipe('ember-tide'), 'Mine');
  const own = swatchOf(made.state, made.swatchId).patternId;
  const set = updateSwatch(made.state, made.swatchId, { palette: ember });
  const look = resolveLook(set, { swatchId: made.swatchId });
  assert.notEqual(look.patternId, own);
  assert.equal(look.palette, undefined);
  assert.deepEqual(builtRecipeFor(look.patternId).palette, ember.stops);
  assert.deepEqual(builtRecipeFor(look.patternId).layers, builtRecipeFor(own).layers);
});

test('the preview samples the chosen stops the way the pattern samples its own', () => {
  const id = bank2PreviewId('jellyfish', ember.stops);
  assert.equal(recolouredPreviewId('jellyfish', ember), id);
  const entry = getPatternById(id);
  assert.deepEqual(entry.pal, ember.stops.slice(0, 4));
  assert.match(entry.code, /const PAL = \[\[28,7,3\]/);
  const frame = code => {
    const fn = compile(code).fn;
    return Array.from({ length: 30 }, (_, i) => {
      const out = evalPixel(fn, i, i / 29, 0, 12, 12, 30, null, 0, 0, {}, 'a', i / 29);
      return [out.r, out.g, out.b].map(Math.round);
    });
  };
  // Its own colours given back are the pattern itself; other colours are not.
  const own = BANK2_PATTERN_BY_ID.get('jellyfish').palette;
  assert.deepEqual(frame(bank2PatternCode('jellyfish', own)), frame(bank2PatternCode('jellyfish')));
  assert.notDeepEqual(frame(entry.code), frame(bank2PatternCode('jellyfish')));
});

test('the card gets a palette table only when it reports lookPalette', () => {
  const zones = [
    { id: 'a', patternId: 'jellyfish', palette: ember.stops },
    { id: 'b', patternId: 'jellyfish', palette: ember.stops },
    { id: 'c', patternId: 'ocean', palette: ember.stops },
    { id: 'd', patternId: 'hearth' },
  ];
  const looks = [{ id: 'x', zones: [zones[0]] }];
  const old = planCardPalettes({ zones, looks, capabilities: { patternBank: 3 } });
  assert.deepEqual(old.palettes, []);
  assert.ok(old.zones.every(zone => !('palette' in zone)));
  assert.ok(!('palette' in old.looks[0].zones[0]));

  const plan = planCardPalettes({ zones, looks, capabilities: { patternBank: 3, lookPalette: 1 } });
  assert.equal(plan.palettes.length, 1);
  assert.deepEqual(plan.palettes[0][0], [28, 7, 3]);
  assert.deepEqual(plan.zones.map(zone => zone.palette), [1, 1, undefined, undefined]);
  assert.equal(plan.looks[0].zones[0].palette, 1);

  const many = Array.from({ length: 9 }, (_, i) => ({ id: `z${i}`, patternId: 'jellyfish', palette: [`#00000${i}`, '#ffffff'] }));
  assert.throws(() => planCardPalettes({ zones: many, looks: [], capabilities: { lookPalette: 1 } }), /8 colour sets/);
});

test('the card config keeps the table and drops an index that names nothing', () => {
  const config = normalizeCardRuntimeConfig({
    led: { pixels: 10 },
    palettes: [[[1, 2, 3], [4, 5, 6]]],
    zones: [
      { id: 'a', patternId: 'jellyfish', palette: 1, ranges: [{ start: 0, count: 5 }] },
      { id: 'b', patternId: 'jellyfish', palette: 2, ranges: [{ start: 5, count: 5 }] },
    ],
  });
  assert.deepEqual(config.palettes, [[[1, 2, 3], [4, 5, 6]]]);
  assert.equal(config.zones[0].palette, 1);
  assert.equal(config.zones[1].palette, undefined);
  assert.equal('palettes' in normalizeCardRuntimeConfig({ led: { pixels: 10 } }), false);
});

test('Save to card knows when a playing bank swatch is recoloured', () => {
  const set = updateSwatch(base(), 'jellyfish', { palette: ember });
  assert.equal(groupingsUseBankColours(set), false);
  const playing = { ...set, groupings: [{ id: 'g', layers: [], stripLooks: { s1: { swatchId: 'jellyfish' } } }] };
  assert.equal(groupingsUseBankColours(playing), true);
});
