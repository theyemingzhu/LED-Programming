// "Same light on the other side": two strips wired to one output, drawn once.
// Studio adds a twin (lib/stripTwins.js) mirrored across the middle of the piece.
// This file finds that middle from the drawing, so nobody has to aim a line.
import { isTwin, makeTwinStrip, physicalStrips, reflectMatrix, twinsOfStrip } from './stripTwins.js';

// 'across': the twin is on the left or right. 'down': it is above or below.
export const OTHER_SIDES = ['across', 'down'];

const finite = pixel => Number.isFinite(pixel?.x) && Number.isFinite(pixel?.y);
const pixelsOf = strip => (strip?.pixels || []).filter(finite);
const middle = values => {
  let low = Infinity; let high = -Infinity;
  for (const value of values) { if (value < low) low = value; if (value > high) high = value; }
  return (low + high) / 2;
};
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

function thinned(points, most = 400) {
  const step = Math.max(1, Math.ceil(points.length / most));
  return step === 1 ? points : points.filter((_, index) => index % step === 0);
}

// How well `points` land on `targets` when mirrored at `at`: 1 is exactly, 0 is nowhere near.
function mirrorScorer(points, targets, key, reach) {
  const cells = new Map();
  const cell = value => Math.floor(value / reach);
  for (const point of targets) {
    const id = `${cell(point.x)},${cell(point.y)}`;
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(point);
  }
  const sample = thinned(points);
  return at => {
    let sum = 0;
    for (const point of sample) {
      const x = key === 'x' ? 2 * at - point.x : point.x;
      const y = key === 'y' ? 2 * at - point.y : point.y;
      let near = reach;
      for (let i = cell(x) - 1; i <= cell(x) + 1; i += 1) {
        for (let j = cell(y) - 1; j <= cell(y) + 1; j += 1) {
          for (const other of cells.get(`${i},${j}`) || []) near = Math.min(near, Math.hypot(other.x - x, other.y - y));
        }
      }
      sum += 1 - near / reach;
    }
    return sample.length ? sum / sample.length : 0;
  };
}

function reachOf(points) {
  const xs = points.map(point => point.x); const ys = points.map(point => point.y);
  const spread = values => (Math.max(...values) - Math.min(...values));
  return Math.max(spread(xs), spread(ys)) * 0.03 || 1;
}

// Where the middle line of the piece is, as { at, matched }. The other strips decide:
// the line that best lays them onto each other wins. With nothing to
// match, it is the middle of the artboard. `artboard` is { x, y, w, h }.
export function middleLine(strips, stripId, side, artboard) {
  const key = side === 'down' ? 'y' : 'x';
  const board = artboard && Number.isFinite(artboard.w) && artboard.w > 0
    ? (key === 'x' ? artboard.x + artboard.w / 2 : artboard.y + artboard.h / 2) : null;
  const own = pixelsOf((strips || []).find(strip => strip.id === stripId));
  const others = physicalStrips(strips || []).filter(strip => strip.id !== stripId).map(pixelsOf).filter(list => list.length);
  const all = others.flat();
  const fallback = board ?? (own.length || all.length ? middle([...own, ...all].map(point => point[key])) : 0);
  if (!all.length) return { at: fallback, matched: false };

  const centres = others.map(list => ({ count: list.length, at: mean(list.map(point => point[key])) }));
  const candidates = new Set([fallback, middle(all.map(point => point[key])), ...centres.map(centre => centre.at)]);
  // Two strips that mirror each other have the middle line halfway between them.
  const pairs = centres.slice(0, 40);
  pairs.forEach((a, index) => pairs.slice(index + 1).forEach(b => {
    if (Math.abs(a.count - b.count) <= Math.max(2, 0.15 * Math.max(a.count, b.count))) candidates.add((a.at + b.at) / 2);
  }));
  const score = mirrorScorer(all, all, key, reachOf(all));
  let best = null;
  for (const at of candidates) {
    const value = score(at);
    const closer = best && Math.abs(value - best.value) < 1e-6 && Math.abs(at - fallback) < Math.abs(best.at - fallback);
    if (!best || value > best.value + 1e-6 || closer) best = { at, value };
  }
  return best.value >= 0.4 ? { at: best.at, matched: true } : { at: fallback, matched: false };
}

export const middleLineAsReflect = (at, side) => (side === 'down'
  ? { point: { x: 0, y: at }, angle: 0 } : { point: { x: at, y: 0 }, angle: 90 });

// Why there is no other side to draw, or ''. A strip along the middle line would land on itself.
export function otherSideReason(strip, at, side) {
  const own = pixelsOf(strip);
  if (!own.length) return 'This strip has no lights drawn yet.';
  const score = mirrorScorer(own, own, side === 'down' ? 'y' : 'x', reachOf(own));
  return score(at) > 0.85 ? 'This strip lies on the middle line, so its other side is itself.' : '';
}

// Which way the strip's twin was mirrored: 'across', 'down', 'placed' (somewhere else) or 'off'.
export function otherSideOf(strips, stripId) {
  const twin = twinsOfStrip(strips, stripId)[0];
  if (!twin) return 'off';
  const a = pixelsOf((strips || []).find(strip => strip.id === stripId));
  const b = pixelsOf(twin);
  if (!a.length || a.length !== b.length) return 'placed';
  const slack = reachOf(a) / 10;
  const steady = values => Math.max(...values) - Math.min(...values) <= slack;
  if (steady(a.map((point, i) => point.x + b[i].x)) && steady(a.map((point, i) => point.y - b[i].y))) return 'across';
  if (steady(a.map((point, i) => point.y + b[i].y)) && steady(a.map((point, i) => point.x - b[i].x))) return 'down';
  return 'placed';
}

// The strips with the other side of `stripId` drawn ('across' or 'down') or taken away ('off').
// Returns { strips, twinId } or { error }. A strip keeps one twin here: a new side replaces the old one.
export function withOtherSide(strips, stripId, side, { artboard, newId }) {
  const source = (strips || []).find(strip => strip.id === stripId);
  if (!source || isTwin(source)) return { error: 'This strip has no other side to set.' };
  const old = twinsOfStrip(strips, stripId);
  const rest = strips.filter(strip => !old.includes(strip));
  if (side === 'off') return { strips: rest, twinId: null };
  if (!OTHER_SIDES.includes(side)) return { error: 'This strip has no other side to set.' };
  const { at } = middleLine(strips, stripId, side, artboard);
  const error = otherSideReason(source, at, side);
  if (error) return { error };
  const line = middleLineAsReflect(at, side);
  const twin = makeTwinStrip(source, reflectMatrix(line.point, line.angle), {
    id: old[0]?.id || newId, name: old[0]?.name || `${source.name} twin`,
  });
  return { strips: rest.flatMap(strip => (strip.id === stripId ? [strip, twin] : [strip])), twinId: twin.id };
}
