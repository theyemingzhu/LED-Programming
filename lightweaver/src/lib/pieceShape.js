// What shape the piece is: round when its LEDs sit inside a circle (rings, a
// disc, a wreath), otherwise a rectangle. The Layout canvas draws the piece's
// backing as a circle or a rectangle by this, and the Control bar says
// "Ø 640 mm" or "640 × 480 mm" to match.

const parts = viewBox => String(viewBox || '').trim().split(/[\s,]+/).map(Number);

/** 'round' or 'rect' from the LED positions of `strips` and the piece's viewBox (when given). */
export function pieceShape(strips, viewBox = null) {
  if (viewBox) {
    const box = parts(viewBox);
    if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
      && Math.abs(box[2] - box[3]) / Math.max(box[2], box[3]) > 0.08) return 'rect';
  }
  const points = [];
  for (const strip of strips || []) for (const px of strip?.pixels || []) if (Number.isFinite(px?.x) && Number.isFinite(px?.y)) points.push(px);
  if (points.length < 12) return 'rect';
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const { x, y } of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = x1 - x0; const h = y1 - y0;
  if (!(w > 0 && h > 0) || Math.abs(w - h) / Math.max(w, h) > 0.1) return 'rect';
  const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
  let outside = 0;
  let corner = 0;
  for (const { x, y } of points) {
    const r = Math.hypot((x - cx) / (w / 2), (y - cy) / (h / 2));
    if (r > 1.12) outside += 1;
    if (Math.abs((x - cx) / (w / 2)) > 0.82 && Math.abs((y - cy) / (h / 2)) > 0.82) corner += 1;
  }
  return outside / points.length < 0.02 && corner / points.length < 0.02 ? 'round' : 'rect';
}

/** The piece as { x, y, w, h, round } from its viewBox. */
export function pieceBox(viewBox, shape) {
  const box = parts(viewBox);
  if (box.length !== 4 || !box.every(Number.isFinite)) return null;
  return { x: box[0], y: box[1], w: box[2], h: box[3], round: shape === 'round' };
}

/** A viewBox made square about its own centre (so a round piece is a true circle). */
export function squaredViewBox(viewBox) {
  const box = parts(viewBox);
  if (box.length !== 4 || !box.every(Number.isFinite)) return viewBox;
  const side = Math.max(box[2], box[3]);
  const round = value => Math.round(value * 100) / 100;
  return `${round(box[0] + box[2] / 2 - side / 2)} ${round(box[1] + box[3] / 2 - side / 2)} ${round(side)} ${round(side)}`;
}
