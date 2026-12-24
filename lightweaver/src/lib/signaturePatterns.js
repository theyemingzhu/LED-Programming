// The signature collection: looks made for light behind carved, laser-cut wood.
// Pattern bank 4. Each is data for lib/signatureEngine.js: a palette (deep end
// first) and up to four layers.
//
// Made for the material: the deep end is almost dark, so the cuts keep their
// edges; whites are warm, since a pale LED reads cold on wood; and one thing
// moves at a time, slowly. No two share an idea, and none is a loop.
//
//   id        what the card is sent
//   fallback  the first-bank pattern a card without banks plays under this name
//   near      the closest bank 2 or 3 pattern, for a card that has those
//
// To add or tune one: edit the table, run
// scripts/generate-signature-bank-table.mjs, run the two tests
// (signaturePatterns.test.js and the firmware's signature-bank-parity.mjs).

import { SIGNATURE_DEFAULTS, signatureCode } from './signatureEngine.js';

export const SIGNATURE_BANK_VERSION = 4;

let seedCounter = 0;
function layer(kind, options = {}) {
  const { blend = 'over', flags = [], ...numbers } = options;
  seedCounter += 1;
  return Object.freeze({ kind, blend, flags: Object.freeze([...flags]), ...SIGNATURE_DEFAULTS, seed: seedCounter * 41 + 7, ...numbers });
}
const cloud = options => layer('cloud', options);
const band = options => layer('band', options);
const facet = options => layer('facet', options);
const hex = options => layer('hex', options);
const twinkle = options => layer('twinkle', options);
const burst = options => layer('burst', options);
const motes = options => layer('motes', options);
const fill = options => layer('fill', options);

function look(id, label, group, description, { fallback, near, pace, palette, layers, quiet = false }) {
  return Object.freeze({
    id, label, group, description, fallback, near, quiet, bank: SIGNATURE_BANK_VERSION,
    palette: Object.freeze(palette), layers: Object.freeze(layers), pace: Object.freeze(pace),
  });
}
const drift = seconds => ({ kind: 'wave', cycle: seconds, noun: 'drift' });
const colour = seconds => ({ kind: 'colour', cycle: seconds, noun: 'color turn' });
const twinkles = seconds => ({ kind: 'sparkle', cycle: seconds, noun: 'twinkle' });
const flicker = seconds => ({ kind: 'flicker', cycle: seconds, noun: 'flicker' });
const breath = seconds => ({ kind: 'breath', cycle: seconds, noun: 'breath' });
const beat = (seconds, noun) => ({ kind: 'beat', cycle: seconds, noun });

export const SIGNATURE_GROUPS = Object.freeze(['Wood and metal', 'Fire', 'Sparkle', 'Geometry', 'Water', 'Air and sky']);

