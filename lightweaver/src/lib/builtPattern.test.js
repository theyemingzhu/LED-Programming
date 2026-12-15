import assert from 'node:assert/strict';
import test from 'node:test';
import { compile, evalPixel } from './patterns.js';
import {
  BUILT_LIMITS, builtPatternId, builtPatternToCode, isBuiltPatternId, normalizeBuiltPattern,
  renderBuiltPattern, sealBuiltPattern,
} from './builtPattern.js';

const PALETTE = ['#14060a', '#8a1f1c', '#e2692a', '#ffc46b'];
const layer = (node, extra = {}) => ({ source: { node, ...(extra.source || {}) }, ...extra, source2: undefined });

const RECIPES = {
  palette: { palette: PALETTE, layers: [{ source: { node: 'palette', frequency: 0.8, speed: 0.05 } }] },
  wave: { palette: PALETTE, layers: [{ source: { node: 'wave', frequency: 3, speed: -0.08 } }] },
  noise: { palette: PALETTE, seed: 77, layers: [{ source: { node: 'palette', speed: 0.03 } }, { source: { node: 'fastled-noise', scale: 2, speed: 0.05 }, blend: 'multiply', opacity: 0.8 }] },
  sparks: { palette: PALETTE, seed: 5, layers: [
    { source: { node: 'palette', frequency: 0.5, speed: 0.04 } },
    { source: { node: 'hash-sparkle', density: 0.06, speed: 0.05 }, blend: 'add' },
  ] },
  masked: { palette: PALETTE, layers: [
    { source: { node: 'solid', colorIndex: 1 } },
    { source: { node: 'palette', frequency: 1, speed: 0.06 }, blend: 'max', mask: { node: 'radial-mask', center: 0.4, radius: 0.3, softness: 0.2 },
      modulators: [{ node: 'lfo', seed: 9, rate: 0.05, depth: 0.2, offset: 0 }] },
    { source: { node: 'wave', frequency: 2 }, blend: 'add', opacity: 0.4, threshold: 0.2,
      mask: { node: 'linear-mask', start: 0.1, end: 0.9, softness: 0.1 },
      transforms: [{ node: 'scale', amount: 1.5 }, { node: 'offset', amount: 0.2 }, { node: 'repeat', count: 2 }, { node: 'mirror' }],
      modulators: [{ node: 'noise-clock', seed: 70000, rate: 0.1, depth: 0.3, offset: 0 }] },
  ] },
};

test('normalize enforces the firmware limits and key names', () => {
  assert.equal(normalizeBuiltPattern(null), null);
  assert.equal(normalizeBuiltPattern({ palette: ['#000000'], layers: [{ source: { node: 'solid' } }] }), null, 'one colour is too few');
  assert.equal(normalizeBuiltPattern({ palette: PALETTE, layers: [] }), null);
  assert.equal(normalizeBuiltPattern({ palette: PALETTE, layers: [{ source: { node: 'particles' } }] }), null, 'bake-only sources are dropped');
  const big = normalizeBuiltPattern({
    id: 'x'.repeat(100),
    palette: [...PALETTE, ...PALETTE, '#112233', 'nope'],
    layers: Array.from({ length: 6 }, () => ({
      source: { node: 'wave', colorIndex: 99, frequency: 500, speed: -99, density: 7 },
      blend: 'weird', opacity: 4,
      transforms: Array.from({ length: 9 }, () => ({ node: 'repeat', count: 99 })),
      modulators: Array.from({ length: 5 }, () => ({ node: 'lfo', rate: 99, depth: 3 })),
    })),
  });
  assert.equal(big.id, 'built');
  assert.equal(big.palette.length, BUILT_LIMITS.paletteMax);
  assert.equal(big.layers.length, BUILT_LIMITS.layers);
  const [first] = big.layers;
  assert.equal(first.transforms.length, BUILT_LIMITS.transforms);
  assert.equal(first.transforms[0].count, 16);
  assert.equal(first.modulators.length, BUILT_LIMITS.modulators);
  assert.equal(first.source.colorIndex, 7);
  assert.equal(first.source.frequency, 32);
  assert.equal(first.source.speed, -8);
  assert.equal(first.source.density, 1);
  assert.equal(first.blend, 'crossfade');
  assert.equal(first.opacity, 1);
  assert.equal(first.modulators[0].rate, 8);
  assert.deepEqual(normalizeBuiltPattern(big), big, 'normalising twice changes nothing');
});

test('a sealed recipe has a content id that does not depend on its own id', () => {
  const a = sealBuiltPattern(RECIPES.wave);
  const b = sealBuiltPattern({ ...RECIPES.wave, id: 'other' });
  assert.equal(builtPatternId(a), builtPatternId(b));
  assert.ok(isBuiltPatternId(builtPatternId(a)));
  assert.notEqual(builtPatternId(a), builtPatternId(sealBuiltPattern(RECIPES.palette)));
  assert.ok(a.id.length <= BUILT_LIMITS.idBytes);
});

test('the code compiles and its colours equal the direct renderer for every recipe', () => {
  for (const [name, raw] of Object.entries(RECIPES)) {
    const recipe = sealBuiltPattern(raw);
    const code = builtPatternToCode(recipe);
    assert.ok(!/Math\.random|Date|performance/.test(code), `${name}: deterministic code`);
    const { fn, error } = compile(code);
    assert.equal(error, null, `${name}: compiles`);
    for (const t of [0, 1.25, 9.7, 61, 3599.5, 7300]) {
      for (const count of [1, 2, 37]) {
        const direct = renderBuiltPattern(recipe, count, t);
        for (let i = 0; i < count; i += 1) {
          const progress = count > 1 ? i / (count - 1) : 0.5;
          const c = evalPixel(fn, i, progress, 0.5, t, 0, count, [], 0, 0, {}, 'a', progress);
          for (const [k, key] of ['r', 'g', 'b'].entries()) {
            assert.ok(Math.abs(c[key] - direct[i * 3 + k]) <= 1, `${name} t=${t} i=${i}/${count} ${key}: ${c[key]} vs ${direct[i * 3 + k]}`);
          }
        }
      }
    }
  }
});

test('the code is a plain pattern with colours, not the error colour', () => {
  const recipe = sealBuiltPattern(RECIPES.masked);
  const { fn } = compile(builtPatternToCode(recipe));
  const c = evalPixel(fn, 3, 0.3, 0.5, 4, 0, 10, [], 0, 0, {}, 'a', 0.3);
  assert.notDeepEqual(c, { r: 35, g: 0, b: 0 });
  assert.equal(builtPatternToCode({ palette: ['#000000'], layers: [] }), '');
});
