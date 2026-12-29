// The Comps grid's reading and its one smart write (components/layout/comps).
// Pure: no React. The columns and cells themselves are lib/compColumns.js.
//
//   rows    overlay rows first, then the arrangement's layers as the Layers
//           panel lists them (strips are not rows).
//   cells   what one comp plays on one row.

import { WHOLE_PIECE, WHOLE_PIECE_NAME, allLayers, flattenGrouping, isKaleidoscope, kaleidoscopeSidesOf, layerRef, patternStateOf, stripIdsIn, stripRef } from './groupings.js';
import { activeColumnId, addOverlayRow, columnView, columnsOf, hasColumns, setOverlayCell } from './compColumns.js';
import { MAX_OVERLAYS } from './overlays.js';
import { rowsForEdit } from './compColumnCore.js';
import { takeById } from './paintTake.js';

/** The overlay rows of an arrangement: [{ id, name }]. */
export function gridOverlayRows(grouping) {
  return grouping ? rowsForEdit(grouping).map(row => ({ id: row.id, name: row.name })) : [];
}

/** The layer rows, in the Layers panel's order: [{ id, name, depth, parentId, parentName, sides, mirrorOfName }]. */
export function gridLayerRows(grouping) {
  const names = new Map(allLayers(grouping?.layers || []).map(layer => [layer.id, layer.name]));
  // A group is one row: what it holds shows again when it is ungrouped.
  const inGroup = new Set(allLayers(grouping?.layers || []).filter(layer => layer.group && !layer.mirrorOf)
    .flatMap(layer => allLayers(layer.children.filter(node => node.children)).map(item => item.id)));
  return flattenGrouping(grouping).filter(row => row.type === 'layer' && !inGroup.has(row.layer.id)).map(({ layer, depth, parentId }) => ({
    ...(layer.group ? { group: true } : {}),
    id: layer.id,
    name: layer.name,
    depth,
    parentId,
    parentName: parentId ? names.get(parentId) || '' : '',
    sides: isKaleidoscope(layer) ? kaleidoscopeSidesOf(layer) : 0,
    mirrorOfName: layer.mirrorOf ? names.get(layer.mirrorOf) || '' : '',
  }));
}

/**
 * The strips under each layer row, as Patterns lists them: Map(layer id -> [{ id, ref, name, parentName }]).
 * A group is one row, so its layers' strips are listed under it. A layer that is one strip with no
 * pattern of its own needs no second row. Mirrors have none: they play what they copy.
 */
export function gridStripRows(grouping, strips = []) {
  const names = new Map(strips.map(strip => [strip.id, strip.name || strip.id]));
  const out = new Map();
  for (const row of gridLayerRows(grouping)) {
    const layer = allLayers(grouping.layers).find(item => item.id === row.id);
    if (!layer || layer.mirrorOf || isKaleidoscope(layer)) continue;
    const ids = row.group ? stripIdsIn(layer) : layer.children.filter(node => node.stripId).map(node => node.stripId);
    const known = ids.filter(id => names.has(id));
    if (!known.length || (known.length === 1 && layer.children.length === 1 && !grouping.stripLooks?.[known[0]])) continue;
    out.set(row.id, known.map(id => ({ id, ref: stripRef(id), name: names.get(id), parentName: row.name })));
  }
  return out;
}

/** The row above the layers: one pattern over the whole piece. */
export const WHOLE_ROW = { id: WHOLE_PIECE, name: WHOLE_PIECE_NAME, depth: 0, parentId: null, parentName: '', sides: 0, mirrorOfName: '' };

// The first pattern a row holds inside: of its strips, and for a group (one row
// here) of the layers in it too. A playing one goes before one that waits.
function insidePattern(view, row, layer) {
  const found = [];
  const walk = node => {
    for (const child of node.children) {
      const ref = child.stripId ? `strip:${child.stripId}` : layerRef(child.id);
      const swatchId = child.stripId ? view.stripLooks?.[child.stripId]?.swatchId : row.group && child.look?.swatchId;
      if (swatchId) found.push({ swatchId, playing: patternStateOf(view, ref) === 'playing' });
      if (row.group && child.children) walk(child);
    }
  };
  walk(layer);
  return found.find(item => item.playing) || found[0] || null;
}

/**
 * What a comp plays on a layer: { kind: 'look', swatchId } | { kind: 'off', swatchId }
 * | { kind: 'mirror', name } | { kind: 'follows', name }
 * | { kind: 'inside', swatchId, waiting } (its strips, or a group's layers, have patterns of their own). `view` is columnView of that comp.
 */
