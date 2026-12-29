// Locked comps. Pressing New keeps the comp the owner likes and carries on in a
// copy; from then on nothing may change the kept one by accident.
//
//   column.locked = true   on a comp column (lib/compColumns.js). Absent means open.
//
// `guardLockedComps` is the one gate: every write to the groupings record passes
// through it (useGroupings), whichever page made it. A write that would change
// what a locked comp plays goes into a new copy instead, and that copy opens. A
// pattern's settings are shared by everyone who plays it, so tuning one leaves
// the locked comps on a swatch that keeps the old settings.
//
// What is NOT guarded, on purpose: names, order, deleting the comp, and the
// layers themselves. Layers belong to the whole arrangement, not to one comp.
// Pure: no React.

import { hasColumns, harvestColumn, layerIdsOf, materialiseColumn, pruneColumn } from './compColumnCore.js';
import { activeColumnId, addColumn, columnsOf, freshColumnId, setColumnFields } from './compColumns.js';
import { freshSwatchId, swatchOf } from './groupings.js';
import { getCardPatternById } from './cardPatternBank.js';

const groupingOf = (state, id) => (state?.groupings || []).find(item => item.id === id) || null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isLocked = column => column?.locked === true;

/** Is this comp locked? An arrangement with one unnamed comp never is. */
export function columnLocked(grouping, columnId) {
  return hasColumns(grouping) && isLocked(grouping.columns.find(column => column.id === columnId));
}

/** The next "Comp N" over every arrangement, so two comps in the one list never share it. */
export function nextCompName(state) {
  const numbers = (state?.groupings || []).flatMap(grouping => columnsOf(grouping).map(column => Number(/^Comp (\d+)$/.exec(column.name)?.[1] || 0)));
  return `Comp ${Math.max(1, ...numbers) + 1}`;
}

export const setColumnLocked = (state, groupingId, columnId, locked) => (
  columnLocked(groupingOf(state, groupingId), columnId) === locked ? state : setColumnFields(state, groupingId, columnId, { locked: locked || undefined })
);

/**
 * New: lock the open comp and carry on in a copy of it, which becomes the open
 * one. A comp that is locked already just gives a copy. Returns
 * { state, keptId, columnId }; null ids when the arrangement is missing.
 */
export function keepComp(state, groupingId) {
  const grouping = groupingOf(state, groupingId);
  if (!grouping) return { state, keptId: null, columnId: null };
  const keptId = activeColumnId(grouping);
  const made = addColumn(state, groupingId, { copyFrom: keptId, name: nextCompName(state) });
  if (!made.columnId) return { state, keptId: null, columnId: null };
  return { state: setColumnLocked(made.state, groupingId, keptId, true), keptId, columnId: made.columnId };
}

// Everything a comp plays: all of a column but its id, name and marks.
const playsOf = ({ id: _id, name: _name, locked: _locked, lookId: _lookId, ...plays }) => plays;

// Harvesting the open column puts "whole" after "cells". Saving puts it
// before. Compare the playback data by key, keeping array order significant.
function samePlayback(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, i) => samePlayback(item, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && samePlayback(a[key], b[key]));
}

const swatchIdsOf = column => new Set([...Object.values(column.looks || {}), ...Object.values(column.stripLooks || {}), column.whole?.look]
  .map(look => look?.swatchId).filter(Boolean));

function repointColumn(column, map) {
  const move = look => (map.has(look?.swatchId) ? { ...look, swatchId: map.get(look.swatchId) } : look);
  const all = looks => Object.fromEntries(Object.entries(looks || {}).map(([key, look]) => [key, move(look)]));
  return {
    ...column, looks: all(column.looks), stripLooks: all(column.stripLooks),
    ...(column.whole?.look ? { whole: { ...column.whole, look: move(column.whole.look) } } : {}),
  };
}

const settingsOfSwatch = ({ id: _id, name: _name, custom: _custom, changed: _changed, ...entry }) => entry;

function keptSwatchName(state, swatch) {
  const base = swatch.custom ? swatch.name : getCardPatternById(swatch.patternId)?.label || swatch.patternId;
  const taken = new Set(Object.values(state.swatches || {}).map(entry => entry.name));
  let name = `${base} kept`;
  for (let n = 2; taken.has(name); n += 1) name = `${base} kept ${n}`;
  return name;
}