export const SIGNATURE_PATTERNS = Object.freeze([
  // ── Wood and metal
  look('heartwood', 'Heartwood', 'Wood and metal', 'Growth rings of amber glowing outward from an off-center heart.', {
    fallback: 'warm-fade', near: 'liquid-amber', pace: drift(25),
    palette: ['#120400', '#4a1602', '#a84a08', '#f0941c', '#ffc35a'],
    layers: [
      band({ axis: 'radius', cx: 0.38, cy: 0.44, scale: 2.9, dx: 0.035, warp: 0.4, evolve: 0.015, vary: 0.45, floor: 0.2, gain: 1, c0: 0.02, cSpan: 0.85, cAxis: 'radius', cAlong: -0.12 }),
      cloud({ blend: 'mul', scale: 2.2, evolve: 0.03, lo: 0.2, hi: 0.6, gain: 0.55, c0: 0, cSpan: 0 }),
      fill({ blend: 'add', axis: 'radius', cx: 0.38, cy: 0.44, scale: 2.6, flags: ['invert', 'square'], gain: 0.5, breathDepth: 0.4, breathPeriod: 9, c0: 0.8, cSpan: 0 }),
    ],
  }),
  look('raking-light', 'Low sun', 'Wood and metal', 'One long beam of late sun leaning slowly across the grain.', {
    fallback: 'sunset', near: 'golden-hour', pace: drift(60),
    palette: ['#1a0602', '#5a1a06', '#c2560e', '#ffa22c', '#ffce78'],
    layers: [
      cloud({ scale: 1.6, stretch: 5, evolve: 0.02, floor: 0.5, gain: 0.8, c0: 0.05, cSpan: 0.4 }),
      band({ blend: 'add', axis: 'x', flags: ['swing'], tilt: 0.08, sway: 0.09, swayPeriod: 50, scale: 0.95, dx: 0.016, lo: 0.5, hi: 1, gain: 0.8, c0: 0.4, cSpan: 0.42 }),
      cloud({ blend: 'mul', scale: 3, stretch: 7, evolve: 0.015, lo: 0.2, hi: 0.6, gain: 0.45, c0: 0, cSpan: 0 }),
    ],
  }),
  look('shadow-play', 'Shadow play', 'Wood and metal', 'Firelight on the whole piece, and large soft shadows walking past it.', {
    fallback: 'candle', near: 'firelight', pace: drift(18),
    palette: ['#2a0a00', '#8a2f04', '#e8801a', '#ffb046'],
    layers: [
      cloud({ scale: 0.8, evolve: 0.35, floor: 1, gain: 0.95, breathDepth: 0.22, breathPeriod: 1.6, c0: 0.45, cSpan: 0.6 }),
      motes({ blend: 'mul', flags: ['own'], scale: 3, dx: 1, evolve: 0.035, aux: 0.42, vary: 0.15, stretch: 1, gain: 0.97, c0: 0, cSpan: 0 }),
      motes({ blend: 'mul', flags: ['own'], scale: 2, dx: -1, evolve: 0.026, aux: 0.3, vary: 0.35, gain: 0.9, c0: 0, cSpan: 0 }),
    ],
  }),
  look('lacquer', 'Red lacquer', 'Wood and metal', 'Deep polished red with one highlight gliding over it.', {
    fallback: 'warm-fade', near: 'copper-shimmer', pace: drift(40),
    palette: ['#120002', '#4e0208', '#a80a10', '#e8341a', '#ffb070'],
    layers: [
      cloud({ scale: 1.5, evolve: 0.025, warp: 0.6, lo: 0.2, hi: 0.85, floor: 0.35, gain: 0.9, c0: 0.1, cSpan: 0.42 }),
      motes({ blend: 'add', flags: ['meander', 'own'], scale: 1, dx: 1, dy: 1, evolve: 0.05, aux: 0.26, gain: 0.7, c0: 0.8, cSpan: 0 }),
      band({ blend: 'add', axis: 'x', flags: ['square', 'swing'], tilt: 0.12, sway: 0.1, swayPeriod: 45, scale: 1.4, dx: 0.02, lo: 0.85, hi: 1, gain: 0.22, c0: 0.85, cSpan: 0 }),
    ],
  }),
  look('kintsugi', 'Kintsugi', 'Wood and metal', 'Dark lacquer mended with gold: the cracks catch the light in turn.', {
    fallback: 'ember', near: 'breathing-coals', pace: drift(30),
    palette: ['#05030a', '#1a0d1c', '#7a3a08', '#f0a024', '#ffdc92'],
    layers: [
      cloud({ scale: 1.6, evolve: 0.015, floor: 0.5, gain: 0.9, c0: 0.05, cSpan: 0.45 }),
      facet({ blend: 'add', flags: ['ridge'], scale: 3.2, aux: 0.3, gain: 1, floor: 0, c0: 0.45, cSpan: 0.45 }),
      cloud({ blend: 'mul', scale: 1.8, evolve: 0.05, lo: 0.3, hi: 0.68, gain: 0.82, c0: 0, cSpan: 0 }),
    ],
  }),
  look('mother-of-pearl', 'Mother of pearl', 'Wood and metal', 'Inlaid shell: rose, sea green and warm cream turning over as you look.', {
    fallback: 'stained', near: 'crystal', pace: colour(45),
    palette: ['#e8a08a', '#ffd9a8', '#8fd0b0', '#6fa8c8', '#c890c0', '#ffc8b0'],
    layers: [
      facet({ flags: ['wrap'], scale: 5.5, aux: 0.16, evolve: 0.045, vary: 0.65, gain: 0.8, c0: 0, cSpan: 0.7, cDrift: 0.3, cPeriod: 70, cAxis: 'angle', cAlong: 1 }),
      cloud({ blend: 'mul', scale: 3, evolve: 0.05, warp: 1, lo: 0.25, hi: 0.65, gain: 0.5, c0: 0, cSpan: 0 }),
    ],
  }),
  // ── Fire
  look('woodfire', 'Woodfire', 'Fire', 'A real fire: tongues climb from the bottom, thin out and let go.', {
    fallback: 'fire', near: 'campfire', pace: flicker(3),
    palette: ['#080000', '#4e0800', '#c03400', '#ff8412', '#ffc64e'],
    layers: [
      cloud({ flags: ['oct2'], scale: 3.4, stretch: 0.6, dy: -0.55, evolve: 0.22, warp: 0.5, lo: 0.24, hi: 0.72, mAxis: 'y', mLo: 0.0, mHi: 0.95, gain: 1.25, c0: 0, cSpan: 0.85, cAxis: 'y', cAlong: 0.15 }),
      cloud({ blend: 'add', scale: 2.2, dy: -0.3, evolve: 0.3, lo: 0.3, hi: 0.75, mAxis: 'y', mLo: 0.45, mHi: 1.0, floor: 0.2, gain: 0.6, c0: 0.5, cSpan: 0.3 }),
      motes({ blend: 'add', scale: 7, dy: -1, sway: 0.05, evolve: 0.07, aux: 0.055, vary: 0.35, gain: 0.7, c0: 0.55, cSpan: 0.3 }),
    ],
  }),
  look('ember-bed', 'Ember bed', 'Fire', 'Split coals: dark crust, and heat breathing in the cracks between.', {
    fallback: 'ember', near: 'hearth', pace: drift(20),
    palette: ['#080000', '#3a0500', '#a82000', '#ff6a08', '#ffb23a'],
    layers: [
      facet({ scale: 5, aux: 0.5, evolve: 0.05, vary: 0.8, gain: 0.4, c0: 0.1, cSpan: 0.35 }),
      facet({ blend: 'add', flags: ['ridge'], scale: 5, aux: 0.34, gain: 1, c0: 0.3, cSpan: 0.6, seed: 0 }),
      cloud({ blend: 'mul', flags: ['oct2'], scale: 2.2, dx: 0.04, evolve: 0.12, lo: 0.3, hi: 0.66, gain: 0.85, c0: 0, cSpan: 0 }),
    ],
  }),
  look('forge', 'Forge', 'Fire', 'A white-gold heart that swells and cools, with sparks thrown to the rim.', {
    fallback: 'ember', near: 'solar', pace: breath(7),
    palette: ['#0a0000', '#5a0800', '#d03800', '#ff9a1e', '#ffdf9c'],
    layers: [
      fill({ axis: 'radius', flags: ['invert'], scale: 1.05, sway: 0.12, swayPeriod: 5, floor: 0.02, gain: 1, breathDepth: 0.3, breathPeriod: 6, c0: -0.08, cSpan: 1 }),
      cloud({ blend: 'mul', flags: ['oct2'], scale: 5, evolve: 0.25, lo: 0.2, hi: 0.6, gain: 0.45, c0: 0, cSpan: 0 }),
      burst({ blend: 'add', scale: 3, evolve: 0.16, aux: 0.5, dx: 0.12, dy: 0.12, vary: 0.25, fold: 17, warp: 0.05, gain: 0.7, c0: 0.35, cSpan: 0.6 }),
    ],
  }),
  look('burning-edge', 'Burning edge', 'Fire', 'Paper burning: a thin bright line creeps through the dark and leaves a glow.', {
    fallback: 'ember', near: 'lava-flow', pace: drift(35),
    palette: ['#040000', '#2c0400', '#b02400', '#ff8a14', '#ffd880'],
    layers: [
      cloud({ scale: 1.7, evolve: 0.045, warp: 1.1, flags: ['oct2'], lo: 0.42, hi: 0.75, floor: 0.12, gain: 0.7, c0: 0.12, cSpan: 0.42, seed: 9001 }),
      cloud({ blend: 'add', scale: 1.7, evolve: 0.045, warp: 1.1, flags: ['oct2', 'ridge', 'square'], lo: 0.86, hi: 1, gain: 0.85, c0: 0.45, cSpan: 0.4, seed: 9001 }),
      twinkle({ blend: 'add', evolve: 2.4, aux: 0.05, gain: 0.5, vary: 0.5, c0: 0.4, cSpan: 0.5 }),
    ],
  }),
  look('sky-lanterns', 'Sky lanterns', 'Fire', 'Paper lanterns let go one by one, rising and swaying into the dusk.', {
    fallback: 'candle', near: 'paper-lantern', pace: drift(26),
    palette: ['#0a0410', '#2c0f22', '#b8480e', '#ff9226', '#ffc668'],
    layers: [
      fill({ axis: 'y', floor: 0.3, gain: 0.9, c0: 0, cSpan: 0.36 }),
      motes({ blend: 'add', scale: 9, dy: -1, sway: 0.06, evolve: 0.04, aux: 0.085, vary: 0.12, gain: 1, c0: 0.4, cSpan: 0.55 }),
      motes({ blend: 'add', scale: 8, dy: -1, sway: 0.04, evolve: 0.024, aux: 0.04, vary: 0.2, gain: 0.55, c0: 0.4, cSpan: 0.4 }),
    ],
  }),
  look('slow-fireworks', 'Slow fireworks', 'Fire', 'Great soft blooms opening in the dark, each in its own color, never loud.', {
    fallback: 'pulse-ring', near: 'nova', pace: beat(9, 'bloom'),
    palette: ['#ff9a2e', '#ff4a3a', '#e8408a', '#8a5aff', '#2ec8b0', '#ffd070'],
    layers: [
      burst({ blend: 'add', flags: ['own'], scale: 4, evolve: 0.09, aux: 0.42, dx: 0.7, dy: 0.45, cy: 0.42, vary: 0.1, fold: 14, warp: 0.1, gain: 1, c0: 0, cSpan: 1 }),
      burst({ blend: 'add', scale: 3, evolve: 0.08, aux: 0.16, dx: 0.85, dy: 0.6, cy: 0.42, vary: 0.4, fold: 9, warp: 0.06, gain: 0.6, c0: 1, cSpan: 0 }),
      twinkle({ blend: 'add', evolve: 3, aux: 0.03, vary: 0.5, gain: 0.35, c0: 1, cSpan: 0 }),
    ],
  }),
  look('willow-gold', 'Golden willow', 'Fire', 'Gold fireworks that hang, droop and trail down like willow branches.', {
    fallback: 'meteor', near: 'meteor-shower', pace: beat(12, 'fall'),
    palette: ['#0c0300', '#5a1c00', '#c86408', '#ffae36', '#ffdf9a'],
    layers: [
      burst({ blend: 'add', scale: 3, evolve: 0.085, aux: 0.38, dx: 0.6, dy: 0.2, cy: 0.3, vary: 0.05, fold: 18, warp: 0.42, gain: 1, c0: 0.1, cSpan: 0.9 }),
      motes({ blend: 'add', scale: 12, dy: 1, sway: 0.03, evolve: 0.07, aux: 0.035, stretch: 4, vary: 0.2, mAxis: 'y', mLo: 0.25, mHi: 0.6, gain: 0.55, c0: 0.25, cSpan: 0.5 }),
      fill({ blend: 'add', axis: 'y', gain: 0.1, c0: 0.2, cSpan: 0.2 }),
    ],
  }),
  // ── Sparkle
  look('warm-twinkles', 'Warm twinkles', 'Sparkle', 'Single lights that wake quickly and fade slowly through amber to red.', {
    fallback: 'twinkle', near: 'fairy-lights', pace: twinkles(4),
    palette: ['#1a0400', '#8a2400', '#ee7a12', '#ffb648', '#ffd68c'],
    layers: [
      cloud({ scale: 2, evolve: 0.03, floor: 0.4, gain: 0.22, c0: 0.1, cSpan: 0.3 }),
      twinkle({ blend: 'add', evolve: 4.2, aux: 0.42, vary: 0.6, gain: 1, c0: 0.1, cSpan: 0.9 }),
    ],
  }),
  look('champagne', 'Champagne', 'Sparkle', 'Fine bubbles of gold rising in waves through a pale glow.', {
    fallback: 'sparkle', near: 'glitter', pace: twinkles(3),
    palette: ['#2a1204', '#8a4a12', '#e0a040', '#ffcf7c', '#ffe2ae'],
    layers: [
      fill({ axis: 'y', floor: 0.4, gain: 0.32, c0: 0.15, cSpan: 0.3 }),
      twinkle({ blend: 'add', evolve: 3, aux: 0.62, vary: 0.5, gain: 1, c0: 0.25, cSpan: 0.75 }),
      band({ blend: 'mul', axis: 'y', scale: 1.6, dx: -0.075, warp: 0.35, evolve: 0.06, lo: 0.1, hi: 0.95, gain: 0.85, c0: 0, cSpan: 0 }),
    ],
  }),
  look('first-frost', 'First frost', 'Sparkle', 'Frost creeping in from the rim over a last warm glow, glinting as it grows.', {
    fallback: 'sparkle', near: 'ice', pace: drift(70),
    palette: ['#3a1606', '#8a4a20', '#6f8aa0', '#a8c8d8', '#e8eef0'],
    layers: [
      fill({ axis: 'radius', flags: ['invert'], scale: 1, floor: 0.12, gain: 0.7, breathDepth: 0.2, breathPeriod: 15, c0: 0, cSpan: 0.3 }),
      facet({ scale: 9, aux: 0.5, evolve: 0.03, vary: 0.7, mAxis: 'radius', mLo: 0.25, mHi: 0.85, gain: 0.85, breathDepth: 0.55, breathPeriod: 60, c0: 0.5, cSpan: 0.4 }),
      twinkle({ blend: 'add', evolve: 3, aux: 0.2, vary: 0.6, mAxis: 'radius', mLo: 0.3, mHi: 0.8, gain: 0.8, c0: 0.8, cSpan: 0.2 }),
    ],
  }),
  look('windows-at-dusk', 'Windows at dusk', 'Sparkle', 'A town at evening: lamps come on, stay a while and go out again.', {
    fallback: 'twinkle', near: 'constellation', pace: twinkles(22),
    palette: ['#0a0a1e', '#241a3a', '#8a3c12', '#ff9a30', '#ffcf80'],
    layers: [
      fill({ axis: 'y', flags: ['invert'], floor: 0.35, gain: 0.7, c0: 0, cSpan: 0.3 }),
      twinkle({ blend: 'max', flags: ['hold', 'own'], evolve: 24, aux: 0.24, vary: 0.55, gain: 0.95, c0: 0.5, cSpan: 0.5 }),
    ],
  }),
  look('milky-way', 'Milky way', 'Sparkle', 'A river of stars leaning across the night, turning once in ten minutes.', {
    fallback: 'sparkle', near: 'starfield', pace: twinkles(5),
    palette: ['#03030c', '#141032', '#5a3a6a', '#d8a888', '#fff0d6'],
    layers: [
      fill({ floor: 1, gain: 0.7, c0: 0.06, cSpan: 0 }),
      cloud({ blend: 'add', flags: ['oct2'], turn: 0.0017, tilt: 0.1, scale: 3.4, evolve: 0.02, lo: 0.2, hi: 0.75, gain: 0.6, c0: 0.2, cSpan: 0.45 }),
      twinkle({ blend: 'add', evolve: 5, aux: 0.45, vary: 0.75, gain: 1, c0: 0.5, cSpan: 0.5 }),
      band({ blend: 'mul', axis: 'y', turn: 0.0017, tilt: 0.1, scale: 1, sway: 0, cx: 0.5, dx: 0, warp: 0.12, evolve: 0.01, lo: 0, hi: 0.9, floor: 0.05, gain: 0.92, c0: 0, cSpan: 0 }),
    ],
  }),
  // ── Geometry
  look('honeycomb', 'Honeycomb', 'Geometry', 'Cells of honey that fill, glow and empty, each in its own time.', {
    fallback: 'warm-fade', near: 'moroccan-lantern', pace: drift(24),
    palette: ['#180600', '#6a2a02', '#d8780a', '#ffae26', '#ffd676'],
    layers: [
      hex({ scale: 5, aux: 0.18, evolve: 0.045, vary: 0.8, gain: 1, floor: 0.02, c0: 0.12, cSpan: 0.8 }),
      cloud({ blend: 'mul', scale: 1.6, evolve: 0.05, lo: 0.2, hi: 0.6, gain: 0.55, c0: 0, cSpan: 0 }),
    ],
  }),
  look('rose-window', 'Rose window', 'Geometry', 'Cathedral glass in twelve parts, the sun moving round behind it.', {
    fallback: 'stained', near: 'kaleido', pace: colour(40),
    palette: ['#b00c1e', '#ff7a10', '#ffc23c', '#0f8a5a', '#1c3ec0', '#7a1a9a'],
    layers: [
      facet({ flags: ['wrap'], fold: 12, scale: 5.2, aux: 0.2, evolve: 0.03, vary: 0.5, gain: 1, c0: 0, cSpan: 1.7, cAxis: 'radius', cAlong: 0.3 }),
      band({ blend: 'mul', axis: 'angle', scale: 1, dx: 0.022, floor: 0, lo: 0, hi: 0.8, gain: 0.72, c0: 0, cSpan: 0 }),
      fill({ blend: 'add', axis: 'radius', flags: ['invert', 'square'], scale: 4, gain: 0.8, breathDepth: 0.4, breathPeriod: 10, c0: 0.42, cSpan: 0 }),
    ],
  }),
  look('sunburst', 'Sunburst', 'Geometry', 'Gold rays standing round a bright center, reaching out and drawing back.', {
    fallback: 'pulse-ring', near: 'solar', pace: drift(22),
    palette: ['#160400', '#6a1c00', '#dc6408', '#ff9c26', '#ffd68c'],
    layers: [
      band({ axis: 'angle', turn: 0.004, scale: 16, vary: 0.45, lo: 0.25, hi: 0.95, mAxis: 'radius', mLo: 1.15, mHi: 0.2, gain: 1, floor: 0.08, c0: 0.1, cSpan: 0.7 }),
      band({ blend: 'mul', axis: 'radius', scale: 1.1, dx: 0.045, warp: 0.25, evolve: 0.05, floor: 0.2, gain: 0.7, c0: 0, cSpan: 0 }),
      fill({ blend: 'add', axis: 'radius', flags: ['invert', 'square'], scale: 2.2, gain: 0.95, breathDepth: 0.35, breathPeriod: 8, c0: 0.35, cSpan: 0.6 }),
    ],
  }),
  look('sundial', 'Sundial', 'Geometry', 'A warm face, and one long shadow that takes three minutes to go round.', {
    fallback: 'warm-fade', near: 'oil-lamp', pace: colour(180), quiet: true,
    palette: ['#1c0a08', '#6a2a10', '#d88430', '#ffc06a'],
    layers: [
      fill({ axis: 'radius', flags: ['invert'], scale: 0.75, floor: 0.45, gain: 0.9, c0: 0.3, cSpan: 0.6 }),
      band({ blend: 'mul', axis: 'angle', scale: 1, dx: 0.00556, lo: 0.8, hi: 0.985, mAxis: 'radius', mLo: 0.04, mHi: 0.18, gain: 0.94, c0: 0, cSpan: 0 }),
      cloud({ blend: 'mul', scale: 2.4, evolve: 0.02, lo: 0.2, hi: 0.6, gain: 0.25, c0: 0, cSpan: 0 }),
    ],
  }),
  look('nautilus', 'Nautilus', 'Geometry', 'Spiral arms winding slowly inward, coral at the lip and pearl at the heart.', {
    fallback: 'aurora', near: 'galaxy', pace: drift(40),
    palette: ['#0e0608', '#5a1a1c', '#d8603a', '#ffb488', '#ffe6c4'],
    layers: [
      band({ axis: 'angle', scale: 3, aux: 2.6, dx: -0.025, lo: 0.1, hi: 1, floor: 0.04, gain: 0.95, c0: 0.05, cSpan: 0.6, cAxis: 'radius', cAlong: 0 }),
      band({ blend: 'mul', axis: 'radius', scale: 7, dx: -0.03, floor: 0.35, gain: 0.45, c0: 0, cSpan: 0 }),
      fill({ blend: 'add', axis: 'radius', flags: ['invert', 'square'], scale: 2.4, gain: 0.7, breathDepth: 0.3, breathPeriod: 12, c0: 0.8, cSpan: 0.2 }),
    ],
  }),
  look('carousel', 'Carousel', 'Geometry', 'Rings of warm bulbs strolling round, each ring the other way.', {
    fallback: 'chase', near: 'edison-bulbs', pace: { kind: 'travel', stepMs: 260, noun: 'light' },
    palette: ['#1a0400', '#7a1c04', '#f07818', '#ffb040', '#ffd890'],
    layers: [
      band({ axis: 'angle', scale: 12, dx: 0.32, lo: 0.4, hi: 1, mAxis: 'radius', mLo: 0.62, mHi: 0.68, gain: 1, floor: 0.04, c0: 0.08, cSpan: 0.85 }),
      band({ blend: 'add', axis: 'angle', scale: 8, dx: -0.24, lo: 0.4, hi: 1, mAxis: 'radius', mLo: 0.66, mHi: 0.6, gain: 1, floor: 0.04, c0: 0.0, cSpan: 0.62 }),
      band({ blend: 'mul', axis: 'radius', scale: 3, floor: 0.35, gain: 0.35, c0: 0, cSpan: 0 }),
      cloud({ blend: 'mul', scale: 1.5, evolve: 0.06, lo: 0.2, hi: 0.6, gain: 0.45, c0: 0, cSpan: 0 }),
    ],
  }),
  look('marigold', 'Marigold', 'Geometry', 'Rows of orange petals opening from the center, one behind the other.', {
    fallback: 'bloom', near: 'lotus', pace: drift(28),
    palette: ['#1c0200', '#8a1600', '#ee5402', '#ff9c14', '#ffd04a'],
    layers: [
      band({ axis: 'radius', scale: 3.4, dx: 0.036, floor: 0.02, lo: 0.05, hi: 0.95, gain: 1, vary: 0.2, c0: 0.1, cSpan: 0.6, cAxis: 'radius', cAlong: 0.22 }),
      band({ blend: 'mul', axis: 'angle', scale: 12, aux: 0, dx: 0.02, floor: 0.12, gain: 0.8, lo: 0.05, hi: 0.8, c0: 0, cSpan: 0 }),
      fill({ blend: 'add', axis: 'radius', flags: ['invert', 'square'], scale: 3.2, gain: 0.7, breathDepth: 0.25, breathPeriod: 14, c0: 0.75, cSpan: 0.2 }),
    ],
  }),
  look('peacock', 'Peacock', 'Geometry', 'Fanned feathers of teal and bronze, their eyes opening and closing.', {
    fallback: 'aurora', near: 'aurora-borealis', pace: drift(36),
    palette: ['#021010', '#04403c', '#0c8a72', '#c87a1c', '#ffcf6a'],
    layers: [
      band({ axis: 'radius', cy: 0.5, scale: 2.6, dx: 0.028, fold: 10, floor: 0.12, gain: 0.8, c0: 0.05, cSpan: 0.5 }),
      band({ blend: 'mul', axis: 'angle', scale: 10, floor: 0.25, gain: 0.7, sway: 0.02, swayPeriod: 30, c0: 0, cSpan: 0 }),
      facet({ blend: 'add', fold: 10, scale: 4.6, aux: 0.7, evolve: 0.05, vary: 0.9, lo: 0.45, hi: 0.9, gain: 0.9, c0: 0.75, cSpan: 0.25 }),
    ],
  }),
  look('temple-lattice', 'Temple lattice', 'Geometry', 'A pierced screen, with sun moving behind it and shade in front.', {
    fallback: 'warm-fade', near: 'votive-wall', pace: drift(32),
    palette: ['#0c0608', '#3a1420', '#b04a1a', '#ffa63a', '#ffe0a0'],
    layers: [
      hex({ flags: ['ridge'], scale: 8, aux: 0.2, evolve: 0.02, vary: 0.2, gain: 0.45, c0: 0.1, cSpan: 0.3 }),
      hex({ blend: 'add', scale: 8, aux: 0.42, evolve: 0.02, vary: 0.35, gain: 1, c0: 0.5, cSpan: 0.4 }),
      motes({ blend: 'mul', flags: ['meander', 'invert', 'own'], scale: 2, dx: 0.8, dy: 0.8, evolve: 0.05, aux: 0.62, vary: 0.2, gain: 0.8, c0: 0, cSpan: 0 }),
    ],
  }),
  // ── Water
  look('pool-light', 'Light on water', 'Water', 'The bright net that sun draws on the floor of a pool.', {
    fallback: 'ocean', near: 'fluid', pace: drift(9),
    palette: ['#00161c', '#004a56', '#0c98a0', '#7fe0c8', '#fff0c0'],
    layers: [
      cloud({ scale: 1.5, evolve: 0.05, floor: 0.55, gain: 0.8, c0: 0.05, cSpan: 0.45 }),
      cloud({ blend: 'add', flags: ['ridge', 'square'], scale: 3.6, dx: 0.05, evolve: 0.16, warp: 0.9, lo: 0.74, hi: 1, gain: 0.62, c0: 0.45, cSpan: 0.42 }),
      cloud({ blend: 'add', flags: ['ridge', 'square'], scale: 2.7, dx: -0.04, dy: 0.03, evolve: 0.13, warp: 0.9, lo: 0.76, hi: 1, gain: 0.4, c0: 0.4, cSpan: 0.4 }),
    ],
  }),
  look('singing-bowl', 'Singing bowl', 'Water', 'Struck once, a ring of gold spreads and fades. Then quiet. Then again.', {
    fallback: 'ripple', near: 'nova', pace: beat(11, 'strike'),
    palette: ['#0e0602', '#4a1e06', '#b86a18', '#f8b448', '#ffe4a8'],
    layers: [
      fill({ axis: 'radius', flags: ['invert'], scale: 0.8, floor: 0.3, gain: 0.3, breathDepth: 0.3, breathPeriod: 14, c0: 0.1, cSpan: 0.3 }),
      burst({ blend: 'add', scale: 2, evolve: 0.075, aux: 0.75, dx: 0, dy: 0, gain: 1, c0: 0.2, cSpan: 0.8 }),
      band({ blend: 'mul', axis: 'radius', scale: 6, dx: 0.12, floor: 0.4, gain: 0.35, c0: 0, cSpan: 0 }),
    ],
  }),
  look('moon-path', 'Moon path', 'Water', 'Moonlight broken on dark water, a trembling road of silver-gold.', {
    fallback: 'ocean', near: 'tide', pace: drift(12),
    palette: ['#03060e', '#0c1a30', '#3c5068', '#d8b888', '#fff0d0'],
    layers: [
      cloud({ scale: 2, stretch: 5, dy: 0.08, evolve: 0.05, floor: 0.4, gain: 0.8, c0: 0, cSpan: 0.4 }),
      cloud({ blend: 'add', flags: ['oct2', 'square'], scale: 3.2, stretch: 5, dy: 0.18, evolve: 0.2, lo: 0.3, hi: 0.68, gain: 1, c0: 0.45, cSpan: 0.55 }),
      band({ blend: 'mul', axis: 'x', scale: 1, warp: 0.08, evolve: 0.08, lo: 0.04, hi: 0.5, floor: 0, gain: 0.93, c0: 0, cSpan: 0 }),
    ],
  }),
  look('koi-pond', 'Koi pond', 'Water', 'Orange and cream shapes gliding under deep green water.', {
    fallback: 'ocean', near: 'jellyfish', pace: drift(24),
    palette: ['#02120c', '#06382a', '#e03a08', '#ff8a2a', '#ffe0b8'],
    layers: [
      cloud({ scale: 2, evolve: 0.05, warp: 0.6, floor: 0.4, gain: 0.8, c0: 0, cSpan: 0.27 }),
      motes({ flags: ['meander', 'own'], scale: 6, dx: 1, dy: 1, evolve: 0.055, aux: 0.135, vary: 0.3, lo: 0, hi: 0.75, gain: 1, c0: 0.48, cSpan: 0.52 }),
      cloud({ blend: 'add', flags: ['ridge', 'square'], scale: 3, evolve: 0.12, warp: 0.8, lo: 0.8, hi: 1, gain: 0.16, c0: 1, cSpan: 0 }),
    ],
  }),
  look('shibori', 'Shibori', 'Water', 'Indigo dyed cloth: pale rings bleeding outward into deep blue.', {
    fallback: 'ripple', near: 'interference', pace: drift(40),
    palette: ['#040a26', '#0c2468', '#2a5aa8', '#9ab8d0', '#f0e8d8'],
    layers: [
      cloud({ scale: 2, evolve: 0.02, warp: 0.8, floor: 0.4, gain: 0.85, c0: 0, cSpan: 0.4 }),
      band({ blend: 'add', axis: 'radius', cx: 0.28, cy: 0.34, scale: 3.2, dx: 0.03, warp: 0.35, evolve: 0.02, lo: 0.5, hi: 1, mAxis: 'radius', mLo: 0.85, mHi: 0.1, gain: 0.7, c0: 0.45, cSpan: 0.5 }),
      band({ blend: 'max', axis: 'radius', cx: 0.7, cy: 0.66, scale: 3.2, dx: 0.024, warp: 0.35, evolve: 0.02, lo: 0.5, hi: 1, mAxis: 'radius', mLo: 0.9, mHi: 0.1, gain: 0.85, c0: 0.45, cSpan: 0.5 }),
    ],
  }),
  look('jade', 'Jade', 'Water', 'Light held inside green stone, with veins of gold drifting through.', {
    fallback: 'calm', near: 'zen', pace: drift(45),
    palette: ['#03140a', '#0c4a28', '#2f9a58', '#a8d08a', '#ffd87a'],
    layers: [
      cloud({ flags: ['oct2'], scale: 1.6, evolve: 0.022, warp: 0.9, lo: 0.15, hi: 0.85, floor: 0.3, gain: 0.85, c0: 0.05, cSpan: 0.6 }),
      cloud({ blend: 'add', flags: ['ridge', 'square'], scale: 2, dx: 0.012, evolve: 0.02, warp: 1.3, lo: 0.86, hi: 1, gain: 0.6, c0: 1, cSpan: 0 }),
    ],
  }),
  look('tea-steeping', 'Tea steeping', 'Water', 'Amber unfurling from the center into clear water, swirl by swirl.', {
    fallback: 'warm-fade', near: 'watercolor-wash', pace: drift(38),
    palette: ['#3a2408', '#a8641a', '#e88a1c', '#c8420c', '#7a1604'],
    layers: [
      fill({ axis: 'radius', floor: 0.8, scale: 0.9, gain: 0.55, c0: 0.1, cSpan: 0.15 }),
      cloud({ flags: ['oct2'], turn: 0.006, scale: 2.4, evolve: 0.03, warp: 1.6, lo: 0.3, hi: 0.6, mAxis: 'radius', mLo: 1.3, mHi: 0.4, gain: 1, breathDepth: 0.35, breathPeriod: 75, c0: 0.35, cSpan: 0.8 }),
      cloud({ blend: 'mul', scale: 4, dy: -0.05, evolve: 0.05, warp: 0.8, lo: 0.25, hi: 0.65, gain: 0.7, c0: 0, cSpan: 0 }),
    ],
  }),
  // ── Air and sky
  look('canopy', 'Under the trees', 'Air and sky', 'Sun through leaves: patches of gold and green that shiver when wind comes.', {
    fallback: 'aurora', near: 'golden-hour', pace: drift(14),
    palette: ['#041004', '#1c4208', '#5a8412', '#f0a41e', '#ffd070'],
    layers: [
      cloud({ scale: 2, evolve: 0.04, floor: 0.5, gain: 0.75, c0: 0, cSpan: 0.45 }),
      cloud({ flags: ['oct2'], scale: 6, evolve: 0.13, dx: 0.05, sway: 0.03, swayPeriod: 3, lo: 0.5, hi: 0.72, gain: 0.95, c0: 0.62, cSpan: 0.36 }),
      cloud({ blend: 'mul', scale: 1.2, dx: 0.1, evolve: 0.06, lo: 0.25, hi: 0.6, gain: 0.55, c0: 0, cSpan: 0 }),
    ],
  }),
  look('cherry-blossom', 'Cherry blossom', 'Air and sky', 'Petals let go and turn on the way down through a rose dusk.', {
    fallback: 'bloom', near: 'autumn-leaves', pace: drift(22),
    palette: ['#12040c', '#401024', '#c04058', '#ff9088', '#ffd0b4'],
    layers: [
      cloud({ scale: 1.6, evolve: 0.025, floor: 0.45, gain: 0.7, c0: 0, cSpan: 0.42 }),
      motes({ blend: 'add', flags: ['own'], scale: 12, dx: 0.35, dy: 1, sway: 0.1, evolve: 0.05, aux: 0.055, vary: 0.08, gain: 0.95, c0: 0.6, cSpan: 0.4 }),
      motes({ blend: 'add', flags: ['own'], scale: 9, dx: 0.25, dy: 1, sway: 0.07, evolve: 0.034, aux: 0.035, vary: 0.1, gain: 0.55, c0: 0.55, cSpan: 0.4 }),
    ],
  }),
  look('distant-storm', 'Distant storm', 'Air and sky', 'Plum clouds, and now and then warm lightning glowing deep inside them.', {
    fallback: 'aurora', near: 'smoke', pace: drift(30),
    palette: ['#07040e', '#1e1030', '#4a2850', '#d88a50', '#ffe0a8'],
    layers: [
      cloud({ flags: ['oct2'], scale: 2.4, dx: 0.035, evolve: 0.03, warp: 0.7, floor: 0.25, lo: 0.2, hi: 0.75, gain: 0.95, c0: 0, cSpan: 0.5 }),
      cloud({ blend: 'add', flags: ['oct2', 'rare'], scale: 2.2, evolve: 0.05, lo: 0.52, hi: 0.72, breathDepth: 1, breathPeriod: 2.6, gain: 0.75, c0: 0.6, cSpan: 0.35 }),
      cloud({ blend: 'add', flags: ['oct2', 'rare'], scale: 1.7, evolve: 0.04, lo: 0.54, hi: 0.72, breathDepth: 1, breathPeriod: 3.7, gain: 0.55, c0: 0.55, cSpan: 0.35 }),
    ],
  }),
  look('eclipse', 'Eclipse', 'Air and sky', 'A dark disc with its corona flaring softly round the edge.', {
    fallback: 'pulse-ring', near: 'solar', pace: drift(18),
    palette: ['#050206', '#3a0e10', '#c04a10', '#ffb24a', '#fff0cc'],
    layers: [
      cloud({ fold: 0, scale: 0.9, evolve: 0.14, warp: 0.7, lo: 0.2, hi: 0.7, floor: 0.35, mAxis: 'radius', mLo: 1.15, mHi: 0.42, gain: 1.05, c0: 0.35, cSpan: 0.55 }),
      band({ blend: 'mul', axis: 'angle', scale: 7, warp: 1.6, evolve: 0.05, floor: 0.35, mAxis: 'radius', mLo: 0.45, mHi: 0.8, gain: 0.85, c0: 0, cSpan: 0 }),
      fill({ blend: 'mul', axis: 'radius', flags: ['invert'], scale: 1, lo: 0.38, hi: 0.48, gain: 0.985, c0: 0, cSpan: 0 }),
    ],
  }),
  look('moonrise', 'Moonrise', 'Air and sky', 'A warm full moon wanders slowly over the piece and lights the haze around it.', {
    fallback: 'calm', near: 'afterglow', pace: colour(240),
    palette: ['#05050f', '#1a1430', '#5c3a4a', '#f0b070', '#fff0cf'],
    layers: [
      cloud({ scale: 2, stretch: 2.5, dx: 0.012, evolve: 0.015, floor: 0.45, gain: 0.8, c0: 0, cSpan: 0.34 }),
      motes({ blend: 'add', flags: ['meander', 'own'], scale: 1, dx: 0.6, dy: 0.5, evolve: 0.014, aux: 0.45, gain: 0.42, c0: 0.55, cSpan: 0, seed: 777 }),
      motes({ flags: ['meander', 'own'], scale: 1, dx: 0.6, dy: 0.5, evolve: 0.014, aux: 0.17, lo: 0.1, hi: 0.4, gain: 1, c0: 0.92, cSpan: 0, seed: 777 }),
    ],
  }),
  look('incense', 'Incense', 'Air and sky', 'One thin thread of smoke climbing, wavering, coming apart near the top.', {
    fallback: 'drift', near: 'smoke-haze', pace: drift(16),
    palette: ['#0a0504', '#30160c', '#8a5030', '#e0a878', '#ffe0bc'],
    layers: [
      cloud({ scale: 1.6, dy: -0.06, evolve: 0.03, floor: 0.3, gain: 0.5, c0: 0, cSpan: 0.4 }),
      band({ blend: 'add', axis: 'x', flags: ['invert'], scale: 1, sway: 0.09, swayPeriod: 17, warp: 0.17, evolve: 0.16, lo: 0, hi: 0.1, mAxis: 'y', mLo: 0.0, mHi: 0.45, gain: 0.9, c0: 0.5, cSpan: 0.4 }),
      cloud({ blend: 'add', flags: ['ridge', 'square'], scale: 2.6, stretch: 0.6, dy: -0.14, evolve: 0.09, warp: 1, lo: 0.8, hi: 1, mAxis: 'y', mLo: 0.6, mHi: 0.1, gain: 0.4, c0: 0.4, cSpan: 0.4 }),
      fill({ blend: 'add', axis: 'y', flags: ['square'], lo: 0.8, hi: 1, gain: 0.5, breathDepth: 0.4, breathPeriod: 3, c0: 0.5, cSpan: 0 }),
    ],
  }),
  look('lamplight-snow', 'Snow by lamplight', 'Air and sky', 'Snow falling through the glow of a street lamp, gone where the dark begins.', {
    fallback: 'sparkle', near: 'snow-globe', pace: drift(17),
    palette: ['#06060e', '#2a1810', '#a8622a', '#ffca8a', '#fff0dc'],
    layers: [
      fill({ axis: 'radius', cy: 0.3, flags: ['invert'], scale: 0.85, floor: 0.1, gain: 0.75, breathDepth: 0.2, breathPeriod: 9, c0: 0.02, cSpan: 0.6 }),
      motes({ blend: 'add', scale: 12, dx: 0.12, dy: 1, sway: 0.05, evolve: 0.065, aux: 0.07, vary: 0.05, cy: 0.3, mAxis: 'radius', mLo: 1.3, mHi: 0.4, gain: 0.95, c0: 0.6, cSpan: 0.4 }),
      motes({ blend: 'add', scale: 12, dx: 0.08, dy: 1, sway: 0.04, evolve: 0.045, aux: 0.05, vary: 0.05, cy: 0.3, mAxis: 'radius', mLo: 1.2, mHi: 0.3, gain: 0.7, c0: 0.55, cSpan: 0.35 }),
    ],
  }),
  look('inhale', 'Inhale', 'Air and sky', 'Light fills the piece from the center to the rim, rests, and goes back.', {
    fallback: 'breathe', near: 'zen', pace: breath(12),
    palette: ['#140604', '#5a200e', '#c86a34', '#ffb884', '#ffe0bc'],
    layers: [
      band({ axis: 'radius', scale: 0.42, dx: 0.083, floor: 0.06, gain: 0.95, c0: 0.05, cSpan: 0.85 }),
      cloud({ blend: 'mul', scale: 2.4, evolve: 0.03, lo: 0.2, hi: 0.6, gain: 0.25, c0: 0, cSpan: 0 }),
    ],
  }),
  look('silk', 'Silk', 'Air and sky', 'Two folds of rose and champagne cloth sliding over one another.', {
    fallback: 'plasma', near: 'ribbons', pace: drift(28),
    palette: ['#1e0814', '#7a2440', '#dc6a6a', '#ffb898', '#ffe2b8'],
    layers: [
      band({ axis: 'x', flags: ['swing'], tilt: 0.1, sway: 0.06, swayPeriod: 40, scale: 2.4, dx: 0.035, warp: 0.8, evolve: 0.03, floor: 0.15, gain: 0.9, c0: 0.02, cSpan: 0.5 }),
      band({ blend: 'add', axis: 'x', flags: ['swing', 'square'], tilt: -0.14, sway: 0.06, swayPeriod: 50, scale: 3.6, dx: -0.03, warp: 0.7, evolve: 0.025, lo: 0.4, hi: 1, gain: 0.45, c0: 0.55, cSpan: 0.4 }),
    ],
  }),
]);

export const SIGNATURE_PATTERN_BY_ID = new Map(SIGNATURE_PATTERNS.map(entry => [entry.id, entry]));
export const isSignaturePatternId = id => SIGNATURE_PATTERN_BY_ID.has(id);

const codeCache = new Map();
/** The Studio source for a signature pattern (card id, e.g. 'heartwood'), or ''. */
export function signaturePatternCode(id, stops = null) {
  const entry = SIGNATURE_PATTERN_BY_ID.get(id);
  if (!entry) return '';
  const key = stops ? `${id}|${stops.join()}` : id;
  if (!codeCache.has(key)) codeCache.set(key, signatureCode(entry, stops || entry.palette));
  return codeCache.get(key);
}
