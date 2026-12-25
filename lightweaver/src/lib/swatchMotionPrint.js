// A swatch's motion print: the pattern drawn over time, so swatches that share
// colours still look different. Across the tile runs time (left is now, right
// is a few seconds later); down the tile runs a line of lights through the
// piece. A travelling pattern leaves diagonal streaks, a pulse leaves upright
// bands, a sparkle leaves dots, a calm glow stays smooth.
//
// The same engine renders the hover play (one row of lights at a time), so a
// tile shows exactly what the Studio preview plays.

import { compilePattern, normalizePalette, renderPixelFrame } from './frameEngine.js';
import { resolvePreviewPatternId } from './patternPiecePreview.js';
import { applyLookColorModifiers, tintPaletteForLook } from './previewColorModifiers.js';
import { recolouredPreviewId } from './lookPalette.js';

// Time steps across, lights down. Small: the tile is about 57 x 28 css px.
export const PRINT_STEPS = 48;
export const PRINT_LIGHTS = 24;
// Seconds of the pattern the print covers at speed 1.
export const PRINT_SECONDS = 16;
// How much faster than real time a hovered tile plays, so a calm pattern shows its character in a second.
export const PLAY_RATE = 3;
// Sparse patterns (a single comet, a few stars) are lifted so their streaks show, up to this much.
const MAX_GAIN = 4;
// Below this average a print is empty (a pattern that waits for sound): the tile keeps its gradient.
const EMPTY_LEVEL = 0.2;
// ...and a print whose brightest light stays this dim is empty too.
const EMPTY_PEAK = 8;
// Lit pixels look this bright on average once lifted.
const TARGET_PEAK = 200;
const CACHE_LIMIT = 400;

// A diagonal line through the middle of the piece: it crosses rings, centres and
// both axes, so 2D patterns show as much as a 1D strip does.
export const PRINT_POINTS = Object.freeze(Array.from({ length: PRINT_LIGHTS }, (_, i) => {
  const along = i / (PRINT_LIGHTS - 1);
  return Object.freeze({ x: along, y: 0.2 + along * 0.6, p: along });
}));
const BOUNDS = Object.freeze({ minX: 0, minY: 0, range: 1 });

const fnCache = new Map();
const printCache = new Map();

function compiled(codeId) {
  if (!fnCache.has(codeId)) {
    let fn = null;
    try { fn = compilePattern(codeId); } catch { fn = null; }
    fnCache.set(codeId, fn);
  }
  return fnCache.get(codeId);
}

// The code the preview runs for a swatch's pattern, or null when it has none.
export function printCodeId(patternId) {
  try { return resolvePreviewPatternId(patternId) || null; } catch { return null; }
}

// The other colours a look may carry: an array of stops (a layer's look) or { stops } (a swatch).
const lookStops = look => {
  const palette = look?.palette;
  const stops = Array.isArray(palette) ? palette : Array.isArray(palette?.stops) ? palette.stops : null;
  return stops?.length >= 2 ? stops : null;
};

// The look settings that change what the lights show, for cache keys.
const LOOK_KEYS = ['hueShift', 'customHue', 'customSaturation', 'customDrift', 'customBreathe', 'breatheCycleSeconds', 'breatheLowerPct', 'breatheUpperPct', 'evolve', 'speed', 'brightness'];
const lookKey = look => (look ? LOOK_KEYS.map(name => (look[name] === undefined ? '' : String(look[name]))).join(',') + `|${(lookStops(look) || []).join(',')}` : '');

const speedOf = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 1;
};
const brightnessOf = look => {
  const number = Number(look?.brightness);
  return Number.isFinite(number) ? Math.max(0.2, Math.min(1, number)) : 1;
};

// Renders a pattern exactly as the Layout canvas does for a look on a strip
// (lib/groupingPreview.js giveLook, then layoutFrameMapping.js): a look in other
// colours plays its recoloured code with those stops, the strip palette is the
// pattern's own otherwise, and the look's hue, saturation, drift and breathe are
// applied to the rendered lights. Brightness is left to the caller. Null when
// the pattern has no code here.
function lookRenderer({ patternId, palette, look = null }) {
  const stops = lookStops(look);
  let codeId = printCodeId(patternId);
  if (stops) {
    const recoloured = recolouredPreviewId(patternId, { stops });
    if (recoloured && recoloured !== patternId) codeId = recoloured;
  }
  const fn = codeId ? compiled(codeId) : null;
  if (!fn) return null;
  const colours = stops || palette;
  const paletteNorm = normalizePalette(colours?.length ? colours : undefined);
  const visual = look ? { ...look, react: null } : {};
  return (t, points = PRINT_POINTS, speed = 1) => {
    const pixels = renderPixelFrame({
      t,
      strips: [{ id: 'print', pts: points, brightness: 1, speed }],
      patternId: codeId,
      activeFn: fn,
      paletteNorm,
      normBounds: BOUNDS,
    }).pixels.map(c => ({ r: c.r, g: c.g, b: c.b }));
    return look ? applyLookColorModifiers(pixels, t * 1000, visual) : pixels;
  };
}

