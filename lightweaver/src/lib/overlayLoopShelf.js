// The Loops shelf in Overlay options: the model behind it.
//
// The shelf lists every loop of lib/overlayLoops.js as a card (name, one line,
// selected or not). Choosing a card makes that loop the overlay's picture; the
// overlay keeps its frame, blend, amount and effects, so Slow, Trails, Soften,
// Hue and Tint, and a bake to the card, treat it like any other picture.
// A name the owner typed is kept; a name the app made ("Rings", "Fire") follows
// the picture. Every function is pure.

import { OVERLAY_LOOPS, overlayLoopById } from './overlayLoops.js';
import { normalizePlacedLook } from './placedLook.js';

export const LOOP_SHELF_TITLE = 'Loops';
export const LOOP_SHELF_HELP = 'Ready moving pictures. Choose one to play it over the piece.';

/** The cards, in shelf order, with the picture's own loop marked selected. */
export function loopShelf(picture) {
  const current = picture?.mode === 'loop' ? picture.loop : null;
  return OVERLAY_LOOPS.map(loop => ({ id: loop.id, name: loop.name, note: loop.note, selected: loop.id === current }));
}

/** Whether a name is one the app gave an overlay ("Rings", "Fire"), not one the owner typed. */
export const madeByApp = name => /^(.* )?(rings|sweep)$/i.test(name) || name === 'Clip' || name === 'Loop'
  || OVERLAY_LOOPS.some(loop => loop.name === name);

/** The patch for `updateOverlay` that makes loop `id` this overlay's picture, or null for an unknown loop. */
export function loopPatch(overlay, id) {
  const loop = overlayLoopById(id);
  if (!loop) return null;
  const picture = normalizePlacedLook({ ...overlay.picture, mode: 'loop', loop: loop.id, media: null });
  return { picture, ...(madeByApp(overlay.name || '') ? { name: loop.name } : {}) };
}

/** The patch that leaves the loop for the plain Rings picture. */
export const leaveLoopPatch = overlay => ({ picture: normalizePlacedLook({ ...overlay.picture, mode: 'rings', loop: null, media: null }) });
