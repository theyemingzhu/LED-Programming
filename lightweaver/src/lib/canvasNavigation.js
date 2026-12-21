// Pure helpers for moving around the Layout canvas the way Illustrator does:
// zoom steps, the wheel's two meanings, easing, constrained moves and smart
// guide snapping. Nothing here touches the DOM, so each can be tested alone.

// Illustrator's own zoom ladder, as multiples of the fitted view (1 = 100%).
export const ZOOM_STEPS = [
  1 / 32, 1 / 16, 1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3,
  1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64,
];
const STEP_EPSILON = 1.0005;

// The next stop in or out from `zoom`. Past either end of the ladder the steps
// keep going by half again, so a long drawing or a tiny detail is never stuck.
export function nextZoomStep(zoom, direction) {
  const current = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (direction >= 0) {
    const next = ZOOM_STEPS.find(step => step > current * STEP_EPSILON);
    return next ?? current * 1.5;
  }
  for (let index = ZOOM_STEPS.length - 1; index >= 0; index -= 1) {
    if (ZOOM_STEPS[index] < current / STEP_EPSILON) return ZOOM_STEPS[index];
  }
  return current / 1.5;
}

// A plain wheel or two-finger scroll zooms at the pointer, with no end in
// either direction, like an infinite canvas. Pinch (a trackpad sends it as
// ctrl+wheel) and Cmd or Ctrl zoom too. A mostly sideways swipe moves the
// artwork sideways. Shift+scroll moves it sideways and Alt+scroll moves it
// freely, so the wheel can still pan; Space-drag, the Hand tool and a
// middle-button drag pan as well.
export function wheelIntent({ ctrlKey = false, metaKey = false, altKey = false, shiftKey = false, deltaX = 0, deltaY = 0 } = {}) {
  if (ctrlKey || metaKey) return { kind: 'zoom', deltaY };
  if (shiftKey) return deltaX ? { kind: 'pan', dx: deltaX, dy: deltaY } : { kind: 'pan', dx: deltaY, dy: 0 };
  if (altKey) return { kind: 'pan', dx: deltaX, dy: deltaY };
  if (Math.abs(deltaX) > Math.abs(deltaY)) return { kind: 'pan', dx: deltaX, dy: 0 };
  return { kind: 'zoom', deltaY };
}

export function wheelDeltaScale(deltaMode = 0) {
  return deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1;
}

// The view that results from zooming to `nextZoom` while the artwork point
// `anchor` stays under the same screen position.
export function viewZoomedAt(view, viewBox, nextZoom, anchor) {
  const { zoom, panX, panY } = view;
  if (!anchor) return { zoom: nextZoom, panX, panY };
  const centreX = viewBox.x + viewBox.w / 2 + panX;
  const centreY = viewBox.y + viewBox.h / 2 + panY;
  const ratio = 1 - zoom / nextZoom;
  return {
    zoom: nextZoom,
    panX: panX + (anchor.x - centreX) * ratio,
    panY: panY + (anchor.y - centreY) * ratio,
  };
}

export const GLIDE_MS = 180;
export function easeOutCubic(t) {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) ** 3;
}

// Zoom moves on a ratio (so 100% to 200% feels like 200% to 400%); the pan
// moves in a straight line.
export function interpolateView(from, to, t) {
  const e = easeOutCubic(t);
  if (t >= 1) return { zoom: to.zoom, panX: to.panX, panY: to.panY };
  return {
    zoom: from.zoom * (to.zoom / from.zoom) ** e,
    panX: from.panX + (to.panX - from.panX) * e,
    panY: from.panY + (to.panY - from.panY) * e,
  };
}

export function viewsEqual(a, b, epsilon = 1e-6) {
  return Math.abs(a.zoom - b.zoom) <= epsilon * Math.max(1, a.zoom)
    && Math.abs(a.panX - b.panX) <= 1e-3
    && Math.abs(a.panY - b.panY) <= 1e-3;
}

