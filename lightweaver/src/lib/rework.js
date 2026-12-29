// What Patterns' Design and Lab tabs do to the comps record, as pure functions.
//
// Design plays an idea on the selected rows; the ideas you pass by leave nothing
// behind. Lab changes what the selected rows play: colors and pace on the pattern
// itself, character and layers on its recipe (lib/builtPattern.js). A pattern that
// is a program has no recipe, so its first such change makes a version of layers
// that keeps its colors and moves in a like way. Everything lands as an ordinary
// swatch, so Library, Layout and the card read it with nothing extra.

import {
  addBuiltSwatch, builtRecipeOfSwatch, customSwatches, duplicateSwatch, removeSwatch, setSwatchRecipe, swatchOf, updateSwatch,
} from './groupings.js';
import { copyName, heldElsewhere, patternLabel, playOnRows, readAdjust, shortSwatchName } from './adjust.js';
import { isBuiltPatternId } from './builtPattern.js';
import { bankTileId } from './moodWall.js';
import { keepTile } from './exploreSession.js';
import { swatchWhere } from './swatchWhere.js';
import { layerControls, starterRecipe, updateLayer, withPalette } from './patternBuilder.js';
import { paceOf } from './patternPace.js';

/** The patterns of the owner's own: not the copies that "only these" makes of a library pattern. */
export const yoursOf = state => customSwatches(state).filter(swatch => shortSwatchName(swatch) !== patternLabel(swatch));

/** Which tile a swatch is, to mark the idea that plays. */
export const tileIdOf = swatch => (!swatch ? '' : isBuiltPatternId(swatch.patternId) ? swatch.patternId : bankTileId(swatch.patternId, swatch.palette?.stops));

const inUse = (state, playlist, swatchId) => swatchWhere(state, playlist, swatchId).total > 0
  || (state.groupings || []).some(grouping => JSON.stringify(grouping.columns || []).includes(`"swatchId":"${swatchId}"`));

/**
 * Play an idea on the rows. `passing` is the idea tried before it, when it was not
 * kept: its swatch goes once nothing plays it. Returns { state, swatchId, made },
 * `made` true when this added the swatch.
 */
export function playIdea(state, groupingId, refs, tile, { passing = null, playlist = null } = {}) {
  const had = new Set(customSwatches(state).map(swatch => swatch.id));
  const kept = keepTile(state, tile);
  if (!kept.swatchId) return { state, swatchId: null, made: false };
  const made = !had.has(kept.swatchId);
  let next = made ? updateSwatch(kept.state, kept.swatchId, { made: 'design' }) : kept.state;
  next = playOnRows(next, groupingId, refs, kept.swatchId);
  if (passing && passing !== kept.swatchId && swatchOf(next, passing) && !inUse(next, playlist, passing)) next = removeSwatch(next, passing);
  return { state: next, swatchId: kept.swatchId, made };
}

// How a program moves, as the starter that moves most like it.
const LIKE = { wave: 'sea-mist', colour: 'rainbow', breath: 'still-glow', flicker: 'candle', sparkle: 'starfield', beat: 'heartbeat', travel: 'ember-tide' };

/** The recipe the Lab shows for a swatch: its own, or the version of layers a change would make. */
export function recipeFor(state, swatchId, palette = null) {
  const swatch = swatchOf(state, swatchId);
  if (!swatch) return null;
  const stops = swatch.palette?.stops;
  const own = builtRecipeOfSwatch(state, swatchId);
  if (own) return stops ? withPalette(own, stops) : own;
  return starterRecipe(LIKE[paceOf(swatch.patternId, 1)?.kind] || 'ember-tide', stops || (palette || []).map(color => color.toLowerCase()));
}

/**
 * Change the recipe of `swatchId` where the rows play it. Nothing else that plays
 * the same pattern changes. Returns { state, swatchId } of what the rows play then.
 */
