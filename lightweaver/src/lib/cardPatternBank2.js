// Pattern bank 2: named card patterns that are their own light, not another
// name for one of the first thirty.
//
// Until bank 2, most names in the card bank (Jellyfish, Deep Sea, Watercolor
// Wash...) were aliases: the card played Ocean for all three, and every one of
// the first thirty is a strict loop of a few seconds. Each pattern here is DATA:
// a palette of up to six colours and up to three layers. One small engine plays
// all of them, on the card (firmware/lightweaver-controller/src/
// LightweaverPatternBank.h, table generated from this file by
// scripts/generate-pattern-bank-table.mjs) and in Studio (bank2PatternCode
// below, the same maths as a Studio pattern source string).
//
// Nothing loops. Every moving part is timed by hash noise over time, or by
// sines whose phase a noise clock bends, or by random choices made per pass,
// so no frame comes round again. Motion is slow by design: the pace at 1x is
// already gallery pace.
//
// The card and Studio must stay in step: firmware/lightweaver-controller/tests/
// pattern-bank-parity.mjs renders both and compares them.
//
// A layer makes a value v (0 to 1) for each light, and often a colour position
// c of its own:
//   field     soft clouds: 2D hash noise over (place along the line, time)
//   waves     two sine waves of different length sliding past each other
//   sparks    single lights that swell and fade, each on its own clock
//   comets    up to six soft heads with tails that cross the line
//   cells     panes: each pane changes colour and glow on its own
//   gradient  a ramp along the line
//   flames    separate flames along the line, each flickering on its own (bank 3)
// The value is shaped (lo, hi, square, invert) into how strongly the layer
// shows; the colour is the palette at c0 + cSpan * (c or v), plus a slow wander.

import { SIGNATURE_BANK_VERSION } from './signaturePatterns.js';

// Bank 3 adds the warm patterns (candlelight, fireside, golden light, night),
// the flames layer and the fade. A pattern's `bank` is the lowest card bank
// that plays it; a card reporting less gets its `fallback`.
export const PATTERN_BANK_VERSION = 3;
export const PATTERN_BANK_FIRST = 2;
export const BANK2_PREVIEW_PREFIX = 'lw2-';
export const BANK2_LIMITS = Object.freeze({ layers: 3, palette: 6, comets: 6 });

export const BANK2_KINDS = Object.freeze(['field', 'waves', 'sparks', 'comets', 'cells', 'gradient', 'flames']);
export const BANK2_BLENDS = Object.freeze(['over', 'add', 'max', 'mul']);
export const BANK2_FLAGS = Object.freeze({ mirror: 1, wrap: 2, oct2: 4, square: 8, invert: 16, sym: 32, both: 64, gust: 128 });

// The order of a layer's numbers, in the generated C++ table and in the Studio code.
export const BANK2_LAYER_FIELDS = Object.freeze([
  'kind', 'blend', 'flags', 'scale', 'drift', 'evolve', 'aux', 'lo', 'hi', 'gain', 'floor',
  'breathDepth', 'breathPeriod', 'sway', 'swayPeriod', 'c0', 'cSpan', 'cDrift', 'cPeriod', 'cSpin', 'cAlong', 'seed', 'fade',
]);

const DEFAULTS = Object.freeze({
  scale: 1, drift: 0, evolve: 0, aux: 0, lo: 0, hi: 0, gain: 1, floor: 0,
  breathDepth: 0, breathPeriod: 20, sway: 0, swayPeriod: 40, c0: 0, cSpan: 1, cDrift: 0, cPeriod: 120, cSpin: 0, cAlong: 0, fade: 0,
});

let seedCounter = 0;
function layer(kind, options = {}) {
  const { blend = 'over', flags = [], ...numbers } = options;
  seedCounter += 1;
  return Object.freeze({ kind, blend, flags: Object.freeze([...flags]), ...DEFAULTS, seed: seedCounter * 37 + 5, ...numbers });
}
const field = options => layer('field', options);
const waves = options => layer('waves', options);
const sparks = options => layer('sparks', options);
const comets = options => layer('comets', options);
const cells = options => layer('cells', options);
const gradient = options => layer('gradient', options);
// flames: scale = flames along the line, evolve = how fast they flicker,
// aux = how wide a flame is in its space (0 to 1), drift = how deep the
// flicker goes (0 steady, 1 down to nothing). Flag 'gust': now and then a
// draught bends and dims every flame together.
const flames = options => layer('flames', options);
// `fade` on any layer: minutes over which it dims to nothing after the look
// starts, sliding toward the deep end of the palette as it goes; then it stays
// dark. The card counts real minutes since the pattern began on that zone
// (speed does not stretch them). Studio has no look start, so its preview
// runs the fade again every BANK2_PREVIEW_SETTLE_EXTRA seconds after the end.
export const BANK2_PREVIEW_SETTLE_EXTRA = 600;

// pace: what one "cycle" of the pattern is for lib/patternPace.js. None of
// these repeats, so the cycle is how long its main movement takes.
// warm: bank 3 names. `meta` is { label, group, description, quiet? };
// quiet marks a pattern that is dim and nearly still on purpose.
function pattern(id, fallback, palette, layers, pace, meta = null) {
  return Object.freeze({
    id, fallback, bank: meta ? 3 : PATTERN_BANK_FIRST, palette: Object.freeze(palette), layers: Object.freeze(layers), pace: Object.freeze(pace),
    ...(meta ? { warm: true, ...meta } : {}),
  });
}
const drift = seconds => ({ kind: 'wave', cycle: seconds, noun: 'drift' });
const colour = seconds => ({ kind: 'colour', cycle: seconds, noun: 'color turn' });
const twinkle = seconds => ({ kind: 'sparkle', cycle: seconds, noun: 'twinkle' });
const flicker = seconds => ({ kind: 'sparkle', cycle: seconds, noun: 'flicker' });

