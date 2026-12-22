// Wall view: Layout's second way of looking. The same piece, drawn as it hangs:
// wood in front, the strips' real light behind it, showing through the cuts.
// It is a picture only. Every tool, panel and edit works on the strips as usual.
export const WALL_VIEW_KEY = 'lw_layout_wall_view_v1';

export function readWallView() {
  try { return localStorage.getItem(WALL_VIEW_KEY) === '1'; } catch { return false; }
}

export function writeWallView(on) {
  try { localStorage.setItem(WALL_VIEW_KEY, on ? '1' : '0'); } catch { /* keep it for this page */ }
  return !!on;
}

// A path is a cut when it closes: it ends in Z, or comes back to where it began.
export function isClosedPath(d) {
  const text = String(d || '').trim();
  if (!text) return false;
  if (/z$/i.test(text)) return true;
  const start = text.match(/^M\s*(-?[\d.]+(?:e-?\d+)?)[\s,]*(-?[\d.]+(?:e-?\d+)?)/i);
  // Only absolute endpoints can be compared without walking the path.
  const tail = text.match(/[MLCSQTA][^a-df-zA-DF-Z]*$/);
  if (!start || !tail) return false;
  const numbers = tail[0].slice(1).match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) || [];
  if (numbers.length < 2 || numbers.length === 2 && /^M/.test(tail[0])) return false;
  const [x, y] = numbers.slice(-2).map(Number);
  return Math.abs(x - Number(start[1])) < 0.01 && Math.abs(y - Number(start[2])) < 0.01;
}

// Does one of the cut lines go round everything else? Then it is the edge of the
// wood. If none does, the piece needs a sheet drawn behind its cuts.
export function hasOuterEdge(boxes, share = 0.9) {
  if (boxes.length < 2) return false;
  const left = Math.min(...boxes.map(box => box.x));
  const top = Math.min(...boxes.map(box => box.y));
  const w = Math.max(...boxes.map(box => box.x + box.width)) - left;
  const h = Math.max(...boxes.map(box => box.y + box.height)) - top;
  return boxes.some(box => box.width >= w * share && box.height >= h * share);
}

// How far one LED's light reaches at the back of the wood, and how strong it is
// there. Dense strips overlap more, so each LED counts for less.
export function lightPool(pitch, pxPerMm) {
  const mm = Number(pxPerMm) > 0 ? Number(pxPerMm) : 3.7795;
  const step = pitch > 0 ? pitch : mm * 16;
  const reach = Math.max(mm * 26, step * 1.7);
  return { reach, strength: Math.max(0.16, Math.min(1, step * 1.9 / reach)) };
}
