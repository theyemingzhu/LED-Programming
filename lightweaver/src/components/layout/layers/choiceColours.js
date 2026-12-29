import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { shownStops } from '../../../lib/swatchMotionPrint.js';

// The colors a swatch shows, for the picture cards to play in. Empty when they
// cannot be worked out; the cards then use their own.
export function swatchPictureColours(swatch) {
  try {
    const pattern = REAL_PATTERN_BY_ID.get(swatch?.patternId);
    const palette = swatch?.palette?.stops || pattern?.pal;
    if (!palette) return [];
    return shownStops({ patternId: swatch.patternId, palette, look: swatch, max: 4 });
  } catch {
    return [];
  }
}
