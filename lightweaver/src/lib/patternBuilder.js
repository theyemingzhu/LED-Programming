// Pattern Builder: the friendly face of a built pattern (lib/builtPattern.js).
//
// A built recipe has numbers the card understands (source node, frequency,
// scale, density, speed, blend, opacity, threshold, transforms, mask). The
// owner sees five kinds of layer and a few plain controls instead:
//
//   Glow     a slow gradient drift   (source 'palette')       Size = colour bands
//   Wave     soft pulses that travel  (source 'wave')          Size = waves, Softness
//   Cloud    drifting noise           (source 'fastled-noise') Size = cloud size
//   Sparkle  scattered glints         (source 'hash-sparkle')  Size = how many
//   Solid    one colour               (source 'solid')         Colour = a stop
//
// Every layer also has Speed, Travels (left, right, both ways from the middle,
// still), Amount (opacity) and Where (a stretch of the line, soft edged). Layers
// above the first mix in with a blend named for what it does.
//
// Everything here is pure: controls in, recipe out, and reading a recipe back
// gives the same controls (the tests hold the round trip). Nothing here touches
// a project; lib/groupings.js setSwatchRecipe stores the result.

import { BUILT_LIMITS, normalizeBuiltPattern } from './builtPattern.js';
import { exploreWall } from './exploreGenerator.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const round3 = v => Math.round(v * 1000) / 1000;

// ---- kinds of layer

export const LAYER_KINDS = Object.freeze([
  { id: 'glow', label: 'Glow', node: 'palette', hint: 'gradient drift' },
  { id: 'wave', label: 'Wave', node: 'wave', hint: 'soft pulses' },
  { id: 'cloud', label: 'Cloud', node: 'fastled-noise', hint: 'drifting haze' },
  { id: 'sparkle', label: 'Sparkle', node: 'hash-sparkle', hint: 'scattered glints' },
  { id: 'solid', label: 'Solid', node: 'solid', hint: 'one colour' },
]);
const KIND_BY_NODE = new Map(LAYER_KINDS.map(kind => [kind.node, kind]));
const KIND_BY_ID = new Map(LAYER_KINDS.map(kind => [kind.id, kind]));
export const kindOf = layer => KIND_BY_NODE.get(layer?.source?.node) || LAYER_KINDS[0];

// Blends, named for what they do. The first layer is always the base.
export const BLENDS = Object.freeze([
  { id: 'max', label: 'Glow over', title: 'Shows where it is brighter than what is under it' },
  { id: 'add', label: 'Add light', title: 'Adds its light to what is under it' },
  { id: 'multiply', label: 'Shape', title: 'Darkens what is under it where it is dark' },
  { id: 'crossfade', label: 'Cover', title: 'Covers what is under it' },
]);

// ---- size: one 0 to 100 slider per kind, mapped onto the recipe's own number

const SIZE = {
  // colour bands along the line, 0.25 to 4
  glow: { get: l => 100 * Math.log(clamp(l.source.frequency, 0.25, 4) / 0.25) / Math.log(16), set: (l, s) => ({ frequency: round3(0.25 * 16 ** (s / 100)) }) },
  // whole waves, 1 to 12
  wave: { get: l => ((clamp(l.source.frequency, 1, 12) - 1) / 11) * 100, set: (l, s) => ({ frequency: Math.round(1 + (s / 100) * 11) }) },
  // bigger slider = bigger clouds = smaller noise scale, 6 down to 0.3
  cloud: { get: l => 100 * Math.log(6 / clamp(l.source.scale, 0.3, 6)) / Math.log(20), set: (l, s) => ({ scale: round3(6 / 20 ** (s / 100)) }) },
  // share of lights lit, 0.5% to 30%
  sparkle: { get: l => 100 * Math.sqrt(clamp((l.source.density - 0.005) / 0.295, 0, 1)), set: (l, s) => ({ density: round3(0.005 + (s / 100) ** 2 * 0.295) }) },
  solid: { get: () => 0, set: () => ({}) },
};

export function sizeWords(kind, layer) {
  const s = layer.source;
  if (kind === 'glow') return `${s.frequency < 1 ? s.frequency.toFixed(2) : s.frequency.toFixed(1)} bands`;
  if (kind === 'wave') return `${Math.round(s.frequency)} wave${Math.round(s.frequency) === 1 ? '' : 's'}`;
  if (kind === 'cloud') return s.scale > 2.5 ? 'small' : s.scale > 0.9 ? 'medium' : 'large';
  if (kind === 'sparkle') return `${Math.round(s.density * 100)}% lit`;
  return '';
}
export const SIZE_LABEL = { glow: 'Bands', wave: 'Waves', cloud: 'Cloud size', sparkle: 'How many', solid: '' };

