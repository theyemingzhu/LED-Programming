// Pure helpers for the canvas chrome: rulers, the Control bar, the artboard.
import { playedGrouping } from './groupings.js';

const RULER_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

// The smallest ruler step in millimetres whose labels sit at least `minPx` apart.
export function rulerStep(pxPerMmOnScreen, minPx = 64) {
  for (const step of RULER_STEPS) if (step * pxPerMmOnScreen >= minPx) return step;
  return RULER_STEPS.at(-1);
}

// The artboard's size in millimetres, as the Control bar names it, or ''.
export function artboardLabel(viewBox, pxPerMm) {
  const parts = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  const scale = Number(pxPerMm);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || !(scale > 0)) return '';
  return `${Math.round(parts[2] / scale)} × ${Math.round(parts[3] / scale)} mm`;
}

// The look a strip plays in an arrangement: its own, else the nearest layer around it that has one.
export function lookForStrip(stored, stripId) {
  if (!stored) return null;
  const grouping = playedGrouping(stored, [stripId]);
  const own = grouping.stripLooks?.[stripId];
  if (own) return own;
  let found = null;
  const walk = (layers, inherited) => {
    for (const layer of layers || []) {
      const look = layer.look || inherited;
      if (layer.children?.some(node => node?.stripId === stripId)) { found = look; return true; }
      if (walk(layer.children?.filter(node => !node?.stripId), look)) return true;
    }
    return false;
  };
  walk(grouping.layers, null);
  return found;
}

// A viewBox resized to `widthMm` × `heightMm`, keeping its top-left corner, or null.
export function resizedViewBox(viewBox, pxPerMm, widthMm, heightMm) {
  const parts = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  const scale = Number(pxPerMm);
  const w = Number(widthMm); const h = Number(heightMm);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || !(scale > 0) || !(w >= 10) || !(h >= 10)) return null;
  const round = value => Math.round(value * 100) / 100;
  return `${round(parts[0])} ${round(parts[1])} ${round(w * scale)} ${round(h * scale)}`;
}

// The artboard fitted around every LED with `marginMm` to spare, or null when there are none.
export function fittedViewBox(strips, pxPerMm, marginMm = 20) {
  const scale = Number(pxPerMm) > 0 ? Number(pxPerMm) : 1;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const strip of strips || []) {
    for (const px of strip?.pixels || []) {
      if (!Number.isFinite(px?.x) || !Number.isFinite(px?.y)) continue;
      x0 = Math.min(x0, px.x); y0 = Math.min(y0, px.y); x1 = Math.max(x1, px.x); y1 = Math.max(y1, px.y);
    }
  }
  if (!Number.isFinite(x0)) return null;
  const pad = marginMm * scale;
  const round = value => Math.round(value * 100) / 100;
  return `${round(x0 - pad)} ${round(y0 - pad)} ${round(x1 - x0 + pad * 2)} ${round(y1 - y0 + pad * 2)}`;
}
