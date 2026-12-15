import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyLookColorModifiers,
  tintPaletteForLook,
  LW_DEFAULT_CUSTOM_HUE,
  LW_DEFAULT_CUSTOM_SATURATION,
} from './previewColorModifiers.js';
import { feelFields } from './swatchFeel.js';
import { compilePattern, normalizePalette, renderPixelFrame } from './frameEngine.js';

const PIXEL_COUNT = 41;
const pts = Array.from({ length: PIXEL_COUNT }, (_, index) => ({
  x: index * 4,
  y: 0,
  i: index,
  p: index / (PIXEL_COUNT - 1),
  sourceProgress: index / (PIXEL_COUNT - 1),
}));

function patternPixels(patternId) {
  return renderPixelFrame({
    t: 12,
    strips: [{ id: 'strip', speed: 1, brightness: 1, pts, patternId }],
    patternId,
    activeFn: compilePattern(patternId),
    paletteNorm: normalizePalette(),
  }).pixels.map(pixel => ({ r: pixel.r, g: pixel.g, b: pixel.b }));
}

function look(source, customHue, customSaturation) {
  return applyLookColorModifiers(source.map(pixel => ({ ...pixel })), 0, {
    customHue,
    customSaturation,
  });
}

function drift(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i].r - b[i].r) + Math.abs(a[i].g - b[i].g) + Math.abs(a[i].b - b[i].b);
  }
  return sum / (a.length * 3);
}

const PATTERNS = ['aurora', 'rainbow', 'fire', 'ocean'];

// The post-pass is skipped entirely when hue and saturation sit on their
// defaults, so anything the RGB->HSV->RGB trip loses lands in one lump on the
// first notch either control moves. With FastLED's rainbow ramp as the inverse
// that lump measured 30-54 units out of 255 — the control lurched once and then
// looked dead, because the next thirty notches were worth about one unit.
test('a hue or saturation notch does a notch worth of work, not a lurch', () => {
  for (const patternId of PATTERNS) {
    const source = patternPixels(patternId);
    const neutral = look(source, LW_DEFAULT_CUSTOM_HUE, LW_DEFAULT_CUSTOM_SATURATION);

    const oneSaturationNotch = drift(neutral, look(source, LW_DEFAULT_CUSTOM_HUE, LW_DEFAULT_CUSTOM_SATURATION - 1));
    const thirtySaturationNotches = drift(neutral, look(source, LW_DEFAULT_CUSTOM_HUE, LW_DEFAULT_CUSTOM_SATURATION - 30));
    assert.ok(
      oneSaturationNotch < thirtySaturationNotches,
      `${patternId}: one saturation notch (${oneSaturationNotch}) must move less than thirty (${thirtySaturationNotches})`,
    );
    assert.ok(oneSaturationNotch < 5, `${patternId}: saturation snapped ${oneSaturationNotch} on the first notch`);

    const oneHueNotch = drift(neutral, look(source, LW_DEFAULT_CUSTOM_HUE + 1, LW_DEFAULT_CUSTOM_SATURATION));
    const thirtyHueNotches = drift(neutral, look(source, LW_DEFAULT_CUSTOM_HUE + 30, LW_DEFAULT_CUSTOM_SATURATION));
    assert.ok(
      oneHueNotch < thirtyHueNotches,
      `${patternId}: one hue notch (${oneHueNotch}) must move less than thirty (${thirtyHueNotches})`,
    );
    assert.ok(oneHueNotch < 5, `${patternId}: hue snapped ${oneHueNotch} on the first notch`);
  }
});

// Zero shift has to be the identity, or the "skipped at default" branch above is
// a cliff by construction no matter how the ramp is shaped.
test('an explicit zero shift leaves the pattern untouched', () => {
  for (const patternId of PATTERNS) {
    const source = patternPixels(patternId);
    const shifted = applyLookColorModifiers(source.map(pixel => ({ ...pixel })), 0, {
      customHue: LW_DEFAULT_CUSTOM_HUE,
      customSaturation: LW_DEFAULT_CUSTOM_SATURATION,
      hueShift: 1,
    });
    const back = applyLookColorModifiers(shifted, 0, {
      customHue: LW_DEFAULT_CUSTOM_HUE,
      customSaturation: LW_DEFAULT_CUSTOM_SATURATION,
      hueShift: -1,
    });
    assert.ok(drift(source, back) < 4, `${patternId}: a shift and its inverse must return the original colors`);
  }
});

test('turning saturation down keeps moving all the way to gray', () => {
  for (const patternId of PATTERNS) {
    const source = patternPixels(patternId);
    const neutral = look(source, LW_DEFAULT_CUSTOM_HUE, LW_DEFAULT_CUSTOM_SATURATION);
    let previous = 0;
    for (const saturation of [200, 150, 100, 50, 0]) {
      const moved = drift(neutral, look(source, LW_DEFAULT_CUSTOM_HUE, saturation));
      assert.ok(moved > previous, `${patternId}: saturation ${saturation} must be further from neutral than the step before`);
      previous = moved;
    }
  }
});