// The camera after the canvas box changes size or place, when the view is not
// a fit. Screen pixels per artwork unit stay the same and every artwork point
// stays at the same place on the screen, so a panel opening or closing beside
// the canvas (on either side) never moves or rescales the drawing, like an
// Illustrator artboard. The SVG shows its view box with "meet", so pixels per
// unit is zoom times the smaller of width/base width and height/base height,
// and the view box centre sits at the middle of the box. Boxes are
// { left, top, width, height } in screen pixels.
export function viewForResize(view, base, from, to) {
  const fromFit = Math.min(from.width / base.w, from.height / base.h);
  const toFit = Math.min(to.width / base.w, to.height / base.h);
  if (!(fromFit > 0) || !(toFit > 0)) return view;
  const scale = view.zoom * fromFit;
  const shiftX = (to.left + to.width / 2) - (from.left + from.width / 2);
  const shiftY = (to.top + to.height / 2) - (from.top + from.height / 2);
  return {
    zoom: scale / toFit,
    panX: view.panX + shiftX / scale,
    panY: view.panY + shiftY / scale,
  };
}

// Shift while dragging keeps a move to horizontal, vertical or 45 degrees.
export function constrainMove(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax === 0 && ay === 0) return { dx: 0, dy: 0, lockX: false, lockY: false };
  const angle = Math.atan2(ay, ax) * 180 / Math.PI;
  if (angle < 22.5) return { dx, dy: 0, lockX: false, lockY: true };
  if (angle > 67.5) return { dx: 0, dy, lockX: true, lockY: false };
  const d = (ax + ay) / 2;
  return { dx: Math.sign(dx) * d, dy: Math.sign(dy) * d, lockX: false, lockY: false };
}

// ── Smart guides ────────────────────────────────────────────────────────────

export function pointsBounds(points) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points || []) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  return minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : null;
}

// What a group of strips offers to snap: its box and the two ends of each strip.
export function snapFeatures(strips) {
  const all = [];
  const ends = [];
  for (const strip of strips || []) {
    const pixels = strip?.pixels || [];
    all.push(...pixels);
    if (pixels.length) ends.push(pixels[0], pixels[pixels.length - 1]);
  }
  const bounds = pointsBounds(all);
  return bounds ? { bounds, ends } : null;
}

function axisValues(features, axis) {
  const { bounds, ends } = features;
  const lo = axis === 'x' ? bounds.minX : bounds.minY;
  const hi = axis === 'x' ? bounds.maxX : bounds.maxY;
  return [lo, (lo + hi) / 2, hi, ...ends.map(point => point[axis])];
}

