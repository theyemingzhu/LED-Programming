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

function frameAt({ codeId, fn, paletteNorm, speed, t, points = PRINT_POINTS }) {
  return renderPixelFrame({
    t,
    strips: [{ id: 'print', pts: points, brightness: 1, speed }],
    patternId: codeId,
    activeFn: fn,
    paletteNorm,
    normBounds: BOUNDS,
  }).pixels;
}

const speedOf = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 1;
};

export function printKey({ patternId, palette, speed }) {
  return `${patternId}|${(palette || []).join(',')}|${speedOf(speed)}`;
}

// The print as RGBA bytes, PRINT_STEPS wide and PRINT_LIGHTS tall, or null when
// the pattern has no code here or draws nothing. Cached by pattern, palette and speed.
export function motionPrint({ patternId, palette, speed = 1 }) {
  const key = printKey({ patternId, palette, speed });
  if (printCache.has(key)) return printCache.get(key);
  const result = buildPrint({ patternId, palette, speed: speedOf(speed) });
  if (printCache.size >= CACHE_LIMIT) printCache.delete(printCache.keys().next().value);
  printCache.set(key, result);
  return result;
}

function buildPrint({ patternId, palette, speed }) {
  const codeId = printCodeId(patternId);
  const fn = codeId ? compiled(codeId) : null;
  if (!fn) return null;
  const paletteNorm = normalizePalette(palette?.length ? palette : undefined);
  const raw = new Float32Array(PRINT_STEPS * PRINT_LIGHTS * 3);
  let sum = 0;
  let peak = 0;
  try {
    for (let step = 0; step < PRINT_STEPS; step += 1) {
      const pixels = frameAt({ codeId, fn, paletteNorm, speed, t: (step * PRINT_SECONDS) / PRINT_STEPS });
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
  const gain = Math.min(MAX_GAIN, Math.max(1, TARGET_PEAK / Math.max(peak * 0.6, mean * 3)));
  const data = new Uint8ClampedArray(PRINT_STEPS * PRINT_LIGHTS * 4);
  for (let px = 0; px < PRINT_STEPS * PRINT_LIGHTS; px += 1) {
    data[px * 4] = raw[px * 3] * gain;
    data[px * 4 + 1] = raw[px * 3 + 1] * gain;
    data[px * 4 + 2] = raw[px * 3 + 2] * gain;
    data[px * 4 + 3] = 255;
  }
  return { width: PRINT_STEPS, height: PRINT_LIGHTS, data, gain };
}

// A player for the hover: each call gives the line of lights at that moment,
// as RGBA bytes for PRINT_LIGHTS pixels (one column), lifted by the print's gain.
export function motionPlayer({ patternId, palette, speed = 1, gain = 1 }) {
  const codeId = printCodeId(patternId);
  const fn = codeId ? compiled(codeId) : null;
  if (!fn) return null;
  const paletteNorm = normalizePalette(palette?.length ? palette : undefined);
  const rate = speedOf(speed);
  const column = new Uint8ClampedArray(PRINT_LIGHTS * 4);
  return seconds => {
    let pixels;
    try { pixels = frameAt({ codeId, fn, paletteNorm, speed: rate, t: seconds * PLAY_RATE }); } catch { return null; }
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

// The colours a pattern really shows, as hex, for sorting swatches into colour
// families. Some patterns draw their own colours and ignore the swatch palette;
// sorting by what they show keeps a rainbow pattern out of Warm. A quick sample
// (a few moments on a dozen lights), cached. Falls back to the palette.
const shownCache = new Map();
const SHOWN_MOMENTS = 8;
const SHOWN_LIGHTS = 12;
const SHOWN_PICKS = 12;
// Colours are sampled over a minute, longer than the print, so slow colour cycles count.
const SHOWN_SECONDS = 64;
const SHOWN_POINTS = PRINT_POINTS.filter((_, i) => i % 2 === 0).slice(0, SHOWN_LIGHTS);
const hex = value => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');
export function shownColours({ patternId, palette }) {
  const key = `${patternId}|${(palette || []).join(',')}`;
  if (shownCache.has(key)) return shownCache.get(key);
  let result = palette || [];
  const codeId = printCodeId(patternId);
  const fn = codeId ? compiled(codeId) : null;
  if (fn) {
    try {
      const paletteNorm = normalizePalette(palette?.length ? palette : undefined);
      const lit = [];
      for (let moment = 0; moment < SHOWN_MOMENTS; moment += 1) {
        const pixels = frameAt({ codeId, fn, paletteNorm, speed: 1, t: (moment * SHOWN_SECONDS) / SHOWN_MOMENTS, points: SHOWN_POINTS });
        for (const c of pixels) if (Math.max(c.r, c.g, c.b) >= 48) lit.push(c);
      }
      if (lit.length) {
        // Spread over every light and moment (a plain stride would pick the same light each moment).
        const count = Math.min(SHOWN_PICKS, lit.length);
        result = Array.from({ length: count }, (_, at) => lit[Math.floor(((at + 0.5) * lit.length) / count)])
          .map(c => `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`);
      }
    } catch { /* keep the palette */ }
  }
  if (shownCache.size >= CACHE_LIMIT) shownCache.delete(shownCache.keys().next().value);
  shownCache.set(key, result);
  return result;
}

export function motionPrintCacheSize() { return printCache.size; }
export function clearMotionPrintCache() { printCache.clear(); }
