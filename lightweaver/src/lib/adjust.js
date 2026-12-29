// The Adjust panel's reading and its writes: what the selected rows play now,
// and a change to exactly those rows. One panel on Layout and on Patterns uses
// this, so the two pages cannot disagree. Pure: no React.
//
// A pattern's settings live once, on its swatch (lib/groupings.js). `only` keeps
// a change to the selected rows: when something else plays the same swatch, the
// rows move to a copy first. `every` changes the swatch for everyone.

import {
  WHOLE_PIECE, duplicateSwatch, findLayer, isKaleidoscope, layerRef, parseRef, patternClickOf, patternStateOf, playLayerLook, playStripLook,
  playedGrouping, playsOwnLook, setLayerFlow, setPatternShown, stripIdsIn, stripRef, swatchOf, updateSwatch,
} from './groupings.js';
import { activeColumnId, hasColumns } from './compColumns.js';
import { getCardPatternById } from './cardPatternBank.js';

const isStrip = node => typeof node?.stripId === 'string';
const groupingOf = (state, id) => (state?.groupings || []).find(item => item.id === id) || null;
const unique = list => [...new Set(list)];

/** The layers around a row from the outside in (the row itself last, when it is a layer). */
function pathOf(layers, row) {
  if (!row) return null;
  for (const layer of layers || []) {
    if (row.type === 'layer' && layer.id === row.id) return [layer];
    if (row.type === 'strip' && layer.children.some(node => node.stripId === row.id)) return [layer];
    const inside = pathOf(layer.children.filter(node => !isStrip(node)), row);
    if (inside) return [layer, ...inside];
  }
  return null;
}

/** The layer right around a row, or null. */
export function parentLayerId(grouping, ref) {
  const row = parseRef(ref);
  const path = pathOf(grouping?.layers, row) || [];
  return (row?.type === 'layer' ? path[path.length - 2] : path[path.length - 1])?.id || null;
}

// Inside a Kaleidoscope a row has no pattern of its own: the Kaleidoscope plays, or the group just inside it.
function kaleidoscopeOwner(path, row) {
  const around = row.type === 'layer' ? path.slice(0, -1) : path;
  const at = around.findIndex(isKaleidoscope);
  if (at < 0) return null;
  if (at === around.length - 1) return row.type === 'strip' ? around[at] : null;
  return around[at + 1];
}

/** The row that holds the pattern a row plays: a mirror, and everything in one, plays the layer it copies. */
export function patternOwnerRef(grouping, ref) {
  const seen = new Set();
  let owner = ref;
  while (!seen.has(owner)) {
    seen.add(owner);
    const row = parseRef(owner);
    const path = pathOf(grouping?.layers, row);
    if (!path) return owner;
    const home = kaleidoscopeOwner(path, row);
    const mirror = path.find(layer => layer.mirrorOf);
    if (home) owner = layerRef(home.id);
    else if (mirror && findLayer(grouping, mirror.mirrorOf)) owner = layerRef(mirror.mirrorOf);
  }
  return owner;
}

const wholeStripIds = (grouping, stripIds) => unique([...(stripIds || []), ...(grouping?.layers || []).flatMap(stripIdsIn)]);

/**
 * What the rows play now, one entry per pattern source:
 *   ref      the row a change goes to
 *   swatchId what it plays
 *   from     the row that holds that pattern (a group around it when it differs from ref)
 *   waiting  the row's own swatch when another pattern covers it, else null
 * A group with no pattern of its own answers with the patterns inside it, so the
 * whole piece can always be adjusted together.
 */
export function playingSources(grouping, refs, stripIds = []) {
  if (!grouping) return [];
  const played = playedGrouping(grouping, stripIds);
  const sourceOfStrip = stripId => {
    const owner = patternOwnerRef(played, stripRef(stripId));
    const row = parseRef(owner);
    if (row.type === 'strip' && played.stripLooks?.[stripId]) return { from: owner, swatchId: played.stripLooks[stripId].swatchId };
    const around = [...(pathOf(played.layers, row) || [])].reverse().find(playsOwnLook);
    if (around) return { from: layerRef(around.id), swatchId: around.look.swatchId };
    // A mirror of a layer whose strips have patterns of their own shows the first of them.
    const first = row.type === 'layer' ? stripIdsIn(findLayer(played, row.id))[0] : null;
    return first && first !== stripId && patternOwnerRef(played, stripRef(first)) === stripRef(first) ? sourceOfStrip(first) : null;
  };
  const out = [];
  const add = entry => { if (entry.swatchId && !out.some(item => item.ref === entry.ref)) out.push(entry); };
  for (const asked of unique(refs || [])) {
    const ref = patternOwnerRef(grouping, asked);
    const row = parseRef(ref);
    if (!row) continue;
    const layer = row.type === 'layer' && row.id !== WHOLE_PIECE ? findLayer(grouping, row.id) : null;
    const own = row.type === 'strip' ? grouping.stripLooks?.[row.id] : row.id === WHOLE_PIECE ? grouping.whole?.look : layer?.look;
    const state = patternStateOf(grouping, ref);
    if (own && state === 'playing') { add({ ref, swatchId: own.swatchId, from: ref, waiting: null }); continue; }
    const ids = row.type === 'strip' ? [row.id] : row.id === WHOLE_PIECE ? wholeStripIds(grouping, stripIds) : stripIdsIn(layer || { children: [] });
    const found = ids.map(id => ({ id, ...sourceOfStrip(id) })).filter(item => item.swatchId);
    const inside = item => item.from === stripRef(item.id) || (row.type === 'layer' && (row.id === WHOLE_PIECE
      || (pathOf(grouping.layers, parseRef(item.from)) || []).some(node => node.id === row.id && item.from !== ref)));
    const outside = found.filter(item => !inside(item));
    if (outside.length && outside.length === found.length && unique(outside.map(item => item.from)).length === 1) {
      const waiting = own && state === 'waiting' && patternClickOf(grouping, ref) === 'show' ? own.swatchId : null;
      add({ ref, swatchId: outside[0].swatchId, from: outside[0].from, waiting });
      continue;
    }
    for (const item of found) add({ ref: inside(item) ? item.from : stripRef(item.id), swatchId: item.swatchId, from: item.from, waiting: null });
  }
  return out;
}

