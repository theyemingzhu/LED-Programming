import { swatchOf } from '../../../lib/groupings.js';
import { tintPaletteForLook } from '../../../lib/previewColorModifiers.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';

// Colours for the Timeline's blocks, from the same palettes the Pattern panel's swatches use.

const gradient = colours => (colours.length > 1 ? `linear-gradient(90deg, ${colours.join(', ')})` : colours.length === 1 ? colours[0] : null);

export function swatchColours(arrangements, swatchId) {
  const swatch = swatchOf(arrangements, swatchId);
  const pattern = swatch ? REAL_PATTERN_BY_ID.get(swatch.patternId) : null;
  return pattern?.pal?.length ? tintPaletteForLook(pattern.pal, swatch) : [];
}
export const swatchGradient = (arrangements, swatchId) => gradient(swatchColours(arrangements, swatchId));
export const swatchLabel = (arrangements, swatchId) => {
  const swatch = swatchOf(arrangements, swatchId);
  if (!swatch) return '';
  return swatch.custom ? swatch.name : (REAL_PATTERN_BY_ID.get(swatch.patternId)?.label || swatch.patternId);
};

/** The fill of a Moment's block: its layers' swatches side by side, a pattern's palette, or a quiet neutral. */
export function momentGradient(moment, arrangements) {
  if (moment.type === 'comp') {
    const colours = moment.layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId) : []));
    return gradient(colours) || 'linear-gradient(90deg, var(--bg-elev-2), var(--bg-elev))';
  }
  if (moment.type === 'pattern') {
    const pattern = REAL_PATTERN_BY_ID.get(moment.entry?.patternId);
    const made = pattern?.pal?.length ? gradient(pattern.pal) : null;
    if (made) return made;
  }
  return 'linear-gradient(90deg, var(--bg-elev-2), var(--bg-elev))';
}

/** Short colour list for the closed bar's mini strip. */
export function momentColourStops(moment, arrangements) {
  if (moment.type === 'comp') return moment.layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId).slice(0, 3) : []));
  if (moment.type === 'pattern') return (REAL_PATTERN_BY_ID.get(moment.entry?.patternId)?.pal || []).slice(0, 4);
  return [];
}

export function momentName(moment, arrangements) {
  return moment.label
    || (moment.type === 'comp' ? arrangements.groupings.find(item => item.id === moment.groupingId)?.name : '')
    || moment.id;
}
