// The dots of one Explore tile: where every light of the artwork sits, and for
// the lights the visit plays on, how far along its run each one is. Pure.
//
// A target layer plays as ONE run along all its strips in listed order (the
// card plays a layer as a continuous zone), so progress is counted across the
// strips of the layer, not per strip. A strip target is a run of its own.
// Lights outside the scope are drawn dim and never change.

import { isTwin } from '../../../lib/stripTwins.js';
import { findLayer, stripIdsIn } from '../../../lib/groupings.js';

const pixelsOf = strip => (Array.isArray(strip?.pixels) ? strip.pixels : Array.isArray(strip?.pts) ? strip.pts : []);

/**
 * { runs: [{ dots: [{ x, y, p, index }], twins: [{ x, y, of }] }], rest: [{ x, y }], box: { x, y, w, h }, spacing }
 * A twin light copies the colour of its run's dot number `of` (lib/stripTwins.js).
 * `maxDots` caps the animated dots per tile and the dim ones; a run keeps its
 * first and last light and every k-th between, with p and index still along
 * the run's FULL length so a thinned tile shows the same picture.
 */
export function buildExploreGeometry({ strips = [], grouping = null, targets = [], maxDots = 220 } = {}) {
  const byId = new Map(strips.map(strip => [strip.id, strip]));
  const scoped = new Set();
  const runs = [];
  for (const target of targets) {
    const ids = target.kind === 'layer' ? stripIdsIn(findLayer(grouping, target.id)) : [target.id];
    const pixels = [];
    const starts = new Map();
    for (const id of ids) {
      if (scoped.has(id) || !byId.has(id)) continue;
      scoped.add(id);
      starts.set(id, pixels.length);
      pixels.push(...pixelsOf(byId.get(id)));
    }
    if (!pixels.length) continue;
    const total = pixels.length;
    const step = Math.max(1, Math.ceil(total / maxDots));
    const dots = [];
    for (let i = 0; i < total; i += step) dots.push({ x: Number(pixels[i].x) || 0, y: Number(pixels[i].y) || 0, p: total > 1 ? i / (total - 1) : 0.5, index: i });
    const last = total - 1;
    if (last % step !== 0) dots.push({ x: Number(pixels[last].x) || 0, y: Number(pixels[last].y) || 0, p: 1, index: last });
    const twins = strips.filter(strip => isTwin(strip) && starts.has(strip.twinOf)).flatMap(twin => {
      scoped.add(twin.id);
      const own = pixelsOf(twin); const start = starts.get(twin.twinOf);
      return dots.flatMap((dot, of) => { const place = own[dot.index - start]; return place ? [{ x: Number(place.x) || 0, y: Number(place.y) || 0, of }] : []; });
    });
    runs.push({ dots, twins, total });
  }
  const restPixels = strips.filter(strip => !scoped.has(strip.id)).flatMap(pixelsOf);
  const restStep = Math.max(1, Math.ceil(restPixels.length / maxDots));
  const rest = restPixels.filter((_, i) => i % restStep === 0).map(pixel => ({ x: Number(pixel.x) || 0, y: Number(pixel.y) || 0 }));
  const all = [...runs.flatMap(run => [...run.dots, ...run.twins]), ...rest];
  if (!all.length) return { runs, rest, box: { x: 0, y: 0, w: 1, h: 1 }, spacing: 1 };
  const xs = all.map(dot => dot.x); const ys = all.map(dot => dot.y);
  const x = Math.min(...xs); const y = Math.min(...ys);
  const box = { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) };
  // Typical gap between neighbouring lights, from the first strips' real pixels.
  const gaps = [];
  for (const strip of strips.slice(0, 12)) {
    const pixels = pixelsOf(strip);
    for (let i = 1; i < pixels.length && gaps.length < 400; i += 1) gaps.push(Math.hypot(pixels[i].x - pixels[i - 1].x, pixels[i].y - pixels[i - 1].y));
  }
  gaps.sort((a, b) => a - b);
  return { runs, rest, box, spacing: gaps.length ? gaps[Math.floor(gaps.length / 2)] || 1 : 1 };
}

/** Where a geometry box lands in a w by h tile: { scale, ox, oy }, centred with `pad` around. */
export function fitBox(box, width, height, pad = 10) {
  const scale = Math.max(0.0001, Math.min((width - 2 * pad) / box.w, (height - 2 * pad) / box.h));
  return { scale, ox: (width - box.w * scale) / 2 - box.x * scale, oy: (height - box.h * scale) / 2 - box.y * scale };
}