export const BANK2_PATTERNS = Object.freeze([
  // ── water
  pattern('jellyfish', 'ocean', ['#02030f', '#1a0a4a', '#6a2fd0', '#c77dff', '#ffd6ff'], [
    field({ scale: 1.2, evolve: 0.03, floor: 1, c0: 0, cSpan: 0.3 }),
    comets({ blend: 'add', flags: ['sym'], scale: 3, drift: 0.03, evolve: 0.13, aux: 0.8, gain: 0.9, breathDepth: 0.55, breathPeriod: 4, c0: 0.45, cSpan: 0.4 }),
    field({ blend: 'add', scale: 14, drift: 0.04, evolve: 0.08, lo: 0.6, hi: 0.85, gain: 0.3, c0: 0.7, cSpan: 0.3 }),
  ], drift(33)),
  pattern('deep-sea', 'ocean', ['#00010a', '#020b2e', '#04285c', '#0a6f8a', '#7dffe0'], [
    field({ scale: 1.5, drift: 0.01, evolve: 0.02, floor: 1, c0: 0, cSpan: 0.55 }),
    sparks({ blend: 'add', flags: ['square'], evolve: 7, aux: 0.035, c0: 0.75, cSpan: 0.25 }),
    comets({ blend: 'add', scale: 1, drift: 0.02, evolve: 0.12, aux: 0.35, gain: 0.5, c0: 0.6, cSpan: 0.3 }),
  ], drift(50)),
  pattern('bioluminescence', 'ocean', ['#000208', '#001a2e', '#00c2a8', '#39ffd0', '#b6fff2'], [
    field({ scale: 1.3, evolve: 0.02, floor: 1, c0: 0, cSpan: 0.3 }),
    field({ blend: 'add', scale: 4, drift: 0.03, evolve: 0.05, lo: 0.55, hi: 0.8, gain: 0.8, c0: 0.45, cSpan: 0.35 }),
    sparks({ blend: 'add', evolve: 3.5, aux: 0.06, c0: 0.7, cSpan: 0.3 }),
  ], drift(33)),
  pattern('tide', 'ocean', ['#00172e', '#00456e', '#0f8fb3', '#8fe3f0', '#f2ffff'], [
    gradient({ floor: 1, c0: 0, cSpan: 0.5 }),
    waves({ scale: 1.5, drift: 0.045, evolve: -0.017, aux: 2.3, lo: 0.45, hi: 0.9, gain: 0.7, breathDepth: 0.5, breathPeriod: 23, sway: 0.15, swayPeriod: 60, c0: 0.5, cSpan: 0.5 }),
    field({ blend: 'add', scale: 16, drift: 0.06, evolve: 0.15, lo: 0.7, hi: 0.9, gain: 0.3, c0: 0.95, cSpan: 0 }),
  ], drift(22)),
  pattern('waterfall', 'ocean', ['#02202e', '#0a5d80', '#35a7d1', '#bfeeff', '#ffffff'], [
    field({ scale: 2, drift: 0.12, evolve: 0.05, floor: 1, c0: 0, cSpan: 0.6 }),
    comets({ blend: 'add', scale: 5, drift: 0.11, evolve: 0.3, aux: 0.8, gain: 0.6, c0: 0.55, cSpan: 0.35 }),
    field({ blend: 'add', scale: 14, drift: 0.12, evolve: 0.15, lo: 0.68, hi: 0.9, gain: 0.25, c0: 1, cSpan: 0 }),
  ], drift(9)),
  pattern('iceberg', 'ocean', ['#00081c', '#012a5e', '#0a66b0', '#8fd3ff', '#f4fdff'], [
    gradient({ floor: 1, sway: 0.08, swayPeriod: 70, c0: 0, cSpan: 0.75 }),
    field({ blend: 'add', flags: ['oct2'], scale: 7, drift: 0.02, evolve: 0.09, lo: 0.5, hi: 0.85, gain: 0.45, c0: 0.7, cSpan: 0.3 }),
    sparks({ blend: 'add', evolve: 5, aux: 0.02, gain: 0.7, c0: 1, cSpan: 0 }),
  ], drift(50)),
  pattern('bubble', 'ocean', ['#020617', '#0b2b5e', '#59d4c8', '#ffb3de', '#c9b6ff', '#ffffff'], [
    field({ scale: 1.3, evolve: 0.02, floor: 1, c0: 0, cSpan: 0.25 }),
    comets({ blend: 'add', flags: ['sym'], scale: 6, drift: 0.05, evolve: 0.05, aux: 0.7, gain: 0.85, c0: 0.35, cSpan: 0.5 }),
    sparks({ blend: 'add', evolve: 2.5, aux: 0.03, gain: 0.6, c0: 1, cSpan: 0 }),
  ], drift(20)),
  pattern('fluid', 'pulse-ring', ['#00133a', '#0033aa', '#00aaff', '#00ffdd', '#eaffff'], [
    field({ flags: ['oct2'], scale: 3, drift: 0.025, evolve: 0.04, floor: 1, sway: 0.2, swayPeriod: 23, c0: -0.05, cSpan: 1.1 }),
    field({ blend: 'add', scale: 6, drift: -0.03, evolve: 0.05, lo: 0.55, hi: 0.85, gain: 0.35, c0: 0.8, cSpan: 0.2 }),
  ], drift(25)),
  // ── washes of colour
  pattern('watercolor', 'ocean', ['#ff9a8b', '#f6c1d0', '#b8a1e3', '#7fb7ff', '#a8e6cf', '#ffe6a7'], [
    field({ flags: ['oct2', 'wrap'], scale: 1.6, drift: 0.006, evolve: 0.018, floor: 1, gain: 0.9, c0: 0, cSpan: 1.4, cDrift: 0.3, cPeriod: 140 }),
    field({ flags: ['wrap'], scale: 3.1, evolve: 0.012, lo: 0.4, hi: 0.8, gain: 0.45, c0: 0.5, cSpan: 1 }),
  ], colour(55)),
  pattern('watercolor-wash', 'ocean', ['#0e3b5c', '#2a7fa8', '#7cc6d6', '#e8f3e8', '#e9b3c0', '#8e6bb0'], [
    field({ flags: ['oct2', 'mirror'], scale: 1.1, drift: 0.004, evolve: 0.012, floor: 1, c0: -0.1, cSpan: 1.3, cDrift: 0.2, cPeriod: 200 }),
    field({ scale: 2.4, drift: -0.005, evolve: 0.01, lo: 0.45, hi: 0.85, gain: 0.5, c0: 0.55, cSpan: 0.45 }),
  ], colour(80)),
  pattern('inkdrop', 'aurora', ['#000000', '#0a0033', '#330066', '#001a66', '#00404d', '#5a1a8a'], [
    field({ flags: ['oct2'], scale: 1.4, evolve: 0.015, floor: 1, c0: 0.1, cSpan: 0.9, cDrift: 0.25, cPeriod: 120 }),
    field({ blend: 'mul', scale: 3.5, drift: 0.008, evolve: 0.02, lo: 0.35, hi: 0.7, gain: 0.85, c0: 0, cSpan: 0 }),
    field({ blend: 'add', scale: 7, evolve: 0.03, lo: 0.6, hi: 0.85, gain: 0.3, c0: 0.9, cSpan: 0.1 }),
  ], colour(65)),
  pattern('oil-slick', 'lava', ['#ff0088', '#00ffcc', '#ff8800', '#8800ff', '#00ff44', '#2a6bff'], [
    field({ flags: ['oct2', 'wrap'], scale: 2.2, drift: 0.01, evolve: 0.02, floor: 1, gain: 0.8, c0: 0, cSpan: 2.2, cSpin: 0.003 }),
    waves({ blend: 'add', flags: ['wrap'], scale: 3, drift: 0.02, evolve: -0.013, aux: 5.3, lo: 0.6, hi: 1, gain: 0.18, c0: 0.5, cSpan: 1 }),
  ], colour(50)),
  pattern('tie-dye', 'rainbow', ['#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#b13dff'], [
    waves({ flags: ['mirror', 'wrap'], scale: 1.2, drift: 0.006, evolve: -0.004, aux: 2.1, floor: 1, gain: 0.85, sway: 0.1, swayPeriod: 37, c0: 0, cSpan: 2, cSpin: 0.005 }),
  ], colour(200)),
  pattern('oil-painting', 'lava', ['#1b2a49', '#3a6ea5', '#c0d6df', '#e8a33d', '#b5523b', '#5a7d3c'], [
    field({ flags: ['oct2'], scale: 1.5, evolve: 0.012, floor: 1, c0: -0.2, cSpan: 1.4 }),
    cells({ scale: 13, evolve: 0.015, aux: 0.2, gain: 0.55, c0: 0, cSpan: 1 }),
  ], colour(80)),
  pattern('gradient', 'aurora', ['#ef476f', '#ffd166', '#06d6a0', '#118ab2'], [
    gradient({ floor: 1, sway: 0.06, swayPeriod: 90, c0: 0, cSpan: 1, cDrift: 0.05, cPeriod: 200 }),
  ], colour(200)),
  pattern('ribbons', 'chase', ['#ff4488', '#ff8800', '#ffe14d', '#00ff88', '#0088ff', '#8800ff'], [
    waves({ flags: ['wrap'], scale: 1.6, drift: 0.03, evolve: -0.019, aux: 2.7, floor: 1, gain: 0.85, c0: 0, cSpan: 1.5, cSpin: 0.003 }),
    waves({ flags: ['wrap'], scale: 3.3, drift: -0.022, evolve: 0.014, aux: 1.9, lo: 0.5, hi: 0.9, gain: 0.5, c0: 0.5, cSpan: 1.2 }),
    field({ blend: 'add', flags: ['wrap'], scale: 8, drift: 0.04, evolve: 0.03, lo: 0.6, hi: 0.9, gain: 0.2, c0: 0.33, cSpan: 0 }),
  ], drift(33)),
  // ── sky
  pattern('northern', 'aurora', ['#00060d', '#003d2e', '#00c389', '#5cffc4', '#7a5cff', '#d15cff'], [
    field({ flags: ['oct2'], scale: 2.2, drift: 0.012, evolve: 0.035, floor: 1, c0: -0.15, cSpan: 1.1 }),
    field({ blend: 'mul', scale: 11, drift: -0.03, evolve: 0.06, lo: 0.35, hi: 0.75, gain: 0.6, c0: 0, cSpan: 0 }),
    field({ blend: 'add', scale: 1.4, evolve: 0.02, lo: 0.6, hi: 0.9, gain: 0.45, c0: 0.9, cSpan: 0.1 }),
  ], drift(29)),
  pattern('aurora-borealis', 'aurora', ['#010a0a', '#0a4a3a', '#7dffb2', '#d6ffe9', '#b79cff', '#5b2a9a'], [
    waves({ scale: 1.3, drift: 0.011, evolve: -0.007, aux: 2.9, floor: 1, c0: 0.05, cSpan: 0.6 }),
    field({ blend: 'mul', scale: 16, drift: 0.025, evolve: 0.05, lo: 0.3, hi: 0.7, gain: 0.55, c0: 0, cSpan: 0 }),
    field({ scale: 2, drift: -0.01, evolve: 0.018, lo: 0.55, hi: 0.9, gain: 0.6, c0: 0.8, cSpan: 0.2 }),
  ], drift(90)),
  pattern('aurora-curtain', 'aurora', ['#00121a', '#00ffaa', '#00b3ff', '#3d5cff', '#8800cc'], [
    field({ flags: ['oct2'], scale: 3, drift: 0.04, evolve: 0.03, floor: 1, gain: 0.9, breathDepth: 0.3, breathPeriod: 40, c0: -0.1, cSpan: 1.3 }),
    waves({ blend: 'mul', scale: 6, drift: 0.02, evolve: -0.013, aux: 9.7, lo: 0.3, hi: 0.8, gain: 0.55, c0: 0, cSpan: 0 }),
  ], drift(25)),
  pattern('galaxy', 'aurora', ['#010008', '#120a3a', '#4a2a8a', '#b08cff', '#ffe9c4', '#ffffff'], [
    gradient({ flags: ['mirror'], floor: 1, c0: 0.78, cSpan: -0.78 }),
    field({ blend: 'add', flags: ['mirror'], scale: 5, drift: 0.02, evolve: 0.02, lo: 0.5, hi: 0.85, gain: 0.4, c0: 0.5, cSpan: 0.3 }),
    sparks({ blend: 'add', evolve: 6, aux: 0.05, gain: 0.8, c0: 0.85, cSpan: 0.15 }),
  ], drift(50)),
  pattern('starfield', 'meteor', ['#00000a', '#0a0a3a', '#8ea8ff', '#ffffff', '#ffe2b0'], [
    field({ scale: 1.5, evolve: 0.01, floor: 1, c0: 0, cSpan: 0.3 }),
    sparks({ blend: 'add', evolve: 5, aux: 0.12, c0: 0.5, cSpan: 0.5 }),
    comets({ blend: 'add', scale: 1, drift: 0.14, evolve: 0.3, aux: 0.15, gain: 0.9, c0: 0.75, cSpan: 0 }),
  ], twinkle(5)),
  pattern('constellation', 'sparkle', ['#00020d', '#06103a', '#3a6fd8', '#cfe4ff', '#fff4d6'], [
    field({ scale: 1.2, evolve: 0.012, floor: 1, c0: 0, cSpan: 0.3 }),
    cells({ blend: 'add', flags: ['square'], scale: 8, evolve: 0.05, aux: 0.9, gain: 0.9, c0: 0.6, cSpan: 0.4 }),
    field({ blend: 'add', scale: 3, evolve: 0.03, lo: 0.4, hi: 0.7, gain: 0.12, c0: 0.5, cSpan: 0 }),
  ], twinkle(20)),
  pattern('comet', 'meteor', ['#00000a', '#0b1445', '#5b8cff', '#d9e6ff', '#ffffff'], [
    field({ scale: 1.2, evolve: 0.015, floor: 1, c0: 0, cSpan: 0.22 }),
    comets({ blend: 'add', scale: 3, drift: 0.09, evolve: 0.35, aux: 0.7, c0: 0.45, cSpan: 0.55 }),
    sparks({ blend: 'add', evolve: 4, aux: 0.04, gain: 0.4, c0: 0.6, cSpan: 0.2 }),
  ], drift(11)),
  pattern('meteor-shower', 'meteor', ['#01000a', '#1a0b2e', '#ff7a3d', '#ffd27a', '#ffffff'], [
    field({ scale: 1.4, evolve: 0.015, floor: 1, c0: 0, cSpan: 0.25 }),
    comets({ blend: 'add', scale: 6, drift: 0.12, evolve: 0.22, aux: 0.45, c0: 0.5, cSpan: 0.5 }),
    sparks({ blend: 'add', evolve: 4, aux: 0.05, gain: 0.5, c0: 0.8, cSpan: 0.2 }),
  ], drift(6)),
  pattern('snowfield', 'sparkle', ['#020818', '#0c2244', '#5f86b8', '#dcecff', '#ffffff'], [
    gradient({ floor: 1, c0: 0, cSpan: 0.35 }),
    comets({ blend: 'add', flags: ['sym'], scale: 6, drift: -0.035, evolve: 0.045, aux: 0.8, gain: 0.8, c0: 0.8, cSpan: 0.2 }),
    sparks({ blend: 'add', evolve: 4, aux: 0.05, gain: 0.5, c0: 1, cSpan: 0 }),
  ], drift(25)),
  pattern('snow-globe', 'sparkle', ['#06122e', '#1b3f7a', '#7fb2e8', '#ffffff', '#ffd9a0'], [
    field({ scale: 2, drift: 0.03, evolve: 0.03, floor: 1, sway: 0.2, swayPeriod: 35, c0: 0, cSpan: 0.45 }),
    sparks({ blend: 'add', evolve: 3, aux: 0.14, gain: 0.85, c0: 0.6, cSpan: 0.25 }),
    comets({ blend: 'add', flags: ['sym', 'both'], scale: 4, drift: 0.05, evolve: 0.05, aux: 0.7, gain: 0.6, c0: 0.75, cSpan: 0.2 }),
  ], twinkle(3)),
  pattern('glitter', 'sparkle', ['#1a0033', '#ff6ad5', '#c774e8', '#94d0ff', '#8affc1', '#fffb96'], [
    field({ scale: 2, evolve: 0.02, floor: 1, gain: 0.5, c0: 0, cSpan: 0.1 }),
    sparks({ blend: 'add', flags: ['square', 'wrap'], evolve: 2.2, aux: 0.3, c0: 0.17, cSpan: 0.8, cSpin: 0.004 }),
  ], twinkle(2.2)),
  pattern('fiber-optic', 'meteor', ['#000308', '#0033ff', '#00e5ff', '#ff3df2', '#ffffff'], [
    field({ scale: 1.5, evolve: 0.02, floor: 1, c0: 0, cSpan: 0.1 }),
    comets({ blend: 'add', flags: ['both'], scale: 6, drift: 0.07, evolve: 0.5, aux: 0.85, gain: 0.7, c0: 0.2, cSpan: 0.7 }),
    sparks({ blend: 'add', evolve: 3, aux: 0.05, gain: 0.7, c0: 1, cSpan: 0 }),
  ], drift(14)),
  // ── glass and stone
  pattern('crystal', 'stained', ['#0a1a2e', '#aaeeff', '#ffffff', '#ffd6f5', '#c9f7ff', '#9fb8ff'], [
    cells({ flags: ['wrap'], scale: 7, evolve: 0.04, aux: 0.25, c0: 0, cSpan: 1 }),
    field({ blend: 'add', flags: ['wrap'], scale: 3, drift: 0.05, evolve: 0.04, lo: 0.65, hi: 0.9, gain: 0.5, c0: 0.3333, cSpan: 0 }),
    sparks({ blend: 'add', flags: ['wrap'], evolve: 3, aux: 0.03, gain: 0.8, c0: 0.3333, cSpan: 0 }),
  ], colour(25)),
  pattern('ice', 'stained', ['#001426', '#0b4a7a', '#88ccff', '#e8fbff', '#ffffff'], [
    cells({ scale: 11, evolve: 0.02, aux: 0.5, c0: 0.15, cSpan: 0.6 }),
    field({ blend: 'add', scale: 18, evolve: 0.03, lo: 0.55, hi: 0.85, gain: 0.3, c0: 0.9, cSpan: 0.1 }),
    field({ blend: 'mul', scale: 1, evolve: 0.01, lo: 0.5, hi: 0.9, gain: 0.4, c0: 0, cSpan: 0 }),
  ], colour(50)),
  pattern('prism', 'stained', ['#ffffff', '#ff2a2a', '#ffb000', '#3dff6e', '#2aa8ff', '#8a3dff'], [
    gradient({ floor: 1, gain: 0.85, sway: 0.15, swayPeriod: 50, c0: 0.2, cSpan: 0.8, cDrift: 0.08, cPeriod: 80 }),
    field({ blend: 'add', scale: 2.5, drift: 0.03, evolve: 0.03, lo: 0.6, hi: 0.9, gain: 0.45, c0: 0, cSpan: 0 }),
  ], colour(80)),
  pattern('kaleido', 'stained', ['#ff0088', '#8800ff', '#0088ff', '#00ff88', '#ffe14d', '#ff5a1f'], [
    cells({ flags: ['mirror', 'wrap'], scale: 5, evolve: 0.035, aux: 0.3, c0: 0, cSpan: 1, cSpin: 0.002 }),
    field({ flags: ['mirror', 'wrap'], scale: 6, drift: 0.03, evolve: 0.04, lo: 0.5, hi: 0.8, gain: 0.5, c0: 0.5, cSpan: 1 }),
  ], colour(29)),
  pattern('mandala', 'pulse-ring', ['#220044', '#7a1fa2', '#ff6600', '#ffcc44', '#fff4c2'], [
    cells({ flags: ['mirror'], scale: 6, evolve: 0.03, aux: 0.55, c0: 0.2, cSpan: 0.8 }),
    gradient({ blend: 'add', flags: ['mirror', 'invert'], lo: 0, hi: 0.6, gain: 0.35, breathDepth: 0.5, breathPeriod: 11, c0: 0.9, cSpan: 0 }),
  ], colour(33)),
  pattern('zen', 'stained', ['#050510', '#111a33', '#334a66', '#7d9bb0', '#d8e6e0'], [
    gradient({ flags: ['mirror'], floor: 1, breathDepth: 0.6, breathPeriod: 14, c0: 0.6, cSpan: -0.55 }),
    waves({ blend: 'add', flags: ['mirror'], scale: 2, drift: -0.02, evolve: -0.011, aux: 3.3, lo: 0.55, hi: 0.95, gain: 0.25, c0: 0.8, cSpan: 0.2 }),
  ], { kind: 'breath', cycle: 14, noun: 'breath' }),
  pattern('lotus', 'breathe', ['#12020f', '#5a1040', '#ff4488', '#ffaacc', '#fff0c9'], [
    gradient({ flags: ['mirror'], floor: 1, breathDepth: 0.35, breathPeriod: 16, sway: 0.12, swayPeriod: 20, c0: 1, cSpan: -1 }),
    cells({ blend: 'mul', flags: ['mirror', 'invert'], scale: 4, evolve: 0.03, aux: 0.6, gain: 0.4, c0: 0, cSpan: 0 }),
    sparks({ blend: 'add', evolve: 5, aux: 0.03, gain: 0.5, c0: 0.9, cSpan: 0.1 }),
  ], { kind: 'breath', cycle: 16, noun: 'bloom' }),
  pattern('interference', 'ripple', ['#000011', '#000066', '#0033aa', '#00ccff', '#e6ffff'], [
    waves({ scale: 5, drift: 0.021, evolve: -0.017, aux: 5.6, lo: 0.1, hi: 0.9, floor: 1, c0: 0, cSpan: 1 }),
    waves({ blend: 'add', flags: ['mirror'], scale: 3.5, drift: -0.015, evolve: 0.012, aux: 4.4, lo: 0.5, hi: 0.95, gain: 0.35, c0: 0.7, cSpan: 0.3 }),
  ], drift(48)),
  pattern('dna', 'rainbow', ['#000a1a', '#0044ff', '#00ff88', '#ffffff'], [
    gradient({ floor: 1, c0: 0, cSpan: 0 }),
    waves({ blend: 'add', flags: ['square'], scale: 3.5, drift: 0.025, evolve: 0.025, aux: 3.5, lo: 0.55, hi: 0.95, gain: 0.9, c0: 0.3333, cSpan: 0 }),
    waves({ blend: 'add', flags: ['square'], scale: 3.5, drift: -0.025, evolve: -0.025, aux: 3.5, lo: 0.55, hi: 0.95, gain: 0.9, c0: 0.6667, cSpan: 0 }),
  ], drift(40)),
  // ── air and earth
  pattern('smoke', 'drift', ['#05050a', '#1a1a26', '#4a4a5e', '#8e8ea0', '#c9c9d6'], [
    field({ flags: ['oct2'], scale: 2.2, drift: 0.02, evolve: 0.03, floor: 1, sway: 0.1, swayPeriod: 40, c0: -0.2, cSpan: 1.2 }),
    field({ blend: 'add', scale: 5, drift: -0.015, evolve: 0.045, lo: 0.45, hi: 0.9, gain: 0.3, c0: 0.6, cSpan: 0.4 }),
  ], drift(33)),
  pattern('smoke-haze', 'drift', ['#080604', '#2b2118', '#6b5a48', '#b8a58c', '#f0e2c8'], [
    field({ flags: ['oct2'], scale: 1.8, drift: -0.015, evolve: 0.025, floor: 1, c0: -0.2, cSpan: 1.2 }),
    field({ blend: 'add', scale: 6, drift: 0.02, evolve: 0.04, lo: 0.5, hi: 0.9, gain: 0.25, c0: 0.7, cSpan: 0.3 }),
    field({ blend: 'add', scale: 1, evolve: 0.012, lo: 0.55, hi: 0.9, gain: 0.3, c0: 1, cSpan: 0 }),
  ], drift(40)),
  pattern('sand-dune', 'ripple', ['#2a1608', '#8a5a2b', '#d9a45a', '#f2d9a0', '#fff3d6'], [
    waves({ scale: 2.2, drift: 0.008, evolve: 0.005, aux: 3.7, floor: 1, c0: 0.1, cSpan: 0.8 }),
    field({ blend: 'mul', scale: 26, drift: 0.02, evolve: 0.01, lo: 0.3, hi: 0.8, gain: 0.3, c0: 0, cSpan: 0 }),
    sparks({ blend: 'add', evolve: 4, aux: 0.02, gain: 0.4, c0: 1, cSpan: 0 }),
  ], drift(125)),
  // ── fire and sun
  pattern('sunrise', 'fire', ['#120022', '#5a0a6e', '#c2255c', '#ff6b1a', '#ffb52e', '#ffe9a0'], [
    gradient({ floor: 1, sway: 0.05, swayPeriod: 60, c0: 0, cSpan: 0.8, cDrift: 0.2, cPeriod: 300 }),
    field({ scale: 4, drift: 0.012, evolve: 0.02, lo: 0.5, hi: 0.85, gain: 0.3, c0: 0.25, cSpan: 0.3 }),
    gradient({ blend: 'add', lo: 0.7, hi: 1, gain: 0.35, breathDepth: 0.4, breathPeriod: 30, c0: 1, cSpan: 0 }),
  ], colour(300)),
  pattern('sunrise-horizon', 'fire', ['#0a0420', '#4a1466', '#b83260', '#ff7a2e', '#ffc45a', '#fff1c0'], [
    gradient({ flags: ['mirror'], floor: 1, sway: 0.06, swayPeriod: 75, c0: 1, cSpan: -1, cDrift: 0.15, cPeriod: 260 }),
    field({ flags: ['mirror'], scale: 3, drift: 0.01, evolve: 0.02, lo: 0.5, hi: 0.85, gain: 0.3, c0: 0.3, cSpan: 0.3 }),
  ], colour(260)),
  pattern('solar', 'fire', ['#1a0200', '#8a1500', '#ff5a00', '#ffb300', '#fff3b0', '#ffffff'], [
    gradient({ flags: ['mirror'], floor: 1, c0: 0.85, cSpan: -0.75 }),
    field({ blend: 'add', flags: ['mirror'], scale: 7, drift: 0.06, evolve: 0.12, lo: 0.5, hi: 0.85, gain: 0.55, c0: 0.5, cSpan: 0.4 }),
    field({ blend: 'mul', scale: 2.5, evolve: 0.05, lo: 0.4, hi: 0.9, gain: 0.35, c0: 0, cSpan: 0 }),
  ], drift(17)),
  pattern('nova', 'pulse-ring', ['#110022', '#5a0a8a', '#ff2200', '#ffcc00', '#ffffff'], [
    gradient({ flags: ['mirror'], floor: 1, breathDepth: 0.35, breathPeriod: 9, c0: 1, cSpan: -1.1 }),
    waves({ blend: 'add', flags: ['mirror'], scale: 2.5, drift: -0.07, evolve: -0.045, aux: 4.1, lo: 0.6, hi: 0.95, gain: 0.5, c0: 0.55, cSpan: 0.3 }),
    sparks({ blend: 'add', evolve: 3, aux: 0.04, gain: 0.6, c0: 0.9, cSpan: 0.1 }),
  ], drift(14)),
  pattern('lava-flow', 'fire', ['#0d0100', '#4a0800', '#b81e00', '#ff5a00', '#ffc24a'], [
    field({ flags: ['oct2'], scale: 2.5, drift: 0.012, evolve: 0.02, floor: 1, c0: -0.25, cSpan: 1.4 }),
    field({ blend: 'mul', scale: 6, drift: 0.012, evolve: 0.012, lo: 0.45, hi: 0.7, gain: 0.7, c0: 0, cSpan: 0 }),
    field({ blend: 'add', scale: 20, evolve: 0.35, lo: 0.5, hi: 1, gain: 0.08, c0: 1, cSpan: 0 }),
  ], drift(50)),
  pattern('lava-lamp', 'lava', ['#1a0020', '#5a0a4a', '#cc0044', '#ff6600', '#ffc266'], [
    gradient({ floor: 1, c0: 0, cSpan: 0.3 }),
    comets({ blend: 'add', flags: ['sym', 'both'], scale: 4, drift: 0.018, evolve: 0.16, aux: 0.9, gain: 0.9, c0: 0.45, cSpan: 0.5 }),
    field({ blend: 'add', scale: 1.6, evolve: 0.02, lo: 0.5, hi: 0.9, gain: 0.25, c0: 0.4, cSpan: 0 }),
  ], drift(55)),
  pattern('thermal', 'fire', ['#000033', '#0044cc', '#00cc66', '#ffee00', '#ff5500', '#ffffff'], [
    field({ flags: ['oct2'], scale: 2, drift: 0.008, evolve: 0.03, floor: 1, gain: 0.85, c0: -0.3, cSpan: 1.6 }),
    field({ scale: 4, evolve: 0.04, lo: 0.65, hi: 0.9, gain: 0.7, c0: 0.8, cSpan: 0.2 }),
  ], drift(33)),
  pattern('paint-drip', 'lava', ['#0a0a12', '#ff3b6b', '#ffb347', '#4cc9f0', '#7209b7', '#f4f1de'], [
    field({ scale: 1.2, evolve: 0.01, floor: 1, c0: 0, cSpan: 0.08 }),
    comets({ scale: 5, drift: -0.03, evolve: 0.45, aux: 0.8, gain: 0.9, c0: 0.2, cSpan: 0.8 }),
    comets({ blend: 'add', scale: 3, drift: -0.05, evolve: 0.2, aux: 0.6, gain: 0.5, c0: 0.2, cSpan: 0.8 }),
  ], drift(33)),
  // ── bank 3: warm light for living rooms and bedrooms. Amber, honey and
  // copper only (blue stays well under red), slow, and nothing strobes.
  // Candlelight
  pattern('candle-cluster', 'candle', ['#120300', '#5a1400', '#c44a08', '#ff8c1a', '#ffb650'], [
    field({ scale: 1.5, evolve: 0.05, floor: 1, gain: 0.2, c0: 0.1, cSpan: 0.3 }),
    flames({ blend: 'add', scale: 5, drift: 0.6, evolve: 1.5, aux: 0.72, sway: 0.03, swayPeriod: 7, c0: 0.2, cSpan: 0.8 }),
  ], flicker(3), { label: 'Candle cluster', group: 'Candlelight', description: 'Several separate flames, each flickering on its own.' }),
  pattern('tea-lights', 'candle', ['#0a0200', '#4a1000', '#b03c04', '#f07a14', '#ffa63c'], [
    field({ scale: 1.2, evolve: 0.02, floor: 1, gain: 0.05, c0: 0.2, cSpan: 0.2 }),
    flames({ blend: 'add', scale: 9, drift: 0.22, evolve: 0.7, aux: 0.36, gain: 0.5, c0: 0.3, cSpan: 0.7 }),
  ], flicker(7), { label: 'Tea lights', group: 'Candlelight', description: 'Tiny dim points of flame, barely trembling.', quiet: true }),
  pattern('candle-draught', 'candle', ['#120300', '#5a1400', '#c44a08', '#ff8c1a', '#ffb650'], [
    field({ scale: 1.3, evolve: 0.04, floor: 1, gain: 0.18, c0: 0.1, cSpan: 0.3 }),
    flames({ blend: 'add', flags: ['gust'], scale: 4, drift: 0.3, evolve: 1.1, aux: 0.7, c0: 0.25, cSpan: 0.75 }),
  ], flicker(4), { label: 'Candle in a draught', group: 'Candlelight', description: 'Steady flames, and now and then a gust that bends them all together.' }),
  pattern('paper-lantern', 'candle', ['#2a0a00', '#8a2c04', '#e0701a', '#ffa040', '#ffbe6a'], [
    gradient({ flags: ['mirror'], floor: 1, gain: 0.8, breathDepth: 0.12, breathPeriod: 6, sway: 0.08, swayPeriod: 9, c0: 0.8, cSpan: -0.6 }),
    flames({ blend: 'add', scale: 1, drift: 0.3, evolve: 0.5, aux: 0.9, gain: 0.22, sway: 0.06, swayPeriod: 9, c0: 0.4, cSpan: 0.6 }),
    field({ blend: 'mul', scale: 9, evolve: 0.004, lo: 0.2, hi: 0.9, gain: 0.18, c0: 0, cSpan: 0 }),
  ], drift(9), { label: 'Paper lantern', group: 'Candlelight', description: 'A soft glow behind paper that sways a little.' }),
  pattern('oil-lamp', 'candle', ['#3a1200', '#b85a08', '#f0921e', '#ffae3c'], [
    field({ scale: 1, evolve: 0.02, floor: 1, gain: 0.88, breathDepth: 0.14, breathPeriod: 11, c0: 0.55, cSpan: 0.35 }),
    field({ blend: 'add', scale: 3, evolve: 0.6, lo: 0.5, hi: 1, gain: 0.04, c0: 1, cSpan: 0 }),
  ], { kind: 'breath', cycle: 22, noun: 'breath' }, { label: 'Oil lamp', group: 'Candlelight', description: 'Steady gold with a slow breath and almost no flicker.', quiet: true }),
  pattern('votive-wall', 'candle', ['#140200', '#6a0e00', '#c23406', '#ff7a12', '#ffac40'], [
    field({ scale: 2, evolve: 0.02, floor: 1, gain: 0.12, c0: 0.15, cSpan: 0.25 }),
    flames({ blend: 'add', scale: 14, drift: 0.4, evolve: 1, aux: 0.5, gain: 0.85, c0: 0.3, cSpan: 0.7 }),
    flames({ blend: 'max', scale: 9, drift: 0.3, evolve: 0.8, aux: 0.4, gain: 0.55, c0: 0.1, cSpan: 0.4 }),
  ], flicker(4), { label: 'Votive wall', group: 'Candlelight', description: 'Rows of small flames, like the candles in a chapel.' }),
  // Fireside
  pattern('hearth', 'ember', ['#0c0100', '#4a0a00', '#a82a00', '#e85a06', '#ff9a28'], [
    field({ flags: ['oct2'], scale: 5, drift: 0.004, evolve: 0.035, floor: 1, gain: 0.7, c0: -0.05, cSpan: 0.75 }),
    field({ blend: 'mul', scale: 14, evolve: 0.02, lo: 0.3, hi: 0.8, gain: 0.5, c0: 0, cSpan: 0 }),
    field({ blend: 'add', scale: 6, drift: 0.02, evolve: 0.14, lo: 0.7, hi: 0.92, gain: 0.5, c0: 0.6, cSpan: 0.4 }),
  ], drift(28), { label: 'Hearth', group: 'Fireside', description: 'Low glowing coals, and now and then a lick of flame. Calmer than Fire.' }),
  pattern('campfire', 'fire', ['#0a0100', '#5a0e00', '#c43a00', '#ff7a0a', '#ffb23c'], [
    field({ flags: ['oct2'], scale: 4, drift: 0.03, evolve: 0.08, floor: 1, gain: 0.75, breathDepth: 0.25, breathPeriod: 5, c0: -0.1, cSpan: 0.8 }),
    flames({ blend: 'add', scale: 3, drift: 0.7, evolve: 1.3, aux: 0.9, gain: 0.4, c0: 0.4, cSpan: 0.6 }),
    comets({ blend: 'add', flags: ['sym'], scale: 4, drift: 0.035, evolve: 0.06, aux: 0.6, gain: 0.7, c0: 0.6, cSpan: 0.4 }),
  ], flicker(4), { label: 'Campfire at night', group: 'Fireside', description: 'Embers and low flames, with sparks rising slowly.' }),
  pattern('breathing-coals', 'ember', ['#100100', '#5a0c00', '#b02a00', '#f06008', '#ffa030'], [
    field({ scale: 6, evolve: 0.02, floor: 1, gain: 0.55, c0: 0, cSpan: 0.55 }),
    waves({ blend: 'add', scale: 1.1, drift: 0.035, evolve: -0.021, aux: 1.7, lo: 0.45, hi: 0.95, gain: 0.6, c0: 0.45, cSpan: 0.5 }),
    field({ blend: 'mul', scale: 16, evolve: 0.01, lo: 0.3, hi: 0.8, gain: 0.45, c0: 0, cSpan: 0 }),
  ], drift(28), { label: 'Breathing coals', group: 'Fireside', description: 'A glow that rolls slowly across a bed of coals.' }),
  pattern('fire-to-embers', 'fire', ['#0c0100', '#4a0900', '#a82600', '#f05a04', '#ff9620', '#ffc050'], [
    field({ scale: 5, evolve: 0.03, floor: 1, gain: 0.5, breathDepth: 0.3, breathPeriod: 9, c0: 0, cSpan: 0.6 }),
    field({ flags: ['oct2'], scale: 3, drift: 0.12, evolve: 0.35, floor: 0.35, gain: 0.95, c0: 0.3, cSpan: 0.7, fade: 30 }),
    flames({ blend: 'add', scale: 4, drift: 0.8, evolve: 1.5, aux: 0.9, gain: 0.45, c0: 0.5, cSpan: 0.5, fade: 30 }),
  ], flicker(3), { label: 'Fire to embers', group: 'Fireside', description: 'A fire that settles to embers over about 30 minutes, then stays embers.' }),
  pattern('firelight', 'fire', ['#2a0700', '#8a2600', '#d85c0a', '#ff8c20', '#ffb450'], [
    field({ scale: 0.6, drift: 0.01, evolve: 0.5, floor: 1, gain: 0.85, breathDepth: 0.35, breathPeriod: 2.2, c0: 0.2, cSpan: 0.65 }),
    field({ blend: 'mul', flags: ['oct2'], scale: 0.4, evolve: 1.3, lo: 0.2, hi: 0.9, gain: 0.25, c0: 0, cSpan: 0 }),
    waves({ blend: 'add', scale: 0.7, drift: 0.03, evolve: -0.019, aux: 1.3, lo: 0.5, hi: 0.95, gain: 0.18, c0: 0.6, cSpan: 0.4 }),
  ], flicker(2.2), { label: 'Firelight on wood', group: 'Fireside', description: 'Warm light washing over the whole piece, as if from a fire in the room.' }),
  pattern('embers-drifting', 'ember', ['#080100', '#3a0800', '#a02800', '#f06a0a', '#ffae40'], [
    field({ scale: 2, evolve: 0.02, floor: 1, gain: 0.3, c0: 0, cSpan: 0.4 }),
    comets({ blend: 'add', flags: ['sym'], scale: 6, drift: 0.028, evolve: 0.05, aux: 0.7, gain: 0.9, breathDepth: 0.4, breathPeriod: 3, c0: 0.55, cSpan: 0.45 }),
    sparks({ blend: 'add', evolve: 5, aux: 0.05, gain: 0.6, c0: 0.5, cSpan: 0.4 }),
  ], drift(36), { label: 'Embers drifting', group: 'Fireside', description: 'Sparks rising through the piece and fading as they go.' }),
  // Golden light
  pattern('golden-hour', 'warm-fade', ['#7a3a04', '#c87410', '#f0a028', '#ffb640', '#ffc86a'], [
    field({ flags: ['oct2'], scale: 1.4, drift: 0.008, evolve: 0.015, floor: 1, gain: 0.85, c0: -0.1, cSpan: 1.2, cDrift: 0.15, cPeriod: 160 }),
    waves({ blend: 'add', scale: 0.9, drift: 0.01, evolve: -0.006, aux: 1.6, lo: 0.55, hi: 0.95, gain: 0.14, c0: 0.8, cSpan: 0.2 }),
  ], drift(66), { label: 'Golden hour', group: 'Golden light', description: 'A slow drift of honey and gold.' }),
  pattern('afterglow', 'sunset', ['#ffa028', '#f07830', '#e0584a', '#b03a4a', '#6e2034', '#44121f'], [
    gradient({ floor: 1, gain: 0.85, sway: 0.1, swayPeriod: 80, c0: 0.25, cSpan: 0.5, cDrift: 0.25, cPeriod: 300 }),
    field({ scale: 2, evolve: 0.012, lo: 0.4, hi: 0.85, gain: 0.35, c0: 0.2, cSpan: 0.7 }),
  ], colour(300), { label: 'Afterglow', group: 'Golden light', description: 'Amber to rose to plum, very slowly, like the sky after sunset.' }),
  pattern('liquid-amber', 'lava', ['#2c0c00', '#8a3804', '#d2760c', '#f8a020', '#ffc260'], [
    field({ flags: ['oct2'], scale: 2, drift: 0.006, evolve: 0.03, floor: 1, gain: 0.8, c0: 0.05, cSpan: 0.7 }),
    waves({ blend: 'add', flags: ['square'], scale: 3.1, drift: 0.02, evolve: -0.027, aux: 4.7, lo: 0.62, hi: 0.95, gain: 0.4, c0: 0.8, cSpan: 0.2 }),
    field({ blend: 'add', scale: 9, evolve: 0.09, lo: 0.62, hi: 0.9, gain: 0.18, c0: 1, cSpan: 0 }),
  ], drift(37), { label: 'Liquid amber', group: 'Golden light', description: 'Light through honey or whisky, with slow ripples of brightness.' }),
  pattern('fairy-lights', 'candle', ['#0a0300', '#7a3204', '#e88a1a', '#ffb040', '#ffc468'], [
    field({ scale: 1.5, evolve: 0.02, floor: 1, gain: 0.08, c0: 0.25, cSpan: 0.2 }),
    flames({ blend: 'add', scale: 12, drift: 0.55, evolve: 0.35, aux: 0.42, gain: 0.9, c0: 0.25, cSpan: 0.75 }),
  ], twinkle(5), { label: 'Fairy lights', group: 'Golden light', description: 'A string of warm bulbs, gently twinkling.' }),
  pattern('edison-bulbs', 'candle', ['#1a0500', '#7a2600', '#e06c0a', '#ff9a24', '#ffb84e'], [
    field({ scale: 1.5, evolve: 0.02, floor: 1, gain: 0.1, c0: 0.2, cSpan: 0.2 }),
    flames({ blend: 'add', scale: 5, drift: 0.12, evolve: 2.2, aux: 0.95, gain: 0.92, c0: 0.15, cSpan: 0.85 }),
  ], flicker(2), { label: 'Edison bulbs', group: 'Golden light', description: 'Filament bulbs glowing, with a tiny shimmer.' }),
  pattern('moroccan-lantern', 'warm-fade', ['#3a0c00', '#a83206', '#e8700e', '#ffa230', '#d04a1a', '#ffbe5c'], [
    field({ scale: 1.5, evolve: 0.015, floor: 1, gain: 0.25, c0: 0.1, cSpan: 0.3 }),
    cells({ blend: 'add', scale: 7, evolve: 0.03, aux: 0.7, gain: 0.8, sway: 0.25, swayPeriod: 45, c0: 0.1, cSpan: 0.9 }),
    field({ blend: 'mul', scale: 11, drift: 0.01, evolve: 0.02, lo: 0.35, hi: 0.8, gain: 0.4, c0: 0, cSpan: 0 }),
  ], drift(33), { label: 'Moroccan lantern', group: 'Golden light', description: 'Warm patches of light, as through pierced metal, drifting slowly.' }),
  pattern('autumn-leaves', 'sunset', ['#2a0800', '#8a1c04', '#d24a08', '#f08a14', '#c0320a', '#f8b030'], [
    field({ scale: 1.5, evolve: 0.015, floor: 1, gain: 0.35, c0: 0, cSpan: 0.4 }),
    comets({ flags: ['sym'], scale: 6, drift: -0.03, evolve: 0.09, aux: 0.8, gain: 0.9, c0: 0.25, cSpan: 0.75 }),
    comets({ blend: 'add', flags: ['sym'], scale: 4, drift: -0.045, evolve: 0.06, aux: 0.6, gain: 0.45, c0: 0.3, cSpan: 0.7 }),
  ], drift(33), { label: 'Autumn leaves', group: 'Golden light', description: 'Orange and red drifting down through the piece.' }),
  pattern('copper-shimmer', 'warm-fade', ['#2a0e04', '#7a3412', '#b86a2c', '#e0904a', '#ffc07a'], [
    field({ flags: ['oct2'], scale: 2, drift: 0.01, evolve: 0.02, floor: 1, gain: 0.8, c0: 0, cSpan: 0.7 }),
    waves({ blend: 'add', flags: ['square'], scale: 4.3, drift: 0.035, evolve: -0.05, aux: 6.1, lo: 0.7, hi: 0.98, gain: 0.35, c0: 1, cSpan: 0 }),
    sparks({ blend: 'add', evolve: 2.5, aux: 0.04, gain: 0.3, c0: 1, cSpan: 0 }),
  ], drift(29), { label: 'Copper shimmer', group: 'Golden light', description: 'A faint metallic glint moving through warm copper tones.' }),
  // Night
  pattern('night-light', 'ember', ['#2a0a00', '#7a2a02', '#b8560a', '#d87a18'], [
    field({ scale: 0.8, evolve: 0.012, floor: 1, gain: 0.2, breathDepth: 0.2, breathPeriod: 30, c0: 0.35, cSpan: 0.5 }),
  ], drift(125), { label: 'Night light', group: 'Night', description: 'Very dim amber, almost still.', quiet: true }),
  pattern('bedtime', 'ember', ['#8a1c00', '#c84a08', '#e8801a', '#ffa436', '#ffbc58'], [
    field({ scale: 1, evolve: 0.012, floor: 1, gain: 0.8, breathDepth: 0.1, breathPeriod: 25, c0: 0.3, cSpan: 0.6, fade: 30 }),
    field({ blend: 'add', scale: 2.5, evolve: 0.02, lo: 0.5, hi: 0.9, gain: 0.12, c0: 0.9, cSpan: 0, fade: 30 }),
  ], drift(83), { label: 'Bedtime', group: 'Night', description: 'Warm light that dims to off over about 30 minutes, then stays off.' }),
]);