export function reworkRows(state, groupingId, refs, swatchId, change, { palette = null, stripIds = [], playlist = null, place = '' } = {}) {
  const swatch = swatchOf(state, swatchId);
  const before = recipeFor(state, swatchId, palette);
  const recipe = before && change(before);
  if (!recipe || recipe === before) return { state, swatchId };
  const { playing } = readAdjust(state, groupingId, refs, { stripIds, playlist });
  const rows = playing.filter(source => source.swatchId === swatchId).map(source => source.ref);
  if (isBuiltPatternId(swatch.patternId)) {
    let next = state;
    let id = swatchId;
    if (heldElsewhere(state, groupingId, playing, swatchId, playlist)) {
      const copy = duplicateSwatch(state, swatchId, copyName(state, swatch, place));
      next = playOnRows(copy.state, groupingId, rows, copy.swatchId);
      id = copy.swatchId;
    }
    // The colors are in the recipe now, so a set laid over it would only hide them.
    return { state: updateSwatch(setSwatchRecipe(next, id, recipe), id, { palette: null, made: 'lab' }), swatchId: id };
  }
  const added = addBuiltSwatch(state, recipe, `${shortSwatchName(swatch)} reworked`);
  if (!added.swatchId) return { state, swatchId };
  const { brightness, hueShift, feel, react = 'off' } = swatch;
  const next = updateSwatch(added.state, added.swatchId, { brightness, hueShift, feel, react, made: 'lab' });
  return { state: playOnRows(next, groupingId, rows, added.swatchId), swatchId: added.swatchId };
}

/** Keep what the rows play under a name: a new pattern of the owner's own, and the rows move onto it. */
export function keepAs(state, groupingId, refs, swatchId, name, { made = 'lab', stripIds = [], playlist = null } = {}) {
  const swatch = swatchOf(state, swatchId);
  const label = String(name || '').trim();
  if (!swatch || !label) return { state, swatchId: null };
  const { playing } = readAdjust(state, groupingId, refs, { stripIds, playlist });
  const rows = playing.filter(source => source.swatchId === swatchId).map(source => source.ref);
  const copy = duplicateSwatch(state, swatchId, label);
  return { state: playOnRows(updateSwatch(copy.state, copy.swatchId, { made }), groupingId, rows, copy.swatchId), swatchId: copy.swatchId };
}

/** A name nobody has yet: "Slow ocean", "Slow ocean 2". */
export function freeName(state, base) {
  const taken = new Set(customSwatches(state).map(swatch => swatch.name.toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  return name;
}

// Character: how much a recipe shows of itself. Quiet has wide soft shapes and faint
// extras; Bold has small sharp shapes and full ones.
export const CHARACTERS = Object.freeze([
  { id: 'quiet', label: 'Quiet', size: 25, softness: 100, amount: 35 },
  { id: 'balanced', label: 'Balanced', size: 45, softness: 70, amount: 65 },
  { id: 'bold', label: 'Bold', size: 75, softness: 25, amount: 100 },
]);
// A bigger cloud is a calmer one; every other size counts the other way.
const sizeOf = (kind, character) => (kind === 'cloud' ? 100 - character.size : character.size);

export function withCharacter(recipe, id) {
  const character = CHARACTERS.find(item => item.id === id);
  if (!character) return recipe;
  return recipe.layers.reduce((next, layer, index) => {
    const { kind } = layerControls(layer);
    return updateLayer(next, index, {
      ...(kind === 'solid' ? {} : { size: sizeOf(kind, character) }),
      ...(kind === 'wave' ? { softness: character.softness } : {}),
      ...(index ? { amount: character.amount } : {}),
    });
  }, recipe);
}

/** The character a recipe has now, or '' when it was set by hand. */
export const characterOf = recipe => CHARACTERS.find(item => JSON.stringify(withCharacter(recipe, item.id).layers) === JSON.stringify(recipe.layers))?.id || '';
