// Moving, sizing and turning an overlay's frame the way Illustrator does, as
// plain arithmetic (the canvas component is canvas/PlacedLookOverlay.jsx).
// A frame is { x, y, halfWidth, halfHeight, turn } in artwork units, x and y
// its centre and turn in degrees. A handle is [i, j]: -1, 0 or 1 across and
// down, so [1, 1] is the bottom right corner and [0, -1] the top side.
import { defaultPlacedLookFrame } from './placedLook.js';

const rad = degrees => degrees * Math.PI / 180;
const rotate = (x, y, degrees) => {
  const c = Math.cos(rad(degrees));
  const s = Math.sin(rad(degrees));
  return { x: x * c - y * s, y: x * s + y * c };
};
export const wrapTurn = degrees => {
  const turn = ((degrees + 180) % 360 + 360) % 360 - 180;
  return turn === -180 ? 180 : turn;
};

/**
 * The frame while `handle` is pulled to `point` (artwork units). `start` is the
 * frame when the drag began. The opposite corner or side stays where it is;
 * with `fromCentre` (Alt) the centre does. `keepShape` (Shift) keeps the
 * proportions. No side gets shorter than twice `least`.
 */
export function resizeFrame(start, [i, j], point, { fromCentre = false, keepShape = false, least = 1 } = {}) {
  const { halfWidth: hw, halfHeight: hh, turn } = start;
  const at = rotate(point.x - start.x, point.y - start.y, -turn);
  const half = (sign, along, was) => {
    if (!sign) return was;
    return Math.max(least, fromCentre ? along * sign : (along * sign + was) / 2);
  };
  let w = half(i, at.x, hw);
  let h = half(j, at.y, hh);
  if (keepShape) {
    const scale = Math.max(i ? w / hw : 0, j ? h / hh : 0, least / hw, least / hh);
    w = hw * scale;
    h = hh * scale;
  }
  const moved = fromCentre ? { x: 0, y: 0 } : rotate(i * (w - hw), j * (h - hh), turn);
  return { ...start, x: start.x + moved.x, y: start.y + moved.y, halfWidth: w, halfHeight: h };
}

/** The turn for a drag round the centre from `from` to `to`; it settles on level and upright, and with `steps` (Shift) on every 15 degrees. */
export function turnFrame(start, from, to, { steps = false, free = false } = {}) {
  const angle = point => Math.atan2(point.y - start.y, point.x - start.x) * 180 / Math.PI;
  let turn = start.turn + angle(to) - angle(from);
  if (steps) turn = Math.round(turn / 15) * 15;
  else if (!free && Math.abs(turn - Math.round(turn / 90) * 90) < 3) turn = Math.round(turn / 90) * 90;
  return { ...start, turn: wrapTurn(turn) };
}

const boundsOf = points => {
  let box = null;
  for (const { x, y } of points || []) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    box = box ? { x1: Math.min(box.x1, x), x2: Math.max(box.x2, x), y1: Math.min(box.y1, y), y2: Math.max(box.y2, y) } : { x1: x, x2: x, y1: y, y2: y };
  }
  return box;
};

/**
 * What a frame snaps to: the sides and middle of every strip, of all of them
 * together, and of the artboard ({ x, y, w, h }). `pad` keeps a side that
 * lands on a strip just outside its lights, so the last light stays covered.
 */
export function snapGuides(strips = [], artboard = null, pad = 0) {
  const xs = new Set();
  const ys = new Set();
  const add = (box, room) => {
    if (!box) return;
    [box.x1 - room, (box.x1 + box.x2) / 2, box.x2 + room].forEach(value => xs.add(value));
    [box.y1 - room, (box.y1 + box.y2) / 2, box.y2 + room].forEach(value => ys.add(value));
  };
  const boxes = strips.map(strip => boundsOf(strip?.pixels)).filter(Boolean);
  boxes.forEach(box => add(box, pad));
  add(boundsOf(boxes.flatMap(box => [{ x: box.x1, y: box.y1 }, { x: box.x2, y: box.y2 }])), pad);
  if (artboard && artboard.w > 0 && artboard.h > 0) add({ x1: artboard.x, x2: artboard.x + artboard.w, y1: artboard.y, y2: artboard.y + artboard.h }, 0);
  return { xs: [...xs], ys: [...ys] };
}

const nearest = (values, guides, reach) => {
  let best = null;
  for (const value of values) for (const guide of guides) {
    const by = guide - value;
    if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, guide };
  }
  return best;
};
const level = turn => Math.abs(turn - Math.round(turn / 90) * 90) < 0.01;
// A frame's half sizes as they stand on the artwork (a quarter turn swaps them).
const standing = frame => (Math.abs(Math.round(frame.turn / 90)) % 2 ? [frame.halfHeight, frame.halfWidth] : [frame.halfWidth, frame.halfHeight]);

/** A moved frame, pulled onto the nearest guide within `reach`. `{ frame, lines: { x, y } }`; a turned frame snaps by its middle. */
export function snapMove(frame, guides, reach) {
  const [w, h] = standing(frame);
  const flat = level(frame.turn);
  const x = nearest(flat ? [frame.x - w, frame.x, frame.x + w] : [frame.x], guides.xs, reach);
  const y = nearest(flat ? [frame.y - h, frame.y, frame.y + h] : [frame.y], guides.ys, reach);
  return { frame: { ...frame, x: frame.x + (x?.by || 0), y: frame.y + (y?.by || 0) }, lines: { x: x?.guide ?? null, y: y?.guide ?? null } };
}

/** The pointer of a resize, pulled onto a guide on the axes `handle` moves. Only for a frame that is not turned. */
export function snapPoint(point, [i, j], turn, guides, reach) {
  if (Math.abs(turn) > 0.01) return { point, lines: { x: null, y: null } };
  const x = i ? nearest([point.x], guides.xs, reach) : null;
  const y = j ? nearest([point.y], guides.ys, reach) : null;
  return { point: { x: point.x + (x?.by || 0), y: point.y + (y?.by || 0) }, lines: { x: x?.guide ?? null, y: y?.guide ?? null } };
}

/** The picture with its frame round these strips, level again. */
export const fitFrame = (picture, strips) => ({ ...picture, frame: defaultPlacedLookFrame(strips) });
