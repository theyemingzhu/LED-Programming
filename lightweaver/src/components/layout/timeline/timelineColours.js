import { swatchOf } from '../../../lib/groupings.js';
import { shownStops } from '../../../lib/swatchMotionPrint.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';

// Colours for the Timeline's blocks and the comp pictures: the colours the lights really
// show (shownStops renders the pattern the way the canvas does), as the swatches use.

const gradient = colours => (colours.length > 1 ? `linear-gradient(90deg, ${colours.join(', ')})` : colours.length === 1 ? colours[0] : null);

export function swatchColours(arrangements, swatchId) {
  const swatch = swatchOf(arrangements, swatchId);
  const pattern = swatch ? REAL_PATTERN_BY_ID.get(swatch.patternId) : null;
  return pattern ? shownStops({ patternId: swatch.patternId, palette: pattern.pal, look: swatch }) : [];
}
/** What a built-in pattern shows in its own colours. */
function patternColours(patternId) {
  const pattern = patternId ? REAL_PATTERN_BY_ID.get(patternId) : null;
  return pattern ? shownStops({ patternId, palette: pattern.pal }) : [];
}
export const swatchGradient = (arrangements, swatchId) => gradient(swatchColours(arrangements, swatchId));
export const swatchLabel = (arrangements, swatchId) => {
  const swatch = swatchOf(arrangements, swatchId);
  if (!swatch) return '';
  return swatch.custom ? swatch.name : (REAL_PATTERN_BY_ID.get(swatch.patternId)?.label || swatch.patternId);
};

// Along a timeline, a row of colours reads as time passing. So a block is one calm colour,
// the middle of what it plays, and the palette itself stays in a small chip beside the name.
// Its lightness stays inside the theme's range, so the name on it can always be read.
const calm = colour => `oklch(from color-mix(in oklab, ${colour} 52%, var(--bg-elev)) clamp(var(--clip-l-min), l, var(--clip-l-max)) c h)`;
const middle = colours => colours[Math.floor(colours.length / 2)];
export const swatchTint = (arrangements, swatchId) => {
  const colour = middle(swatchColours(arrangements, swatchId));
  return colour ? calm(colour) : null;
};

/** A Moment's one colour: its first layer's for a comp, the middle of its palette for the rest. */
export function momentTint(moment, arrangements) {
  if (moment.type === 'comp') {
    const lead = moment.layers.find(layer => layer.swatchId);
    return (lead && swatchTint(arrangements, lead.swatchId)) || 'var(--bg-elev-2)';
  }
  const colours = moment.colours?.length ? moment.colours : (moment.type === 'pattern' && patternColours(moment.entry?.patternId)) || [];
  return colours.length ? calm(middle(colours)) : 'var(--bg-elev-2)';
}

/** The colours of a saved look: the palettes of the patterns its sections play, each pattern once, in order. */
export function lookColours(look) {
  const ids = [...Object.values(look?.sectionLooks || {}), look?.defaultLook].map(value => value?.patternId).filter(Boolean);
  const unique = [...new Set(ids.length ? ids : [look?.patternId].filter(Boolean))];
  return unique.flatMap(id => patternColours(id).slice(0, unique.length > 1 ? 3 : 5));
}

/** The fill of a Moment's block: its layers' swatches side by side, a pattern's palette, or a quiet neutral. */
export function momentGradient(moment, arrangements) {
  if (moment.type === 'comp') {
    const colours = moment.layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId) : []));
    return gradient(colours) || 'linear-gradient(90deg, var(--bg-elev-2), var(--bg-elev))';
  }
  if (moment.colours?.length) return gradient(moment.colours);
  if (moment.type === 'pattern') {
    const made = gradient(patternColours(moment.entry?.patternId));
    if (made) return made;
  }
  return 'linear-gradient(90deg, var(--bg-elev-2), var(--bg-elev))';
}

/** Short colour list for the closed bar's mini strip. */
export function momentColourStops(moment, arrangements) {
  if (moment.type === 'comp') return moment.layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId).slice(0, 3) : []));
  if (moment.colours?.length) return moment.colours.slice(0, 4);
  if (moment.type === 'pattern') return patternColours(moment.entry?.patternId).slice(0, 4);
  return [];
}

export function momentName(moment, arrangements) {
  return moment.label
    || (moment.type === 'comp' ? arrangements.groupings.find(item => item.id === moment.groupingId)?.name : '')
    || moment.id;
}