// ---- speed: 0 to 100 slider; |speed| 0.004 to 0.5, squared so the slow end has room

const SPEED_MIN = 0.004;
const SPEED_MAX = 0.5;
export const speedFromSlider = v => round3(SPEED_MIN + (clamp(v, 0, 100) / 100) ** 2 * (SPEED_MAX - SPEED_MIN));
export const sliderFromSpeed = speed => 100 * Math.sqrt(clamp((Math.abs(speed) - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1));
export function speedWords(speed) {
  const a = Math.abs(speed);
  if (a === 0) return 'still';
  if (a < 0.02) return 'very slow';
  if (a < 0.07) return 'slow';
  if (a < 0.18) return 'easy';
  if (a < 0.32) return 'lively';
  return 'quick';
}
const DEFAULT_SPEED = 0.05;

// ---- reading and writing one layer

const hasMirror = layer => (layer.transforms || []).some(t => t.node === 'mirror');
export function travelsOf(layer) {
  if (layer.source.node === 'solid') return 'still';
  if (layer.source.speed === 0) return 'still';
  if (hasMirror(layer)) return 'both';
  return layer.source.speed < 0 ? 'left' : 'right';
}

/** Where: { start, end } 0 to 1, or null for the whole line. */
export function whereOf(layer) {
  const mask = layer.mask;
  if (!mask || mask.node !== 'linear-mask') return null;
  return { start: mask.start, end: mask.end };
}

/** The controls the window shows for one layer. */
export function layerControls(layer) {
  const kind = kindOf(layer).id;
  const softness = kind === 'wave' ? Math.round(100 - ((layer.threshold ?? 0) / 0.85) * 100) : 100;
  return {
    kind,
    size: Math.round(SIZE[kind].get(layer)),
    speed: Math.round(sliderFromSpeed(layer.source.speed)),
    travels: travelsOf(layer),
    amount: Math.round(layer.opacity * 100),
    softness: clamp(softness, 0, 100),
    where: whereOf(layer),
    colorIndex: layer.source.colorIndex,
    blend: layer.blend,
  };
}

/** One layer with `change` (any of the control keys) applied. */
export function withLayerControls(layer, change) {
  const kind = kindOf(layer).id;
  const source = { ...layer.source };
  const next = { ...layer, source, transforms: [...(layer.transforms || [])], modulators: [...(layer.modulators || [])] };
  if ('size' in change) Object.assign(source, SIZE[kind].set(layer, clamp(change.size, 0, 100)));
  if ('speed' in change || 'travels' in change) {
    const travels = change.travels ?? travelsOf(layer);
    const magnitude = 'speed' in change ? speedFromSlider(change.speed) : (Math.abs(source.speed) || DEFAULT_SPEED);
    next.transforms = next.transforms.filter(t => t.node !== 'mirror');
    if (travels === 'still') source.speed = 0;
    else {
      source.speed = travels === 'left' ? -magnitude : magnitude;
      // Both ways: fold the line at its middle, so the pattern moves out from it.
      if (travels === 'both') next.transforms = [...next.transforms, { node: 'mirror' }].slice(-BUILT_LIMITS.transforms);
    }
  }
  if ('amount' in change) next.opacity = round3(clamp(change.amount, 0, 100) / 100);
  if ('softness' in change && kind === 'wave') {
    const threshold = round3(((100 - clamp(change.softness, 0, 100)) / 100) * 0.85);
    if (threshold > 0) next.threshold = threshold; else delete next.threshold;
  }
  if ('where' in change) {
    const where = change.where;
    if (!where || (where.start <= 0.001 && where.end >= 0.999)) delete next.mask;
    else {
      const start = round3(clamp(Math.min(where.start, where.end - 0.05), 0, 0.95));
      const end = round3(clamp(Math.max(where.end, start + 0.05), 0.05, 1));
      next.mask = { node: 'linear-mask', start, end, softness: round3(Math.min(0.12, (end - start) / 3)) };
    }
  }
  if ('colorIndex' in change) source.colorIndex = Math.max(0, Math.round(change.colorIndex));
  if ('blend' in change) next.blend = change.blend;
  return next;
}

// ---- new layers and whole recipes

const SOURCE_DEFAULTS = { colorIndex: 0, frequency: 1, speed: DEFAULT_SPEED, phase: 0, scale: 1, density: 0.08, brightness: 1 };
const KIND_DEFAULTS = {
  glow: { source: { frequency: 1.2, speed: 0.03 }, blend: 'max', opacity: 0.8 },
  wave: { source: { frequency: 4, speed: 0.06 }, blend: 'max', opacity: 0.7, threshold: 0.25 },
  cloud: { source: { scale: 1.4, speed: 0.05 }, blend: 'max', opacity: 0.6 },
  sparkle: { source: { density: 0.04, speed: 0.08 }, blend: 'add', opacity: 0.9 },
  solid: { source: { speed: 0 }, blend: 'crossfade', opacity: 1 },
};

/** A fresh layer of a kind, with sensible settings. */
export function newLayer(kindId, paletteCount = 2) {
  const kind = KIND_BY_ID.get(kindId) || LAYER_KINDS[0];
  const preset = KIND_DEFAULTS[kind.id];
  const layer = {
    source: { ...SOURCE_DEFAULTS, ...preset.source, node: kind.node },
    blend: preset.blend, opacity: preset.opacity, transforms: [], modulators: [],
  };
  if (kind.id === 'sparkle' || kind.id === 'solid') layer.source.colorIndex = Math.max(0, paletteCount - 1);
  if (preset.threshold) layer.threshold = preset.threshold;
  return layer;
}

/** The same layer turned into another kind, keeping speed, travel, amount, blend and where. */
export function changeKind(layer, kindId) {
  const fresh = newLayer(kindId);
  const keep = layerControls(layer);
  let next = { ...fresh, blend: layer.blend, opacity: layer.opacity, mask: layer.mask, modulators: layer.modulators || [] };
  if (!next.mask) delete next.mask;
  if (kindId !== 'solid' && keep.travels !== 'still') next = withLayerControls(next, { speed: keep.speed, travels: keep.travels });
  return next;
}

const layered = (palette, layers, seed = 1) => normalizeBuiltPattern({ version: 1, id: 'built', seed, palette, layers });

// ---- gradients: curated starting palettes, dark end to bright accent

export const GRADIENTS = Object.freeze([
  { id: 'ember', name: 'Ember', palette: ['#2a0602', '#8c1a06', '#e2530f', '#ffb347', '#ffe2a8'] },
  { id: 'tide', name: 'Tide', palette: ['#021624', '#05486b', '#0e8fae', '#4fd6cf', '#c8fff4'] },
  { id: 'moss', name: 'Moss', palette: ['#0a1a05', '#2f5a10', '#6e9e1c', '#c9d94a', '#f4f7c0'] },
  { id: 'dusk', name: 'Dusk', palette: ['#120626', '#3b1670', '#8a2fb5', '#ef5aa6', '#ffc1d9'] },
  { id: 'rose', name: 'Rose', palette: ['#26040d', '#7a1030', '#d43d5e', '#ff8c7a', '#ffd9c7'] },
  { id: 'ice', name: 'Ice', palette: ['#030c1c', '#16365e', '#4b86c4', '#a4d8f2', '#f2fbff'] },
  { id: 'gold', name: 'Gold', palette: ['#1f0e00', '#6b3a00', '#c98200', '#ffc93d', '#fff0b8'] },
  { id: 'spectrum', name: 'Spectrum', palette: ['#ff2a2a', '#ffa21f', '#f4ff3a', '#2dff7a', '#25b8ff', '#7a3cff', '#ff3cc8', '#ff2a2a'] },
]);

// ---- starters: whole patterns to begin from, one click each

const L = (kindId, controls = {}, extra = {}) => ({ ...withLayerControls(newLayer(kindId, 5), controls), ...extra });
export const STARTERS = Object.freeze([
  { id: 'ember-tide', name: 'Ember tide', gradient: 'ember',
    layers: [L('glow', { size: 35, speed: 20, travels: 'right' }, { blend: 'crossfade', opacity: 1 }), L('wave', { size: 45, speed: 30, travels: 'right', softness: 70, amount: 70 }, { blend: 'multiply' }), L('sparkle', { size: 20, amount: 25 })] },
  { id: 'still-glow', name: 'Still glow', gradient: 'gold',
    layers: [L('glow', { size: 20, speed: 10, travels: 'both' }, { blend: 'crossfade', opacity: 1 })] },
  { id: 'starfield', name: 'Starfield', gradient: 'ice',
    layers: [L('glow', { size: 15, speed: 8, travels: 'left', amount: 100 }, { blend: 'crossfade' }), L('sparkle', { size: 25, speed: 20, amount: 100 })] },
  { id: 'sea-mist', name: 'Sea mist', gradient: 'tide',
    layers: [L('glow', { size: 30, speed: 14, travels: 'right' }, { blend: 'crossfade', opacity: 1 }), L('cloud', { size: 60, speed: 25, amount: 70 })] },
  { id: 'candle', name: 'Candle', gradient: 'ember',
    layers: [L('solid', {}, { source: { ...newLayer('solid').source, colorIndex: 2 }, opacity: 1 }), L('cloud', { size: 75, speed: 45, travels: 'right', amount: 80 }, { blend: 'multiply' })] },
  { id: 'aurora', name: 'Aurora', gradient: 'moss',
    layers: [L('glow', { size: 30, speed: 12, travels: 'right' }, { blend: 'crossfade', opacity: 1 }), L('glow', { size: 55, speed: 18, travels: 'left', amount: 55 })] },
  { id: 'heartbeat', name: 'Heartbeat', gradient: 'rose',
    layers: [L('glow', { size: 10, speed: 8, travels: 'still' }, { blend: 'crossfade', opacity: 1 }), L('wave', { size: 10, speed: 40, travels: 'both', softness: 30, amount: 90 })] },
  { id: 'rainbow', name: 'Rainbow drift', gradient: 'spectrum',
    layers: [L('glow', { size: 25, speed: 22, travels: 'right' }, { blend: 'crossfade', opacity: 1 })] },
]);

const gradientById = id => GRADIENTS.find(g => g.id === id) || GRADIENTS[0];

/** A starter as a full recipe; with `palette` given, the starter's shape in those colours. */
export function starterRecipe(starterId, palette = null) {
  const starter = STARTERS.find(s => s.id === starterId) || STARTERS[0];
  const colours = palette && palette.length >= 2 ? palette : gradientById(starter.gradient).palette;
  return layered(colours, starter.layers.map(layer => ({ ...layer, source: { ...layer.source, colorIndex: Math.min(layer.source.colorIndex, colours.length - 1) } })));
}

/** A first recipe for a coded pattern: its own colours, a calm glow with a soft wave. */
export function recipeFromColours(colours) {
  const palette = (colours || []).filter(c => /^#[0-9a-f]{6}$/i.test(c)).slice(0, BUILT_LIMITS.paletteMax).map(c => c.toLowerCase());
  return starterRecipe('ember-tide', palette.length >= 2 ? palette : null);
}

// ---- whole-recipe edits

/** New colours: every Solid keeps pointing at a stop that exists. */
export function withPalette(recipe, palette) {
  const colours = palette.slice(0, BUILT_LIMITS.paletteMax);
  if (colours.length < BUILT_LIMITS.paletteMin) return recipe;
  return layered(colours, recipe.layers.map(layer => ({ ...layer, source: { ...layer.source, colorIndex: Math.min(layer.source.colorIndex, colours.length - 1) } })), recipe.seed) || recipe;
}

export function withLayers(recipe, layers) {
  const list = layers.slice(0, BUILT_LIMITS.layers);
  if (!list.length) return recipe;
  // The bottom layer is the base: it covers black, so its blend is always crossfade.
  list[0] = { ...list[0], blend: 'crossfade' };
  return layered(recipe.palette, list, recipe.seed) || recipe;
}

/** Move the layer at `from` to `to` (bottom is 0). */
export function moveLayer(recipe, from, to) {
  const layers = [...recipe.layers];
  if (from === to || from < 0 || to < 0 || from >= layers.length || to >= layers.length) return recipe;
  const [moved] = layers.splice(from, 1);
  layers.splice(to, 0, moved);
  // A layer that used to be the base and moves up mixes in rather than covering everything.
  if (from === 0 && to > 0 && moved.blend === 'crossfade') layers[to] = { ...moved, blend: 'max' };
  return withLayers(recipe, layers);
}

export function addLayer(recipe, kindId) {
  if (recipe.layers.length >= BUILT_LIMITS.layers) return recipe;
  return withLayers(recipe, [...recipe.layers, newLayer(kindId, recipe.palette.length)]);
}

export function removeLayerAt(recipe, index) {
  if (recipe.layers.length <= 1) return recipe;
  return withLayers(recipe, recipe.layers.filter((_, i) => i !== index));
}

export function updateLayer(recipe, index, change) {
  return withLayers(recipe, recipe.layers.map((layer, i) => (i === index ? withLayerControls(layer, change) : layer)));
}

export function setLayerKind(recipe, index, kindId) {
  return withLayers(recipe, recipe.layers.map((layer, i) => (i === index ? changeKind(layer, kindId) : layer)));
}

/** A near variation of the recipe (Explore's generator, kept close), for "Surprise me". */
export function surpriseFrom(recipe, seed = 1, { keepColours = false } = {}) {
  const [item] = exploreWall({ parent: recipe, seed, wildness: 0.45, count: 1, locks: { colour: keepColours } });
  return item ? normalizeBuiltPattern(item.recipe) : recipe;
}
