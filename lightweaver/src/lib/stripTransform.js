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


// A scale about `anchor`: x' = anchor.x + sx·(x − anchor.x), likewise for y.
export function scaleMatrix(sx, sy, anchor = { x: 0, y: 0 }) {
  return { a: sx, b: 0, c: 0, d: sy, e: anchor.x * (1 - sx), f: anchor.y * (1 - sy) };
}

const isAxisScale = m => Math.abs(m.b) < 1e-12 && Math.abs(m.c) < 1e-12;

// An arc's radii and tilt under a scale matrix. Exact for a uniform scale and
// for ellipses lying along the axes; a tilted ellipse under an uneven scale is
// approximated with the geometric mean (strip paths seldom hold such arcs).
function scaleArc(rx, ry, tilt, m) {
  const k = Math.abs(m.a); const l = Math.abs(m.d);
  const mirrored = m.a * m.d < 0;
  const raw = ((tilt % 180) + 180) % 180;
  const rotation = mirrored ? ((180 - raw) % 180) : raw;
  if (Math.abs(k - l) < 1e-9) return { rx: rx * k, ry: ry * k, rotation };
  if (rotation < 1e-6 || Math.abs(rotation - 180) < 1e-6) return { rx: rx * k, ry: ry * l, rotation };
  if (Math.abs(rotation - 90) < 1e-6) return { rx: rx * l, ry: ry * k, rotation };
  const g = Math.sqrt(k * l);
  return { rx: rx * g, ry: ry * g, rotation };
}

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
  const scaling = isAxisScale(m) && !(Math.abs(Math.abs(m.a) - 1) < 1e-9 && Math.abs(Math.abs(m.d) - 1) < 1e-9);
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
      const sweep = det < 0 ? 1 - nums[4] : nums[4];
      if (scaling) {
        const arc = scaleArc(nums[0], nums[1], nums[2], m);
        out.push('A', fmt(arc.rx), fmt(arc.ry), fmt(arc.rotation), String(nums[3]), String(sweep), ...pt(ex, ey));
        curX = ex; curY = ey;
        return;
      }
      // An ellipse turned half a circle is the same ellipse, so keep it in [0, 180).
      const turned = det < 0 ? phi - nums[2] : nums[2] + phi;
      const rotation = ((turned % 180) + 180) % 180;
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
  // A turn or a mirror keeps the length; a scale changes it.
  const area = Math.abs(m.a * m.d - m.b * m.c);
  if (Math.abs(area - 1) > 1e-9 && Number.isFinite(strip.svgLength)) {
    const pieces = openPathPieces(next.pathData);
    next.svgLength = pieces ? piecesLength(pieces) : strip.svgLength * Math.sqrt(area);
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

// ── Trim or extend one end of a strip ────────────────────────────────────────
// Pure path math, no DOM. A strip's open path is read as absolute line (L, H,
// V), cubic (C) and quadratic (Q) pieces. Paths with arcs, smooth shorthand
// (S, T), a second sub-path or a closing Z have no draggable ends: `null`.

const END_STEPS = 48;
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

// [{ k: 'L'|'Q'|'C', p: [start, ...controls, end] }] or null.
export function openPathPieces(d) {
  if (typeof d !== 'string' || !d.trim()) return null;
  const pieces = [];
  let cur = null;
  let ok = true;
  let moves = 0;
  walkPath(d, (cmd, nums, firstMoveto) => {
    if (!ok) return;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper && !firstMoveto;
    const at = (x, y) => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    if (upper === 'M') {
      moves += 1;
      if (moves > 1) { ok = false; return; }
      cur = at(nums[0], nums[1]);
    } else if (!cur) { ok = false; }
    else if (upper === 'L') { const e = at(nums[0], nums[1]); pieces.push({ k: 'L', p: [cur, e] }); cur = e; }
    else if (upper === 'H') { const e = { x: rel ? cur.x + nums[0] : nums[0], y: cur.y }; pieces.push({ k: 'L', p: [cur, e] }); cur = e; }
    else if (upper === 'V') { const e = { x: cur.x, y: rel ? cur.y + nums[0] : nums[0] }; pieces.push({ k: 'L', p: [cur, e] }); cur = e; }
    else if (upper === 'Q') { const c = at(nums[0], nums[1]); const e = at(nums[2], nums[3]); pieces.push({ k: 'Q', p: [cur, c, e] }); cur = e; }
    else if (upper === 'C') { const c1 = at(nums[0], nums[1]); const c2 = at(nums[2], nums[3]); const e = at(nums[4], nums[5]); pieces.push({ k: 'C', p: [cur, c1, c2, e] }); cur = e; }
    else ok = false;
  });
  return ok && pieces.length ? pieces : null;
}

function pieceAt(piece, t) {
  const pts = piece.p;
  if (piece.k === 'L') return lerp(pts[0], pts[1], t);
  if (piece.k === 'Q') return lerp(lerp(pts[0], pts[1], t), lerp(pts[1], pts[2], t), t);
  const a = lerp(pts[0], pts[1], t); const b = lerp(pts[1], pts[2], t); const c = lerp(pts[2], pts[3], t);
  return lerp(lerp(a, b, t), lerp(b, c, t), t);
}

// de Casteljau split at t: the two halves as pieces.
function splitPiece(piece, t) {
  const pts = piece.p;
  if (piece.k === 'L') { const m = lerp(pts[0], pts[1], t); return [{ k: 'L', p: [pts[0], m] }, { k: 'L', p: [m, pts[1]] }]; }
  if (piece.k === 'Q') {
    const a = lerp(pts[0], pts[1], t); const b = lerp(pts[1], pts[2], t); const m = lerp(a, b, t);
    return [{ k: 'Q', p: [pts[0], a, m] }, { k: 'Q', p: [m, b, pts[2]] }];
  }
  const a = lerp(pts[0], pts[1], t); const b = lerp(pts[1], pts[2], t); const c = lerp(pts[2], pts[3], t);
  const ab = lerp(a, b, t); const bc = lerp(b, c, t); const m = lerp(ab, bc, t);
  return [{ k: 'C', p: [pts[0], a, ab, m] }, { k: 'C', p: [m, bc, c, pts[3]] }];
}

function pieceLength(piece) {
  if (piece.k === 'L') return dist(piece.p[0], piece.p[1]);
  let total = 0; let prev = piece.p[0];
  for (let i = 1; i <= END_STEPS; i += 1) { const next = pieceAt(piece, i / END_STEPS); total += dist(prev, next); prev = next; }
  return total;
}

export const piecesLength = pieces => pieces.reduce((sum, piece) => sum + pieceLength(piece), 0);

// The parameter at which `piece` has run `length` from its start.
function paramAtLength(piece, length) {
  if (piece.k === 'L') return length / (pieceLength(piece) || 1);
  let lo = 0; let hi = 1;
  const total = pieceLength(piece);
  const target = Math.min(Math.max(length, 0), total);
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    const run = pieceLength(splitPiece(piece, mid)[0]);
    if (run < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

const piecesToPath = pieces => {
  const f = n => fmt(n);
  const out = [`M ${f(pieces[0].p[0].x)} ${f(pieces[0].p[0].y)}`];
  for (const piece of pieces) {
    out.push(piece.k, ...piece.p.slice(1).flatMap(pt => [f(pt.x), f(pt.y)]));
  }
  return out.join(' ');
};

const reversePieces = pieces => pieces.slice().reverse().map(piece => ({ k: piece.k, p: piece.p.slice().reverse() }));

// Direction the path leaves its last point, as a unit vector (the way an
// extension runs). Falls back through the control points when they coincide.
function outwardAtEnd(pieces) {
  const piece = pieces[pieces.length - 1];
  const end = piece.p[piece.p.length - 1];
  for (let i = piece.p.length - 2; i >= 0; i -= 1) {
    const len = dist(piece.p[i], end);
    if (len > 1e-9) return { x: (end.x - piece.p[i].x) / len, y: (end.y - piece.p[i].y) / len };
  }
  return { x: 1, y: 0 };
}

// Change the length at the path's END by `delta` (positive extends along the
// last segment's tangent, negative trims along the path). Pure; returns new pieces.
function moveEndPieces(pieces, delta) {
  if (delta === 0) return pieces;
  if (delta > 0) {
    const last = pieces[pieces.length - 1];
    const end = last.p[last.p.length - 1];
    const dir = outwardAtEnd(pieces);
    const moved = { x: end.x + dir.x * delta, y: end.y + dir.y * delta };
    // A straight last piece just gets longer; a curve gets a straight tail.
    if (last.k === 'L') return [...pieces.slice(0, -1), { k: 'L', p: [last.p[0], moved] }];
    return [...pieces, { k: 'L', p: [end, moved] }];
  }
  let remaining = piecesLength(pieces) + delta;
  const kept = [];
  for (const piece of pieces) {
    const len = pieceLength(piece);
    if (remaining >= len - 1e-9) { kept.push(piece); remaining -= len; continue; }
    if (remaining > 1e-9) kept.push(splitPiece(piece, paramAtLength(piece, remaining))[0]);
    break;
  }
  return kept;
}

// Both ends of a strip's path, as { start, end, startOut, endOut } (out = unit
// direction away from the strip), or null when the path has no draggable ends.
export function stripEnds(d) {
  const pieces = openPathPieces(d);
  if (!pieces) return null;
  const flipped = reversePieces(pieces);
  const first = pieces[0].p[0];
  const last = pieces[pieces.length - 1].p.at(-1);
  if (dist(first, last) < 1e-9 && pieces.length > 1) return null; // closed loop
  return { start: first, end: last, startOut: outwardAtEnd(flipped), endOut: outwardAtEnd(pieces), length: piecesLength(pieces) };
}

// Move one end ('start' | 'end') by a signed length: + extends along the
// tangent, - trims along the path. `minLength` stops a trim. Returns the new
// path string and its measured length, or null when the path has no ends.
export function moveStripEnd(d, which, delta, minLength = 0) {
  const pieces = openPathPieces(d);
  if (!pieces) return null;
  const length = piecesLength(pieces);
  const wanted = Math.max(delta, Math.min(0, minLength - length));
  const base = which === 'start' ? reversePieces(pieces) : pieces;
  const moved = moveEndPieces(base, wanted);
  if (!moved.length) return null;
  const final = which === 'start' ? reversePieces(moved) : moved;
  return { pathData: piecesToPath(final), length: piecesLength(final), delta: wanted };
}

// Turn a pointer (in the strip's path coordinates) into a signed length change
// for one end. In front of the end it extends by how far the pointer is along
// the tangent; behind it, the end follows the nearest point on the path.
export function endDragDelta(d, which, point) {
  const pieces = openPathPieces(d);
  if (!pieces) return 0;
  const base = which === 'start' ? reversePieces(pieces) : pieces;
  const last = base[base.length - 1];
  const end = last.p[last.p.length - 1];
  const out = outwardAtEnd(base);
  const ahead = (point.x - end.x) * out.x + (point.y - end.y) * out.y;
  if (ahead >= 0) return ahead;
  // Walk back from the end to the closest point on the path.
  const total = piecesLength(base);
  let best = 0; let bestDist = Infinity;
  const steps = 240;
  let run = 0; let prev = base[0].p[0];
  const samples = [{ at: 0, pt: prev }];
  for (const piece of base) {
    const n = Math.max(2, Math.ceil(steps * pieceLength(piece) / (total || 1)));
    for (let i = 1; i <= n; i += 1) {
      const pt = pieceAt(piece, i / n);
      run += dist(prev, pt); prev = pt;
      samples.push({ at: run, pt });
    }
  }
  for (const sample of samples) {
    const gap = dist(sample.pt, point);
    if (gap < bestDist) { bestDist = gap; best = sample.at; }
  }
  return -(total - best);
}

// Closest two lights may sit when a strip is trimmed: 3 mm, about 330 LEDs per
// metre, tighter than any strip on sale. (The app has no other spacing floor.)
export const MIN_TRIM_PITCH_MM = 3;

// Smallest length a strip may be trimmed to: its LEDs at that spacing, never
// under the shortest strip the size control allows.
export function minTrimLength(pixelCount, pxPerMm, pitchMm = MIN_TRIM_PITCH_MM, floor = 20) {
  const scale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 3.7795;
  const gaps = Math.max(0, Math.round(Number(pixelCount) || 1) - 1);
  return Math.max(floor, gaps * pitchMm * scale);
}

// Length as the app prints it elsewhere: metres, two decimals (one from 10 m).
export function formatStripLength(svgLength, pxPerMm) {
  const scale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 3.7795;
  const metres = svgLength / scale / 1000;
  return `${metres >= 10 ? metres.toFixed(1) : metres.toFixed(2)} m`;
}

// ── Scale from a box handle ──────────────────────────────────────────────────
// `box` is the selection's bounds { x, y, w, h }. `handle` is one of nw n ne e
// se s sw w. `start` is where the press landed and `point` where the pointer is
// now (both in screen space). Without Alt the opposite handle stays put; with
// Alt the centre does. Shift keeps the proportions. Returns the matrix, the
// factors, the anchor and the new size, or null when nothing can scale.
const HANDLE_AXES = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};
export const SCALE_HANDLES = Object.keys(HANDLE_AXES);
const MIN_SCALE = 0.01;

export function scaleFromHandle(box, handle, start, point, { shift = false, alt = false } = {}) {
  const axes = HANDLE_AXES[handle];
  if (!box || !axes) return null;
  const [ax, ay] = axes;
  const cx = box.x + box.w / 2; const cy = box.y + box.h / 2;
  const held = { x: ax < 0 ? box.x : ax > 0 ? box.x + box.w : cx, y: ay < 0 ? box.y : ay > 0 ? box.y + box.h : cy };
  const anchor = alt ? { x: cx, y: cy } : { x: ax ? (ax < 0 ? box.x + box.w : box.x) : cx, y: ay ? (ay < 0 ? box.y + box.h : box.y) : cy };
  const ratio = (axis, size) => {
    const span = held[axis] - anchor[axis];
    if (!ax && axis === 'x') return 1;
    if (!ay && axis === 'y') return 1;
    if (Math.abs(span) < 1e-9 || !(size > 0)) return 1;
    const moved = held[axis] + (point[axis] - start[axis]) - anchor[axis];
    const value = moved / span;
    return Math.abs(value) < MIN_SCALE ? (value < 0 ? -MIN_SCALE : MIN_SCALE) : value;
  };
  let sx = ratio('x', box.w);
  let sy = ratio('y', box.h);
  if (shift) {
    // A side handle moves one axis; with Shift the other follows it.
    const along = ax && !ay ? sx : ay && !ax ? sy : (Math.abs(sx) >= Math.abs(sy) ? sx : sy);
    const keepX = ax && ay ? Math.sign(sx) || 1 : 1;
    const keepY = ax && ay ? Math.sign(sy) || 1 : 1;
    if (ax && ay) { const mag = Math.max(Math.abs(sx), Math.abs(sy)); sx = keepX * mag; sy = keepY * mag; }
    else { sx = along; sy = along; }
  }
  const matrix = scaleMatrix(sx, sy, anchor);
  return { matrix, sx, sy, anchor, width: box.w * Math.abs(sx), height: box.h * Math.abs(sy) };
}

// A size as the app prints lengths: metres. "1.20 × 0.45 m".
export function formatBoxSize(width, height, pxPerMm) {
  const scale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 3.7795;
  const part = value => { const metres = value / scale / 1000; return metres >= 10 ? metres.toFixed(1) : metres.toFixed(2); };
  return `${part(width)} × ${part(height)} m`;
}