export function printKey({ patternId, palette, speed, look = null }) {
  return `${patternId}|${(palette || []).join(',')}|${speedOf(speed)}|${lookKey(look)}`;
}

// The print as RGBA bytes, PRINT_STEPS wide and PRINT_LIGHTS tall, or null when
// the pattern has no code here or draws nothing. Cached by pattern, palette, speed and look.
export function motionPrint({ patternId, palette, speed = 1, look = null }) {
  const key = printKey({ patternId, palette, speed, look });
  if (printCache.has(key)) return printCache.get(key);
  const result = buildPrint({ patternId, palette, speed: speedOf(speed), look });
  if (printCache.size >= CACHE_LIMIT) printCache.delete(printCache.keys().next().value);
  printCache.set(key, result);
  return result;
}

function buildPrint({ patternId, palette, speed, look }) {
  const render = lookRenderer({ patternId, palette, look });
  if (!render) return null;
  const raw = new Float32Array(PRINT_STEPS * PRINT_LIGHTS * 3);
  let sum = 0;
  let peak = 0;
  try {
    for (let step = 0; step < PRINT_STEPS; step += 1) {
      const pixels = render((step * PRINT_SECONDS) / PRINT_STEPS, PRINT_POINTS, speed);
      for (let light = 0; light < PRINT_LIGHTS; light += 1) {
        const c = pixels[light] || { r: 0, g: 0, b: 0 };
        const at = (light * PRINT_STEPS + step) * 3;
        raw[at] = c.r; raw[at + 1] = c.g; raw[at + 2] = c.b;
        sum += c.r + c.g + c.b;
        peak = Math.max(peak, c.r, c.g, c.b);
      }
    }
  } catch {
    return null;
  }
  const mean = sum / raw.length;
  if (mean < EMPTY_LEVEL || peak < EMPTY_PEAK) return null;
  // A sparse pattern is lifted so its streaks show, but never past the brightest
  // light's full value: every light keeps its own colour. The look's brightness
  // then dims the print the way it dims the strip.
  const gain = Math.min(MAX_GAIN, 255 / peak, Math.max(1, TARGET_PEAK / Math.max(peak * 0.6, mean * 3)));
  const scale = Math.max(1, gain) * brightnessOf(look);
  const data = new Uint8ClampedArray(PRINT_STEPS * PRINT_LIGHTS * 4);
  for (let px = 0; px < PRINT_STEPS * PRINT_LIGHTS; px += 1) {
    data[px * 4] = raw[px * 3] * scale;
    data[px * 4 + 1] = raw[px * 3 + 1] * scale;
    data[px * 4 + 2] = raw[px * 3 + 2] * scale;
    data[px * 4 + 3] = 255;
  }
  return { width: PRINT_STEPS, height: PRINT_LIGHTS, data, gain: scale };
}

// A player for the hover: each call gives the line of lights at that moment,
// as RGBA bytes for PRINT_LIGHTS pixels (one column), scaled like the print.
export function motionPlayer({ patternId, palette, speed = 1, gain = 1, look = null }) {
  const render = lookRenderer({ patternId, palette, look });
  if (!render) return null;
  const rate = speedOf(speed);
  const column = new Uint8ClampedArray(PRINT_LIGHTS * 4);
  return seconds => {
    let pixels;
    try { pixels = render(seconds * PLAY_RATE, PRINT_POINTS, rate); } catch { return null; }
    for (let light = 0; light < PRINT_LIGHTS; light += 1) {
      const c = pixels[light] || { r: 0, g: 0, b: 0 };
      column[light * 4] = c.r * gain;
      column[light * 4 + 1] = c.g * gain;
      column[light * 4 + 2] = c.b * gain;
      column[light * 4 + 3] = 255;
    }
    return column;
  };
}