export const BANK2_PATTERN_BY_ID = new Map(BANK2_PATTERNS.map(entry => [entry.id, entry]));
export const isBank2PatternId = id => BANK2_PATTERN_BY_ID.has(id);
// With `stops` (hex), the same pattern in other colours: 'lw2-jellyfish--2a0602-ffb347'.
export const bank2PreviewId = (id, stops = null) => `${BANK2_PREVIEW_PREFIX}${id}${stops?.length
  ? `--${stops.map(stop => stop.slice(1)).join('-')}` : ''}`;
/** The colour stops a preview id carries, or null for the pattern's own. */
export function bank2StopsFromPreviewId(previewId) {
  const tail = typeof previewId === 'string' ? previewId.split('--')[1] : '';
  const stops = tail ? tail.split('-') : [];
  return stops.length >= 2 && stops.length <= BANK2_LIMITS.palette && stops.every(stop => /^[0-9a-f]{6}$/.test(stop))
    ? stops.map(stop => `#${stop}`) : null;
}
/** 'lw2-jellyfish' -> 'jellyfish', or null. */
export function bank2IdFromPreviewId(previewId) {
  if (typeof previewId !== 'string' || !previewId.startsWith(BANK2_PREVIEW_PREFIX)) return null;
  const id = previewId.slice(BANK2_PREVIEW_PREFIX.length).split('--')[0];
  return BANK2_PATTERN_BY_ID.has(id) ? id : null;
}

