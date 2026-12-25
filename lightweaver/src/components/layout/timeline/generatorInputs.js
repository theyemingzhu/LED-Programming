import { customSwatches, swatchOf } from '../../../lib/groupings.js';
import { compChoices } from '../../../lib/compGrid.js';
import { activeColumnId } from '../../../lib/compColumns.js';
import { compPlayerLayers } from '../../../lib/timeline.js';
import { CARD_PATTERN_BANK } from '../../../lib/cardPatternBank.js';
import { calmSuitable, runtimePatternId } from '../../../lib/patternPace.js';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { lookColours, swatchColours } from './timelineColours.js';

const palette = id => REAL_PATTERN_BY_ID.get(id)?.pal || [];
// What a source plays, so a calm loop can ease it to gallery pace (lib/patternPace.js).
const swatchLook = (arrangements, swatchId) => {
  const swatch = swatchId ? swatchOf(arrangements, swatchId) : null;
  return swatch ? { patternId: swatch.patternId, speed: swatch.speed } : null;
};
const savedLookPlays = look => {
  const parts = [...Object.values(look?.sectionLooks || {}), look?.defaultLook].filter(part => typeof part?.patternId === 'string');
  const plays = parts.length ? parts : (typeof look?.patternId === 'string' ? [look] : []);
  return plays.map(part => ({ patternId: part.patternId, speed: Number.isFinite(part.speed) ? part.speed : 1 }));
};

/** What lib/timelineGenerator.js builds from: the project's comps, saved looks, card looks and swatches, with their colours. */
export function generatorInputs({ arrangements, savedLooks }) {
  // Every comp of every arrangement, as the Add menu lists them.
  const comps = compChoices(arrangements).map(({ id, columnId = null, name }) => {
    const layers = compPlayerLayers(arrangements, id, columnId);
    const grouping = arrangements.groupings.find(item => item.id === id);
    return {
      id, ...(columnId ? { columnId } : {}), name,
      open: id === arrangements.activeId && (!columnId || columnId === activeColumnId(grouping)), layers,
      colours: layers.flatMap(layer => (layer.swatchId ? swatchColours(arrangements, layer.swatchId).slice(0, 3) : [])),
      looks: layers.map(layer => swatchLook(arrangements, layer.swatchId)).filter(Boolean),
      ...(layers.some(layer => layer.swatchId && !calmSuitable(swatchLook(arrangements, layer.swatchId)?.patternId)) ? { calm: false } : {}),
    };
  // A comp where no layer has a pattern has nothing of its own to play, so it is not offered.
  }).filter(comp => comp.layers.some(layer => layer.swatchId));
  return {
    comps,
    savedLooks: (savedLooks || []).map(look => ({ id: look.id, name: look.label || look.id, colours: lookColours(look).slice(0, 4), looks: savedLookPlays(look) })),
    // One name per pattern the card really plays: Jellyfish, Deep Sea and Ocean
    // are the same light on the wall, and a loop of them would repeat itself.
    patterns: CARD_PATTERN_BANK
      .filter((pattern, index, all) => all.findIndex(other => runtimePatternId(other.id) === runtimePatternId(pattern.id)) === index)
      .map(pattern => ({
        id: pattern.id, name: pattern.label || pattern.id, colours: palette(pattern.id).slice(0, 4),
        looks: [{ patternId: pattern.id, speed: 1 }], ...(calmSuitable(pattern.id) ? {} : { calm: false }),
      })),
    swatches: [
      ...REAL_PATTERNS.map(pattern => ({ id: pattern.id, name: pattern.label, colours: pattern.pal || [] })),
      ...customSwatches(arrangements).map(swatch => ({ id: swatch.id, name: swatch.name, colours: swatchColours(arrangements, swatch.id) })),
    ],
  };
}
