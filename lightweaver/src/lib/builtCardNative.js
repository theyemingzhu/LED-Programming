// Built patterns (Explore) played by the card itself.
//
// A built pattern is a layered recipe in the same JSON the firmware's
// NativeRecipe parser reads (lib/builtPattern.js). The card registers the
// recipe of every look that carries one, under the look's id, and a zone whose
// patternId names a registered id renders that recipe over the zone's own
// pixels (LightweaverStorage.cpp synchronizeNativeRecipes, LightweaverPatterns.cpp
// isSupportedProceduralPattern). So a built pattern needs no recording:
//
//   * the project gains one CARRIER look per distinct recipe in use:
//       { id: 'lw-<hash>', mode: 'procedural', preset: 'lw-<hash>', nativeRecipe }
//   * every zone that plays the pattern has patternId 'lw-<hash>'.
//
// Everything here is pure. A card that does not say it can do this (see
// cardPlaysBuiltNatively) keeps the older behaviour: a calm stand-in pattern
// on the zone, or a recording of the comp.

import { BUILT_ID_PREFIX, isBuiltPatternId, sealBuiltPattern } from './builtPattern.js';

export const BUILT_ROUTE_PREFIX = 'lw-';
export const BUILT_CARRIER_LABEL = 'Explored pattern';
// The most looks a card holds (firmware LW_MAX_LOOKS).
export const CARD_MAX_LOOKS = 32;

export const isBuiltRouteId = id => typeof id === 'string' && /^lw-[0-9a-z]{10}$/.test(id);

/** 'built:<hash>' -> 'lw-<hash>', the id the card registers the recipe under. */
export function builtRouteId(builtId) {
  return isBuiltPatternId(builtId) ? `${BUILT_ROUTE_PREFIX}${builtId.slice(BUILT_ID_PREFIX.length)}` : '';
}

/**
 * Does the card play a layered recipe from a zone? That path shipped with the
 * shape patterns (firmware 1.3.0), so the same capability tells it.
 */
export const cardPlaysBuiltNatively = capabilities => Number(capabilities?.shapePatterns) >= 1;

/** The route ids of built patterns that the given zones (or look zones) play. */
export function builtRoutesInZones(...zoneLists) {
  const found = new Set();
  for (const zones of zoneLists) {
    for (const zone of Array.isArray(zones) ? zones : []) {
      if (isBuiltRouteId(zone?.patternId)) found.add(zone.patternId);
    }
  }
  return [...found];
}

/** The carrier look for one recipe, or null when the recipe cannot be one. */
export function builtCarrierLook(recipe) {
  const sealed = sealBuiltPattern(recipe);
  if (!sealed) return null;
  return {
    id: sealed.id,
    label: BUILT_CARRIER_LABEL,
    mode: 'procedural',
    preset: sealed.id,
    nativeRecipe: sealed,
  };
}

/**
 * Carrier looks for the routes in use. built: the groupings `built` map
 * (hash -> recipe). A route with no recipe is unknown to the card, so
 * { ok: false } and the caller falls back. Also { ok: false, reason: 'limit' }
 * when the carriers would not fit beside the looks already there.
 */
export function builtCarrierLooks({ routes = [], built = {}, existingLooks = [], maxLooks = CARD_MAX_LOOKS } = {}) {
  const have = new Set(existingLooks.map(look => look?.id));
  const carriers = [];
  for (const route of routes) {
    if (have.has(route)) continue;
    const carrier = builtCarrierLook(built?.[route.slice(BUILT_ROUTE_PREFIX.length)]);
    if (!carrier || carrier.id !== route) return { ok: false, reason: 'recipe' };
    carriers.push(carrier);
  }
  if (existingLooks.length + carriers.length > maxLooks) return { ok: false, reason: 'limit' };
  return { ok: true, looks: carriers };
}

/** A layered recipe has no `kind` (the firmware's default) and lists layers. */
export const isLayeredNativeRecipe = recipe => Boolean(recipe) && typeof recipe === 'object'
  && recipe.kind === undefined && Array.isArray(recipe.layers);

/**
 * A layered recipe exactly as the card reads it, or a thrown RangeError.
 * The recipe must already be in canonical form: normalising must change
 * nothing, so what a person previewed is what the card is sent.
 */
export function normalizeLayeredNativeRecipe(recipe) {
  const sealed = sealBuiltPattern(recipe);
  if (!sealed || JSON.stringify(sealed) !== JSON.stringify(sealBuiltPattern(sealed))) {
    throw new RangeError('A built pattern needs two to eight colours and one to three layers the card can play.');
  }
  return sealed;
}
