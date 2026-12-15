import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPatternLabLayerCount, PATTERN_LAB_MAX_LAYERS, PATTERN_LAB_RECIPE_VERSION, createPatternLabRecipe, normalizePatternLabRecipe } from './patternLabRecipe.js';

test('creates the complete v2 recipe contract with a stable caller-supplied ID', () => {
  const recipe = createPatternLabRecipe({ id: 'dawn-tide', name: 'Dawn Tide' });
  assert.equal(PATTERN_LAB_RECIPE_VERSION, 2);
  assert.equal(PATTERN_LAB_MAX_LAYERS, 3);
  assert.equal(recipe.version, 2);
  assert.equal(recipe.id, 'dawn-tide');
  assert.equal(recipe.name, 'Dawn Tide');
  assert.deepEqual(recipe.base, { kind: 'lightweaver-pattern', patternId: 'aurora', params: {} });
  assert.equal(recipe.palette.length, 4);
  assert.deepEqual(recipe.macros, { color: .5, movement: .5, shape: .5, texture: .5 });
  assert.deepEqual(recipe.playback, { brightness: .575, speed: 1.125 });
  assert.deepEqual(recipe.evolution, {
    enabled: true,
    character: 'slow-bloom',
    durationSeconds: 600,
    change: .35,
    dynamics: { dynamicRange: .55, rareEventStrength: .4 },
  });
  assert.equal(recipe.seed, 1);
  assert.deepEqual(recipe.layers, []);
  assert.deepEqual(recipe.targets, [{ kind: 'whole-piece', id: 'all' }]);
  assert.deepEqual(recipe.requirements, []);
  assert.deepEqual(recipe.provenance, []);
});

test('generates a non-empty ID that remains stable through normalization', () => {
  const recipe = createPatternLabRecipe();
  assert.match(recipe.id, /^pattern-lab-/);
  assert.equal(normalizePatternLabRecipe(recipe).id, recipe.id);
});

