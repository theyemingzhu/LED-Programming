// What a wall of pieces looks like: each piece's own lights from its project,
// and the look it plays drawn by Studio's own renderer. The drawing never
// claims more than Studio knows: a look with no single pattern Studio can draw
// answers null, and the lights are then shown softly lit (WallBoard.jsx).
import { compilePattern, normalizePalette, renderPixelFrame } from './frameEngine.js';
import { drawPattern } from './ownerDraw.js';
import { EMPTY_OWNER_SET, ownerLooks } from './ownerSet.js';
import { resolvePreviewPatternId } from './patternPiecePreview.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';
import { physicalStrips, shownTwins } from './stripTwins.js';
import { activeLivePattern } from './placeLivePatterns.js';

// From a piece's project: { strips, pxPerMm, count, looks: Map(look id -> pattern id) }.
export function pieceDrawing(project) {
  const layout = project?.layout;
  if (!Array.isArray(layout?.strips)) return null;
  const hidden = layout.hidden || {};
  const strips = normalizeProjectRenderStrips([...physicalStrips(layout.strips), ...shownTwins(layout.strips, hidden)], { hidden });
  let looks = new Map();
  try {
    looks = new Map(ownerLooks(project, EMPTY_OWNER_SET).map(look => [look.id, look.patternId || look.drawId]));
  } catch { /* the lights can still be drawn */ }
  return {
    strips, looks, pxPerMm: layout.pxPerMm,
    count: physicalStrips(layout.strips).reduce((sum, strip) => sum + (strip?.pixels?.length || 0), 0),
  };
}

// How to draw one look of a piece: { patternId, palette }, or null.
export function lookPicture(piece, look, drawing = null) {
  if (!look) return null;
  if (look.livePatternId) return drawPattern(look.livePatternId, piece?.capabilities);
  const zones = [...new Set(look.patternIds || [])];
  if (zones.length > 1) return null; // parts of the piece play different patterns
  for (const id of [drawing?.looks.get(look.id), zones[0], look.id]) {
    if (!id) continue;
    const drawn = drawPattern(id, piece?.capabilities || null);
    if (resolvePreviewPatternId(drawn.patternId)) return drawn;
  }
  return null;
}

export const currentLook = piece => activeLivePattern(piece) || piece?.looks?.find(look => look.id === piece.currentLookId) || null;

const compiled = new Map();
function patternOf(patternId) {
  const id = resolvePreviewPatternId(patternId);
  if (!id) return null;
  if (!compiled.has(id)) compiled.set(id, compilePattern(id));
  return compiled.get(id) ? { id, fn: compiled.get(id) } : null;
}

// Only where the lights are: a strip's own look or brightness is not part of this picture.
const bare = piece => physicalStrips(piece.strips).map(strip => ({ id: `${piece.id}/${strip.id}`, pts: strip.pts, brightness: 1, speed: 1 }));
// A twin plays nothing: it shows the light of the strip it copies.
function onEveryStrip(piece, lit) {
  if (!lit) return null;
  const mine = new Map(); let from = 0;
  for (const strip of physicalStrips(piece.strips)) { mine.set(strip.id, lit.slice(from, from + strip.pts.length)); from += strip.pts.length; }
  return piece.strips.flatMap(strip => { const source = mine.get(strip.twinOf || strip.id) || []; return strip.pts.map((_, i) => source[i] || [0, 0, 0]); });
}
const bytes = ({ r, g, b }) => [r, g, b];

function colors(strips, picture, t, normBounds = null) {
  const pattern = picture && patternOf(picture.patternId);
  if (!pattern || !strips.length) return null;
  return renderPixelFrame({
    t, strips, patternId: pattern.id, activeFn: pattern.fn, paletteNorm: normalizePalette(picture.palette), normBounds,
  }).pixels.map(bytes);
}

// The colors of every light at time t: one list for each piece of the wall, or
// null for a piece that cannot be drawn.
//   pictures  one lookPicture for each piece, or `one`: a single picture for the
//             whole wall, drawn across it in the wall's own space
export function wallColors({ wall, pictures = [], one = null, t = 0 }) {
  if (!one) return wall.pieces.map((piece, index) => onEveryStrip(piece, colors(bare(piece), pictures[index], t)));
  const all = colors(wall.pieces.flatMap(bare), one, t, wall.bounds);
  let from = 0;
  return wall.pieces.map(piece => {
    const count = physicalStrips(piece.strips).reduce((sum, strip) => sum + strip.pts.length, 0);
    const mine = all && count ? all.slice(from, from + count) : null;
    from += count;
    return onEveryStrip(piece, mine);
  });
}
