// Ready colour looks for an overlay: one click sets its whole colour (hue,
// tint and the tones) and leaves how it moves alone. They are ordinary effects
// (lib/overlayEffects.js), so nothing new is saved and every slider still works
// from where a look leaves it.
import { OVERLAY_TONES_OFF, normalizeOverlayEffects } from './overlayEffects.js';

const COLOUR_OFF = Object.freeze({ hue: 0, tint: null, ...OVERLAY_TONES_OFF });
const COLOUR_KEYS = Object.keys(COLOUR_OFF);

export const OVERLAY_COLOUR_LOOKS = Object.freeze([
  { id: 'plain', name: 'As it is', title: 'The colours of the picture itself', effects: {} },
  { id: 'warm', name: 'Warm', title: 'Towards amber', effects: { warmth: 0.55, colour: 0.15 } },
  { id: 'deep', name: 'Deep', title: 'No white, richer and darker', effects: { lessWhite: 0.7, colour: 0.35, contrast: 0.25 } },
  { id: 'gold', name: 'Gold', title: 'Everything in golds', effects: { tint: [[190, 85, 10], [255, 195, 80]] } },
  { id: 'moss', name: 'Moss', title: 'Everything in greens', effects: { tint: [[40, 130, 40], [170, 235, 90]] } },
  { id: 'dusk', name: 'Dusk', title: 'Violet in the dark parts, rose in the bright', effects: { tint: [[110, 40, 200], [255, 130, 110]] } },
].map(look => Object.freeze({ ...look, effects: Object.freeze(look.effects) })));

const colourOf = effects => {
  const set = normalizeOverlayEffects(effects);
  return JSON.stringify(COLOUR_KEYS.map(key => set[key] ?? COLOUR_OFF[key]));
};

/** The effects with their colour replaced by `look`'s; speed, trails and soften stay. */
export const colourLookEffects = (effects, look) => normalizeOverlayEffects({ ...(effects || {}), ...COLOUR_OFF, ...(look?.effects || {}) });

/** The effects without any colour change: the picture's own colours. */
export const withoutColour = effects => colourLookEffects(effects, null);

/** Whether the colour is exactly this look's. */
export const isColourLook = (effects, look) => colourOf(effects) === colourOf(look.effects);
export const hasColour = effects => !isColourLook(effects, OVERLAY_COLOUR_LOOKS[0]);