/** One click on a pattern: every selected row plays it. Layers first, so a strip chosen with its layer stays on top. */
export function playOnRows(state, groupingId, refs, swatchId) {
  const grouping = groupingOf(state, groupingId);
  const rows = unique((refs || []).map(ref => patternOwnerRef(grouping, ref))).map(parseRef).filter(Boolean);
  return [...rows.filter(row => row.type === 'layer'), ...rows.filter(row => row.type === 'strip')].reduce((next, row) => (
    row.type === 'layer' ? playLayerLook(next, groupingId, row.id, swatchId) : playStripLook(next, groupingId, row.id, swatchId)), state);
}

// Every row of every comp that holds this swatch, as keys that tell comps apart.
function holdersOf(state, swatchId) {
  const out = [];
  for (const grouping of state?.groupings || []) {
    const openId = activeColumnId(grouping);
    const add = (columnId, ref) => out.push(`${grouping.id}|${columnId}|${ref}`);
    const read = (columnId, { looks, stripLooks, whole }) => {
      for (const [id, look] of Object.entries(looks || {})) if (look?.swatchId === swatchId) add(columnId, layerRef(id));
      for (const [id, look] of Object.entries(stripLooks || {})) if (look?.swatchId === swatchId) add(columnId, stripRef(id));
      if (whole?.look?.swatchId === swatchId) add(columnId, layerRef(WHOLE_PIECE));
    };
    const looks = {};
    const walk = layers => layers.forEach(layer => { looks[layer.id] = layer.look; walk(layer.children.filter(node => !isStrip(node))); });
    walk(grouping.layers || []);
    read(openId, { looks, stripLooks: grouping.stripLooks, whole: grouping.whole });
    if (hasColumns(grouping)) for (const column of grouping.columns) if (column.id !== openId) read(column.id, column);
  }
  return out;
}

const usedByMoment = (playlist, swatchId) => (Array.isArray(playlist) ? playlist : [])
  .some(entry => Array.isArray(entry?.changes) && entry.changes.some(change => change?.swatchId === swatchId));

export const patternLabel = swatch => getCardPatternById(swatch.patternId)?.label || swatch.patternId;

/** What to call a swatch: a copy made by "only these" is still that pattern to the person who made it. */
export function shortSwatchName(swatch) {
  if (!swatch) return '';
  const base = patternLabel(swatch);
  return !swatch.custom || swatch.name.startsWith(`${base}, `) ? base : swatch.name;
}

// Does anything besides these rows hold this swatch: another row, another comp, a Moment?
export function heldElsewhere(state, groupingId, sources, swatchId, playlist) {
  const columnId = activeColumnId(groupingOf(state, groupingId));
  const mine = new Set(sources.filter(source => source.swatchId === swatchId).map(source => `${groupingId}|${columnId}|${source.ref}`));
  return usedByMoment(playlist, swatchId) || holdersOf(state, swatchId).some(key => !mine.has(key));
}

// Every swatch of the same pattern that is in use somewhere, this one first: "every Ocean".
export const familyOf = (state, swatchId, playlist) => {
  const patternId = swatchOf(state, swatchId)?.patternId;
  return unique([swatchId, ...Object.keys(state?.swatches || {}), patternId]).filter(id => id === swatchId
    || (swatchOf(state, id)?.patternId === patternId && (holdersOf(state, id).length > 0 || usedByMoment(playlist, id))));
};

/**
 * Everything the panel shows about the selected rows.
 *   playing   the sources a change goes to
 *   covered   rows whose own pattern waits under another one: { ref, swatchId, from, waiting }
 *   swatchIds the different swatches that play, in row order
 *   elsewhere the same pattern also plays somewhere that is not selected
 */
