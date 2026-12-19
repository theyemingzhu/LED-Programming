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

/** The colours of a saved look: the palettes of the patterns its sections play, each pattern once, in order. */
export function lookColours(look) {
  const ids = [...Object.values(look?.sectionLooks || {}), look?.defaultLook].map(value => value?.patternId).filter(Boolean);
  const unique = [...new Set(ids.length ? ids : [look?.patternId].filter(Boolean))];
  return unique.flatMap(id => (REAL_PATTERN_BY_ID.get(id)?.pal || []).slice(0, unique.length > 1 ? 3 : 5));
}

/** The fill of a Moment's block: its layers' swatches side by side, a pattern's palette, or a quiet neutral. */
export function momentGradient(moment, arrangements) {
  if (moment.type === 'comp') {
    const colours = moment.layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId) : []));
    return gradient(colours) || 'linear-gradient(90deg, var(--bg-elev-2), var(--bg-elev))';
  }
  if (moment.colours?.length) return gradient(moment.colours);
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
  if (moment.colours?.length) return moment.colours.slice(0, 4);
  if (moment.type === 'pattern') return (REAL_PATTERN_BY_ID.get(moment.entry?.patternId)?.pal || []).slice(0, 4);
  return [];
}

export function momentName(moment, arrangements) {
  return moment.label
    || (moment.type === 'comp' ? arrangements.groupings.find(item => item.id === moment.groupingId)?.name : '')
    || moment.id;
}

/** Film-strip frames on a Moment's block: one frame per this many seconds, the
 *  shortest step that keeps a frame at least `minPx` wide at this zoom. */
const FRAME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300];
export function filmFrameSeconds(pxPerSecond, minPx = 36) {
  const px = Number(pxPerSecond) > 0 ? Number(pxPerSecond) : 0;
  return FRAME_STEPS.find(step => step * px >= minPx) || FRAME_STEPS[FRAME_STEPS.length - 1];
}
