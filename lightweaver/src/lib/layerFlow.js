// How light travels through a layer in space (see `flow` in groupings.js).
// Pure maths, no React: given a flow and the artwork positions of a layer's
// lights, say where each light sits along the flow, and lay out a short virtual
// line the pattern can be drawn on.

import { cleanFlowPath, groupingLines } from './groupings.js';

const TAU = Math.PI * 2;

export const MAX_FLOW_SAMPLES = 256;

function boundsOf(pixels) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const { x, y } of pixels) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return pixels.length ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

// The middle of the lights' bounding box.
export function automaticCentre(pixels) {
  const b = boundsOf(pixels);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

export const flowCentre = (flow, pixels) => (flow?.centre && Number.isFinite(flow.centre.x) && Number.isFinite(flow.centre.y)
  ? { x: flow.centre.x, y: flow.centre.y }
  : automaticCentre(pixels));

// Unit direction of a straight flow. 0 degrees runs left to right, 90 top to
// bottom (the canvas y axis points down), 270 bottom to top.
export function flowDirection(flow) {
  const angle = ((Number(flow?.angle) || 0) * Math.PI) / 180;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

// The points of a drawn path, or null when none is drawn yet.
export const flowPathPoints = flow => (flow?.kind === 'path' ? cleanFlowPath(flow.path) : null);

// Running length at each point of a line, and its total.
function measure(points) {
  const at = [0];
  for (let index = 1; index < points.length; index++) {
    at.push(at[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  return { at, total: at[at.length - 1] };
}

// Where a point lands on a drawn line, as a share of the line's length: the
// nearest spot on the nearest segment.
function shareAlong(point, points, lengths) {
  let best = Infinity; let bestAt = 0;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]; const b = points[index];
    const dx = b.x - a.x; const dy = b.y - a.y;
    const square = dx * dx + dy * dy;
    const t = square > 1e-12 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / square)) : 0;
    const gap = Math.hypot(a.x + dx * t - point.x, a.y + dy * t - point.y);
    if (gap < best - 1e-9) { best = gap; bestAt = lengths.at[index - 1] + t * Math.sqrt(square); }
  }
  return lengths.total > 1e-9 ? bestAt / lengths.total : 0;
}

// The spot a share of the way along a drawn line.
function pointAlong(share, points, lengths) {
  const target = Math.min(1, Math.max(0, share)) * lengths.total;
  for (let index = 1; index < points.length; index++) {
    if (lengths.at[index] >= target || index === points.length - 1) {
      const span = lengths.at[index] - lengths.at[index - 1];
      const t = span > 1e-9 ? Math.min(1, Math.max(0, (target - lengths.at[index - 1]) / span)) : 0;
      const a = points[index - 1]; const b = points[index];
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
  }
  return { ...points[0] };
}

// One number per pixel in 0..1: where the pixel sits along the flow, before
// repeats and reverse. Straight: its projection onto the direction, min..max of
// the given pixels. Centre: its distance from the centre over the farthest
// distance. Around: its angle around the centre as a share of a full turn,
// starting at the top and going clockwise. Drawn path: the share of the line's
// length at the spot on the line nearest the pixel; with no line drawn yet,
// the pixel's place along the wire.
export function flowCoordinates(flow, pixels) {
  if (!flow || !pixels.length) return pixels.map(() => 0);
  if (flow.kind === 'path') {
    const points = flowPathPoints(flow);
    if (!points) return pixels.map((_, index) => (pixels.length > 1 ? index / (pixels.length - 1) : 0));
    const lengths = measure(points);
    return pixels.map(pixel => shareAlong(pixel, points, lengths));
  }
  if (flow.kind === 'straight') {
    const d = flowDirection(flow);
    const along = pixels.map(({ x, y }) => x * d.x + y * d.y);
    const lo = Math.min(...along);
    const span = Math.max(...along) - lo;
    return along.map(value => (span > 1e-9 ? (value - lo) / span : 0));
  }
  const c = flowCentre(flow, pixels);
  if (flow.kind === 'centre') {
    const far = pixels.map(({ x, y }) => Math.hypot(x - c.x, y - c.y));
    const max = Math.max(...far);
    return far.map(value => (max > 1e-9 ? value / max : 0));
  }
  if (flow.kind === 'around') {
    return pixels.map(({ x, y }) => {
      if (Math.abs(x - c.x) < 1e-9 && Math.abs(y - c.y) < 1e-9) return 0;
      // Screen y points down, so "up" is -y. atan2(dx, -dy) is 0 at the top
      // and grows clockwise.
      const turn = Math.atan2(x - c.x, -(y - c.y)) / TAU;
      const wrapped = turn - Math.floor(turn);
      return wrapped >= 1 ? 0 : wrapped;
    });
  }
  return pixels.map(() => 0);
}

// Repeats and reverse applied to a coordinate: 0..1 in, 0..1 out. Repeats runs
// the pattern that many times along the flow (a saw tooth; the far end of the
// flow is the end of the last repeat).
export function flowPhase(coordinate, { repeats = 1, reverse = false } = {}) {
  const count = Math.min(8, Math.max(1, Math.round(Number(repeats)) || 1));
  const base = Math.min(1, Math.max(0, coordinate));
  const t = reverse ? 1 - base : base;
  const scaled = t * count;
  if (scaled >= count) return 1;
  const phase = scaled - Math.floor(scaled);
  return phase;
}

// How many virtual samples a layer's pattern is drawn on.
export const flowSampleCount = lightCount => Math.min(MAX_FLOW_SAMPLES, Math.max(2, Math.round(lightCount) || 0));

// Which of the K virtual samples a coordinate lands on.
export function flowSampleIndex(coordinate, samples, options = {}) {
  return Math.round(flowPhase(coordinate, options) * (samples - 1));
}

// The sample index of every pixel at once.
export function flowIndexes(flow, pixels, samples = flowSampleCount(pixels.length)) {
  const options = { repeats: flow?.repeats, reverse: flow?.reverse === true };
  return flowCoordinates(flow, pixels).map(value => flowSampleIndex(value, samples, options));
}

// Positions for the K virtual samples, so patterns that read x/y still draw
// something that matches the flow. Straight: a line through the middle of the
// lights along the direction. Centre: a line from the centre outwards. Around:
// a circle round the centre, starting at the top.
export function flowSamplePositions(flow, pixels, samples = flowSampleCount(pixels.length)) {
  const at = index => (samples > 1 ? index / (samples - 1) : 0);
  const b = boundsOf(pixels);
  const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  if (flow?.kind === 'path') {
    const points = flowPathPoints(flow);
    if (!points) {
      return Array.from({ length: samples }, (_, index) => ({ ...(pixels[Math.round(at(index) * (pixels.length - 1))] || middle) }));
    }
    const lengths = measure(points);
    return Array.from({ length: samples }, (_, index) => pointAlong(at(index), points, lengths));
  }
  if (flow?.kind === 'straight') {
    const d = flowDirection(flow);
    const along = pixels.map(({ x, y }) => x * d.x + y * d.y);
    const lo = Math.min(...along);
    const hi = Math.max(...along);
    const centreAlong = middle.x * d.x + middle.y * d.y;
    return Array.from({ length: samples }, (_, index) => {
      const offset = lo + at(index) * (hi - lo) - centreAlong;
      return { x: middle.x + d.x * offset, y: middle.y + d.y * offset };
    });
  }
  const c = flowCentre(flow, pixels);
  const reach = Math.max(1e-6, ...pixels.map(({ x, y }) => Math.hypot(x - c.x, y - c.y)));
  if (flow?.kind === 'centre') {
    return Array.from({ length: samples }, (_, index) => ({ x: c.x + at(index) * reach, y: c.y }));
  }
  const radius = reach / 2;
  return Array.from({ length: samples }, (_, index) => {
    const turn = at(index) * TAU;
    return { x: c.x + Math.sin(turn) * radius, y: c.y - Math.cos(turn) * radius };
  });
}

// The artwork positions of the lights a layer's flow plays on: the strips that
// play in the layer's own line (the same ones the preview uses), in listed order.
// `grouping` is the arrangement, `strips` the project's strips with `pixels`.
export function flowLightPositions(grouping, layerId, strips) {
  const player = groupingLines(grouping).players.find(item => item.layer.id === layerId);
  if (!player) return [];
  const byId = new Map((strips || []).map(strip => [strip.id, strip]));
  return player.stripIds.flatMap(stripId => (byId.get(stripId)?.pixels || [])
    .map(pixel => ({ x: Number(pixel?.x) || 0, y: Number(pixel?.y) || 0 })));
}

// Handles for the canvas: where the arrow of a straight flow runs, and how far
// a centre flow reaches, or the drawn line (null points while none is drawn).
// Everything in artwork units.
export function flowGuide(flow, pixels) {
  if (flow?.kind === 'path') return { kind: 'path', points: flowPathPoints(flow) };
  const b = boundsOf(pixels);
  const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  if (flow?.kind === 'straight') {
    const d = flowDirection(flow);
    const along = pixels.map(({ x, y }) => (x - middle.x) * d.x + (y - middle.y) * d.y);
    const half = Math.max(1e-6, ...along.map(Math.abs));
    return { kind: 'straight', middle, direction: d, half };
  }
  const centre = flowCentre(flow, pixels);
  const reach = Math.max(1e-6, ...pixels.map(({ x, y }) => Math.hypot(x - centre.x, y - centre.y)));
  return { kind: flow?.kind || 'centre', centre, reach, automatic: !flow?.centre };
}
