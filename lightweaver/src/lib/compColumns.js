// Comp COLUMNS: the comps of one arrangement.
//
// One arrangement (a grouping, lib/groupings.js) holds the structure: layers,
// strips, kaleidoscope, flow. Its COLUMNS are the comps over that structure:
// each holds only what differs (a pattern per layer, a pattern per strip, and
// a cell for each overlay ROW). Overlay rows are shared by every column, so a
// row is "the Ember rings line" and a cell is how one comp fills it. The data
// model and the storage rules are in lib/compColumnCore.js.
//
// A grouping with no `columns` is one implicit column ({ id: 'c1', name: the
// arrangement's name }) and carries none of the keys. Everything that plays a
// comp (preview, card, recording) asks `columnView` for a plain grouping and
// then works as it always did. Every function is pure and returns new objects;
// a refusal hands back the same state.

import {
  activeColumnOf, clearedField, columnsForEdit, hasColumns, materialiseColumn, harvestColumn, plainGrouping, rowsForEdit, showColumn,
} from './compColumnCore.js';
import { allLayers, findLayer, playLayerLook, setLayerLook, setPatternShown, layerRef, WHOLE_PIECE } from './groupings.js';
import { MAX_OVERLAYS, addOverlay, normalizeOverlay } from './overlays.js';

export { hasColumns };

const text = value => (typeof value === 'string' ? value.trim() : '');
const groupingOf = (state, groupingId) => (state?.groupings || []).find(item => item.id === groupingId) || null;

// ---- reading

/** The comps of an arrangement: [{ id, name }]. One implicit column when none are stored. */
export function columnsOf(grouping) {
  if (!grouping) return [];
  if (!hasColumns(grouping)) return [{ id: 'c1', name: grouping.name }];
  return grouping.columns.map(column => ({ id: column.id, name: column.name, ...(column.locked ? { locked: true } : {}), ...(column.lookId ? { lookId: column.lookId } : {}) }));
}

/** The id of the comp the arrangement shows now. */
export function activeColumnId(grouping) {
  return hasColumns(grouping) ? activeColumnOf(grouping).id : 'c1';
}

/** The first comp's id: what a playlist entry with no column plays. */
export const firstColumnId = grouping => columnsOf(grouping)[0]?.id || 'c1';

/**
 * A plain grouping (the shape every reader knows) showing one column's looks,
 * strip looks and overlays. A missing or unknown `columnId` means the first
 * column. An arrangement with no columns comes back as it is. A view of a
 * column carries `columnId` and `columnName` so a caller can tell the comps
 * of one arrangement apart (the structure, and the grouping's id, are shared).
 */
export function columnView(state, groupingId, columnId) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping || !hasColumns(grouping)) return grouping;
  const column = grouping.columns.find(item => item.id === columnId) || grouping.columns[0];
  return { ...plainGrouping(materialiseColumn(grouping, column)), columnId: column.id, columnName: column.name };
}

/** The key that tells two comps of one record apart (the arrangement id alone when it has no columns). */
export function viewKey(grouping) {
  return grouping?.columnId ? `${grouping.id}\u0000${grouping.columnId}` : String(grouping?.id ?? '');
}

/** The id a recording of this comp carries as its `groupingId` (the arrangement id for one without columns). */
export const compRecordingKey = grouping => (grouping?.columnId ? `${grouping.id}#${grouping.columnId}` : String(grouping?.id ?? ''));

/** Split a recording key back into { groupingId, columnId }. */
export function parseCompRecordingKey(key) {
  const text = String(key ?? '');
  const at = text.indexOf('#');
  return at < 0 ? { groupingId: text, columnId: null } : { groupingId: text.slice(0, at), columnId: text.slice(at + 1) };
}

// ---- writing: columns

function setGrouping(state, groupingId, change) {
  const found = groupingOf(state, groupingId);
  if (!found) return state;
  const next = change(found);
  if (!next || next === found) return state;
  return { ...state, groupings: state.groupings.map(item => (item.id === groupingId ? next : item)) };
}