export function layerCell(view, row) {
  if (row.id === WHOLE_PIECE) {
    const now = patternStateOf(view, layerRef(WHOLE_PIECE));
    return now === 'none' ? { kind: 'follows', name: '' } : { kind: now === 'playing' ? 'look' : 'off', swatchId: view.whole.look.swatchId };
  }
  const layer = allLayers(view?.layers || []).find(item => item.id === row.id);
  if (!layer) return { kind: 'follows', name: row.parentName };
  if (layer.mirrorOf) return { kind: 'mirror', name: row.mirrorOfName };
  // Switched off, waiting under a group, or shown nowhere: the pattern is kept but does not play.
  if (layer.look?.swatchId && patternStateOf(view, layerRef(layer.id)) !== 'playing') return { kind: 'off', swatchId: layer.look.swatchId };
  if (layer.look?.swatchId) return { kind: 'look', swatchId: layer.look.swatchId };
  // No pattern of its own, but its strips (or, in a group, its layers) have theirs.
  const inside = insidePattern(view, row, layer);
  if (inside) return { kind: 'inside', swatchId: inside.swatchId, waiting: !inside.playing };
  return { kind: 'follows', name: patternStateOf(view, layerRef(WHOLE_PIECE)) === 'playing' && !row.parentName ? WHOLE_PIECE_NAME.toLowerCase() : row.parentName };
}

const BLEND_NAMES = { cover: 'Cover', add: 'Add', shape: 'Shape' };

/** The short note under an overlay cell: its blend when not Add, a fold that differs from the take's, a repeat. */
export function overlayCellNote(cell) {
  const notes = [];
  if (cell?.blend && cell.blend !== 'add') notes.push(BLEND_NAMES[cell.blend] || cell.blend);
  const picture = cell?.picture;
  if (picture?.mode === 'take') {
    const take = takeById(picture.takeId);
    if (take && Number(picture.fold) !== Number(take.fold)) notes.push(`fold ${picture.fold}`);
    if (Number(picture.every) > 0) notes.push(`every ${picture.every} s`);
  }
  return notes.join(' · ');
}

/** The overlay row of `columnId` that has no cell, first by row order; null when none. */
export function firstEmptyOverlayRow(state, groupingId, columnId = null) {
  const grouping = (state?.groupings || []).find(item => item.id === groupingId);
  if (!grouping || !hasColumns(grouping)) return null;
  const view = columnView(state, groupingId, columnId || activeColumnId(grouping));
  const filled = new Set((view?.overlays || []).map(overlay => overlay.id));
  return gridOverlayRows(grouping).find(row => !filled.has(row.id)) || null;
}

/**
 * Put a take's overlay cell into the open comp: the first empty overlay row of
 * that comp if it has one, else a new row. Returns { state, rowId, columnId, full }.
 * `full` is true (state unchanged) when every row is used.
 */
export function placeTakeCell(state, groupingId, cell) {
  const grouping = (state?.groupings || []).find(item => item.id === groupingId);
  if (!grouping) return { state, rowId: null, columnId: null, full: false };
  const columnId = activeColumnId(grouping);
  const empty = firstEmptyOverlayRow(state, groupingId, columnId);
  if (empty) {
    const next = setOverlayCell(state, groupingId, columnId, empty.id, cell);
    return { state: next, rowId: next === state ? null : empty.id, columnId, full: next === state };
  }
  const made = addOverlayRow(state, groupingId, { cell, columnId });
  return { state: made.state, rowId: made.rowId, columnId, full: !made.rowId };
}

/** The row that takes a pattern dropped on `rowId`: a mirrored layer has none of its own, so the layer it copies takes it. */
export function patternRowOf(grouping, rowId) {
  const layers = allLayers(grouping?.layers || []);
  const layer = layers.find(item => item.id === rowId);
  return layer?.mirrorOf && layers.some(item => item.id === layer.mirrorOf) ? layer.mirrorOf : rowId;
}

/** Every comp of every arrangement, in order: [{ groupingId, column, solo }]. `solo`: the arrangement has one comp. */
export function allComps(state) {
  return (state?.groupings || []).flatMap(grouping => columnsOf(grouping).map(column => ({ groupingId: grouping.id, column, solo: !hasColumns(grouping) })));
}

export const FULL_OVERLAYS_SENTENCE = `This comp has ${MAX_OVERLAYS} overlays. Remove one to add this take; it is saved in Yours.`;

/**
 * The comps of every arrangement as the Timeline offers them:
 * [{ id: groupingId, columnId?, name }]. An arrangement with one comp lists by
 * its own name and no column; with several, "Arrangement › Comp".
 */
export function compChoices(state) {
  const out = [];
  for (const grouping of state?.groupings || []) {
    const columns = columnsOf(grouping);
    const name = grouping.name || grouping.id;
    if (columns.length < 2) { out.push({ id: grouping.id, name }); continue; }
    for (const column of columns) out.push({ id: grouping.id, columnId: column.id, name: `${name} \u203A ${column.name}` });
  }
  return out;
}

/** The footer line: counts only, so it stays true. */
export function gridSummary({ takes = 0, comps = 0 } = {}) {
  const part = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return `${part(takes, 'take', 'takes')} \u00B7 ${part(comps, 'comp', 'comps')}`;
}

/** Where a header dragged to x lands among the headers' left/right edges: the index to move it to. */
export function headerDropIndex(rects, x, fromIndex) {
  let index = 0;
  rects.forEach((rect, i) => { if (i !== fromIndex && x > rect.left + rect.width / 2) index += 1; });
  return index;
}
