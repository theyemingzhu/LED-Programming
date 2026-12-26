// The library's tiles: every pattern on the open piece's own lines, as a still that is
// painted once, and the same drawing again and again for the tile that moves.
import { carvedGeometry, drawCarvedTile } from './carvedPiece.js';
import { renderTileShapePixels } from './patternTileShape.js';

const TILE_LIGHTS = 420;
const MOMENTS = [1.7, 3.1, 5.3, 8.9, 14.3, 21, 30, 43, 57];
const STILLS = 600;
const best = new Map();

/** The piece as the tiles need it, from its lights in wiring order. Null without places. */
export function tilePiece(pts, { offIndexes = [], twins = [] } = {}) {
  const off = new Set(offIndexes);
  const placed = (Array.isArray(pts) ? pts : []).filter((pt, i) => pt && !off.has(i)
    && [pt.x, pt.y].every(value => value !== null && value !== '' && Number.isFinite(Number(value))));
  const place = new Map(placed.map((pt, i) => [pt, i]));
  const copies = twins.filter(twin => place.has(pts[twin.of]));
  const geometry = placed.length > 1 ? carvedGeometry([placed, copies], { most: TILE_LIGHTS }) : null;
  if (!geometry) return null;
  const real = geometry.lights.filter(({ i }) => i < placed.length);
  const points = real.map(({ x, y, i }) => ({ x, y, p: i / (placed.length - 1), i }));
  // A small picture leaves lights out, so a twin light takes the drawn one nearest to the light it copies.
  for (const { x, y, i } of geometry.lights) {
    if (i < placed.length) continue;
    const source = place.get(pts[copies[i - placed.length].of]);
    let of = 0;
    points.slice(0, real.length).forEach((point, k) => { if (Math.abs(point.i - source) < Math.abs(points[of].i - source)) of = k; });
    points.push({ x, y, p: points[of].p, i, of });
  }
  return { geometry, points };
}

function colorsAt(look, points, t) {
  const pixels = renderTileShapePixels({ ...look, points, t });
  if (!pixels) return null;
  const colors = [];
  points.forEach((point, i) => { colors[point.i] = pixels[i]; });
  return colors;
}

/** The fullest of a few moments, so that a picture never shows a pattern while it rests. */
export function fullMoment(look, piece) {
  const key = `${look.patternId}|${look.palette.join()}|${piece.geometry.key}`;
  if (best.has(key)) return best.get(key);
  const step = Math.max(1, Math.floor(piece.points.length / 90));
  const some = piece.points.filter((point, i) => point.of === undefined && i % step === 0);
  let found = { sum: -1, t: MOMENTS[0] };
  for (const t of MOMENTS) {
    const sum = renderTileShapePixels({ ...look, points: some, t })?.reduce((all, c) => all + c.r + c.g + c.b, 0) ?? -1;
    if (sum > found.sum * 1.15) found = { sum, t };
  }
  if (best.size >= STILLS) best.delete(best.keys().next().value);
  best.set(key, found.t);
  return found.t;
}

/** Paints one tile. False when the pattern has nothing to run. */
export function paintTile(ctx, look, piece, t) {
  const colors = colorsAt(look, piece.points, t);
  if (colors) drawCarvedTile(ctx, piece.geometry, colors);
  return Boolean(colors);
}

// Stills are painted one at a time, so a library of tiles never holds up the page.
const waiting = new Set();
let timer = 0;
function next() {
  const [paint] = waiting;
  waiting.delete(paint);
  paint?.();
  timer = waiting.size ? setTimeout(next, 0) : 0;
}

/** Asks for a turn to paint. Returns the way to give the turn back. */
export function queueStill(paint) {
  waiting.add(paint);
  timer ||= setTimeout(next, 0);
  return () => waiting.delete(paint);
}