test('tintPaletteForLook recolours swatches with the look hue and is a no-op at defaults', () => {
  const pal = ['#ff0000', '#00ff00'];
  assert.deepEqual(tintPaletteForLook(pal, {}), pal);
  assert.deepEqual(tintPaletteForLook(pal, { customHue: LW_DEFAULT_CUSTOM_HUE, customSaturation: LW_DEFAULT_CUSTOM_SATURATION }), pal);
  const shifted = tintPaletteForLook(pal, { customHue: LW_DEFAULT_CUSTOM_HUE + 80 });
  assert.notDeepEqual(shifted, pal);
  assert.equal(shifted.length, 2);
  assert.match(shifted[0], /^#[0-9a-f]{6}$/);
  assert.deepEqual(tintPaletteForLook(['not-a-colour'], { customHue: 100 }), ['not-a-colour']);
});

test('a breathing feel changes brightness over time and still does not', () => {
  const fields = feelFields('breathe');
  const level = (t, look) => applyLookColorModifiers([{ r: 200, g: 100, b: 50 }], t, look)[0].r;
  const low = level(0, fields);
  const high = level(4500, fields);
  assert.ok(low < high, `trough ${low} is dimmer than peak ${high}`);
  assert.ok(Math.abs(low / 200 - 0.7) < 0.02, 'the trough is 70 percent');
  assert.equal(level(4500, fields), 200, 'the peak is full');
  assert.equal(level(0, feelFields('still')), 200);
  assert.equal(level(3000, feelFields('still')), 200);
});

// ---- sound reactions

import { reactBytes } from './soundReaction.js';
import { mapLayoutPatternFrame } from '../components/layout/hooks/layoutFrameMapping.js';

const warm = () => [{ r: 200, g: 100, b: 40 }, { r: 0, g: 0, b: 0 }, { r: 20, g: 180, b: 90 }];
const hot = { quick: [1, 1, 1], slow: [1, 1, 1], presence: 1 };

test('a reaction without a sound state, or at rest, changes nothing', () => {
  const look = { react: reactBytes('full') };
  const plain = applyLookColorModifiers(warm(), 500, {});
  assert.deepEqual(applyLookColorModifiers(warm(), 500, look), plain);
  assert.deepEqual(applyLookColorModifiers(warm(), 500, look, null), plain);
  assert.deepEqual(applyLookColorModifiers(warm(), 500, look, { quick: [1, 1, 1], slow: [1, 1, 1], presence: 0 }), plain);
  assert.deepEqual(applyLookColorModifiers(warm(), 500, {}, hot), plain);
});

test('a pulse rests dim and reaches full brightness on a bass hit', () => {
  const look = { react: reactBytes('pulse') };
  const rest = applyLookColorModifiers(warm(), 0, look, { quick: [0, 0, 0], slow: [0, 0, 0], presence: 1 });
  assert.equal(rest[0].r, (200 * (1 + 140)) >> 8);
  assert.deepEqual(rest[1], { r: 0, g: 0, b: 0 });
  assert.deepEqual(applyLookColorModifiers(warm(), 0, look, hot), warm());
});

test('bloom turns the colours and sparkle pales them, both without changing brightness', () => {
  const bloom = applyLookColorModifiers([{ r: 255, g: 0, b: 0 }], 0, { react: reactBytes('bloom') }, hot)[0];
  assert.ok(bloom.g > 100 || bloom.b > 100, 'red turned toward another colour');
  const sparkle = applyLookColorModifiers([{ r: 255, g: 0, b: 0 }], 0, { react: reactBytes('sparkle') }, hot)[0];
  assert.equal(sparkle.r, 255);
  assert.ok(sparkle.g > 80 && sparkle.b > 80, 'pale toward white');
});

test('the reaction scales brightness after breathe', () => {
  const look = { ...feelFields('breathe'), react: reactBytes('pulse') };
  const base = applyLookColorModifiers([{ r: 200, g: 200, b: 200 }], 4000, feelFields('breathe'))[0];
  const both = applyLookColorModifiers([{ r: 200, g: 200, b: 200 }], 4000, look, { quick: [0, 0, 0], slow: [0, 0, 0], presence: 1 })[0];
  assert.equal(both.r, (base.r * (1 + 140)) >> 8);
});

test('the Layout mapping applies a reaction only when it is given sound', () => {
  const frameOf = () => ({ stripFrames: [{ id: 'seg', leds: [{ r: 200, g: 100, b: 40 }] }] });
  const options = sound => ({
    strips: [{ id: 's1', pixelCount: 1 }],
    renderSegments: [{ id: 'seg', visualLook: { react: reactBytes('pulse') }, pixels: [{ stripId: 's1', sourceLed: 0 }] }],
    previewTime: 1, mirrorSides: false, symmetry: null, hidden: {}, ...(sound ? { sound } : {}),
  });
  const quiet = { quick: [0, 0, 0], slow: [0, 0, 0], presence: 1 };
  assert.deepEqual(mapLayoutPatternFrame(frameOf(), options(null)).get('s1').leds[0], { r: 200, g: 100, b: 40 });
  assert.equal(mapLayoutPatternFrame(frameOf(), options(quiet)).get('s1').leds[0].r, (200 * 141) >> 8);
});