// The colours a pattern really shows, as hex. Some patterns draw their own
// colours and ignore the swatch palette, and a look's hue and saturation change
// what plays; sorting and every little picture use what plays. A quick sample
// (a few moments on a dozen lights), cached. Falls back to the palette.
const shownCache = new Map();
const SHOWN_MOMENTS = 8;
const SHOWN_LIGHTS = 12;
const SHOWN_PICKS = 12;
// Colours are sampled over a minute, longer than the print, so slow colour cycles count.
const SHOWN_SECONDS = 64;
const SHOWN_POINTS = PRINT_POINTS.filter((_, i) => i % 2 === 0).slice(0, SHOWN_LIGHTS);
const hex = value => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');
const toHex = c => `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;

function litSamples({ patternId, palette, look }) {
  const key = `${patternId}|${(palette || []).join(',')}|${lookKey(look)}`;
  if (shownCache.has(key)) return shownCache.get(key);
  let lit = null;
  const render = lookRenderer({ patternId, palette, look });
  if (render) {
    try {
      const found = [];
      for (let moment = 0; moment < SHOWN_MOMENTS; moment += 1) {
        for (const c of render((moment * SHOWN_SECONDS) / SHOWN_MOMENTS, SHOWN_POINTS)) if (Math.max(c.r, c.g, c.b) >= 48) found.push(c);
      }
      lit = found.length ? found : null;
    } catch { lit = null; }
  }
  if (shownCache.size >= CACHE_LIMIT) shownCache.delete(shownCache.keys().next().value);
  shownCache.set(key, lit);
  return lit;
}

// With no code to run, the palette tinted the way the look tints it.
const fallbackColours = (palette, look) => {
  const colours = lookStops(look) || palette || [];
  return look ? tintPaletteForLook(colours, look) : colours;
};

export function shownColours({ patternId, palette, look = null }) {
  const lit = litSamples({ patternId, palette, look });
  if (!lit) return fallbackColours(palette, look);
  // Spread over every light and moment (a plain stride would pick the same light each moment).
  const count = Math.min(SHOWN_PICKS, lit.length);
  return Array.from({ length: count }, (_, at) => lit[Math.floor(((at + 0.5) * lit.length) / count)]).map(toHex);
}

// What plays, as a short palette for a gradient or a chip: the main colours the
// lights show, each the average of one hue band (split into its darker and
// brighter lights, so a fire keeps its embers and its flame tips), in wheel order
// from red, dark before bright. Up to `max` stops, the most-shown bands kept.
// Falls back to the palette.
const HUE_BANDS = 12;
// Each set of samples is sorted into bands once: rows and Timeline steps ask again on every draw.
const stopsOf = new WeakMap();
export function shownStops({ patternId, palette, look = null, max = 5 }) {
  const lit = litSamples({ patternId, palette, look });
  if (!lit) return fallbackColours(palette, look);
  let byCount = stopsOf.get(lit);
  if (!byCount) { byCount = new Map(); stopsOf.set(lit, byCount); }
  if (!byCount.has(max)) byCount.set(max, colourBands(lit, max));
  return [...byCount.get(max)];
}

function colourBands(lit, max) {
  const bands = new Map();
  for (const c of lit) {
    const top = Math.max(c.r, c.g, c.b);
    const low = Math.min(c.r, c.g, c.b);
    const level = top >= 170 ? 1 : 0;
    let band = 24 + level;
    if (top - low > 24) {
      let h;
      if (top === c.r) h = ((c.g - c.b) / (top - low)) % 6;
      else if (top === c.g) h = (c.b - c.r) / (top - low) + 2;
      else h = (c.r - c.g) / (top - low) + 4;
      band = Math.floor((((h * 60) + 360 + 15) % 360) / (360 / HUE_BANDS)) * 2 + level;
    }
    const sum = bands.get(band) || { r: 0, g: 0, b: 0, n: 0 };
    sum.r += c.r; sum.g += c.g; sum.b += c.b; sum.n += 1;
    bands.set(band, sum);
  }
  // Bands 0..23 are hue bands (two each); 24 and 25 are the greys and whites, last.
  const kept = [...bands.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, max).sort((a, b) => a[0] - b[0]);
  return kept.map(([, sum]) => toHex({ r: sum.r / sum.n, g: sum.g / sum.n, b: sum.b / sum.n }));
}

export function motionPrintCacheSize() { return printCache.size; }
export function clearMotionPrintCache() { printCache.clear(); shownCache.clear(); }
