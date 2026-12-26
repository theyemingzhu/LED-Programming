// What the keeper's remote (components/pieces/PieceRemote.jsx) shows, as plain
// functions: which pattern draws each look, the piece's own shape for the
// drawings, the brightness number, and the one status line.
import { createProjectPreviewStrip } from './previewVisuals.js';
import { tileShapeHash, tileShapePoints } from './patternTileShape.js';

const text = value => String(value ?? '').trim();

// The tiles of the grid, in the card's order. A look is drawn with the pattern
// its first zone plays; a card that names none is drawn by the look's own id.
export function lookTiles(piece) {
  const looks = Array.isArray(piece?.looks) ? piece.looks : [];
  return looks.map(look => ({
    id: look.id,
    name: look.name,
    drawId: text(look.patternIds?.[0]) || look.id,
    selected: look.id === piece.currentLookId,
  }));
}

// The piece's own shape, fitted for the drawings: { points, hash }. Empty
// points mean the project has no placed lights to draw.
export function pieceShape(strips) {
  const preview = createProjectPreviewStrip({ strips: Array.isArray(strips) ? strips : [] });
  const points = tileShapePoints(preview.pts, { offIndexes: preview.offIndexes, twins: preview.twins });
  return { points, hash: tileShapeHash(points) };
}

// Brightness as a whole percent for the slider, never above what the card allows.
export function brightnessPercent(piece) {
  if (typeof piece?.brightness !== 'number' || !Number.isFinite(piece.brightness)) return null;
  const value = piece.brightness;
  const ceiling = typeof piece.ceiling === 'number' && Number.isFinite(piece.ceiling) ? piece.ceiling : 1;
  return Math.round(Math.min(Math.max(value, 0), Math.max(ceiling, 0)) * 100);
}

export function sliderToBrightness(percent) {
  const value = Number(percent);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value / 100)) : 0;
}

// The one line under the stage. `sentence` is a message to show as it is (the
// browser's own question, or why nothing was found).
export function remoteStatusLine({ finding = false, piece = null, sentence = '' } = {}) {
  if (sentence) return sentence;
  if (finding) return 'Looking for your piece on this Wi-Fi';
  if (piece?.reachable) return 'On this Wi-Fi';
  return 'Your piece was not found on this Wi-Fi.';
}
