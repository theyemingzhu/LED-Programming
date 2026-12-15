import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_DENSITY, exploreWall, motionOf, paletteIsTasteful, recipeAspects, recipeDistance, shapeOf,
} from './exploreGenerator.js';
import { normalizeBuiltPattern, renderBuiltPattern } from './builtPattern.js';

const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
const luma = (bytes, i) => 0.2126 * bytes[i * 3] + 0.7152 * bytes[i * 3 + 1] + 0.0722 * bytes[i * 3 + 2];
const SEEDS = [1, 2, 3, 4, 5, 11, 99, 1234];

test('the same seed gives the same wall, a different seed a different one', () => {
  const a = exploreWall({ seed: 7 });
  const b = exploreWall({ seed: 7 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 15);
  assert.notDeepEqual(a.map(item => item.id), exploreWall({ seed: 8 }).map(item => item.id));
  assert.equal(exploreWall({ seed: 7, count: 6 }).length, 6);
});

test('every recipe passes normalizeBuiltPattern unchanged, with limits kept', () => {
  for (const seed of SEEDS) {
    const first = exploreWall({ seed });
    const family = exploreWall({ seed, parent: first[3].recipe, wildness: 0.8 });
    for (const item of [...first, ...family]) {
      assert.deepEqual(normalizeBuiltPattern(item.recipe), item.recipe);
      assert.ok(item.recipe.layers.length >= 1 && item.recipe.layers.length <= 3);
      assert.ok(item.recipe.palette.length >= 2 && item.recipe.palette.length <= 8);
    }
  }
});

test('taste: palettes are curated, speeds slow, sparkle sparse, base visible, tiles not dark', () => {
  for (const seed of SEEDS) {
    for (const wildness of [0, 0.5, 1]) {
      const parent = exploreWall({ seed: seed + 100 })[0].recipe;
      for (const item of [...exploreWall({ seed }), ...exploreWall({ seed, parent, wildness })]) {
        const { recipe } = item;
        assert.ok(paletteIsTasteful(recipe.palette), `palette ${recipe.palette}`);
        const [base] = recipe.layers;
        assert.equal(base.source.node, 'palette');
        assert.ok(base.opacity >= 0.6 && base.source.brightness >= 0.55 && !base.mask && base.blend === 'crossfade');
        for (const layer of recipe.layers) {
          assert.ok(Math.abs(layer.source.speed) <= 0.13, `speed ${layer.source.speed}`);
          if (layer.source.node === 'hash-sparkle') assert.ok(layer.source.density <= MAX_DENSITY);
          for (const m of layer.modulators) assert.ok(m.rate <= 0.1 && m.depth <= 0.25);
        }
        const frames = [0, 6, 17, 40, 95].map(t => renderBuiltPattern(recipe, 48, t));
        for (const bytes of frames) {
          assert.ok(mean(Array.from({ length: 48 }, (_, i) => luma(bytes, i))) >= 28, `${item.name} too dark`);
          assert.ok(Math.max(...bytes) >= 135, `${item.name} has no light`);
        }
        // calm: little changes between two frames a twelfth of a second apart
        const diffs = [];
        for (let t = 0; t < 60; t += 0.713) {
          const a = renderBuiltPattern(recipe, 48, t); const b = renderBuiltPattern(recipe, 48, t + 1 / 12);
          diffs.push(mean(Array.from(a, (v, i) => Math.abs(v - b[i]))));
        }
        assert.ok(mean(diffs) < 4, `${item.name} moves too fast: ${mean(diffs)}`);
      }
    }
  }
});

test('no two tiles of a wall are near duplicates, and names are unique', () => {
  for (const seed of SEEDS) {
    const parent = exploreWall({ seed: 50 })[2].recipe;
    for (const wall of [exploreWall({ seed }), exploreWall({ seed, parent, wildness: 0 }), exploreWall({ seed, parent, wildness: 1 })]) {
      assert.equal(new Set(wall.map(item => item.id)).size, wall.length);
      assert.equal(new Set(wall.map(item => item.name.toLowerCase())).size, wall.length);
      for (let i = 0; i < wall.length; i += 1) {
        for (let j = i + 1; j < wall.length; j += 1) {
          assert.ok(recipeDistance(wall[i].recipe, wall[j].recipe) >= 0.02, `${wall[i].name} ~ ${wall[j].name}`);
        }
      }
    }
  }
});

test('names read as a family word and a shape word, and avoid names already taken', () => {
  const wall = exploreWall({ seed: 3, takenNames: ['Ember tide', 'Jade drift'] });
  for (const item of wall) assert.match(item.name, /^[A-Z][a-z]+ [a-z]+( \d+)?$/);
  assert.ok(!wall.some(item => ['ember tide', 'jade drift'].includes(item.name.toLowerCase())));
});

test('locks hold the locked aspect exactly', () => {
  for (const seed of SEEDS.slice(0, 5)) {
    const parent = exploreWall({ seed: seed + 20 })[1].recipe;
    const base = recipeAspects(parent);
    for (const wildness of [0, 0.6, 1]) {
      const colour = exploreWall({ seed, parent, wildness, locks: { colour: true } });
      for (const item of colour) assert.deepEqual(item.recipe.palette, parent.palette);
      const motion = exploreWall({ seed, parent, wildness, locks: { motion: true } });
      for (const item of motion) {
        const kept = motionOf(item.recipe);
        assert.deepEqual(kept.slice(0, base.motion.length), base.motion.slice(0, kept.length));
      }
      const shape = exploreWall({ seed, parent, wildness, locks: { shape: true } });
      for (const item of shape) {
        assert.deepEqual(shapeOf(item.recipe), shapeOf(parent));
        assert.equal(item.recipe.seed, parent.seed);
      }
      const two = exploreWall({ seed, parent, wildness, locks: { colour: true, shape: true } });
      for (const item of two) {
        assert.deepEqual(item.recipe.palette, parent.palette);
        assert.deepEqual(shapeOf(item.recipe), shapeOf(parent));
      }
      // an unlocked aspect still varies
      assert.ok(new Set(colour.map(item => JSON.stringify(motionOf(item.recipe)))).size > 3);
      assert.ok(new Set(motion.map(item => JSON.stringify(item.recipe.palette))).size > 3);
    }
  }
});

test('wildness 0 stays close to the parent and wildness 1 strays', () => {
  const near = []; const far = [];
  for (const seed of SEEDS) {
    const parent = exploreWall({ seed: seed + 300 })[4].recipe;
    near.push(...exploreWall({ seed, parent, wildness: 0 }).map(item => recipeDistance(parent, item.recipe)));
    far.push(...exploreWall({ seed, parent, wildness: 1 }).map(item => recipeDistance(parent, item.recipe)));
  }
  assert.ok(mean(near) < 0.2, `near ${mean(near)}`);
  assert.ok(mean(far) > 0.3, `far ${mean(far)}`);
  assert.ok(mean(far) > 2 * mean(near));
  assert.ok(Math.max(...near) < Math.max(...far));
});

test('a first wall is varied: many families and shapes', () => {
  const wall = exploreWall({ seed: 5 });
  assert.ok(new Set(wall.map(item => item.family)).size >= 6);
  assert.ok(new Set(wall.map(item => item.archetype)).size >= 4);
});
