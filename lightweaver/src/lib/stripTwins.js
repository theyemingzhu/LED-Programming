// Twins. A twin is a strip record that mirrors another strip's drawing and
// plays whatever its source plays, LED for LED, because the two are wired in
// parallel on one data line. It has `twinOf: <source strip id>` and adds NO
// LEDs, no output and no wiring: everything that counts strips or LEDs, or
// sends anything to the card, reads `physicalStrips()` instead of the raw list.
// The one thing that does count a twin is the power estimate, because the strip
// draws real current.
import { transformStrip } from './stripTransform.js';

export const isTwin = strip => Boolean(strip && typeof strip.twinOf === 'string' && strip.twinOf);

// The strips that exist as hardware. Returns the same array when there are no
// twins, so memo dependencies and equality checks never change for old projects.
export function physicalStrips(strips) {
  if (!Array.isArray(strips) || !strips.some(isTwin)) return strips;
  return strips.filter(strip => !isTwin(strip));
}

export const twinsOfStrip = (strips, id) => (strips || []).filter(strip => isTwin(strip) && strip.twinOf === id);

// LEDs that only twins hold. Power only: they draw current but address nothing.
export const twinLedCount = strips => (strips || [])
  .reduce((sum, strip) => sum + (isTwin(strip) ? Math.max(0, Number(strip.pixelCount ?? strip.pixels?.length) || 0) : 0), 0);

// These ids plus every twin of any of them.
export function withTwinIds(strips, ids) {
  const set = new Set(ids);
  const twins = (strips || []).filter(strip => isTwin(strip) && set.has(strip.twinOf) && !set.has(strip.id));
  return { ids: [...set, ...twins.map(strip => strip.id)], twins };
}

// ── Reflection geometry ─────────────────────────────────────────────────────
// A mirror line through `point` at `angleDeg` (0 is horizontal, 90 vertical).
// Returns the matrix in the stripTransform format: x' = a·x + c·y + e, y' = b·x + d·y + f.
export function reflectMatrix(point, angleDeg) {
  const t = angleDeg * Math.PI / 180;
  const a = Math.cos(2 * t);
  const b = Math.sin(2 * t);
  return { a, b, c: b, d: -a, e: point.x - (a * point.x + b * point.y), f: point.y - (b * point.x - a * point.y) };
}

// The line a drag sets: from the click to the pointer. A plain click (no drag)
// is a vertical line. Shift snaps to 0, 45 and 90 degrees (and their mirrors).
export function reflectLineFromDrag(start, end, { shift = false, minDrag = 4 } = {}) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.hypot(dx, dy) < Math.max(minDrag, 1e-9)) return { point: { x: start.x, y: start.y }, angle: 90, dragged: false };
  let angle = Math.atan2(dy, dx) * 180 / Math.PI;
  if (shift) angle = Math.round(angle / 45) * 45;
  angle = ((angle % 180) + 180) % 180;
  return { point: { x: start.x, y: start.y }, angle, dragged: true };
}

// Mirror strips across a line. Pixels keep their order, so LED i is still LED i.
export const reflectStrip = (strip, matrix) => transformStrip(strip, matrix);

// A twin of `source` across the line. It keeps the source's count and order and
// takes no artwork, wiring or kaleidoscope with it.
export function makeTwinStrip(source, matrix, { id, name }) {
  const root = isTwin(source) ? source.twinOf : source.id;
  const mirrored = transformStrip(source, matrix);
  const {
    kaleidoscope: _k, svgWiringLayerId: _w, ...rest
  } = mirrored;
  return {
    ...rest,
    id,
    name,
    twinOf: root,
    sourceLayerId: null,
    sourcePathId: null,
    pixels: (mirrored.pixels || []).slice(),
  };
}

// Colours for the preview: a twin shows its source's colours LED for LED in the
// same order. `colorsByStrip` maps a strip id to its array of LED colours.
export function twinColors(strip, colorsByStrip) {
  return isTwin(strip) ? colorsByStrip?.[strip.twinOf] : colorsByStrip?.[strip.id];
}

// A frame by strip id (a Map of { leds, avgR, avgG, avgB }) with each twin's
// entry copied from its source: the same colours, LED for LED, in the same order.
export function withTwinFrames(frame, strips) {
  if (!(frame instanceof Map) || !(strips || []).some(isTwin)) return frame;
  const next = new Map(frame);
  for (const strip of strips) {
    if (!isTwin(strip)) continue;
    const source = frame.get(strip.twinOf);
    if (source) next.set(strip.id, { ...source, id: strip.id });
  }
  return next;
}
