// A strip with reflection points inside a symmetry side: the preview folds it
// the way the card does (firmware LightweaverPatterns.cpp, patternFoldedLogicalPixel;
// host proof in firmware/lightweaver-controller/tests/kaleidoscope-render-golden.cpp).
// Side 1 = A (5 LEDs, plain) + B (8 LEDs, 4 reflection points) + C (4, plain).
import test from 'node:test';
import assert from 'node:assert/strict';

import { foldedAlongSide, renderPixelFrame } from './frameEngine.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const make = (id, count, extra = {}) => ({
  id,
  name: id,
  pixelCount: count,
  speed: 1,
  brightness: 1,
  hueShift: 0,
  pixels: Array.from({ length: count }, (_, index) => ({ x: index * 3, y: id.charCodeAt(0) })),
  ...extra,
});
const strips = [
  make('a', 5),
  make('b', 8, { kaleidoscope: { enabled: true, pointCount: 4, startLed: 0, offsets: [0, 0, 0, 0] } }),
  make('c', 4),
  make('d', 17),
];
const symmetry = {
  fold: 2,
  orientation: 'mirror',
  sides: [
    { id: 'side-1', label: 'Left', stripIds: ['a', 'b', 'c'] },
    { id: 'side-2', label: 'Right', stripIds: ['d'] },
  ],
};

function capture() {
  const seen = new Map();
  const evaluatePixel = (...args) => {
    const id = args[11];
    if (!seen.has(id)) seen.set(id, []);
    seen.get(id).push({ index: args[1], count: args[6], progress: args[12] });
    return { r: 1, g: 2, b: 3 };
  };
  renderPixelFrame({
    t: 1,
    strips: normalizeProjectRenderStrips(strips),
    activeFn: () => ({ r: 0, g: 0, b: 0 }),
    symmetry,
    sidesMirrored: false,
    evaluatePixel,
  });
  return seen;
}

test('the folded strip plays at its folded place in the side run; its neighbours play unfolded', () => {
  const seen = capture();
  const [renderB] = normalizeProjectRenderStrips(strips).filter(strip => strip.id === 'b');
  const length = 17;
  assert.deepEqual(seen.get('a').map(item => item.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(seen.get('c').map(item => item.index), [13, 14, 15, 16]);
  const expected = renderB.pts.map(pt => 5 + Math.round(pt.kaleidoscopeProgress * 7));
  assert.deepEqual(seen.get('b').map(item => item.index), expected);
  assert.ok(seen.get('b').every(item => item.count === length));
  // The unit coordinate follows the same placement.
  seen.get('b').forEach(item => assert.equal(item.progress, item.index / (length - 1)));
  // Reflection points repeat: with four points on eight LEDs the odd LEDs share one fold.
  const indices = seen.get('b').map(item => item.index);
  assert.equal(indices[1], indices[3]);
  assert.equal(indices[3], indices[5]);
  assert.equal(indices[5], indices[7]);
  // The fold really moves LEDs (otherwise this test proves nothing).
  assert.notDeepEqual(indices, [5, 6, 7, 8, 9, 10, 11, 12]);
  // It stays inside strip B's own stretch of the run.
  assert.ok(indices.every(index => index >= 5 && index < 13));
});

test('foldedAlongSide is the card formula: logical + (folded - unfolded), kept inside the run', () => {
  const run = { length: 17 };
  assert.equal(foldedAlongSide(run, 7, 2, { kaleidoscopeProgress: 1 }, 8), 7 + (7 - 2));
  assert.equal(foldedAlongSide(run, 7, 2, { kaleidoscopeProgress: 0 }, 8), 5);
  assert.equal(foldedAlongSide(run, 7, 2, { kaleidoscopeProgress: 1 }, 1), 7, 'a one-LED strip does not fold');
  assert.equal(foldedAlongSide({ length: 6 }, 5, 0, { kaleidoscopeProgress: 1 }, 8), 5, 'clamped into the run');
});

test('compiled side zone and preview agree on which LEDs the side holds', () => {
  const wiring = makeDefaultWiring(strips);
  const compiled = compileWiring({ wiring, strips, symmetry, sideReflections: true });
  assert.equal(compiled.ok, true);
  const side = compiled.zones.find(zone => zone.id === 'side-1');
  assert.equal(side.ranges.reduce((total, range) => total + range.count, 0), 17);
  assert.equal(compiled.kaleidoscopeMappings[0].zoneId, 'side-1');
});
