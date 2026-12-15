// Built patterns: a small JSON recipe that Explore makes, in the SAME SHAPE as
// the card firmware's layered recipe (firmware/lightweaver-controller/src/
// LightweaverRecipe.h and .cpp, renderer in LightweaverPatterns.cpp), so a later
// card update can play it natively.
//
//   { version: 1, id, seed, palette: ['#rrggbb', ...2 to 8],
//     layers: [ up to 3 of
//       { source: { node: 'solid' | 'palette' | 'wave' | 'fastled-noise' | 'hash-sparkle',
//                   colorIndex, frequency, speed, phase, scale, density, brightness },
//         blend: 'add' | 'max' | 'multiply' | 'crossfade', opacity, threshold?,
//         transforms: [ up to 4 of scale | offset | repeat | mirror ],
//         mask?: radial-mask | linear-mask,
//         modulators: [ up to 2 of lfo | noise-clock ] } ] }
//
// Three things live here, all pure:
//   normalizeBuiltPattern   enforces those limits and key names (canonical form)
//   builtPatternToCode      compiles a recipe to a Studio pattern SOURCE STRING,
//                           so the existing preview, isolation and recording
//                           machinery plays it with no new engine
//   renderBuiltPattern      the same maths run directly, for the Explore wall
//
// The two renderers follow the firmware renderer's structure (per layer: the
// coordinate along the line 0 to 1 with transforms, a source value and colour
// from the recipe palette, modulators, a mask, a blend with opacity). They use
// the Studio dialect's own hash and noise (hrand, hnoise), not the card's
// 8-bit FastLED noise, and sample colours in floating point. EXACT numeric
// parity with the card is NOT a goal this round: the card path this round is a
// recording made from the Studio render. Motion is calm by construction (slow
// speeds) and fully deterministic: nothing here reads a clock but `t`, and
// nothing calls Math.random.
//
// The two renderers MUST agree with each other, and builtPattern.test.js checks
// that against the project's own compiler.

export const BUILT_VERSION = 1;
export const BUILT_LIMITS = Object.freeze({
  layers: 3, paletteMin: 2, paletteMax: 8, transforms: 4, modulators: 2, idBytes: 64,
});
export const BUILT_SOURCES = Object.freeze(['solid', 'palette', 'wave', 'fastled-noise', 'hash-sparkle']);
export const BUILT_BLENDS = Object.freeze(['add', 'max', 'multiply', 'crossfade']);

export const BUILT_ID_PREFIX = 'built:';
export const isBuiltPatternId = id => typeof id === 'string' && id.startsWith(BUILT_ID_PREFIX) && id.length > BUILT_ID_PREFIX.length;

// ---- reading and cleaning a recipe

const round3 = value => Math.round(value * 1000) / 1000;
function num(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return round3(Math.min(max, Math.max(min, n)));
}
const hexColor = value => (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null);
const byteLength = text => (typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length);

function normalizeTransform(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.node === 'scale') return { node: 'scale', amount: num(raw.amount, 0.125, 8, 1) };
  if (raw.node === 'offset') return { node: 'offset', amount: num(raw.amount, -8, 8, 0) };
  if (raw.node === 'repeat') {
    const count = Number(raw.count);
    return { node: 'repeat', count: Number.isInteger(count) ? Math.min(16, Math.max(1, count)) : 1 };
  }
  if (raw.node === 'mirror') return { node: 'mirror' };
  return null;
}

function normalizeMask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.node === 'radial-mask') {
    return {
      node: 'radial-mask', center: num(raw.center, 0, 1, 0.5),
      radius: num(raw.radius, 0.001, 1, 0.5), softness: num(raw.softness, 0, 1, 0),
    };
  }
  if (raw.node === 'linear-mask') {
    const start = Math.min(0.95, num(raw.start, 0, 1, 0));
    const end = Math.min(1, Math.max(round3(start + 0.05), num(raw.end, 0, 1, 1)));
    return { node: 'linear-mask', start, end, softness: num(raw.softness, 0, 1, 0) };
  }
  return null;
}

function normalizeModulator(raw) {
  if (!raw || typeof raw !== 'object' || (raw.node !== 'lfo' && raw.node !== 'noise-clock')) return null;
  const seed = Number(raw.seed);
  return {
    node: raw.node,
    seed: Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : 1,
    rate: num(raw.rate, 0.001, 8, 0.1),
    depth: num(raw.depth, 0, 1, 0),
    offset: num(raw.offset, 0, 1, 0.5),
  };
}

