import { customSwatches } from '../../../lib/groupings.js';
import { compPlayerLayers } from '../../../lib/timeline.js';
import { CARD_PATTERN_BANK } from '../../../lib/cardPatternBank.js';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { lookColours, swatchColours } from './timelineColours.js';

const palette = id => REAL_PATTERN_BY_ID.get(id)?.pal || [];

/** What lib/timelineGenerator.js builds from: the project's comps, saved looks, card looks and swatches, with their colours. */
export function generatorInputs({ arrangements, savedLooks }) {
  const comps = arrangements.groupings.map(grouping => {
    const layers = compPlayerLayers(arrangements, grouping.id);
    return {
      id: grouping.id, name: grouping.name || grouping.id, open: grouping.id === arrangements.activeId, layers,
      colours: layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId).slice(0, 3) : [])),
    };
  // A comp where no layer has a pattern has nothing of its own to play, so it is not offered.
  }).filter(comp => comp.layers.some(layer => layer.swatchId));
  return {
    comps,
    savedLooks: (savedLooks || []).map(look => ({ id: look.id, name: look.label || look.id, colours: lookColours(look).slice(0, 4) })),
    patterns: CARD_PATTERN_BANK.map(pattern => ({ id: pattern.id, name: pattern.label || pattern.id, colours: palette(pattern.id).slice(0, 4) })),
    swatches: [
      ...REAL_PATTERNS.map(pattern => ({ id: pattern.id, name: pattern.label, colours: pattern.pal || [] })),
      ...customSwatches(arrangements).map(swatch => ({ id: swatch.id, name: swatch.name, colours: swatchColours(arrangements, swatch.id) })),
    ],
  };
}
