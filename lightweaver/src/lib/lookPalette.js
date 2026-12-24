// "Recolour any look": a swatch may play its pattern in another set of colours
// (`palette: { id, stops }`). Only patterns that hold their colours as data can
// take one:
//   built / Explore patterns  the stops replace the recipe's palette, so the
//                             result is just another recipe (plays on today's
//                             cards that take recipes, or from a recording)
//   card pattern banks 2 to 4 the stops replace the bank palette. The card does
//                             that per zone once it reports `lookPalette`.
// Every other pattern keeps its own colours.

import {
  BUILT_ID_PREFIX, builtPatternHash, builtPatternId, hexToRgb, isBuiltPatternId, sealBuiltPattern,
} from './builtPattern.js';
import { builtRecipeFor, registerBuiltPatterns } from './builtPatternRegistry.js';
import { cardBankPreviewId, isCardBankPatternId } from './cardBankPatterns.js';

export const PALETTE_MIN_STOPS = 2;
export const PALETTE_MAX_STOPS = 6;
export const CARD_MAX_PALETTES = 8;
export const LOOK_PALETTE_WAITS = 'These colors wait for the next card update. Until then the card plays the original colors.';
export const LOOK_PALETTE_FIXED = 'This pattern keeps its own colors.';

export const LOOK_PALETTES = Object.freeze([
  { id: 'ember', name: 'Ember', stops: ['#1c0703', '#6e1a06', '#c94a0c', '#ff9a2e', '#ffd8a0'] },
  { id: 'rose-gold', name: 'Rose gold', stops: ['#2a0d0c', '#8a3a3a', '#d27a68', '#f0b48a', '#ffe3c8'] },
  { id: 'forest', name: 'Forest', stops: ['#07130a', '#173d1e', '#3f6b2a', '#8a6a2c', '#d9b35c'] },
  { id: 'dusk', name: 'Dusk', stops: ['#140a22', '#43204f', '#8c3560', '#d6674a', '#f6b36b'] },
  { id: 'sea-glass', name: 'Sea glass', stops: ['#04181a', '#0f4a47', '#2f8a78', '#86c9a8', '#dcf2d8'] },
  { id: 'moonlight', name: 'Moonlight', stops: ['#070b18', '#1f2c4e', '#4f6590', '#a3b4d0', '#eef0f4'] },
]);

const HEX = /^#[0-9a-f]{6}$/;

/** A stored or typed palette in its one form ({ id, stops }), or null (the pattern's own colours). */
export function normalizeLookPalette(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.stops)) return null;
  const stops = value.stops.map(stop => String(stop || '').toLowerCase()).filter(stop => HEX.test(stop)).slice(0, PALETTE_MAX_STOPS);
  if (stops.length < PALETTE_MIN_STOPS) return null;
  return { id: typeof value.id === 'string' && value.id ? value.id : 'custom', stops };
}

export const sameLookPalette = (a, b) => (normalizeLookPalette(a)?.stops.join() || '') === (normalizeLookPalette(b)?.stops.join() || '');

export const canRecolour = patternId => isBuiltPatternId(patternId) || isCardBankPatternId(patternId);

/**
 * The id of a built pattern in other colours: the same recipe with these stops,
 * remembered in the built registry. `recipe` may be omitted once the pattern
 * has been read. Returns the original id when it cannot be made.
 */
export function recolouredBuiltId(patternId, stops, recipe = null) {
  const source = recipe || builtRecipeFor(patternId);
  const sealed = source ? sealBuiltPattern({ ...source, palette: stops }) : null;
  if (!sealed) return patternId;
  registerBuiltPatterns({ [builtPatternHash(sealed)]: sealed });
  const id = builtPatternId(sealed);
  return id.startsWith(BUILT_ID_PREFIX) ? id : patternId;
}

/** The pattern id the Studio preview plays for a swatch's pattern in `palette`. */
export function recolouredPreviewId(patternId, palette) {
  const clean = normalizeLookPalette(palette);
  if (!clean) return patternId;
  if (isBuiltPatternId(patternId)) return recolouredBuiltId(patternId, clean.stops);
  if (isCardBankPatternId(patternId)) return cardBankPreviewId(patternId, clean.stops);
  return patternId;
}

export const cardPlaysLookPalettes = capabilities => Number(capabilities?.lookPalette) >= 1;

/**
 * The card form of the recoloured zones. zones carry `palette` as hex stops;
 * a card that reports `lookPalette` gets a root table of [r, g, b] stops and
 * zones that name one by 1-based `palette`. Any other card (and any zone whose
 * pattern is not a bank pattern on the wire) has it removed, so its config is
 * what it was without one.
 */
export function planCardPalettes({ zones, looks, timeline = undefined, capabilities }) {
  const palettes = [];
  const keys = [];
  const supported = cardPlaysLookPalettes(capabilities);
  const convert = zone => {
    if (!zone || !Object.hasOwn(zone, 'palette')) return zone;
    const { palette, ...rest } = zone;
    if (!supported || !Array.isArray(palette) || !isCardBankPatternId(rest.patternId)) return rest;
    const key = palette.join();
    let at = keys.indexOf(key);
    if (at < 0) {
      if (keys.length >= CARD_MAX_PALETTES) {
        throw new RangeError(`This project uses more than ${CARD_MAX_PALETTES} color sets. A card holds ${CARD_MAX_PALETTES}.`);
      }
      at = keys.push(key) - 1;
      palettes.push(palette.slice(0, PALETTE_MAX_STOPS).map(hexToRgb));
    }
    return { ...rest, palette: at + 1 };
  };
  return {
    zones: zones.map(convert),
    looks: looks.map(look => (Array.isArray(look.zones) ? { ...look, zones: look.zones.map(convert) } : look)),
    timeline: timeline?.cues ? { ...timeline, cues: timeline.cues.map(cue => ({ ...cue, look: convert(cue.look) })) } : timeline,
    palettes,
  };
}