function normalizeLayer(raw, paletteCount) {
  if (!raw || typeof raw !== 'object' || !raw.source || typeof raw.source !== 'object') return null;
  if (!BUILT_SOURCES.includes(raw.source.node)) return null;
  const source = raw.source;
  const colorIndex = Number(source.colorIndex);
  const layer = {
    source: {
      node: source.node,
      colorIndex: Number.isInteger(colorIndex) ? Math.min(paletteCount - 1, Math.max(0, colorIndex)) : 0,
      frequency: num(source.frequency, 0.01, 32, 1),
      speed: num(source.speed, -8, 8, 0.1),
      phase: num(source.phase, -8, 8, 0),
      scale: num(source.scale, 0.01, 32, 1),
      density: num(source.density, 0, 1, 0.08),
      brightness: num(source.brightness, 0, 1, 1),
    },
    blend: BUILT_BLENDS.includes(raw.blend) ? raw.blend : 'crossfade',
    opacity: num(raw.opacity, 0, 1, 1),
  };
  if (raw.threshold !== undefined && raw.threshold !== null) layer.threshold = num(raw.threshold, 0, 1, 0);
  layer.transforms = (Array.isArray(raw.transforms) ? raw.transforms : [])
    .map(normalizeTransform).filter(Boolean).slice(0, BUILT_LIMITS.transforms);
  const mask = normalizeMask(raw.mask);
  if (mask) layer.mask = mask;
  layer.modulators = (Array.isArray(raw.modulators) ? raw.modulators : [])
    .map(normalizeModulator).filter(Boolean).slice(0, BUILT_LIMITS.modulators);
  return layer;
}

/**
 * The recipe in its one canonical form, or null when it cannot be one (fewer
 * than two palette colours, no playable layer). Numbers are clamped to the
 * firmware's ranges and rounded to three decimals, unknown nodes are dropped,
 * and anything past a limit is cut. Normalising twice changes nothing.
 */
export function normalizeBuiltPattern(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const palette = (Array.isArray(raw.palette) ? raw.palette : []).map(hexColor).filter(Boolean).slice(0, BUILT_LIMITS.paletteMax);
  if (palette.length < BUILT_LIMITS.paletteMin) return null;
  const layers = (Array.isArray(raw.layers) ? raw.layers : [])
    .map(layer => normalizeLayer(layer, palette.length)).filter(Boolean).slice(0, BUILT_LIMITS.layers);
  if (!layers.length) return null;
  const seed = Number(raw.seed);
  const id = typeof raw.id === 'string' && raw.id.length > 0 && byteLength(raw.id) <= BUILT_LIMITS.idBytes ? raw.id : 'built';
  return {
    version: BUILT_VERSION,
    id,
    seed: Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : 1,
    palette,
    layers,
  };
}

// ---- identity: the id is a hash of what the recipe IS, so the same recipe is
// the same pattern in every project and browser, and two different recipes can
// never share an id.

function cyrb53(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Ten base 36 characters naming this recipe's content (its own `id` is not part of it). */
export function builtPatternHash(recipe) {
  const { id: _id, ...content } = recipe || {};
  return cyrb53(JSON.stringify(content)).toString(36).padStart(10, '0').slice(-10);
}

/** The pattern id a swatch stores: built:<hash>. */
export const builtPatternId = recipe => `${BUILT_ID_PREFIX}${builtPatternHash(recipe)}`;

/** The recipe normalised and given the id that goes with its content (the card's recipe id). */
export function sealBuiltPattern(raw) {
  const clean = normalizeBuiltPattern(raw);
  if (!clean) return null;
  return { ...clean, id: `lw-${builtPatternHash(clean)}` };
}

// ---- the shared maths (hash and noise as the Studio dialect defines them)

function lowbias32(input) {
  let x = input | 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}
const hrand = seed => lowbias32(Math.round(seed * 1024) | 0) / 4294967296;
function lattice(ix, iy) {
  return lowbias32((Math.imul(ix | 0, 0x9E3779B1) ^ Math.imul(iy | 0, 0x85EBCA77)) >>> 0) / 4294967296;
}
function hnoise(x, y) {
  const xi = Math.floor(x); const yi = Math.floor(y);
  const xf = x - xi; const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf); const sy = yf * yf * (3 - 2 * yf);
  const a = lattice(xi, yi); const b = lattice(xi + 1, yi);
  const c = lattice(xi, yi + 1); const d = lattice(xi + 1, yi + 1);
  const top = a + (b - a) * sx; const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}
const fract = x => x - Math.floor(x);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;

