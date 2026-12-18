// Pure helpers for the canvas chrome: rulers, the Control bar, the artboard.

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
export function lookForStrip(grouping, stripId) {
  if (!grouping) return null;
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