/** Does this card play bank 2? (capability patternBank 2 or more.) */
export const cardPlaysPatternBank2 = capabilities => Number(capabilities?.patternBank) >= PATTERN_BANK_FIRST;
/** The bank a card plays: 1 (none of these names), 2, 3 (the warm patterns too) or 4 (the signature collection too). */
export function cardPatternBankLevel(capabilities) {
  const reported = Math.floor(Number(capabilities?.patternBank));
  return reported >= PATTERN_BANK_FIRST ? Math.min(reported, SIGNATURE_BANK_VERSION) : 1;
}
/** Seconds after which Studio's preview starts a fading pattern again; 0 when nothing fades. */
export function bank2PreviewSettleSeconds(entry) {
  const longest = Math.max(0, ...(entry?.layers || []).map(item => item.fade || 0));
  return longest > 0 ? longest * 60 + BANK2_PREVIEW_SETTLE_EXTRA : 0;
}

const hexToRgb = hex => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const flagBits = flags => flags.reduce((bits, flag) => bits | BANK2_FLAGS[flag], 0);

/** One layer as the flat row of numbers both renderers read (floats as the card holds them). */
export function bank2LayerRow(entry) {
  return BANK2_LAYER_FIELDS.map(name => {
    if (name === 'kind') return BANK2_KINDS.indexOf(entry.kind);
    if (name === 'blend') return BANK2_BLENDS.indexOf(entry.blend);
    if (name === 'flags') return flagBits(entry.flags);
    if (name === 'seed' || name === 'fade') return entry[name];
    return Math.fround(entry[name]);
  });
}