/** "#rrggbb" to [r, g, b] 0 to 255. */
export function hexToRgb(hex) {
  const n = Number.parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- direct renderer

function prepare(recipe) {
  return {
    palette: recipe.palette.map(hexToRgb),
    seed: recipe.seed,
    layers: recipe.layers.map((layer, k) => ({ ...layer, k, seed16: 0 })),
  };
}

function samplePalette(palette, p, wrap, out) {
  const count = palette.length;
  const position = wrap ? fract(p) : clamp(p, 0, 1);
  const scaled = position * (count - 1);
  const lo = Math.floor(scaled);
  const hi = lo + 1 > count - 1 ? count - 1 : lo + 1;
  const f = scaled - lo;
  const a = palette[lo]; const b = palette[hi];
  out[0] = a[0] + (b[0] - a[0]) * f;
  out[1] = a[1] + (b[1] - a[1]) * f;
  out[2] = a[2] + (b[2] - a[2]) * f;
}

function transformed(coordinate, transforms) {
  let value = coordinate;
  for (const transform of transforms) {
    if (transform.node === 'scale') value *= transform.amount;
    else if (transform.node === 'offset') value += transform.amount;
    else if (transform.node === 'repeat') value = fract(value * transform.count);
    else {
      const folded = fract(value * 0.5) * 2;
      value = folded <= 1 ? folded : 2 - folded;
    }
  }
  return fract(value);
}

function modulation(modulators, T) {
  let result = 0;
  for (const modulator of modulators) {
    const seed16 = (modulator.seed % 65536) / 65536;
    const sampled = modulator.node === 'lfo'
      ? (Math.sin(TAU * (T * modulator.rate + seed16)) + 1) * 0.5
      : hnoise(T * modulator.rate * 3 + seed16 * 40, (modulator.seed % 1009) * 0.731);
    result += modulator.offset + (sampled * 2 - 1) * modulator.depth;
  }
  return result;
}

function maskAlpha(mask, x) {
  if (!mask) return 1;
  if (mask.node === 'radial-mask') {
    const distance = Math.abs(x - mask.center);
    if (distance <= mask.radius - mask.softness) return 1;
    if (distance >= mask.radius) return 0;
    if (mask.softness <= 0) return 0;
    return (mask.radius - distance) / mask.softness;
  }
  if (x < mask.start || x > mask.end) return 0;
  if (mask.softness <= 0) return 1;
  const leading = (x - mask.start) / mask.softness;
  const trailing = (mask.end - x) / mask.softness;
  return Math.min(1, Math.max(0, Math.min(leading, trailing)));
}

// One light: progress p along the line (0 to 1), index along the run, time t.
// Writes float r, g, b (0 to 255) into out.
function colorAt(prepared, p, index, t, out, scratch) {
  const { palette } = prepared;
  const count = palette.length;
  const T = t - 3600 * Math.floor(t / 3600);
  const c = clamp(p, 0, 1);
  let r = 0; let g = 0; let b = 0;
  for (const layer of prepared.layers) {
    const { source } = layer;
    const x = transformed(c, layer.transforms);
    const sp = x * source.frequency + source.phase + T * source.speed + modulation(layer.modulators, T);
    let intensity = 1;
    if (source.node === 'solid') {
      const color = palette[source.colorIndex % count];
      scratch[0] = color[0]; scratch[1] = color[1]; scratch[2] = color[2];
    } else if (source.node === 'palette') {
      samplePalette(palette, sp, true, scratch);
    } else if (source.node === 'wave') {
      intensity = (Math.sin(TAU * fract(sp)) + 1) * 0.5;
      samplePalette(palette, intensity, false, scratch);
    } else if (source.node === 'fastled-noise') {
      const n = hnoise(x * source.scale * 3, T * (0.05 + Math.abs(source.speed) * 1.5) + prepared.seed * 0.0137 + layer.k * 3.1);
      intensity = clamp((n - 0.5) * 1.7 + 0.5, 0, 1);
      samplePalette(palette, intensity, false, scratch);
    } else {
      const frame = Math.floor(T * (0.5 + 6 * Math.abs(source.speed)));
      const h = hrand(index * 13.7 + frame * 91.3 + prepared.seed * 0.173 + layer.k * 7.7);
      const on = source.density > 0 && h >= 1 - source.density;
      intensity = on ? 1 : 0;
      const color = palette[on ? count - 1 : 0];
      scratch[0] = color[0]; scratch[1] = color[1]; scratch[2] = color[2];
    }
    if (layer.threshold !== undefined && intensity < layer.threshold) intensity = 0;
    const alpha = clamp(layer.opacity * source.brightness * intensity * maskAlpha(layer.mask, x), 0, 1);
    let mr; let mg; let mb;
    if (layer.blend === 'add') { mr = Math.min(255, r + scratch[0]); mg = Math.min(255, g + scratch[1]); mb = Math.min(255, b + scratch[2]); }
    else if (layer.blend === 'max') { mr = Math.max(r, scratch[0]); mg = Math.max(g, scratch[1]); mb = Math.max(b, scratch[2]); }
    else if (layer.blend === 'crossfade' || layer.k === 0) { mr = scratch[0]; mg = scratch[1]; mb = scratch[2]; }
    else { mr = r * scratch[0] / 255; mg = g * scratch[1] / 255; mb = b * scratch[2] / 255; }
    r += (mr - r) * alpha; g += (mg - g) * alpha; b += (mb - b) * alpha;
  }
  out[0] = r; out[1] = g; out[2] = b;
}

const to8 = v => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * The recipe's colours for `count` lights along one line at time `t` seconds,
 * as the compiled code would give them (same rounding): a Uint8Array of
 * r, g, b triples. Light i sits at progress i / (count - 1); a single light at 0.5.
 */
export function renderBuiltPattern(recipe, count, t, into = null) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  const bytes = into && into.length >= total * 3 ? into : new Uint8Array(total * 3);
  const prepared = prepare(recipe);
  const out = [0, 0, 0]; const scratch = [0, 0, 0];
  for (let i = 0; i < total; i += 1) {
    colorAt(prepared, total > 1 ? i / (total - 1) : 0.5, i, t, out, scratch);
    bytes[i * 3] = to8(out[0]); bytes[i * 3 + 1] = to8(out[1]); bytes[i * 3 + 2] = to8(out[2]);
  }
  return bytes;
}

