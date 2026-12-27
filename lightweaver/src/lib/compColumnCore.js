// The low level of comp COLUMNS (lib/compColumns.js has the API the rest of the
// app uses). Kept free of imports so groupings.js and overlays.js can both use
// it without a cycle.
//
// A grouping (one arrangement) may carry columns: the comps of that
// arrangement. Layers, strips, the kaleidoscope and flow are shared. Each
// column holds only what differs:
//
//   grouping.columns = [{ id: 'c1', name: 'Night',
//     looks:   { [layerId]: look },        // a layer's own pattern in this column
//     lookOn:  { [layerId]: false },       // only the layers whose pattern is switched off
//     covers:  { [layerId]: true },        // only the layers that play over the patterns inside them
//     stripLooks: { [stripId]: look },
//     whole:   { look, on: false when hidden },  // the pattern over the whole piece, when there is one
//     patternsCleared: true,                // explicitly erased, no inherited section patterns
//     cells:   { [rowId]: cell },          // an overlay without id and name
//     locked:  true,                       // only on a kept comp (lib/compLock.js)
//     lookId:  'evening' }]                // only on a comp made from an earlier saved look (lib/lookToComp.js)
//   grouping.columnId    the ACTIVE column
//   grouping.overlayRows = [{ id, name }]  overlay rows shared by every column
//
// The grouping's own tree (layers[].look, lookOn, stripLooks, overlays) always
// shows the active column, so every older function keeps working on the tree.
// `harvestColumn` copies the tree back into the active column after a write;
// `materialiseColumn` pours a column into the tree. A grouping with no columns
// is one implicit column and carries none of these keys.

export const hasColumns = grouping => Array.isArray(grouping?.columns) && grouping.columns.length > 0;
export const clearedField = item => item?.patternsCleared === true ? { patternsCleared: true } : {};

const isStrip = node => typeof node?.stripId === 'string';

function layerIdsOf(layers, out = []) {
  for (const layer of layers || []) {
    out.push(layer.id);
    layerIdsOf((layer.children || []).filter(node => !isStrip(node)), out);
  }
  return out;
}

/** The column a grouping shows now (the first when the stored id is stale). */
export function activeColumnOf(grouping) {
  if (!hasColumns(grouping)) return null;
  return grouping.columns.find(column => column.id === grouping.columnId) || grouping.columns[0];
}

const emptyColumn = (id, name) => ({ id, name, looks: {}, stripLooks: {}, cells: {} });

// Writes a column's looks into the layer tree. A mirror layer cannot hold a
// pattern, so it keeps none here (its column look stays stored, unshown).
function paintLooks(layers, column) {
  return layers.map(layer => {
    const own = layer.mirrorOf ? null : column.looks?.[layer.id] || null;
    const { look: _look, lookOn: _on, covers: _covers, ...rest } = layer;
    return {
      ...rest,
      look: own,
      ...(own && column.lookOn?.[layer.id] === false ? { lookOn: false } : {}),
      ...(own && column.covers?.[layer.id] ? { covers: true } : {}),
      children: layer.children.map(node => (isStrip(node) ? node : paintLooks([node], column)[0])),
    };
  });
}

const cellOverlays = (grouping, column) => (grouping.overlayRows || [])
  .filter(row => column.cells?.[row.id])
  .map(row => ({ id: row.id, name: row.name, ...column.cells[row.id] }));

/** The grouping with `column`'s looks, strip looks and overlays poured into its tree. */
export function materialiseColumn(grouping, column) {
  if (!column) return grouping;
  const { overlays: _overlays, whole: _whole, patternsCleared: _cleared, ...rest } = grouping;
  const overlays = cellOverlays(grouping, column);
  return {
    ...rest,
    layers: paintLooks(grouping.layers, column),
    stripLooks: { ...(column.stripLooks || {}) },
    ...clearedField(column),
    ...(column.whole ? { whole: column.whole } : {}),
    ...(overlays.length ? { overlays } : {}),
  };
}

