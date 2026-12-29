// Explore's generator: a wall of named built patterns (lib/builtPattern.js),
// made from a seed. Pure and seeded: the same inputs give the same wall.
//
// A recipe has three ASPECTS the owner can hold still with a lock:
//   colour  the palette
//   motion  every layer's speed (and so its direction) and its modulators
//   shape   which sources and layers, their frequency, scale, density, phase,
//           opacity, blend, transforms and masks, and the seed
// "Close to Wild" (wildness 0 to 1) is how far the unlocked aspects stray from
// the parent. With no parent the wall is a varied first wall.
//
// Taste is enforced in code (and tested), not hoped for:
//   - palettes come from curated families, dark end to bright accent, no muddy
//     mid greys, never all dark, never a white flood (paletteIsTasteful)
//   - speeds are slow: nothing strobes or flickers; sparkle density stays low
//   - layer 1 is always a visible palette base, so no tile is dark
//   - no two tiles of a wall are near duplicates (recipeDistance)
// Names are the palette family plus a word for the shape ("Ember tide").

import {
  builtPatternId, hexToRgb, normalizeBuiltPattern, sealBuiltPattern,
} from './builtPattern.js';

// ---- seeded randomness

export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function mixSeed(...parts) {
  let h = 2166136261;
  for (const part of parts) {
    h = Math.imul(h ^ (Number(part) | 0), 16777619);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
const between = (rng, a, b) => a + (b - a) * rng();
const pick = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const gauss = rng => (rng() + rng() + rng() + rng() - 2) * 1.7;
const shuffled = (rng, list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

// ---- colour

export function rgbToHsl([r, g, b]) {
  const R = r / 255; const G = g / 255; const B = b / 255;
  const max = Math.max(R, G, B); const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === R) h = ((G - B) / d) % 6;
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}
export function hslToHex({ h, s, l }) {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

// Each family: where its body sits on the hue wheel and where its bright accent sits.
export const FAMILIES = Object.freeze({
  ember: { word: 'Ember', hue: [4, 20], accent: [36, 46], sat: [0.78, 0.95] },
  tide: { word: 'Tide', hue: [192, 214], accent: [164, 182], sat: [0.7, 0.92] },
  moss: { word: 'Moss', hue: [96, 128], accent: [58, 76], sat: [0.55, 0.8] },
  dusk: { word: 'Dusk', hue: [256, 282], accent: [330, 350], sat: [0.6, 0.85] },
  rose: { word: 'Rose', hue: [336, 352], accent: [10, 24], sat: [0.65, 0.88] },
  ice: { word: 'Ice', hue: [196, 222], accent: [184, 196], sat: [0.5, 0.72] },
  gold: { word: 'Gold', hue: [32, 44], accent: [48, 56], sat: [0.8, 0.95] },
  jade: { word: 'Jade', hue: [148, 168], accent: [96, 124], sat: [0.6, 0.85] },
  copper: { word: 'Copper', hue: [16, 28], accent: [40, 50], sat: [0.7, 0.9] },
  orchid: { word: 'Orchid', hue: [288, 312], accent: [326, 346], sat: [0.55, 0.8] },
});
const FAMILY_IDS = Object.keys(FAMILIES);

/** A palette is tasteful when it runs dark to bright with one bright accent and no mud or white. */
export function paletteIsTasteful(palette) {
  if (!Array.isArray(palette) || palette.length < 2) return false;
  const hsl = palette.map(hex => rgbToHsl(hexToRgb(hex)));
  const rgb = palette.map(hexToRgb);
  if (hsl[0].l > 0.17) return false;
  if (Math.max(...hsl.map(c => c.l)) < 0.55) return false;
  if (hsl.some(c => c.l > 0.84)) return false;
  if (rgb.some(c => Math.min(...c) >= 225)) return false;
  if (hsl.some(c => c.l >= 0.2 && c.l <= 0.7 && c.s < 0.4)) return false;
  if (hsl.reduce((sum, c) => sum + c.l, 0) / hsl.length > 0.56) return false;
  return true;
}

// Pull any palette into the taste rules: sorted dark to bright, bounded
// lightness, saturated mids, no white.
function repairPalette(colors) {
  const sorted = colors.map(c => ({ ...c })).sort((a, b) => a.l - b.l);
  const n = sorted.length;
  return sorted.map((c, i) => {
    const t = i / (n - 1);
    const lo = i === 0 ? 0.04 : 0.1 + t * 0.4;
    const hi = i === 0 ? 0.15 : i === n - 1 ? 0.78 : 0.3 + t * 0.4;
    const l = clamp(c.l, lo, hi);
    const s = clamp(c.s, i === 0 ? 0.5 : 0.5, 0.97);
    return { h: c.h, s: l >= 0.2 && l <= 0.7 ? Math.max(s, 0.5) : s, l };
  });
}
function familyPalette(rng, familyId, size, jitter = 1) {
  const family = FAMILIES[familyId];
  const base = between(rng, family.hue[0], family.hue[1]);
  const accent = between(rng, family.accent[0], family.accent[1]);
  const sat = () => between(rng, family.sat[0], family.sat[1]);
  const wobble = () => gauss(rng) * 5 * jitter;
  const stops = size >= 5
    ? [
      { h: base + wobble(), s: sat(), l: between(rng, 0.06, 0.11) },
      { h: base + wobble(), s: sat(), l: between(rng, 0.2, 0.28) },
      { h: base + (accent - base) * 0.25 + wobble(), s: sat(), l: between(rng, 0.38, 0.46) },
      { h: base + (accent - base) * 0.6 + wobble(), s: sat(), l: between(rng, 0.52, 0.6) },
      { h: accent + wobble(), s: sat() * 0.95, l: between(rng, 0.66, 0.76) },
    ]
    : [
      { h: base + wobble(), s: sat(), l: between(rng, 0.06, 0.12) },
      { h: base + wobble(), s: sat(), l: between(rng, 0.22, 0.3) },
      { h: base + (accent - base) * 0.4 + wobble(), s: sat(), l: between(rng, 0.42, 0.52) },
      { h: accent + wobble(), s: sat() * 0.95, l: between(rng, 0.64, 0.76) },
    ];
  return repairPalette(stops).map(hslToHex);
}

export function jitterPalette(rng, palette, strength) {
  const hsl = palette.map(hex => rgbToHsl(hexToRgb(hex)));
  const turn = gauss(rng) * (2 + 16 * strength);
  const out = hsl.map(c => ({
    h: c.h + turn + gauss(rng) * (1 + 5 * strength),
    s: clamp(c.s + gauss(rng) * (0.02 + 0.16 * strength), 0.5, 0.97),
    l: clamp(c.l + gauss(rng) * (0.01 + 0.06 * strength), 0.04, 0.78),
  }));
  return repairPalette(out).map(hslToHex);
}

/** Which family a palette belongs to, from its middle colour (for names). */
export function paletteFamilyOf(palette) {
  const mid = rgbToHsl(hexToRgb(palette[Math.floor(palette.length / 2)] || palette[0]));
  const accent = rgbToHsl(hexToRgb(palette[palette.length - 1]));
  let best = FAMILY_IDS[0]; let bestD = Infinity;
  for (const id of FAMILY_IDS) {
    const f = FAMILIES[id];
    const centre = (f.hue[0] + f.hue[1]) / 2;
    let d = Math.abs(mid.h - centre); d = Math.min(d, 360 - d);
    if (id === 'ice' && accent.s > 0.62) d += 40;
    if (id === 'tide' && accent.s <= 0.62) d += 40;
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

// ---- shape and motion

const MAX_SPEED = { palette: 0.09, wave: 0.12, 'fastled-noise': 0.1, 'hash-sparkle': 0.12, solid: 0.05 };
export const MAX_DENSITY = 0.09;
export const ARCHETYPES = ['drift', 'tide', 'sparks', 'glow', 'haze'];

const baseLayer = (rng, brightness = between(rng, 0.8, 1)) => ({
  source: { node: 'palette', colorIndex: 0, frequency: between(rng, 0.95, 2), speed: 0.04, phase: between(rng, 0, 1), scale: 1, density: 0.08, brightness },
  blend: 'crossfade', opacity: between(rng, 0.88, 1), transforms: [], modulators: [],
});
const overlay = (node, source, extra = {}) => ({
  source: { node, colorIndex: 0, frequency: 1, speed: 0.05, phase: 0, scale: 1, density: 0.08, brightness: 1, ...source },
  blend: 'max', opacity: 0.6, transforms: [], modulators: [], ...extra,
});

function freshShape(rng, archetype) {
  const base = baseLayer(rng);
  if (rng() < 0.45) base.transforms = [{ node: 'mirror' }];
  if (archetype === 'tide') {
    return [base, overlay('wave', { frequency: between(rng, 1, 3.8), phase: between(rng, 0, 1) }, { opacity: between(rng, 0.45, 0.85) })];
  }
  if (archetype === 'sparks') {
    return [base, overlay('hash-sparkle', { density: between(rng, 0.02, 0.07) }, { blend: 'add', opacity: between(rng, 0.7, 1) })];
  }
  if (archetype === 'glow') {
    base.source.brightness = between(rng, 0.78, 0.92);
    return [base, overlay('palette', { frequency: between(rng, 0.8, 2) }, {
      opacity: between(rng, 0.7, 1),
      mask: { node: 'radial-mask', center: between(rng, 0.2, 0.8), radius: between(rng, 0.18, 0.4), softness: between(rng, 0.12, 0.34) },
    })];
  }
  if (archetype === 'haze') {
    return [base, overlay('fastled-noise', { scale: between(rng, 0.7, 2.6) }, { blend: 'max', opacity: between(rng, 0.4, 0.75) })];
  }
  // drift: two slow palette layers sliding across each other
  return rng() < 0.5 ? [base] : [base, overlay('palette', { frequency: between(rng, 0.5, 1.6), phase: between(rng, 0, 1) }, { opacity: between(rng, 0.3, 0.55) })];
}

function speedFor(rng, node, direction = rng() < 0.5 ? -1 : 1) {
  const max = MAX_SPEED[node] || 0.08;
  return direction * between(rng, 0.012, max * 0.85);
}

function freshMotion(rng, layers) {
  return layers.map((layer, k) => ({
    speed: speedFor(rng, layer.source.node),
    modulators: k === 0 && rng() < 0.55
      ? [{ node: 'lfo', seed: 1 + Math.floor(rng() * 65000), rate: between(rng, 0.02, 0.07), depth: between(rng, 0.05, 0.2), offset: 0 }]
      : [],
  }));
}

function mutateNumber(rng, value, min, max, strength, relative = true) {
  const next = relative ? value * Math.exp(gauss(rng) * 0.55 * strength) : value + gauss(rng) * 0.45 * strength * (max - min);
  return clamp(next, min, max);
}

function mutateShape(rng, layers, strength) {
  return layers.map((layer, k) => {
    const next = JSON.parse(JSON.stringify(layer));
    const { source } = next;
    if (source.node === 'palette') source.frequency = mutateNumber(rng, source.frequency, k === 0 ? 0.95 : 0.25, 2.6, strength);
    if (source.node === 'wave') source.frequency = mutateNumber(rng, source.frequency, 0.8, 4.5, strength);
    if (source.node === 'fastled-noise') source.scale = mutateNumber(rng, source.scale, 0.5, 3, strength);
    if (source.node === 'hash-sparkle') source.density = mutateNumber(rng, source.density, 0.015, MAX_DENSITY, strength);
    source.phase = clamp(source.phase + gauss(rng) * 0.3 * strength, -2, 2);
    if (k === 0) {
      source.brightness = clamp(source.brightness + gauss(rng) * 0.12 * strength, 0.75, 1);
      next.opacity = clamp(next.opacity + gauss(rng) * 0.06 * strength, 0.85, 1);
      if (rng() < 0.18 * strength) {
        next.transforms = next.transforms.some(t => t.node === 'mirror') ? [] : [{ node: 'mirror' }];
      }
    } else {
      next.opacity = clamp(next.opacity + gauss(rng) * 0.2 * strength, 0.25, 1);
    }
    if (next.mask?.node === 'radial-mask') {
      next.mask = {
        ...next.mask,
        center: clamp(next.mask.center + gauss(rng) * 0.25 * strength, 0.1, 0.9),
        radius: clamp(next.mask.radius + gauss(rng) * 0.12 * strength, 0.15, 0.45),
        softness: clamp(next.mask.softness + gauss(rng) * 0.1 * strength, 0.1, 0.4),
      };
    }
    return next;
  });
}

function mutateMotion(rng, motion, strength) {
  return motion.map(entry => {
    const flip = rng() < 0.03 + 0.3 * strength * strength ? -1 : 1;
    const speed = clamp(Math.abs(entry.speed) * Math.exp(gauss(rng) * 0.6 * strength), 0.012, 0.12) * Math.sign(entry.speed || 1) * flip;
    let modulators = entry.modulators.map(m => ({
      ...m,
      rate: clamp(m.rate * Math.exp(gauss(rng) * 0.5 * strength), 0.015, 0.1),
      depth: clamp(m.depth + gauss(rng) * 0.08 * strength, 0.03, 0.25),
    }));
    if (rng() < 0.08 + 0.4 * strength * strength) {
      modulators = modulators.length
        ? []
        : [{ node: 'lfo', seed: 1 + Math.floor(rng() * 65000), rate: between(rng, 0.02, 0.07), depth: between(rng, 0.05, 0.2), offset: 0 }];
    }
    return { speed, modulators };
  });
}

// ---- recipe <-> aspects

const stripMotion = layer => {
  const { modulators: _m, ...rest } = layer;
  const { speed: _s, ...source } = layer.source;
  return { ...rest, source };
};

export function motionOf(recipe) {
  return recipe.layers.map(layer => ({ speed: layer.source.speed, modulators: layer.modulators }));
}
export function shapeOf(recipe) {
  return recipe.layers.map(stripMotion);
}

/** The three aspects of a recipe, for comparing and for tests. */
export function recipeAspects(recipe) {
  return { colour: recipe.palette, motion: motionOf(recipe), shape: { seed: recipe.seed, layers: shapeOf(recipe) } };
}

function assemble({ palette, shape, motion, seed }) {
  const layers = shape.map((layer, k) => {
    const entry = motion[k] || { speed: 0.04, modulators: [] };
    return { ...layer, source: { ...layer.source, speed: entry.speed }, modulators: entry.modulators };
  });
  const clean = normalizeBuiltPattern({ version: 1, seed, palette, layers });
  return clean ? sealBuiltPattern(clean) : null;
}

export function archetypeOf(recipe) {
  const nodes = recipe.layers.map(layer => layer.source.node);
  if (nodes.includes('hash-sparkle')) return 'sparks';
  if (recipe.layers.some(layer => layer.mask?.node === 'radial-mask')) return 'glow';
  if (nodes.includes('fastled-noise')) return 'haze';
  if (nodes.includes('wave')) return 'tide';
  return 'drift';
}

// ---- distance: how different two recipes look, 0 (same) to 1

function paletteAt(palette, p) {
  const scaled = p * (palette.length - 1);
  const lo = Math.floor(scaled); const hi = Math.min(palette.length - 1, lo + 1);
  const a = hexToRgb(palette[lo]); const b = hexToRgb(palette[hi]);
  return a.map((v, i) => v + (b[i] - v) * (scaled - lo));
}
function paletteDistance(a, b) {
  let total = 0;
  for (let i = 0; i < 5; i += 1) {
    const x = paletteAt(a, i / 4); const y = paletteAt(b, i / 4);
    total += Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) / 441.7;
  }
  return Math.min(1, (total / 5) * 2.2);
}
function shapeDistance(a, b) {
  const n = Math.max(a.layers.length, b.layers.length);
  let total = 0;
  for (let k = 0; k < n; k += 1) {
    const x = a.layers[k]; const y = b.layers[k];
    if (!x || !y) { total += 1; continue; }
    let d = 0;
    if (x.source.node !== y.source.node) d += 0.5;
    if (x.blend !== y.blend) d += 0.12;
    if (Boolean(x.mask) !== Boolean(y.mask)) d += 0.25;
    if (x.transforms.length !== y.transforms.length) d += 0.2;
    d += Math.min(0.3, Math.abs(Math.log(x.source.frequency / y.source.frequency)) / 3);
    d += Math.min(0.2, Math.abs(Math.log(x.source.scale / y.source.scale)) / 3);
    d += Math.min(0.15, Math.abs(x.source.density - y.source.density) * 3);
    d += Math.min(0.2, Math.abs(x.source.phase - y.source.phase) / 2);
    d += Math.min(0.15, Math.abs(x.opacity - y.opacity));
    if (x.mask && y.mask) d += Math.min(0.2, Math.abs(x.mask.center - y.mask.center) + Math.abs(x.mask.radius - y.mask.radius));
    total += Math.min(1, d);
  }
  return Math.min(1, total / n);
}
function motionDistance(a, b) {
  const n = Math.max(a.length, b.length);
  let total = 0;
  for (let k = 0; k < n; k += 1) {
    const x = a[k]; const y = b[k];
    if (!x || !y) { total += 1; continue; }
    let d = Math.min(0.7, Math.abs(x.speed - y.speed) / 0.1);
    if (Math.sign(x.speed) !== Math.sign(y.speed)) d += 0.3;
    d += Math.min(0.3, Math.abs(x.modulators.length - y.modulators.length) * 0.15);
    total += Math.min(1, d);
  }
  return Math.min(1, total / n);
}

/** How different two recipes look, 0 (the same) to 1: palette, shape and motion weighed together. */
export function recipeDistance(a, b) {
  const pa = recipeAspects(a); const pb = recipeAspects(b);
  return Math.min(1, 0.4 * paletteDistance(pa.colour, pb.colour)
    + 0.4 * shapeDistance(pa.shape, pb.shape)
    + 0.2 * motionDistance(pa.motion, pb.motion));
}

// ---- names

export const SHAPE_WORDS = {
  drift: ['drift', 'flow', 'veil', 'current'],
  tide: ['tide', 'swell', 'ripple', 'wash'],
  sparks: ['sparks', 'glints', 'flecks', 'glimmer'],
  glow: ['glow', 'bloom', 'halo', 'pulse'],
  haze: ['haze', 'mist', 'smoke', 'cloud'],
};

/** "Ember tide": the palette family, then a word for the shape. Unique among `taken`. */
export function nameFor(recipe, taken = new Set()) {
  const family = FAMILIES[paletteFamilyOf(recipe.palette)];
  const words = SHAPE_WORDS[archetypeOf(recipe)];
  const start = mixSeed(...recipe.id.split('').map(ch => ch.charCodeAt(0))) % words.length;
  const key = text => text.toLowerCase();
  const used = new Set([...taken].map(key));
  for (let i = 0; i < words.length; i += 1) {
    const name = `${family.word} ${words[(start + i) % words.length]}`;
    if (!used.has(key(name))) return name;
  }
  const base = `${family.word} ${words[start]}`;
  for (let n = 2; ; n += 1) if (!used.has(key(`${base} ${n}`))) return `${base} ${n}`;
}

// ---- the wall

const DEFAULT_LOCKS = { colour: false, motion: false, shape: false };

function candidateFresh(rng, index, tile) {
  const family = FAMILY_IDS[tile.familyOrder[index % FAMILY_IDS.length]];
  const archetype = ARCHETYPES[(index + Math.floor(index / ARCHETYPES.length)) % ARCHETYPES.length];
  const size = rng() < 0.5 ? 4 : 5;
  const shape = freshShape(rng, archetype);
  return assemble({
    palette: familyPalette(rng, family, size),
    shape: shape.map(stripMotion),
    motion: freshMotion(rng, shape),
    seed: 1 + Math.floor(rng() * 9000),
  });
}

/**
 * One new recipe in given colors: `archetype` is its shape, `pace` multiplies
 * its speed and `light` its brightness (1 leaves both as they are). Speeds stay
 * inside a bound where nothing can flicker.
 */
export function recipeInColours(rng, { palette, archetype, pace = 1, light = 1 }) {
  const shape = freshShape(rng, archetype);
  shape[0].source.brightness = clamp(shape[0].source.brightness * light, 0.45, 1);
  const motion = freshMotion(rng, shape).map(entry => ({
    speed: clamp(entry.speed * pace, -0.16, 0.16),
    modulators: entry.modulators.map(item => ({ ...item, rate: clamp(item.rate * pace, 0.01, 0.1) })),
  }));
  return assemble({ palette, shape: shape.map(stripMotion), motion, seed: 1 + Math.floor(rng() * 9000) });
}

function candidateFromParent(rng, parent, { strength, wild, locks }) {
  const aspects = recipeAspects(parent);
  const size = parent.palette.length;
  let palette = aspects.colour;
  if (!locks.colour) {
    palette = rng() < wild * wild * 0.7
      ? familyPalette(rng, pick(rng, FAMILY_IDS), size)
      : jitterPalette(rng, aspects.colour, strength);
  }
  let { seed } = parent;
  let shape = aspects.shape.layers;
  if (!locks.shape) {
    if (rng() < 0.75 * wild * wild) {
      shape = freshShape(rng, pick(rng, ARCHETYPES)).map(stripMotion);
    } else {
      shape = mutateShape(rng, shape, strength).map(stripMotion);
    }
    if (rng() < 0.3 + 0.6 * wild) seed = 1 + Math.floor(rng() * 9000);
  }
  let motion = aspects.motion;
  if (!locks.motion) motion = mutateMotion(rng, motion, strength);
  if (motion.length < shape.length) {
    const extra = freshMotion(rng, shape.slice(motion.length).map(layer => ({ ...layer, source: { ...layer.source, node: layer.source.node } })));
    motion = [...motion, ...extra];
  }
  // A shape lock keeps the parent's palette size so every colour index stays valid.
  return assemble({ palette, shape, motion, seed });
}

/**
 * `count` named recipes: [{ id, name, recipe, family, archetype }].
 * parent        a recipe to make relatives of, or null for a varied first wall
 * seed          same seed, same wall
 * wildness      0 (stays close) to 1 (strays far)
 * locks         { colour, motion, shape }: a locked aspect is kept exactly from the parent
 * takenNames    swatch names already in the project, so no name repeats
 */
export function exploreWall({ parent = null, seed = 1, wildness = 0.4, locks = {}, count = 15, takenNames = [] } = {}) {
  const wild = clamp(Number(wildness) || 0, 0, 1);
  const held = { ...DEFAULT_LOCKS, ...locks };
  const source = parent ? normalizeBuiltPattern(parent) : null;
  const strength = 0.14 + 0.86 * wild;
  const rootRng = mulberry32(mixSeed(seed, count, Math.round(wild * 100)));
  const tile = { familyOrder: shuffled(rootRng, FAMILY_IDS.map((_, i) => i)) };
  const minimum = source ? 0.035 + 0.045 * wild : 0.12;
  const items = [];
  const names = new Set(takenNames);
  const ids = new Set(source ? [builtPatternId(source)] : []);
  // Locked colors are the owner's own: they are kept, whatever they are.
  const tasteOk = recipe => Boolean(recipe) && (Boolean(source && held.colour) || paletteIsTasteful(recipe.palette));
  const allLocked = held.colour && held.motion && held.shape;
  for (let index = 0; index < count; index += 1) {
    let chosen = null;
    let relax = 1;
    for (let attempt = 0; attempt < 90 && !chosen; attempt += 1) {
      if (attempt > 0 && attempt % 18 === 0) relax *= 0.7;
      const rng = mulberry32(mixSeed(seed, index, attempt, 7));
      const recipe = source
        ? candidateFromParent(rng, source, { strength, wild, locks: held })
        : candidateFresh(rng, index + Math.floor(attempt / 6), tile);
      if (!tasteOk(recipe)) continue;
      if (ids.has(builtPatternId(recipe))) continue;
      const far = items.every(item => recipeDistance(item.recipe, recipe) >= minimum * relax)
        && (!source || recipeDistance(source, recipe) >= minimum * 0.5 * relax);
      if (far || allLocked) chosen = recipe;
    }
    if (!chosen) {
      // Never leave a hole: take any tasteful candidate, even a near one.
      for (let attempt = 0; attempt < 400 && !chosen; attempt += 1) {
        const rng = mulberry32(mixSeed(seed, index, 1000 + attempt));
        const recipe = source ? candidateFromParent(rng, source, { strength: Math.max(strength, 0.5), wild, locks: held }) : candidateFresh(rng, index, tile);
        if (tasteOk(recipe) && !ids.has(builtPatternId(recipe))) chosen = recipe;
      }
    }
    if (!chosen) continue;
    ids.add(builtPatternId(chosen));
    const name = nameFor(chosen, names);
    names.add(name);
    items.push({ id: builtPatternId(chosen), name, recipe: chosen, family: paletteFamilyOf(chosen.palette), archetype: archetypeOf(chosen) });
  }
  return items;
}