// The engine, as Studio pattern source (the dialect of lib/patterns.js). It
// reads t, index and stripProgress only. Per-frame values are rounded to
// float32 (Math.fround) exactly where the card holds a float, so the two agree
// to a rounding step. Keep it in step with LightweaverPatternBank.h.
const ENGINE = `
const F = Math.fround;
function lt(ix, iy) { return F(F(lowbias32((Math.imul(ix | 0, 0x9E3779B1) ^ Math.imul(iy | 0, 0x85EBCA77)) >>> 0)) * F(2.3283064365386963e-10)); }
function h3(a, b, s) { return F(F(lowbias32((Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA77) ^ Math.imul(s | 0, 0xC2B2AE35)) >>> 0)) * F(2.3283064365386963e-10)); }
function fd(x) { return x * x * (3 - 2 * x); }
function tn(v, salt) { const i = Math.floor(v); const f = F(v - i); const a = lt(i, salt); return F(a + (lt(i + 1, salt) - a) * fd(f)); }
function n2(ix, fx, iy, fy) {
  const sx = fd(fx); const sy = fd(fy);
  const a = lt(ix, iy); const b = lt(ix + 1, iy); const c = lt(ix, iy + 1); const d = lt(ix + 1, iy + 1);
  const top = a + (b - a) * sx; const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}
function ss(lo, hi, v) { const q = clamp((v - lo) / (hi - lo), 0, 1); return q * q * (3 - 2 * q); }
const u0 = F(clamp(stripProgress, 0, 1));
const T = t;
const E = SETTLE > 0 ? T % SETTLE : T;
const FR = [0.21, 1, 3.3], FW = [0.5, 0.32, 0.18];
let R = 0, G = 0, B = 0;
for (let k = 0; k < LAYERS.length; k++) {
  const L = LAYERS[k];
  const kind = L[0], flags = L[2], scale = L[3], drift = L[4], evolve = L[5], aux = L[6], seed = L[21];
  const breath = L[11] > 0 ? F(1 - L[11] + L[11] * tn(T / L[12], seed + 11)) : 1;
  const sway = L[13] !== 0 ? F(L[13] * (tn(T / L[14], seed + 23) * 2 - 1)) : 0;
  let pal = L[17] !== 0 ? L[17] * (tn(T / L[18], seed + 37) * 2 - 1) : 0;
  if (L[19] !== 0) { const spin = T * L[19]; pal += F(spin - Math.floor(spin)); }
  let fade = 1;
  if (L[22] > 0) { const q = F(1 - min(1, E / (L[22] * 60))); fade = F(q * q); pal -= 0.3 * (1 - fade); }
  pal = F(pal);
  const uu = ((flags & 1) ? abs(2 * u0 - 1) : u0) + sway;
  let v = 0, c = -1;
  if (kind === 0) {
    const X = T * drift; const xi = Math.floor(X); const xf = F(X - xi);
    const Y = T * evolve + seed * 0.37; const yi = Math.floor(Y); const yf = F(Y - yi);
    const x = uu * scale + xf; const cx = Math.floor(x);
    v = n2(cx + xi, x - cx, yi, yf);
    if (flags & 4) {
      const X2 = X * 2; const xi2 = Math.floor(X2); const xf2 = F(X2 - xi2);
      const Y2 = Y * 2 + 17; const yi2 = Math.floor(Y2); const yf2 = F(Y2 - yi2);
      const x2 = uu * scale * 2 + xf2; const cx2 = Math.floor(x2);
      v = (v * 2 + n2(cx2 + xi2, x2 - cx2, yi2, yf2)) / 3;
    }
  } else if (kind === 1) {
    const A = T * drift; const p1 = F(A - Math.floor(A));
    const Bq = T * evolve + 0.35 * tn(T / 53, seed + 5); const p2 = F(Bq - Math.floor(Bq));
    v = 0.5 + 0.25 * sin(6.2831853 * (uu * scale + p1)) + 0.25 * sin(6.2831853 * (uu * aux + p2));
  } else if (kind === 2) {
    const g = min(7, Math.floor(h3(index, 0, seed + 1) * 8));
    const K = T * ((0.75 + 0.5 * g / 7) / evolve) + g * 0.37;
    let ki = Math.floor(K); let ph = F(K - ki) + h3(index, 0, seed + 2);
    if (ph >= 1) { ph -= 1; ki += 1; }
    if (h3(index, ki, seed + 101) < aux) {
      const e = sin(3.14159265 * ph);
      v = e * e * (0.5 + 0.5 * h3(index, ki, seed + 202));
      c = h3(index, ki, seed + 303);
    } else { v = 0; c = 0; }
  } else if (kind === 3) {
    const n = min(6, Math.floor(scale));
    const lead = (flags & 32) ? evolve : min(0.1, evolve * 0.35);
    let sum = 0, csum = 0;
    for (let j = 0; j < n; j++) {
      const K = T * (abs(drift) * (0.6 + 0.8 * h3(j, 0, seed + 1))) + h3(j, 0, seed + 2) * 10;
      const kk = Math.floor(K); const f = F(K - kk);
      if (!(h3(j, kk, seed + 101) < aux)) continue;
      const pos = F(f * (1 + evolve + lead) - lead);
      const rev = (drift < 0) !== (((flags & 64) !== 0) && ((j & 1) === 1));
      const d = pos - (rev ? 1 - uu : uu);
      let w = 0;
      if (d >= 0 && d < evolve) { w = 1 - d / evolve; }
      else if (d < 0 && d > -lead) { w = 1 + d / lead; }
      else continue;
      w = w * w * F(0.55 + 0.45 * h3(j, kk, seed + 202));
      sum += w; csum += w * h3(j, kk, seed + 303);
    }
    v = min(1, sum); c = sum > 0 ? csum / sum : 0;
  } else if (kind === 4) {
    const Y = T * evolve + seed * 0.37; const yi = Math.floor(Y); const fy = fd(F(Y - yi));
    const x = uu * scale + 0.0001; const cell = Math.floor(x); const f = x - cell;
    const ca = lt(cell * 7 + 1, yi); const ga = lt(cell * 7 + 2, yi);
    c = clamp((ca + (lt(cell * 7 + 1, yi + 1) - ca) * fy - 0.5) * 1.6 + 0.5, 0, 1);
    const glow = ga + (lt(cell * 7 + 2, yi + 1) - ga) * fy;
    const e = min(f, 1 - f) * 2;
    v = (aux > 0 ? ss(0, aux, e) : 1) * (0.35 + 0.65 * glow);
  } else if (kind === 6) {
    const x = uu * scale + 0.0001; const cell = Math.floor(x); const fx = x - cell;
    const gust = (flags & 128) ? F(ss(0.75, 0.95, tn(T / 9, seed + 7))) : 0;
    let raw = 0, last = 0;
    for (let o = 0; o < 3; o++) {
      const K = T * (evolve * FR[o]) + o * 0.37 + seed * 0.11;
      let ki = Math.floor(K); let ph = F(K - ki) + h3(cell, o, seed + 2);
      if (ph >= 1) { ph -= 1; ki += 1; }
      const a0 = h3(cell * 4 + o, ki, seed + 3);
      last = a0 + (h3(cell * 4 + o, ki + 1, seed + 3) - a0) * fd(ph);
      raw += FW[o] * last;
    }
    raw = clamp(raw + gust * (last - 0.5) * 0.6, 0, 1) * (1 - 0.4 * gust);
    const lev = 1 - drift * (1 - raw) * (1 - raw);
    const w = aux * 0.5 * (0.8 + 0.2 * raw);
    const ctr = clamp(0.5 + (h3(cell, 0, seed + 1) - 0.5) * (1 - aux) + gust * 0.3, w, 1 - w);
    const dq = (fx - ctr) / w; const q = 1 - dq * dq;
    const shape = q > 0 ? q * q : 0;
    v = shape * lev;
    c = lev * (0.5 + 0.5 * shape);
  } else {
    const off = evolve > 0 ? F(aux * (tn(T * evolve, seed + 3) * 2 - 1)) : 0;
    v = clamp(uu * scale + off, 0, 1);
  }
  let s = L[8] > L[7] ? ss(L[7], L[8], v) : v;
  if (flags & 8) s *= s;
  if (flags & 16) s = 1 - s;
  const a = clamp(L[9] * breath * fade * (L[10] + (1 - L[10]) * s), 0, 1);
  const p = L[15] + L[16] * (c < 0 ? v : c) + pal + L[20] * u0;
  let lo, hi, fr;
  if (flags & 2) {
    const q = (p - Math.floor(p)) * PAL.length; lo = Math.floor(q); fr = q - lo; lo = lo % PAL.length; hi = (lo + 1) % PAL.length;
  } else {
    const q = clamp(p, 0, 1) * (PAL.length - 1); lo = min(PAL.length - 1, Math.floor(q)); fr = q - lo; hi = min(PAL.length - 1, lo + 1);
  }
  const cr = PAL[lo][0] + (PAL[hi][0] - PAL[lo][0]) * fr;
  const cg = PAL[lo][1] + (PAL[hi][1] - PAL[lo][1]) * fr;
  const cb = PAL[lo][2] + (PAL[hi][2] - PAL[lo][2]) * fr;
  const blend = L[1];
  if (blend === 0) { R += (cr - R) * a; G += (cg - G) * a; B += (cb - B) * a; }
  else if (blend === 1) { R = min(255, R + cr * a); G = min(255, G + cg * a); B = min(255, B + cb * a); }
  else if (blend === 2) { R = max(R, cr * a); G = max(G, cg * a); B = max(B, cb * a); }
  else { R *= 1 - a + cr * 0.003921569 * a; G *= 1 - a + cg * 0.003921569 * a; B *= 1 - a + cb * 0.003921569 * a; }
}
return { r: R, g: G, b: B };`;

const codeCache = new Map();

/** The Studio source for a bank 2 pattern (card id, e.g. 'jellyfish'), or ''. */
export function bank2PatternCode(id, stops = null) {
  const entry = BANK2_PATTERN_BY_ID.get(id);
  if (!entry) return '';
  const palette = stops || entry.palette;
  const key = stops ? bank2PreviewId(id, stops) : id;
  if (!codeCache.has(key)) {
    codeCache.set(key, `// ${id}: card pattern bank ${entry.bank}. Generated from lib/cardPatternBank2.js; the card plays the same numbers.
const PAL = ${JSON.stringify(palette.map(hexToRgb))};
const SETTLE = ${bank2PreviewSettleSeconds(entry)};
const LAYERS = ${JSON.stringify(entry.layers.map(bank2LayerRow))};${ENGINE}`);
  }
  return codeCache.get(key);
}
