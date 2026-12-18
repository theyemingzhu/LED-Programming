// Colours from a photo: a handful of colours that stand for a picture.
// Pure functions. The photo is read in the browser and never leaves it; the
// component downscales it to about 96 px and hands the pixels here.
//
// Method: pixels to CIE Lab, near-black and near-white dropped unless the
// picture is mostly those, k-means (seeded, so the same photo always gives the
// same colours), clusters that are too close merged, then ordered around the
// hue wheel so the colours read as a gradient.

import { mulberry32 } from './exploreGenerator.js';
import { starterRecipe } from './patternBuilder.js';

export const PHOTO_COLOURS = 5;
export const PHOTO_SIZE = 96;

const SRGB = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const UNSRGB = c => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.round(Math.min(1, Math.max(0, v)) * 255); };
const F = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const FINV = t => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) * 27 / 24389);
const WHITE = [0.95047, 1, 1.08883];

export function rgbToLab(r, g, b) {
  const lr = SRGB(r); const lg = SRGB(g); const lb = SRGB(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / WHITE[0];
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / WHITE[2];
  const fx = F(x); const fy = F(y); const fz = F(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb([L, a, b]) {
  const fy = (L + 16) / 116;
  const x = FINV(fy + a / 500) * WHITE[0];
  const y = FINV(fy);
  const z = FINV(fy - b / 200) * WHITE[2];
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [UNSRGB(lr), UNSRGB(lg), UNSRGB(lb)];
}

export const rgbToHex = ([r, g, b]) => `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;

const dist2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
const chromaOf = lab => Math.hypot(lab[1], lab[2]);
const hueOf = lab => (Math.atan2(lab[2], lab[1]) * 180 / Math.PI + 360) % 360;

const isNearBlack = lab => lab[0] < 14;
const isNearWhite = lab => lab[0] > 92 && chromaOf(lab) < 14;

function seedFromPixels(points) {
  let h = 2166136261;
  for (let i = 0; i < points.length; i += Math.max(1, Math.floor(points.length / 64))) {
    h = Math.imul(h ^ Math.round(points[i][0] * 10 + points[i][1] * 3 + points[i][2]), 16777619) >>> 0;
  }
  return h || 1;
}

function kmeans(points, k, seed) {
  const rng = mulberry32(seed);
  // k-means++ start, with a mild lean towards colourful points so a pale photo still gives a lively palette.
  const centres = [points[Math.floor(rng() * points.length)].slice()];
  while (centres.length < k) {
    const weights = points.map(p => {
      const near = Math.min(...centres.map(c => dist2(p, c)));
      return near * (1 + chromaOf(p) / 40);
    });
    const total = weights.reduce((s, w) => s + w, 0);
    if (total <= 0) break;
    let pick = rng() * total;
    let index = 0;
    while (index < weights.length - 1 && pick > weights[index]) { pick -= weights[index]; index += 1; }
    centres.push(points[index].slice());
  }
  const owner = new Int32Array(points.length);
  for (let round = 0; round < 14; round += 1) {
    let moved = false;
    for (let i = 0; i < points.length; i += 1) {
      let best = 0; let bestD = Infinity;
      for (let c = 0; c < centres.length; c += 1) {
        const d = dist2(points[i], centres[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (owner[i] !== best) { owner[i] = best; moved = true; }
    }
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < points.length; i += 1) {
      const s = sums[owner[i]];
      s[0] += points[i][0]; s[1] += points[i][1]; s[2] += points[i][2]; s[3] += 1;
    }
    sums.forEach((s, c) => { if (s[3]) centres[c] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
    if (!moved) break;
  }
  const sizes = centres.map(() => 0);
  for (let i = 0; i < points.length; i += 1) sizes[owner[i]] += 1;
  return centres.map((lab, c) => ({ lab, size: sizes[c] })).filter(c => c.size > 0);
}

function orderByHue(items) {
  const grey = items.filter(i => chromaOf(i.lab) < 8).sort((a, b) => a.lab[0] - b.lab[0]);
  const colour = items.filter(i => chromaOf(i.lab) >= 8).sort((a, b) => hueOf(a.lab) - hueOf(b.lab));
  if (colour.length > 2) {
    // Start the wheel after its widest empty stretch, so a sunset reads yellow to purple, not split mid-way.
    let gap = -1; let at = 0;
    colour.forEach((item, i) => {
      const next = colour[(i + 1) % colour.length];
      const span = (hueOf(next.lab) - hueOf(item.lab) + 360) % 360 || 360;
      if (span > gap) { gap = span; at = (i + 1) % colour.length; }
    });
    colour.push(...colour.splice(0, at));
  }
  return [...grey, ...colour];
}

/**
 * Up to `count` hex colours from RGBA pixel data, ordered by hue. The same
 * pixels always give the same answer. Returns [] for an empty picture and at
 * least two colours otherwise (a one-colour photo gives a darker and a lighter
 * shade of it).
 */
export function coloursFromPixels(data, { count = PHOTO_COLOURS } = {}) {
  const all = [];
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    all.push(rgbToLab(data[i], data[i + 1], data[i + 2]));
  }
  if (!all.length) return [];
  const kept = all.filter(lab => !isNearBlack(lab) && !isNearWhite(lab));
  const points = kept.length >= all.length * 0.25 ? kept : all;
  const k = Math.min(count + 1, Math.max(2, new Set(points.map(p => p.map(Math.round).join(','))).size));
  let clusters = kmeans(points, k, seedFromPixels(points));
  // Merge look-alikes (closer than a clear difference), the larger one absorbing the smaller.
  clusters.sort((a, b) => b.size - a.size);
  const merged = [];
  for (const cluster of clusters) {
    const twin = merged.find(m => Math.sqrt(dist2(m.lab, cluster.lab)) < 14);
    if (twin) {
      const total = twin.size + cluster.size;
      twin.lab = twin.lab.map((v, n) => (v * twin.size + cluster.lab[n] * cluster.size) / total);
      twin.size = total;
    } else merged.push({ ...cluster });
  }
  clusters = merged;
  // Keep the most colourful and most present: score is share of the picture, lifted by how vivid it is.
  const score = c => c.size * (1 + chromaOf(c.lab) / 30);
  clusters = clusters.sort((a, b) => score(b) - score(a)).slice(0, count);
  if (clusters.length < 2) {
    const [L, a, b] = clusters[0].lab;
    clusters = [{ lab: [Math.max(8, L - 22), a, b], size: 1 }, { lab: [Math.min(94, L + 22), a, b], size: 1 }];
  }
  return orderByHue(clusters).map(c => rgbToHex(labToRgb(c.lab)));
}

/** Pixels of a decoded image at about 96 px on the long side, from a canvas-like drawer. Browser only. */
export function downscaleSize(width, height, longSide = PHOTO_SIZE) {
  const scale = Math.min(1, longSide / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The recipe a "Make a swatch" button saves: the gentle still-glow drift in
 * these colours (one slow layer, gallery pace). The seed follows the colours,
 * so the same photo twice makes the same swatch.
 */
export function photoRecipe(colours) {
  const palette = (colours || []).filter(c => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8);
  if (palette.length < 2) return null;
  let seed = 7;
  for (const c of palette) for (let i = 1; i < 7; i += 1) seed = (Math.imul(seed, 31) + c.charCodeAt(i)) >>> 0;
  const recipe = starterRecipe('still-glow', palette);
  return recipe ? { ...recipe, seed: (seed % 0xfffff) + 1 } : null;
}