test('bounds creative values and does not mutate the source', () => {
  const source = { version: 2, id: 'bounded', name: 'Bounded', palette: ['#111111'],
    macros: { color: -2, movement: 2, shape: .25, texture: Number.NaN, energy: .75 },
    playback: { brightness: -2, speed: 4 },
    evolution: {
      enabled: true,
      character: 'tidal',
      durationSeconds: 1200,
      change: -1,
      dynamics: { dynamicRange: 2, rareEventStrength: -1 },
    },
    layers: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  const before = structuredClone(source);
  const recipe = normalizePatternLabRecipe(source);
  assert.deepEqual(source, before);
  assert.deepEqual(recipe.palette, ['#111111', '#111111']);
  assert.deepEqual(recipe.macros, { color: 0, movement: 1, shape: .25, texture: .5 });
  assert.deepEqual(recipe.playback, { brightness: 0, speed: 2 });
  assert.equal(recipe.evolution.durationSeconds, 900);
  assert.equal(recipe.evolution.change, 0);
  assert.deepEqual(recipe.evolution.dynamics, { dynamicRange: 1, rareEventStrength: 0 });
  assert.deepEqual(recipe.layers.map(layer => layer.id), [1, 2, 3]);
});

test('rejects a fourth layer instead of silently changing the recipe', () => {
  const layers = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  assert.throws(
    () => assertPatternLabLayerCount(layers),
    { name: 'RangeError', message: 'Pattern Lab supports at most 3 layers' },
  );
  assert.throws(
    () => normalizePatternLabRecipe({ version: 1, id: 'too-many-layers', layers }),
    { name: 'RangeError', message: 'Pattern Lab supports at most 3 layers' },
  );
});

test('repairs missing and duplicate legacy layer IDs deterministically', () => {
  const old = { version: 2, id: 'old-stack', layers: [{ name: 'A' }, { id: 'same' }, { id: 'same' }] };
  const once = normalizePatternLabRecipe(old);
  assert.deepEqual(once.layers.map(layer => layer.id), ['layer-legacy-old-stack-0', 'same', 'layer-legacy-old-stack-2']);
  assert.deepEqual(normalizePatternLabRecipe(once), once);
  assert.equal(old.layers[0].id, undefined);
});

test('applies lower bounds, truncates palettes, and fills nested defaults', () => {
  const palette = Array.from({ length: 10 }, (_, i) => `#00000${i}`);
  const recipe = normalizePatternLabRecipe({ version: 1, id: 'minimums', name: 'Minimums', base: { patternId: 'ocean' }, palette, evolution: { durationSeconds: 2 } });
  assert.deepEqual(recipe.base, { kind: 'lightweaver-pattern', patternId: 'ocean', params: {} });
  assert.equal(recipe.palette.length, 8);
  assert.equal(recipe.evolution.durationSeconds, 300);
  assert.equal(recipe.evolution.character, 'slow-bloom');
});

test('preserves unknown top-level and nested fields', () => {
  const recipe = normalizePatternLabRecipe({ version: 2, id: 'future', name: 'Future', futureTop: { enabled: true },
    base: { kind: 'field', patternId: 'custom', params: {}, futureBase: 'kept' },
    macros: { futureMacro: .9 },
    playback: { futurePlayback: 'kept' },
    evolution: { futureClock: { period: 37 }, dynamics: { futureDynamics: 11 } },
    layers: [{ id: 'one', futureLayer: true }], targets: [{ kind: 'section', id: 'outer', futureTarget: true }],
    requirements: [{ capability: 'noise-v2', futureRequirement: 2 }], provenance: [{ source: 'fastled', futureProvenance: 'commit' }] });
  assert.deepEqual(recipe.futureTop, { enabled: true });
  assert.equal(recipe.base.futureBase, 'kept');
  assert.equal(recipe.macros.futureMacro, .9);
  assert.equal(recipe.playback.futurePlayback, 'kept');
  assert.deepEqual(recipe.evolution.futureClock, { period: 37 });
  assert.equal(recipe.evolution.dynamics.futureDynamics, 11);
  assert.equal(recipe.layers[0].futureLayer, true);
  assert.equal(recipe.targets[0].futureTarget, true);
  assert.equal(recipe.requirements[0].futureRequirement, 2);
  assert.equal(recipe.provenance[0].futureProvenance, 'commit');
});

test('rejects unsupported major versions', () => {
  assert.throws(() => normalizePatternLabRecipe({ version: 0, id: 'past' }), /unsupported pattern lab recipe version: 0/i);
  assert.throws(() => normalizePatternLabRecipe({ version: '3.1', id: 'future' }), /unsupported pattern lab recipe version/i);
});

test('normalizes scalar and array fields to safe defaults', () => {
  const recipe = normalizePatternLabRecipe({ version: 1, id: ' stable-id ', name: ' Quiet Bloom ', palette: null, seed: -1, targets: null, requirements: 'bad', provenance: null });
  assert.equal(recipe.id, 'stable-id');
  assert.equal(recipe.name, 'Quiet Bloom');
  assert.equal(recipe.seed, 0xffffffff);
  assert.equal(recipe.palette.length, 4);
  assert.deepEqual(recipe.targets, [{ kind: 'whole-piece', id: 'all' }]);
  assert.deepEqual(recipe.requirements, []);
  assert.deepEqual(recipe.provenance, []);
});

test('migrates v1 controls without mutation and is idempotent', () => {
  const source = {
    version: 1,
    id: 'migrated',
    name: 'Migrated',
    macros: { color: .2, movement: .5, shape: .6, texture: .7, energy: .5, extensionMacro: .9 },
    evolution: { enabled: true, character: 'wandering', durationSeconds: 700, change: .4, extensionEvolution: true },
    extension: { kept: true },
  };
  const before = structuredClone(source);
  const result = normalizePatternLabRecipe(source);

  assert.deepEqual(source, before);
  assert.equal(result.version, 2);
  assert.deepEqual(result.macros, {
    color: .2,
    movement: .5,
    shape: .6,
    texture: .7,
    extensionMacro: .9,
  });
  assert.deepEqual(result.playback, { brightness: .575, speed: 1.125 });
  assert.deepEqual(result.evolution.dynamics, { dynamicRange: .55, rareEventStrength: .4 });
  assert.equal(result.evolution.extensionEvolution, true);
  assert.deepEqual(result.extension, { kept: true });
  assert.deepEqual(normalizePatternLabRecipe(result), result);
});

test('migrates v1 movement and energy endpoints with the exact formulas', () => {
  const cases = [
    [0, 0, .25, .15, .1, 0],
    [.5, .5, 1.125, .575, .55, .4],
    [1, 1, 2, 1, 1, .8],
  ];
  for (const [movement, energy, speed, brightness, dynamicRange, rareEventStrength] of cases) {
    const result = normalizePatternLabRecipe({
      version: 1,
      id: `migration-${movement}`,
      macros: { color: .2, movement, shape: .6, texture: .7, energy },
    });
    assert.equal(result.playback.speed, speed);
    assert.equal(result.playback.brightness, brightness);
    assert.equal(result.evolution.dynamics.dynamicRange, dynamicRange);
    assert.equal(result.evolution.dynamics.rareEventStrength, rareEventStrength);
    assert.equal(Object.hasOwn(result.macros, 'energy'), false);
  }
});

test('preserves a normalized color journey and linked source metadata', () => {
  const sourceLook = { id: 'look-7', label: 'Amber room', defaultLook: { patternId: 'solid' }, sectionLooks: [] };
  const sourceLookBaseline = { palette: ['#aa5500'], macros: { color: .4 } };
  const recipe = createPatternLabRecipe({
    id: 'journey',
    base: { kind: 'color-journey', id: 'slow-color-drift' },
    journey: {
      stops: [
        { id: 'amber', color: '#f2a65a', holdMs: 30_000, fadeMs: 90_000 },
        { id: 'violet', color: '#6d4cc7', holdMs: 30_000, fadeMs: 90_000 },
        { id: 'blue', color: '#3478c9', holdMs: 30_000, fadeMs: 90_000 },
      ],
      motionSpeedSeconds: 22,
    },
    sourceLook,
    sourceLookBaseline,
  });
  assert.equal(recipe.base.kind, 'color-journey');
  assert.equal(recipe.journey.motionSpeedSeconds, 22);
  assert.equal(recipe.journey.stops.length, 3);
  assert.deepEqual(recipe.sourceLook, sourceLook);
  assert.deepEqual(recipe.sourceLookBaseline, sourceLookBaseline);
  assert.notEqual(recipe.sourceLook, sourceLook);
  assert.deepEqual(normalizePatternLabRecipe(recipe), recipe);
});

test('imported mixed base requires finite speed and brightness without changing source looks', () => {
  const recipe = createPatternLabRecipe({ id: 'mixed-import', base: {
    kind: 'lightweaver-pattern', patternId: 'fire', params: {},
    sectionMix: { version: 1, defaultLook: { patternId: 'fire', speed: 0.7, brightness: 0.35 },
      sections: [{ id: 'petals', stripIds: ['strip-one'], look: { patternId: 'ocean', speed: 1.8, brightness: 0.9 } }] },
  } });
  assert.equal(recipe.base.sectionMix.defaultLook.brightness, 0.35);
  assert.equal(recipe.base.sectionMix.sections[0].look.speed, 1.8);
  assert.deepEqual(recipe.base.sectionMix.sections[0].params, {});
  assert.deepEqual(normalizePatternLabRecipe(recipe), recipe);
  assert.throws(() => normalizePatternLabRecipe({ ...recipe, base: { ...recipe.base,
    sectionMix: { ...recipe.base.sectionMix, sections: [{ ...recipe.base.sectionMix.sections[0],
      look: { patternId: 'ocean' } }] } } }), /finite speed and brightness/);
});

test('a built base validates its recipe and names what plays as patternId', async () => {
  const { recipeFromColours } = await import('./patternConvert.js');
  const { builtPatternId } = await import('./builtPattern.js');
  const built = recipeFromColours(['#112233', '#445566', '#778899']);
  const recipe = createPatternLabRecipe({ base: { kind: 'built', recipe: built } });
  assert.equal(recipe.base.kind, 'built');
  assert.equal(recipe.base.patternId, builtPatternId(built));
  assert.deepEqual(normalizePatternLabRecipe(recipe), recipe);
  assert.throws(() => createPatternLabRecipe({ base: { kind: 'built' } }), /built base/i);
  assert.throws(() => createPatternLabRecipe({ base: { kind: 'built', recipe: { palette: ['#000000'], layers: [] } } }), /built base/i);
});