function bestShift(moving, others, axis, delta, tolerance) {
  let best = null;
  const candidates = axisValues(moving, axis);
  for (const other of others) {
    for (const target of axisValues(other, axis)) {
      for (const candidate of candidates) {
        const shift = target - (candidate + delta);
        if (Math.abs(shift) <= tolerance && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
      }
    }
  }
  return best;
}

// Snaps a move of the `moving` features by (dx, dy) to the `others`. Returns the
// adjusted move and the guide lines to draw: each is { axis, pos, from, to } in
// artwork units, where axis 'x' is a vertical line at x = pos.
export function snapMove({ moving, others, dx, dy, tolerance, lockX = false, lockY = false }) {
  if (!moving || !others?.length || !(tolerance > 0)) return { dx, dy, guides: [] };
  let nextDx = dx;
  let nextDy = dy;
  let snappedX = false;
  let snappedY = false;
  if (!lockX) {
    const shift = bestShift(moving, others, 'x', dx, tolerance);
    if (shift !== null) { nextDx = dx + shift; snappedX = true; }
  }
  if (!lockY) {
    const shift = bestShift(moving, others, 'y', dy, tolerance);
    if (shift !== null) { nextDy = dy + shift; snappedY = true; }
  }
  const guides = [];
  const movedBounds = {
    minX: moving.bounds.minX + nextDx, maxX: moving.bounds.maxX + nextDx,
    minY: moving.bounds.minY + nextDy, maxY: moving.bounds.maxY + nextDy,
  };
  const eps = 0.01;
  for (const axis of ['x', 'y']) {
    const delta = axis === 'x' ? nextDx : nextDy;
    if (!(axis === 'x' ? snappedX : snappedY)) continue;
    const mine = axisValues(moving, axis).map(value => value + delta);
    const crossLo = axis === 'x' ? movedBounds.minY : movedBounds.minX;
    const crossHi = axis === 'x' ? movedBounds.maxY : movedBounds.maxX;
    const seen = new Set();
    for (const other of others) {
      for (const target of axisValues(other, axis)) {
        if (!mine.some(value => Math.abs(value - target) <= eps)) continue;
        const key = Math.round(target * 100);
        const otherLo = axis === 'x' ? other.bounds.minY : other.bounds.minX;
        const otherHi = axis === 'x' ? other.bounds.maxY : other.bounds.maxX;
        const existing = guides.find(guide => guide.axis === axis && Math.round(guide.pos * 100) === key);
        if (existing) {
          existing.from = Math.min(existing.from, otherLo);
          existing.to = Math.max(existing.to, otherHi);
        } else if (!seen.has(key)) {
          seen.add(key);
          guides.push({ axis, pos: target, from: Math.min(crossLo, otherLo), to: Math.max(crossHi, otherHi) });
        }
      }
    }
  }
  return { dx: nextDx, dy: nextDy, guides };
}

// Measured smart guides: the nearest gap from the moved bounds to a neighbour on
// each axis, the way Illustrator shows spacing while dragging. A neighbour counts
// on x when the two overlap on y (and the other way round). Returns guide entries
// { axis: 'gapx' | 'gapy', pos (the cross position), from, to } in canvas units.
export function nearestGaps(moved, others, maxGap = Infinity) {
  if (!moved || !others?.length) return [];
  const gaps = [];
  for (const axis of ['x', 'y']) {
    const lo = axis === 'x' ? 'minX' : 'minY';
    const hi = axis === 'x' ? 'maxX' : 'maxY';
    const cLo = axis === 'x' ? 'minY' : 'minX';
    const cHi = axis === 'x' ? 'maxY' : 'maxX';
    let best = null;
    for (const other of others) {
      const b = other.bounds || other;
      const overlapLo = Math.max(moved[cLo], b[cLo]);
      const overlapHi = Math.min(moved[cHi], b[cHi]);
      if (overlapHi < overlapLo) continue;
      let from; let to;
      if (b[lo] >= moved[hi]) { from = moved[hi]; to = b[lo]; }
      else if (b[hi] <= moved[lo]) { from = b[hi]; to = moved[lo]; }
      else continue;
      const size = to - from;
      if (size <= 0 || size > maxGap) continue;
      if (!best || size < best.to - best.from) best = { axis: `gap${axis}`, pos: (overlapLo + overlapHi) / 2, from, to };
    }
    if (best) gaps.push(best);
  }
  return gaps;
}

export function guidesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((guide, index) => guide.axis === b[index].axis
    && Math.abs(guide.pos - b[index].pos) < 0.005
    && Math.abs(guide.from - b[index].from) < 0.005
    && Math.abs(guide.to - b[index].to) < 0.005);
}

// ── Copies ──────────────────────────────────────────────────────────────────

// Fresh strips for a copy or paste: new ids and "copy" names, no claim on the
// original's artwork source, moved by (dx, dy). `translate(strip, dx, dy)`
// rebuilds the LED positions (the browser's own sampler by default).
export function cloneStripsForCopy(allStrips, sources, { dx = 0, dy = 0, nextId, translate }) {
  const seed = [...allStrips];
  return sources.map(source => {
    const id = nextId(seed);
    seed.push({ id });
    const copy = {
      ...source,
      id,
      name: /\scopy(\s\d+)?$/.test(source.name || '') ? source.name : `${source.name} copy`,
      sourceLayerId: null,
      sourcePathId: null,
      svgWiringLayerId: undefined,
      pixels: (source.pixels || []).map(pixel => ({ ...pixel })),
      ...(source.kaleidoscope ? { kaleidoscope: { ...source.kaleidoscope, offsets: [...source.kaleidoscope.offsets] } } : {}),
    };
    return dx || dy ? translate(copy, dx, dy) : copy;
  });
}

// A short, plain sentence for what was deleted.
export function deletedNote(names, noun = 'strip') {
  const list = (names || []).filter(Boolean);
  if (list.length === 0) return '';
  if (list.length === 1) return `Deleted ${list[0]}`;
  return `Deleted ${list.length} ${noun}s`;
}