/** An id no column of the list has. */
export function freshColumnId(columns) {
  const taken = new Set(columns.map(column => column.id));
  let n = columns.length + 1;
  while (taken.has(`c${n}`)) n += 1;
  return `c${n}`;
}

// The grouping as stored columns (the implicit column made real), with `active`
// shown in the tree.
function withColumns(grouping, columns, activeId, rows = rowsForEdit(grouping)) {
  const used = new Set(columns.flatMap(column => Object.keys(column.cells || {})));
  const active = columns.find(column => column.id === activeId) || columns[0];
  return materialiseColumn({ ...grouping, columns, columnId: active.id, overlayRows: rows.filter(row => used.has(row.id)) }, active);
}

// Collapses one remaining column back into a plain grouping.
function collapse(grouping) {
  const [only] = grouping.columns;
  return plainGrouping(materialiseColumn(grouping, only));
}

/** Show comp `columnId` of an arrangement (and make the arrangement the open one). */
export function selectColumn(state, groupingId, columnId) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping) return state;
  const opened = state.activeId === groupingId ? state : { ...state, activeId: groupingId };
  if (!hasColumns(grouping) || !grouping.columns.some(column => column.id === columnId)) return opened;
  // The tree is copied into the comp being left first, so nothing is lost.
  const kept = harvestColumn(grouping);
  const shown = showColumn(kept, columnId);
  return { ...opened, groupings: opened.groupings.map(item => (item.id === groupingId ? shown : item)) };
}

/**
 * A new comp. It starts as a copy of `copyFrom` (the open comp by default), and
 * becomes the open one. Returns { state, columnId }; the same state and a null
 * id when the arrangement is missing.
 */
export function addColumn(state, groupingId, { name = '', copyFrom = null } = {}) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping) return { state, columnId: null };
  const kept = harvestColumn(grouping);
  const columns = columnsForEdit(kept);
  const source = columns.find(column => column.id === copyFrom) || columns.find(column => column.id === activeColumnId(kept)) || columns[0];
  const id = freshColumnId(columns);
  const { locked: _locked, lookId: _lookId, ...copied } = JSON.parse(JSON.stringify(source)); // a copy is always open (lib/compLock.js)
  const made = {
    ...copied,
    id,
    name: text(name).slice(0, 60) || `Comp ${columns.length + 1}`,
  };
  const next = withColumns(kept, [...columns, made], id);
  return { state: { ...state, activeId: groupingId, groupings: state.groupings.map(item => (item.id === groupingId ? next : item)) }, columnId: id };
}

/** Set a comp's own marks (`locked`, `lookId`); undefined takes one away. */
export function setColumnFields(state, groupingId, columnId, fields) {
  return setGrouping(state, groupingId, grouping => {
    if (!hasColumns(grouping) || !grouping.columns.some(column => column.id === columnId)) return grouping;
    return {
      ...grouping,
      columns: grouping.columns.map(column => (column.id !== columnId ? column
        : Object.fromEntries(Object.entries({ ...column, ...fields }).filter(([, value]) => value !== undefined)))),
    };
  });
}

/** Rename a comp. For an arrangement with no columns this renames the arrangement. */
export function renameColumn(state, groupingId, columnId, name) {
  const clean = text(name).slice(0, 60);
  if (!clean) return state;
  return setGrouping(state, groupingId, grouping => {
    if (!hasColumns(grouping)) return columnId === 'c1' ? { ...grouping, name: clean } : grouping;
    if (!grouping.columns.some(column => column.id === columnId)) return grouping;
    return { ...grouping, columns: grouping.columns.map(column => (column.id === columnId ? { ...column, name: clean } : column)) };
  });
}

/** Remove a comp. The last one cannot go. The arrangement shows the first comp left when the open one went. */
export function removeColumn(state, groupingId, columnId) {
  return setGrouping(state, groupingId, grouping => {
    if (!hasColumns(grouping) || grouping.columns.length < 2 || !grouping.columns.some(column => column.id === columnId)) return grouping;
    const kept = harvestColumn(grouping);
    const columns = kept.columns.filter(column => column.id !== columnId);
    const activeId = kept.columnId === columnId ? columns[0].id : kept.columnId;
    const next = withColumns(kept, columns, activeId, kept.overlayRows || []);
    return columns.length === 1 && !columns[0].locked ? collapse(next) : next;
  });
}

