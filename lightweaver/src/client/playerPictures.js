// Everything the look pictures need, in one file the player fetches after its
// first paint: the pattern renderer is not part of the first download.
import { tileShapeDots } from '../lib/patternTileShape.js';

export { default as ShapeTile } from '../v3/PatternShapeTile.jsx';
export * from './playerShape.js';

// What draws one card look: its first zone's pattern in that pattern's colours,
// or null when the bank cannot draw it (the colour swatch stays).
export function lookPicture(pattern, bank, shape) {
  const patternId = pattern?.zones?.[0]?.patternId || pattern?.id;
  if (!shape || !bank?.getCardPatternById(patternId)) return null;
  const palette = bank.getCardPatternFingerprint(patternId)?.palette;
  if (!palette?.length || !tileShapeDots({ patternId, palette, points: shape.points, geometryHash: shape.hash })) return null;
  return { patternId, palette };
}