// The look of every layer that has one, in tree order. Mirror layers keep the
// column's earlier entry (the tree shows none for them).
function looksFromTree(layers, previous) {
  const looks = {};
  const lookOn = {};
  const covers = {};
  const walk = list => {
    for (const layer of list) {
      if (layer.mirrorOf) {
        if (previous.looks?.[layer.id]) looks[layer.id] = previous.looks[layer.id];
        if (previous.lookOn?.[layer.id] === false) lookOn[layer.id] = false;
        if (previous.covers?.[layer.id]) covers[layer.id] = true;
      } else if (layer.look) {
        looks[layer.id] = layer.look;
        if (layer.lookOn === false) lookOn[layer.id] = false;
        if (layer.covers) covers[layer.id] = true;
      }
      walk(layer.children.filter(node => !isStrip(node)));
    }
  };
  walk(layers);
  return { looks, ...flagFields(lookOn, covers) };
}

// The on/off and cover flags as a column stores them: left out when empty.
const flagFields = (lookOn, covers) => ({
  ...(Object.keys(lookOn).length ? { lookOn } : {}),
  ...(Object.keys(covers).length ? { covers } : {}),
});

// What the mirror layers of a grouping without columns put aside, as a column.
function heldColumn(layers) {
  const column = emptyColumn('c1', '');
  const walk = list => {
    for (const layer of list) {
      if (layer.mirrorOf && layer.held?.look) {
        column.looks[layer.id] = layer.held.look;
        if (layer.held.lookOn === false) column.lookOn = { ...column.lookOn, [layer.id]: false };
        if (layer.held.covers) column.covers = { ...column.covers, [layer.id]: true };
      }
      walk(layer.children.filter(node => !isStrip(node)));
    }
  };
  walk(layers);
  return column;
}

const cellOf = ({ id: _id, name: _name, ...cell }) => cell;

// A column without the looks and layer targets of layers that are gone, and
// without a cell whose every target is gone.
export function pruneColumn(column, layerIds) {
  const alive = layerIds instanceof Set ? layerIds : new Set(layerIds);
  const looks = Object.fromEntries(Object.entries(column.looks || {}).filter(([id]) => alive.has(id)));
  const lookOn = Object.fromEntries(Object.entries(column.lookOn || {}).filter(([id]) => alive.has(id) && looks[id]));
  const cells = {};
  for (const [rowId, cell] of Object.entries(column.cells || {})) {
    const targets = Array.isArray(cell.targets) ? cell.targets : null;
    if (!targets) { cells[rowId] = cell; continue; }
    const kept = targets.filter(ref => !String(ref).startsWith('layer:') || alive.has(String(ref).slice(6)));
    if (!kept.length && targets.length) continue;
    if (kept.length === targets.length) { cells[rowId] = cell; continue; }
    cells[rowId] = { ...cell, targets: kept };
  }
  const covers = Object.fromEntries(Object.entries(column.covers || {}).filter(([id]) => alive.has(id) && looks[id]));
  const { lookOn: _old, covers: _covers, ...rest } = column;
  return { ...rest, looks, ...flagFields(lookOn, covers), cells };
}

// Rows in the order they show: the rows the tree lists take their old slots in
// the tree's order (so a move in the panel is a move of rows); rows only other
// columns use stay where they are; a row the tree adds comes first.
function harvestRows(rows, overlays) {
  const known = new Set(rows.map(row => row.id));
  const added = overlays.filter(overlay => !known.has(overlay.id)).map(overlay => ({ id: overlay.id, name: overlay.name }));
  const all = [...added, ...rows];
  const treeIds = overlays.map(overlay => overlay.id);
  const inTree = new Set(treeIds);
  const byId = new Map(all.map(row => [row.id, row]));
  let next = 0;
  return all.map(row => {
    if (!inTree.has(row.id)) return row;
    const id = treeIds[next++];
    const sibling = byId.get(id);
    const named = overlays.find(overlay => overlay.id === id);
    return named && named.name !== sibling.name ? { ...sibling, name: named.name } : sibling;
  });
}