export function readAdjust(state, groupingId, refs, { stripIds = [], playlist = null } = {}) {
  const grouping = groupingOf(state, groupingId);
  const sources = playingSources(grouping, refs, stripIds);
  const playing = sources.filter(source => !source.waiting);
  const swatchIds = unique(playing.map(source => source.swatchId));
  return {
    playing,
    covered: sources.filter(source => source.waiting),
    swatchIds,
    elsewhere: swatchIds.some(id => familyOf(state, id, playlist).some(other => heldElsewhere(state, groupingId, playing, other, playlist))),
  };
}

export function copyName(state, swatch, place) {
  const base = [shortSwatchName(swatch), place].filter(Boolean).join(', ');
  const taken = new Set(Object.values(state.swatches || {}).map(entry => entry.name));
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
  return name;
}

/**
 * Change the settings of what the rows play. `scope` 'only' leaves everything
 * else as it is; 'every' changes the pattern wherever it plays.
 */
export function adjustRows(state, groupingId, refs, patch, { scope = 'only', stripIds = [], playlist = null, place = '' } = {}) {
  const { playing, swatchIds } = readAdjust(state, groupingId, refs, { stripIds, playlist });
  if (scope === 'every') return unique(swatchIds.flatMap(id => familyOf(state, id, playlist))).reduce((next, id) => updateSwatch(next, id, patch), state);
  return swatchIds.reduce((current, swatchId) => {
    if (!heldElsewhere(current, groupingId, playing, swatchId, playlist)) return updateSwatch(current, swatchId, patch);
    if (updateSwatch(current, swatchId, patch) === current) return current;
    const made = duplicateSwatch(current, swatchId, copyName(current, swatchOf(current, swatchId), place));
    const moved = playOnRows(made.state, groupingId, playing.filter(source => source.swatchId === swatchId).map(source => source.ref), made.swatchId);
    return updateSwatch(moved, made.swatchId, patch);
  }, state);
}

// A piece's own look (the one it has before any comp) as swatch settings.
const settingsOf = look => Object.fromEntries(['speed', 'brightness', 'hueShift'].filter(key => Number.isFinite(look?.[key])).map(key => [key, look[key]]));

/**
 * Rows with no pattern in the comp still play the piece's own look. Changing it
 * here puts that look on the rows, so nothing jumps, and then the change.
 */
export function adjustOwnLook(state, groupingId, refs, look, patch = {}, options = {}) {
  return adjustRows(playOnRows(state, groupingId, refs, look.patternId), groupingId, refs, { ...settingsOf(look), ...patch }, { ...options, scope: 'only' });
}

/**
 * Looks chosen on Patterns while the piece had no comp, put on the rows of its
 * first one. `lookOf(stripId)` is what each strip plays there.
 */
export function carryLooks(state, groupingId, stripIds, lookOf) {
  const looks = stripIds.map(id => ({ id, look: lookOf(id) })).filter(item => item.look?.patternId);
  if (!looks.length) return state;
  const key = item => JSON.stringify([item.look.patternId, settingsOf(item.look)]);
  if (looks.length === stripIds.length && looks.every(item => key(item) === key(looks[0]))) {
    return adjustOwnLook(state, groupingId, [layerRef(WHOLE_PIECE)], looks[0].look, {}, { stripIds });
  }
  const groups = new Map();
  looks.forEach(item => groups.set(key(item), [...(groups.get(key(item)) || []), item]));
  return [...groups.values()].reduce((next, items) => {
    const refs = items.map(item => stripRef(item.id));
    return adjustOwnLook(next, groupingId, refs, items[0].look, {}, { stripIds, place: rowsInWords(refs) });
  }, state);
}

/** Bring the rows' own patterns out from under the one that covers them. */
export const uncoverRows = (state, groupingId, covered) => (
  covered.reduce((next, source) => setPatternShown(next, groupingId, source.ref, true), state));

/** Set the same flow on several layers. */
export const setFlowOnLayers = (state, groupingId, layerIds, flow) => (
  layerIds.reduce((next, layerId) => setLayerFlow(next, groupingId, layerId, flow), state));

const counted = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Several rows in words: "3 strips", "2 layers", "2 layers and 1 strip". */
export function rowsInWords(refs) {
  const layers = refs.filter(ref => ref.startsWith('layer:')).length;
  const strips = refs.length - layers;
  return [layers && counted(layers, 'layer'), strips && counted(strips, 'strip')].filter(Boolean).join(' and ');
}

/** The swatch a row has of its own and plays, or ''. */
export function ownSwatchIdOf(grouping, ref) {
  const owner = patternOwnerRef(grouping, ref);
  const row = parseRef(owner);
  if (!row || patternStateOf(grouping, owner) !== 'playing') return '';
  const look = row.type === 'strip' ? grouping.stripLooks?.[row.id] : row.id === WHOLE_PIECE ? grouping.whole?.look : findLayer(grouping, row.id)?.look;
  return look?.swatchId || '';
}