/** `after`, with every comp that was locked in `before` (and still is) playing exactly what it played. */
export function guardLockedComps(before, after) {
  if (!before || !after || before === after) return after;
  if (!(before.groupings || []).some(grouping => (grouping.columns || []).some(isLocked))) return after;
  const swatches = { ...(after.swatches || {}) };
  const moved = new Map(); // swatch id -> the swatch that keeps its old settings
  const tuned = column => [...swatchIdsOf(column)].some(id => {
    const was = swatchOf(before, id);
    const now = swatchOf(after, id);
    return was && now && !same(settingsOfSwatch(was), settingsOfSwatch(now));
  });
  const keepSwatches = column => {
    for (const id of swatchIdsOf(column)) {
      if (moved.has(id)) continue;
      const was = swatchOf(before, id);
      const now = swatchOf(after, id);
      if (!was) continue;
      if (!now) { swatches[id] = before.swatches[id]; continue; } // deleted while a locked comp plays it
      if (same(settingsOfSwatch(was), settingsOfSwatch(now))) continue;
      const kept = freshSwatchId(swatches);
      swatches[kept] = { ...settingsOfSwatch(was), name: keptSwatchName({ swatches }, was) };
      moved.set(id, kept);
    }
    return repointColumn(column, moved);
  };
  const groupings = after.groupings.map(grouping => {
    const old = groupingOf(before, grouping.id);
    if (!hasColumns(old) || !hasColumns(grouping) || !old.columns.some(isLocked)) return grouping;
    const was = harvestColumn(old);
    const now = harvestColumn(grouping);
    // Layers belong to every comp: what a removed layer played goes everywhere, the locked comps too.
    const layerIds = new Set(layerIdsOf(now.layers));
    const wasColumn = id => { const column = was.columns.find(item => item.id === id); return column ? pruneColumn(column, layerIds) : null; };
    const changed = now.columns.filter(column => {
      const kept = wasColumn(column.id);
      return isLocked(kept) && isLocked(column) && !samePlayback(playsOf(kept), playsOf(column));
    });
    // One write that touches several locked comps is about the strips or layers (a strip cut in two), not about one comp.
    const structural = changed.length > 1;
    const extra = [];
    const columns = now.columns.map(column => {
      const kept = wasColumn(column.id);
      if (!isLocked(kept) || !isLocked(column)) return column;
      // Tuning a pattern while the locked comp shows is a change to it as well.
      const showing = after.activeId === grouping.id && before.activeId === grouping.id && now.columnId === column.id && was.columnId === column.id;
      if (structural || (!changed.includes(column) && !(showing && tuned(column)))) return keepSwatches(column);
      const { locked: _locked, lookId: _lookId, ...open } = column;
      extra.push({ ...open, id: freshColumnId([...now.columns, ...extra]), name: '' });
      return keepSwatches({ id: column.id, name: column.name, locked: true, ...(column.lookId ? { lookId: column.lookId } : {}), ...playsOf(kept) });
    });
    if (!extra.length && same(columns, now.columns)) return grouping;
    for (const made of extra) {
      made.name = nextCompName({ groupings: [...after.groupings.filter(item => item.id !== grouping.id), { ...now, columns: [...columns, ...extra.filter(item => item.name)] }] });
    }
    const all = [...columns, ...extra];
    const openId = extra.length ? extra[extra.length - 1].id : now.columnId;
    // A row the change cleared from the last comp using it comes back with the locked comp.
    const rows = [...(now.overlayRows || []), ...(was.overlayRows || []).filter(row => !(now.overlayRows || []).some(item => item.id === row.id))];
    const used = new Set(all.flatMap(column => Object.keys(column.cells || {})));
    return materialiseColumn({ ...now, columns: all, columnId: openId, overlayRows: rows.filter(row => used.has(row.id)) }, all.find(column => column.id === openId));
  });
  if (groupings.every((grouping, index) => grouping === after.groupings[index]) && same(swatches, after.swatches || {})) return after;
  return { ...after, swatches, groupings };
}