/**
 * Copy the tree's looks, strip looks and overlays back into the active column
 * (and the shared overlay rows). Other columns lose the looks of layers that
 * are gone. A grouping without columns comes back as it is.
 */
export function harvestColumn(grouping) {
  if (!hasColumns(grouping)) return grouping;
  const active = activeColumnOf(grouping);
  const overlays = Array.isArray(grouping.overlays) ? grouping.overlays : [];
  const rows = harvestRows(grouping.overlayRows || [], overlays);
  const cells = Object.fromEntries(overlays.map(overlay => [overlay.id, cellOf(overlay)]));
  // Clear all also erases patterns put aside by a mirror in this column.
  const fromTree = looksFromTree(grouping.layers, grouping.patternsCleared ? {} : active);
  const layerIds = new Set(layerIdsOf(grouping.layers));
  const columns = grouping.columns.map(column => {
    if (column.id !== active.id) return pruneColumn(column, layerIds);
    const { lookOn: _old, covers: _covers, whole: _whole, patternsCleared: _cleared, ...rest } = column;
    return { ...rest, ...fromTree, ...clearedField(grouping), stripLooks: { ...(grouping.stripLooks || {}) }, ...(grouping.whole ? { whole: grouping.whole } : {}), cells };
  });
  const used = new Set(columns.flatMap(column => Object.keys(column.cells || {})));
  return { ...grouping, columns, columnId: active.id, overlayRows: rows.filter(row => used.has(row.id)) };
}

/** The grouping showing the column `columnId` in its tree (the active one when it is not found). */
export function showColumn(grouping, columnId) {
  if (!hasColumns(grouping)) return grouping;
  const column = grouping.columns.find(item => item.id === columnId) || activeColumnOf(grouping);
  return materialiseColumn({ ...grouping, columnId: column.id }, column);
}

/** The grouping with no column keys: a plain grouping, the way every reader expects. */
export function plainGrouping(grouping) {
  const { columns: _c, columnId: _id, overlayRows: _r, ...rest } = grouping;
  return rest;
}

/** A grouping's columns in the stored shape, the implicit one included (for building columns). */
export function columnsForEdit(grouping) {
  if (hasColumns(grouping)) return grouping.columns;
  const fromTree = looksFromTree(grouping.layers, heldColumn(grouping.layers));
  const overlays = Array.isArray(grouping.overlays) ? grouping.overlays : [];
  return [{
    id: 'c1', name: grouping.name, ...fromTree, ...clearedField(grouping),
    stripLooks: { ...(grouping.stripLooks || {}) },
    ...(grouping.whole ? { whole: grouping.whole } : {}),
    cells: Object.fromEntries(overlays.map(overlay => [overlay.id, cellOf(overlay)])),
  }];
}

/** Rows of an implicit column, from the tree's overlays. */
export const rowsForEdit = grouping => (hasColumns(grouping)
  ? grouping.overlayRows || []
  : (Array.isArray(grouping.overlays) ? grouping.overlays : []).map(overlay => ({ id: overlay.id, name: overlay.name })));

/** The grouping without overlay row `rowId`, in every column. */
export function dropRow(grouping, rowId) {
  if (!hasColumns(grouping)) return grouping;
  const columns = grouping.columns.map(column => {
    if (!column.cells?.[rowId]) return column;
    const { [rowId]: _gone, ...cells } = column.cells;
    return { ...column, cells };
  });
  return { ...grouping, columns, overlayRows: (grouping.overlayRows || []).filter(row => row.id !== rowId) };
}

/** How many overlay rows the arrangement has (what the limit counts). */
export const overlayRowCount = grouping => (hasColumns(grouping)
  ? (grouping.overlayRows || []).length
  : (Array.isArray(grouping?.overlays) ? grouping.overlays.length : 0));

export { cellOf, emptyColumn, layerIdsOf };