/** Move a comp to position `toIndex` (0 is first). */
export function moveColumn(state, groupingId, columnId, toIndex) {
  return setGrouping(state, groupingId, grouping => {
    if (!hasColumns(grouping)) return grouping;
    const from = grouping.columns.findIndex(column => column.id === columnId);
    if (from < 0) return grouping;
    const to = Math.max(0, Math.min(grouping.columns.length - 1, Math.round(Number(toIndex) || 0)));
    if (to === from) return grouping;
    const columns = grouping.columns.filter(column => column.id !== columnId);
    columns.splice(to, 0, grouping.columns[from]);
    return { ...grouping, columns };
  });
}

// ---- writing: cells

/**
 * Set what a comp plays on one layer: a look ({ swatchId }), null (the layer
 * follows its group again) or 'off' (the pattern is kept but handed back to the
 * group). 'on' switches a kept pattern back on. Works on any comp, not only the
 * open one; the open comp stays open. `onTop` is the owner's own drop or click:
 * the pattern then plays over the patterns inside the layer (playLayerLook).
 */
export function setCellLook(state, groupingId, columnId, layerId, look, { onTop = false } = {}) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping || (layerId !== WHOLE_PIECE && !findLayer(grouping, layerId))) return state;
  const open = activeColumnId(grouping);
  // An unknown or missing comp means the first one, as everywhere else.
  const target = hasColumns(grouping) && grouping.columns.some(column => column.id === columnId) ? columnId : firstColumnId(grouping);
  const edit = current => {
    if (look === 'off') return setPatternShown(current, groupingId, layerRef(layerId), false);
    if (look === 'on') return setPatternShown(current, groupingId, layerRef(layerId), true);
    return (onTop ? playLayerLook : setLayerLook)(current, groupingId, layerId, look);
  };
  if (target === open) return edit(state);
  const shown = selectColumn(state, groupingId, target);
  const edited = edit(shown);
  if (edited === shown) return state;
  const back = selectColumn(edited, groupingId, open);
  // Leave the open arrangement as it was.
  return { ...back, activeId: state.activeId };
}

/**
 * Set or clear (null) a comp's cell in an overlay row. A cell is an overlay
 * without id and name. A row that does not exist is left alone (use
 * addOverlayRow); a row left with no cell anywhere is dropped.
 */
export function setOverlayCell(state, groupingId, columnId, rowId, cell) {
  return setGrouping(state, groupingId, grouping => {
    if (!hasColumns(grouping)) {
      const overlays = Array.isArray(grouping.overlays) ? grouping.overlays : [];
      if (columnId !== 'c1' && columnId != null) return grouping;
      const at = overlays.findIndex(overlay => overlay.id === rowId);
      if (at < 0) return grouping;
      if (cell === null) {
        const rest = overlays.filter(overlay => overlay.id !== rowId);
        const { overlays: _gone, ...bare } = grouping;
        return rest.length ? { ...bare, overlays: rest } : bare;
      }
      const made = normalizeOverlay({ ...cell, id: rowId, name: overlays[at].name });
      return made ? { ...grouping, overlays: overlays.map((overlay, index) => (index === at ? made : overlay)) } : grouping;
    }
    const kept = harvestColumn(grouping);
    const row = (kept.overlayRows || []).find(item => item.id === rowId);
    if (!row || !kept.columns.some(column => column.id === columnId)) return grouping;
    let made = null;
    if (cell !== null) {
      made = normalizeOverlay({ ...cell, id: rowId, name: row.name });
      if (!made) return grouping;
    }
    const columns = kept.columns.map(column => {
      if (column.id !== columnId) return column;
      if (!made) { const { [rowId]: _gone, ...cells } = column.cells || {}; return { ...column, cells }; }
      const { id: _id, name: _name, ...bare } = made;
      return { ...column, cells: { ...column.cells, [rowId]: bare } };
    });
    return withColumns(kept, columns, kept.columnId, kept.overlayRows);
  });
}

