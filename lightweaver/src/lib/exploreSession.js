// What an Explore visit does to the groupings record, as pure functions.
//
// Trying a tile gives its recipe a swatch and sets that swatch as the look of
// the scope (the selected layers, one strip, or every player layer of the open
// comp). Nothing is stored for good until the owner stars a tile:
//   - closing without a star puts every look back and removes the swatches the
//     visit made, so the project is as it was
//   - starring keeps the swatch; if the starred tile is the one being tried, it
//     is left applied
// The component runs the tries with `history: false` and the close as one
// undo step (restore, then the kept result), so a visit never floods Undo.
//
// A tile is a generated recipe, or (from a described mood, lib/moodWall.js) a
// bank pattern, perhaps in other colors: { patternId, stops }. Both are kept as
// a swatch of the owner's own. A swatch that was there before the visit is
// never removed by it (`before`), also when a tile turns out to be the same.

import {
  WHOLE_PIECE, addBankSwatch, addBuiltSwatch, coversOf, customSwatches, findLayer, playLayerLook, playStripLook, removeSwatch, restoreCovers, setLayerLookOn, swatchOf,
} from './groupings.js';
import { isBuiltPatternId } from './builtPattern.js';
import { bankTileId } from './moodWall.js';

/**
 * What a visit plays on: [{ kind: 'layer' | 'strip', id }].
 * Selected layers first (a mirror layer stands for its source, and a layer whose
 * ancestor is also chosen is covered by it); else one selected strip; else the
 * whole piece: every root layer that plays its own look, then loose strips.
 * `whole` asks for the one pattern over the whole piece instead.
 */
export function exploreTargets(grouping, { whole = false, layerIds = [], stripIds = [], looseStripIds = [] } = {}) {
  const out = []; const seen = new Set();
  const add = (kind, id) => { const key = `${kind}:${id}`; if (!seen.has(key)) { seen.add(key); out.push({ kind, id }); } };
  const layers = grouping?.layers || [];
  if (whole) return [{ kind: 'layer', id: WHOLE_PIECE }];
  if (layerIds.length) {
    for (const id of layerIds) {
      const layer = findLayer(grouping, id);
      if (!layer) continue;
      add('layer', layer.mirrorOf && findLayer(grouping, layer.mirrorOf) ? layer.mirrorOf : layer.id);
    }
    return out;
  }
  if (stripIds.length === 1) return [{ kind: 'strip', id: stripIds[0] }];
  for (const layer of layers) if (!layer.mirrorOf) add('layer', layer.id);
  for (const id of looseStripIds) add('strip', id);
  return out;
}

/** The looks the targets have now, so a close can put them back. */
export function captureOriginals(grouping, targets) {
  const covers = coversOf(grouping);
  return targets.map(found => {
    const target = { ...found, covers };
    if (target.kind === 'layer') {
      if (target.id === WHOLE_PIECE) return { ...target, swatchId: grouping?.whole?.look?.swatchId || null, on: true };
      const layer = findLayer(grouping, target.id);
      return { ...target, swatchId: layer?.look?.swatchId || null, on: layer ? layer.lookOn !== false : true };
    }
    return { ...target, swatchId: grouping?.stripLooks?.[target.id]?.swatchId || null, on: true };
  });
}

function setTargets(state, groupingId, targets, swatchId) {
  let next = state;
  for (const target of targets) {
    const grouping = next.groupings.find(item => item.id === groupingId);
    if (!grouping) break;
    if (target.kind === 'layer') {
      if (target.id !== WHOLE_PIECE && !findLayer(grouping, target.id)) continue;
      next = playLayerLook(next, groupingId, target.id, swatchId);
      if (swatchId) next = setLayerLookOn(next, groupingId, target.id, target.on !== false);
    } else {
      next = playStripLook(next, groupingId, target.id, swatchId);
    }
  }
  return next;
}

/** Try a tile: give it a swatch and play it on the targets. Returns { state, swatchId }. */
export function tryTile(state, groupingId, targets, tile) {
  const made = keepTile(state, tile);
  if (!made.swatchId) return { state, swatchId: null };
  const asked = targets.map(target => ({ ...target, on: true }));
  return { state: setTargets(made.state, groupingId, asked, made.swatchId), swatchId: made.swatchId };
}

/** Star a tile: keep it as a swatch without applying it. Returns { state, swatchId }. */
export const keepTile = (state, tile) => (tile.patternId
  ? addBankSwatch(state, { patternId: tile.patternId, stops: tile.stops, name: tile.name })
  : addBuiltSwatch(state, tile.recipe, tile.name));

const swatchIdsOf = (state, tileId) => customSwatches(state)
  .filter(swatch => (isBuiltPatternId(tileId) ? swatch.patternId === tileId : bankTileId(swatch.patternId, swatch.palette?.stops) === tileId))
  .map(swatch => swatch.id);

/** The swatches a visit found, which it leaves alone. */
export const swatchesBefore = state => new Set(customSwatches(state).map(swatch => swatch.id));

/** Un-star a tile: its swatch goes (whoever plays it goes back to no pattern of its own). */
export function dropTile(state, tileId, before = new Set()) {
  return swatchIdsOf(state, tileId).filter(id => !before.has(id)).reduce((next, id) => removeSwatch(next, id), state);
}

/**
 * End a visit. `originals` are what captureOriginals read at the start,
 * `visited` every tile id the visit touched, `kept` the starred ones,
 * `tried` the one playing now. When the tried tile is starred it stays applied;
 * otherwise the looks go back. Swatches of unstarred tiles are removed.
 */
export function closeExplore(state, groupingId, originals, { visited = [], kept = [], tried = null, before = new Set() } = {}) {
  const keepSet = new Set(kept);
  let next = state;
  if (!(tried && keepSet.has(tried))) {
    for (const original of originals) {
      const grouping = next.groupings.find(item => item.id === groupingId);
      if (!grouping) break;
      const swatchId = original.swatchId && swatchOf(next, original.swatchId) ? original.swatchId : null;
      next = setTargets(next, groupingId, [original], swatchId);
    }
    // The groups that played over them do so again.
    if (originals[0]?.covers) next = restoreCovers(next, groupingId, originals[0].covers);
  }
  for (const patternId of visited) if (!keepSet.has(patternId)) next = dropTile(next, patternId, before);
  return next;
}
