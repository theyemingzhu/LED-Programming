// Rotate and flip strip geometry — pure number and string math, no DOM.
//
// A strip is drawn at: screen point = path point + (strip.x, strip.y). A
// transform here acts on SCREEN points (about a screen centre). It is carried
// into the strip as: the path is rewritten in its own coordinates, the offset
// x/y stays, and every stored pixel is moved by the same transform. LED order,
// the reversed flag, pixel counts and every other field are left alone.

import { walkPath } from './stripScale.js';

const fmt = n => Number.parseFloat(Number(n).toFixed(4)).toString();
const SNAP_STEP_DEG = 15;

// x' = a·x + c·y + e,  y' = b·x + d·y + f
export function rotateMatrix(radians, centre = { x: 0, y: 0 }) {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    a: cos, b: sin, c: -sin, d: cos,
    e: centre.x - (cos * centre.x - sin * centre.y),
    f: centre.y - (sin * centre.x + cos * centre.y),
  };
}

// Mirror across the vertical line through the centre ('horizontal' flip) or
// across the horizontal line through it ('vertical' flip).
export function flipMatrix(axis, centre = { x: 0, y: 0 }) {
  if (axis === 'vertical') return { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * centre.y };
  return { a: -1, b: 0, c: 0, d: 1, e: 2 * centre.x, f: 0 };
}

export function applyMatrix(m, point) {
  return { x: m.a * point.x + m.c * point.y + m.e, y: m.b * point.x + m.d * point.y + m.f };
}

export function rotatePoint(point, centre, radians) {
  return applyMatrix(rotateMatrix(radians, centre), point);
}

// Snap an angle in degrees to 15 degree steps.
export function snapAngleDeg(degrees, step = SNAP_STEP_DEG) {
  return Math.round(degrees / step) * step;
}

// The same transform expressed for a strip's own path coordinates.
function intoPathSpace(m, ox, oy) {
  return {
    ...m,
    e: m.a * ox + m.c * oy + m.e - ox,
    f: m.b * ox + m.d * oy + m.f - oy,
  };
}

// Rewrite a path string under an orthogonal matrix (rotation or mirror). The
// result is absolute commands only; H and V become L, arcs keep their flags
// (the sweep flips under a mirror).
export function transformPathData(d, m) {
  if (typeof d !== 'string' || !d.trim()) return d;
  const det = m.a * m.d - m.b * m.c;
  const phi = Math.atan2(m.b, m.a) * 180 / Math.PI;
  const out = [];
  let curX = 0; let curY = 0; let startX = 0; let startY = 0;
  const pt = (x, y) => { const p = applyMatrix(m, { x, y }); return [fmt(p.x), fmt(p.y)]; };
  walkPath(d, (cmd, nums, firstMoveto) => {
    const upper = cmd.toUpperCase();
    const absolute = cmd === upper || firstMoveto;
    if (upper === 'Z') { out.push('Z'); curX = startX; curY = startY; return; }
    const abs = (x, y) => (absolute ? [x, y] : [curX + x, curY + y]);
    if (upper === 'H') {
      curX = absolute ? nums[0] : curX + nums[0];
      out.push('L', ...pt(curX, curY));
    } else if (upper === 'V') {
      curY = absolute ? nums[0] : curY + nums[0];
      out.push('L', ...pt(curX, curY));
    } else if (upper === 'A') {
      const [ex, ey] = abs(nums[5], nums[6]);
      // An ellipse turned half a circle is the same ellipse, so keep it in [0, 180).
      const turned = det < 0 ? phi - nums[2] : nums[2] + phi;
      const rotation = ((turned % 180) + 180) % 180;
      const sweep = det < 0 ? 1 - nums[4] : nums[4];
      out.push('A', fmt(nums[0]), fmt(nums[1]), fmt(rotation), String(nums[3]), String(sweep), ...pt(ex, ey));
      curX = ex; curY = ey;
    } else {
      const pairs = [];
      for (let i = 0; i < nums.length; i += 2) pairs.push(abs(nums[i], nums[i + 1]));
      out.push(upper);
      for (const [x, y] of pairs) out.push(...pt(x, y));
      [curX, curY] = pairs[pairs.length - 1];
      if (upper === 'M') { startX = curX; startY = curY; }
    }
  });
  return out.join(' ');
}

// One strip under a screen-space matrix.
export function transformStrip(strip, m) {
  const ox = strip.x || 0;
  const oy = strip.y || 0;
  const next = { ...strip };
  if (typeof strip.pathData === 'string' && strip.pathData.trim()) {
    next.pathData = transformPathData(strip.pathData, intoPathSpace(m, ox, oy));
  }
  if (Array.isArray(strip.pixels)) {
    next.pixels = strip.pixels.map(px => ({ ...px, ...applyMatrix(m, px) }));
  }
  return next;
}

// Apply a matrix to the strips whose ids are listed; the rest are returned as is.
export function transformStrips(strips, ids, m) {
  const set = new Set(ids);
  return strips.map(strip => (set.has(strip.id) ? transformStrip(strip, m) : strip));
}

// Union box of the strips' pixels (screen space), or null with no pixels.
export function stripsBounds(strips) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const strip of strips || []) {
    for (const px of strip.pixels || []) {
      if (!Number.isFinite(px.x) || !Number.isFinite(px.y)) continue;
      if (px.x < minX) minX = px.x;
      if (px.x > maxX) maxX = px.x;
      if (px.y < minY) minY = px.y;
      if (px.y > maxY) maxY = px.y;
    }
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

// Which of the selected strips a transform may touch: not hidden, not locked.
export function movableSelection(strips, ids, { hidden = {}, locked = null } = {}) {
  const wanted = new Set(ids);
  return (strips || []).filter(strip => wanted.has(strip.id) && !hidden[strip.id] && !(locked && locked.has(strip.id)));
}

// What the menu items ask for: a matrix about the box centre of these strips.
export function selectionMatrix(kind, bounds) {
  const centre = { x: bounds.cx, y: bounds.cy };
  if (kind === 'rotate-right') return rotateMatrix(Math.PI / 2, centre);
  if (kind === 'rotate-left') return rotateMatrix(-Math.PI / 2, centre);
  if (kind === 'flip-horizontal') return flipMatrix('horizontal', centre);
  if (kind === 'flip-vertical') return flipMatrix('vertical', centre);
  return null;
}