/**
 * A new overlay row, with `cell` (an overlay needing a `picture`) in comp
 * `columnId` (the open one by default). Returns { state, rowId }; a null id when
 * the arrangement holds MAX_OVERLAYS rows already or is missing.
 */
export function addOverlayRow(state, groupingId, { name = '', cell = {}, columnId = null } = {}) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping) return { state, rowId: null };
  const target = columnId && hasColumns(grouping) && grouping.columns.some(column => column.id === columnId) ? columnId : activeColumnId(grouping);
  const open = activeColumnId(grouping);
  if (target === open) {
    const made = addOverlay(state, groupingId, { ...cell, name });
    return { state: made.state, rowId: made.overlayId };
  }
  // Another comp than the open one: add it there and come back.
  const shown = selectColumn(state, groupingId, target);
  const made = addOverlay(shown, groupingId, { ...cell, name });
  if (!made.overlayId) return { state, rowId: null };
  return { state: { ...selectColumn(made.state, groupingId, open), activeId: state.activeId }, rowId: made.overlayId };
}

export const MAX_OVERLAY_ROWS = MAX_OVERLAYS;

// ---- migration: comps that were copies become columns

const isStrip = node => typeof node?.stripId === 'string';

// The shape of a layer tree with names, ids and looks left out: nesting, the
// strips in order, kaleidoscope and flow settings, and mirror links (as the
// position of the layer they mirror). Two arrangements with the same shape play
// the same geometry.
function structureOf(grouping) {
  const order = new Map(allLayers(grouping.layers).map((layer, index) => [layer.id, index]));
  const walk = layers => layers.map(layer => ({
    effect: layer.effect || null,
    sides: layer.sides ?? null,
    mode: layer.kaleidoscopeMode || null,
    mirror: layer.mirrorOf ? (order.has(layer.mirrorOf) ? order.get(layer.mirrorOf) : -1) : null,
    flip: layer.mirrorFlip === true,
    flow: layer.flow || null,
    children: layer.children.map(node => (isStrip(node) ? { strip: node.stripId } : walk([node])[0])),
  }));
  return JSON.stringify(walk(grouping.layers));
}

const columnFromTree = (grouping, id, name, remap, rows) => {
  const looks = {};
  const lookOn = {};
  const covers = {};
  for (const layer of allLayers(grouping.layers)) {
    const mapped = remap.get(layer.id);
    if (!mapped || layer.mirrorOf || !layer.look) continue;
    looks[mapped] = layer.look;
    if (layer.lookOn === false) lookOn[mapped] = false;
    if (layer.covers) covers[mapped] = true;
  }
  const cells = {};
  (grouping.overlays || []).forEach((overlay, index) => {
    const row = rows[index];
    if (!row) return;
    const { id: _id, name: _name, targets, ...bare } = overlay;
    const moved = (targets || []).map(ref => (String(ref).startsWith('layer:') ? layerRef(remap.get(String(ref).slice(6)) || '') : ref)).filter(ref => ref !== 'layer:');
    if (targets?.length && !moved.length) return;
    cells[row.id] = { ...bare, ...(moved.length ? { targets: moved } : {}) };
  });
  return { id, name, looks, ...clearedField(grouping), ...(Object.keys(lookOn).length ? { lookOn } : {}), ...(Object.keys(covers).length ? { covers } : {}), stripLooks: { ...(grouping.stripLooks || {}) }, ...(grouping.whole ? { whole: grouping.whole } : {}), cells };
};

/**
 * Merge arrangements that are structurally equal (the same layers, strips,
 * kaleidoscopes and flows, names and looks aside) into one arrangement whose
 * columns are the old ones. The first of a family stays; the others become
 * columns named after themselves, in order. Overlay rows are matched by
 * position (the nth overlay of each becomes the nth row). Playlist entries of a
 * merged arrangement are repointed ({ groupingId, columnId }), and a comp's
 * layer changes follow the layers. Deterministic and idempotent: a second run
 * finds nothing equal. Arrangements with no layers are never merged.
 */
