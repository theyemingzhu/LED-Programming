// Finds the other side of the artwork for the Mirror button in Layout: which
// layer is the reflection of the selected one, in which order its strips line
// up with it, and which way round it plays. Geometry only; the link itself is
// setLayerMirror in lib/groupings.js.
//
// Two layers are reflections when one, flipped over the line halfway between
// their centres, lies on the other. How the strips are cut up or numbered does
// not matter: 44 lights on one side match 28 and 16 on the other.

import { allLayers, canMirror, isKaleidoscope, stripIdsIn } from './groupings.js';

// Mean distance to the nearest light, as a share of the two layers' size.
const MATCH_TOLERANCE = 0.05;
const MIN_COUNT_RATIO = 0.6;
const SAMPLES = 96;
// Another strip order must line up clearly better than the one in the list.
const REORDER_GAIN = 0.8;
// A card part holds six runs of wiring, so a longer layer keeps its order.
const MAX_REORDER = 6;

const good = point => Number.isFinite(point?.x) && Number.isFinite(point?.y);
const lineOf = (stripIds, stripById) => stripIds.flatMap(id => (stripById.get(id)?.pixels || []).filter(good));
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const sampled = points => (points.length <= SAMPLES ? points
  : Array.from({ length: SAMPLES }, (_, index) => points[Math.round(index * (points.length - 1) / (SAMPLES - 1))]));
const centreOf = points => ({ x: mean(points.map(point => point.x)), y: mean(points.map(point => point.y)) });
const nearest = (point, points) => points.reduce((best, other) => Math.min(best, Math.hypot(other.x - point.x, other.y - point.y)), Infinity);
const spanOf = points => {
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};

// The source's lights flipped over the line halfway to the copy, or null when
// both have the same centre and there is no such line.
function reflected(source, copy) {
  const a = centreOf(source);
  const b = centreOf(copy);
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(gap > 1e-6)) return null;
  const n = { x: (b.x - a.x) / gap, y: (b.y - a.y) / gap };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return source.map(point => {
    const d = (point.x - mid.x) * n.x + (point.y - mid.y) * n.y;
    return { x: point.x - 2 * d * n.x, y: point.y - 2 * d * n.y };
  });
}

/** How far two lines are from being reflections, as a share of their size: 0 is exact, Infinity is not at all. */
export function reflectionError(source, copy) {
  if (source.length < 2 || copy.length < 2) return Infinity;
  if (Math.min(source.length, copy.length) / Math.max(source.length, copy.length) < MIN_COUNT_RATIO) return Infinity;
  const image = reflected(source, copy);
  const span = Math.max(spanOf(source), spanOf(copy));
  if (!image || !(span > 0)) return Infinity;
  const from = sampled(image);
  const to = sampled(copy);
  return (mean(from.map(point => nearest(point, to))) + mean(to.map(point => nearest(point, from)))) / 2 / span;
}

/**
 * The layer that is the other side of `layerId`, or null: { layerId, error }.
 * Only layers that may mirror it are looked at, and the closest match wins.
 */
export function findMirrorPartner(grouping, layerId, stripById) {
  const layers = allLayers(grouping?.layers || []);
  const source = layers.find(layer => layer.id === layerId);
  if (!source || isKaleidoscope(source)) return null;
  const line = lineOf(stripIdsIn(source), stripById);
  let best = null;
  for (const layer of layers) {
    if (!canMirror(grouping, layer.id, layerId)) continue;
    const error = reflectionError(line, lineOf(stripIdsIn(layer), stripById));
    if (error <= MATCH_TOLERANCE && (!best || error < best.error - 1e-9)) best = { layerId: layer.id, error };
  }
  return best;
}

/**
 * How `copy` should play to look like a reflection of `source`:
 * { flip, order }. `order` lists its strips when another order lines up clearly
 * better, else null.
 */
export function mirrorFit(source, copy, stripById) {
  const image = reflected(...[source, copy].map(layer => lineOf(stripIdsIn(layer), stripById)).map(line => (line.length ? line : [{ x: 0, y: 0 }])));
  const stripIds = stripIdsIn(copy);
  if (!image || image.length < 2) return { flip: false, order: null };
  // Distance between lights that share a place along the two lines.
  const cost = (ids, flip) => {
    const line = lineOf(ids, stripById);
    return mean(Array.from({ length: SAMPLES }, (_, index) => {
      const t = index / (SAMPLES - 1);
      const from = image[Math.round(t * (image.length - 1))];
      const to = line[Math.round((flip ? 1 - t : t) * (line.length - 1))];
      return Math.hypot(from.x - to.x, from.y - to.y);
    }));
  };
  const listed = [false, true].map(flip => ({ flip, order: null, cost: cost(stripIds, flip) }));
  let best = listed[1].cost < listed[0].cost ? listed[1] : listed[0];
  const plain = copy.children.every(node => typeof node.stripId === 'string');
  if (plain && stripIds.length > 1 && stripIds.length <= MAX_REORDER) {
    // Where along the source each strip lies.
    const place = new Map(stripIds.map(id => {
      const points = lineOf([id], stripById);
      return [id, points.length ? mean(points.map(point => {
        let at = 0;
        image.forEach((other, index) => { if (Math.hypot(other.x - point.x, other.y - point.y) < Math.hypot(image[at].x - point.x, image[at].y - point.y)) at = index; });
        return at;
      })) : Infinity];
    }));
    const along = [...stripIds].sort((a, b) => place.get(a) - place.get(b));
    for (const order of [along, [...along].reverse()]) {
      for (const flip of [false, true]) {
        const found = { flip, order, cost: cost(order, flip) };
        if (found.cost < (best.order ? best.cost : best.cost * REORDER_GAIN)) best = found;
      }
    }
  }
  return { flip: best.flip, order: best.order };
}
