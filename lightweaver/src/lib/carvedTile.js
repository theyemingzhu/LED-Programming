// The library's tiles: every pattern on the open piece's own lines, as a still that is
// painted once, and the same drawing again and again for the tile that moves.
import { carvedGeometry, drawCarvedTile } from './carvedPiece.js';
import { renderTileShapePixels } from './patternTileShape.js';

const TILE_LIGHTS = 420;
const MOMENTS = [1.7, 3.1, 5.3, 8.9, 14.3, 21, 30, 43, 57];
const STILLS = 600;
const best = new Map();

// Give a new main picture up to 100 ms ahead of decorative animation.
// Share the limit across hover changes; never delay a tile's first paint.
export function createTileYield(readPress) {
  let held, until;
  return (now, painted) => {
    const press = readPress();
    if (!press?.awaitingFrame) { held = null; return false; }
    if (held !== press) { held = press; until = now + 100; }
    return painted && now < until;
  };
}

const sameList = (a, b, same) => a.length === b.length && a.every((value, i) => same(value, b[i]));
const samePoint = (a, b) => a.x === b?.x && a.y === b?.y;

// Each project revision supplies a new preview strip, even when only the look
// changed. Snapshot only the drawing inputs; a sparse slot can be filled later.
export function createTilePieceSelector() {
  let last;
  let piece;
  return strip => {
    const pts = Array.isArray(strip?.pts) ? strip.pts : [];
    const offIndexes = Array.from(strip?.offIndexes || []);
    const twins = Array.isArray(strip?.twins) ? strip.twins.filter(Boolean) : [];
    if (last && sameList(last.pts, pts, samePoint)
      && sameList(last.offIndexes, offIndexes, Object.is)
      && sameList(last.twins, twins, (a, b) => a.of === b.of && samePoint(a, b))) return piece;
    last = {
      pts: Array.from(pts, point => ({ x: point?.x, y: point?.y })),
      offIndexes,
      twins: twins.map(({ x, y, of }) => ({ x, y, of })),
    };
    piece = tilePiece(pts, { offIndexes, twins });
    return piece;
  };
}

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