export function mergeEqualComps(state, playlist = []) {
  if (!state || !Array.isArray(state.groupings) || state.groupings.length < 2) return { state, playlist };
  const families = new Map();
  for (const grouping of state.groupings) {
    if (!grouping.layers?.length) continue;
    const key = structureOf(grouping);
    families.set(key, [...(families.get(key) || []), grouping]);
  }
  const merged = [...families.values()].filter(list => list.length > 1);
  if (!merged.length) return { state, playlist };
  const repoint = new Map(); // old grouping id -> { groupingId, columnId, layerMap }
  const replaced = new Map(); // host id -> merged grouping
  const gone = new Set();
  for (const list of merged) {
    const [first, ...others] = list;
    const host = harvestColumn(first);
    const hostColumns = columnsForEdit(host);
    const columns = [...hostColumns];
    const rows = rowsForEdit(host).map(row => ({ ...row }));
    const hostOrder = allLayers(host.layers).map(layer => layer.id);
    for (const other of others) {
      const source = harvestColumn(other);
      const sourceOrder = allLayers(source.layers).map(layer => layer.id);
      const remap = new Map(sourceOrder.map((id, index) => [id, hostOrder[index]]));
      const parts = hasColumns(source)
        ? source.columns.map(column => ({ id: column.id, name: column.name, locked: column.locked === true, view: plainGrouping(materialiseColumn(source, column)) }))
        : [{ id: 'c1', name: source.name, view: source }];
      let firstId = null;
      let firstOfSource = null;
      for (const part of parts) {
        const id = freshColumnId(columns);
        // Extra overlays beyond the rows the host has make new rows, up to the limit.
        (part.view.overlays || []).forEach((overlay, index) => {
          if (!rows[index] && rows.length < MAX_OVERLAYS) rows.push({ id: overlay.id, name: overlay.name });
        });
        columns.push({ ...columnFromTree(part.view, id, part.name, remap, rows), ...(part.locked ? { locked: true } : {}) });
        if (!firstId) firstId = id;
        if (part.id === (source.columnId || 'c1')) firstOfSource = id;
        repoint.set(`${source.id}\u0000${part.id}`, { groupingId: first.id, columnId: id, layerMap: remap });
      }
      repoint.set(source.id, { groupingId: first.id, columnId: firstOfSource || firstId, layerMap: remap, any: true });
      gone.add(other.id);
    }
    const next = withColumns({ ...plainGrouping(host), ...(host.overlays ? { overlays: host.overlays } : {}) }, columns, host.columnId || columns[0].id, rows);
    replaced.set(first.id, next);
  }
  const groupings = state.groupings.filter(item => !gone.has(item.id)).map(item => replaced.get(item.id) || item);
  const activeMoved = gone.has(state.activeId) ? repoint.get(state.activeId) : null;
  let nextState = { ...state, groupings, activeId: activeMoved ? activeMoved.groupingId : state.activeId };
  if (activeMoved) nextState = selectColumn(nextState, activeMoved.groupingId, activeMoved.columnId);
  const nextList = (Array.isArray(playlist) ? playlist : []).map(entry => {
    const moved = entry && typeof entry.groupingId === 'string' ? repoint.get(`${entry.groupingId}\u0000${entry.columnId || 'c1'}`) || repoint.get(entry.groupingId) : null;
    if (!moved) return entry;
    const changes = Array.isArray(entry.changes)
      ? entry.changes.map(change => ({ ...change, layerId: moved.layerMap.get(change.layerId) || change.layerId }))
      : null;
    const { columnId: _old, ...rest } = entry;
    return { ...rest, groupingId: moved.groupingId, ...(entry.type === 'comp' ? { columnId: moved.columnId } : {}), ...(changes ? { changes } : {}) };
  });
  return { state: nextState, playlist: nextList };
}