/** Many lights at once, each with its own progress and index (a run split across strips). */
export function renderBuiltPatternAt(recipe, points, t) {
  const bytes = new Uint8Array(points.length * 3);
  const prepared = prepare(recipe);
  const out = [0, 0, 0]; const scratch = [0, 0, 0];
  points.forEach((point, i) => {
    colorAt(prepared, point.p, point.index, t, out, scratch);
    bytes[i * 3] = to8(out[0]); bytes[i * 3 + 1] = to8(out[1]); bytes[i * 3 + 2] = to8(out[2]);
  });
  return bytes;
}

// ---- compiled code

const lit = value => String(Number.isInteger(value) ? value : round3(value));

function layerCode(layer, k, count, seed) {
  const { source } = layer;
  const lines = [];
  lines.push(`// layer ${k + 1}: ${source.node}, ${layer.blend}`);
  lines.push('{');
  lines.push('  let x = c;');
  for (const transform of layer.transforms) {
    if (transform.node === 'scale') lines.push(`  x *= ${lit(transform.amount)};`);
    else if (transform.node === 'offset') lines.push(`  x += ${lit(transform.amount)};`);
    else if (transform.node === 'repeat') lines.push(`  x = fract(x * ${lit(transform.count)});`);
    else lines.push('  { const f = fract(x * 0.5) * 2; x = f <= 1 ? f : 2 - f; }');
  }
  lines.push('  x = fract(x);');
  lines.push('  let m = 0;');
  for (const modulator of layer.modulators) {
    const sampled = modulator.node === 'lfo'
      ? `(sin(TAU * (T * ${lit(modulator.rate)} + ${(modulator.seed % 65536) / 65536})) + 1) * 0.5`
      : `hnoise(T * ${lit(modulator.rate)} * 3 + ${(modulator.seed % 65536) / 65536} * 40, ${(modulator.seed % 1009)} * 0.731)`;
    lines.push(`  m += ${lit(modulator.offset)} + ((${sampled}) * 2 - 1) * ${lit(modulator.depth)};`);
  }
  lines.push(`  const sp = x * ${lit(source.frequency)} + ${lit(source.phase)} + T * ${lit(source.speed)} + m;`);
  lines.push('  let inten = 1;');
  lines.push('  let col;');
  if (source.node === 'solid') {
    lines.push(`  col = PAL[${source.colorIndex % count}];`);
  } else if (source.node === 'palette') {
    lines.push('  col = bpSample(sp, true);');
  } else if (source.node === 'wave') {
    lines.push('  inten = (sin(TAU * fract(sp)) + 1) * 0.5;');
    lines.push('  col = bpSample(inten, false);');
  } else if (source.node === 'fastled-noise') {
    lines.push(`  const n = hnoise(x * ${lit(source.scale)} * 3, T * (0.05 + abs(${lit(source.speed)}) * 1.5) + ${seed} * 0.0137 + ${k} * 3.1);`);
    lines.push('  inten = clamp((n - 0.5) * 1.7 + 0.5, 0, 1);');
    lines.push('  col = bpSample(inten, false);');
  } else {
    lines.push(`  const frame = floor(T * (0.5 + 6 * abs(${lit(source.speed)})));`);
    lines.push(`  const h = hrand(index * 13.7 + frame * 91.3 + ${seed} * 0.173 + ${k} * 7.7);`);
    lines.push(`  const on = ${lit(source.density)} > 0 && h >= 1 - ${lit(source.density)};`);
    lines.push('  inten = on ? 1 : 0;');
    lines.push(`  col = PAL[on ? ${count - 1} : 0];`);
  }
  if (layer.threshold !== undefined) lines.push(`  if (inten < ${lit(layer.threshold)}) inten = 0;`);
  const mask = layer.mask;
  if (!mask) lines.push('  const mk = 1;');
  else if (mask.node === 'radial-mask') {
    lines.push(`  const md = abs(x - ${lit(mask.center)});`);
    lines.push(`  const mk = md <= ${lit(mask.radius)} - ${lit(mask.softness)} ? 1 : md >= ${lit(mask.radius)} ? 0 : ${mask.softness > 0 ? `(${lit(mask.radius)} - md) / ${lit(mask.softness)}` : '0'};`);
  } else {
    lines.push(`  const mk = (x < ${lit(mask.start)} || x > ${lit(mask.end)}) ? 0 : ${mask.softness > 0
      ? `clamp(min((x - ${lit(mask.start)}) / ${lit(mask.softness)}, (${lit(mask.end)} - x) / ${lit(mask.softness)}), 0, 1)` : '1'};`);
  }
  lines.push(`  const al = clamp(${lit(layer.opacity)} * ${lit(source.brightness)} * inten * mk, 0, 1);`);
  if (layer.blend === 'add') {
    lines.push('  const mr = min(255, R + col[0]); const mg = min(255, G + col[1]); const mb = min(255, B + col[2]);');
  } else if (layer.blend === 'max') {
    lines.push('  const mr = max(R, col[0]); const mg = max(G, col[1]); const mb = max(B, col[2]);');
  } else if (layer.blend === 'crossfade' || k === 0) {
    lines.push('  const mr = col[0]; const mg = col[1]; const mb = col[2];');
  } else {
    lines.push('  const mr = R * col[0] / 255; const mg = G * col[1] / 255; const mb = B * col[2] / 255;');
  }
  lines.push('  R += (mr - R) * al; G += (mg - G) * al; B += (mb - B) * al;');
  lines.push('}');
  return lines.map(line => `  ${line}`).join('\n');
}

/**
 * The recipe as a Studio pattern source string: one function body for the
 * per-pixel dialect (see lib/patterns.js), built only from numbers the recipe
 * holds. Deterministic: it reads `t`, `index` and `stripProgress` and nothing
 * else, so the preview, the isolated worker and recordings play it like any
 * other pattern. Returns '' for a recipe that does not normalise.
 */
export function builtPatternToCode(recipe) {
  const clean = normalizeBuiltPattern(recipe);
  if (!clean) return '';
  const count = clean.palette.length;
  const body = clean.layers.map((layer, k) => layerCode(layer, k, count, clean.seed)).join('\n');
  return `// Built pattern ${clean.id}. Generated from a layer recipe in the card's recipe shape.
// Edit the recipe, not this code. It follows the card's layered renderer
// (coordinate along the line, transforms, source, modulators, mask, blend) with
// the Studio hash and noise. It is not bit-exact with the card.
const PAL = ${JSON.stringify(clean.palette.map(hexToRgb))};
function bpSample(p, wrap) {
  const q = wrap ? fract(p) : clamp(p, 0, 1);
  const s = q * ${count - 1};
  const lo = floor(s);
  const hi = lo + 1 > ${count - 1} ? ${count - 1} : lo + 1;
  const f = s - lo;
  return [PAL[lo][0] + (PAL[hi][0] - PAL[lo][0]) * f, PAL[lo][1] + (PAL[hi][1] - PAL[lo][1]) * f, PAL[lo][2] + (PAL[hi][2] - PAL[lo][2]) * f];
}
const c = clamp(stripProgress, 0, 1);
const T = t - 3600 * floor(t / 3600);
let R = 0, G = 0, B = 0;
${body}
return { r: R, g: G, b: B };`;
}
