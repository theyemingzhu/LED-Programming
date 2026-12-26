// Where a swatch is used: the layers and strips that play it, and the Moments
// whose layer changes switch to it. Pure: it only reads what it is given.
//
// Returns { layers, strips, moments, total }.
//   layers:  { groupingId, groupingName, layerId, name }
//   strips:  { groupingId, groupingName, stripId, name }
//   moments: { momentId, groupingId, label }   (one per Moment, however many changes)
// `options.stripNames` may map a strip id to the name to show.

import { WHOLE_PIECE, WHOLE_PIECE_NAME, allLayers } from './groupings.js';

const isRecord = value => Boolean(value) && typeof value === 'object';

export function swatchWhere(groupings, playlist, swatchId, options = {}) {
  const layers = [];
  const strips = [];
  const moments = [];
  const names = isRecord(options.stripNames) ? options.stripNames : {};
  if (!swatchId) return { layers, strips, moments, total: 0 };
  const groups = Array.isArray(groupings?.groupings) ? groupings.groupings : [];
  for (const grouping of groups) {
    if (grouping.whole?.look?.swatchId === swatchId) {
      layers.push({ groupingId: grouping.id, groupingName: grouping.name || '', layerId: WHOLE_PIECE, name: WHOLE_PIECE_NAME });
    }
    for (const layer of allLayers(grouping.layers || [])) {
      if (layer.look?.swatchId === swatchId) {
        layers.push({ groupingId: grouping.id, groupingName: grouping.name || '', layerId: layer.id, name: layer.name || layer.id });
      }
    }
    for (const [stripId, look] of Object.entries(grouping.stripLooks || {})) {
      if (look?.swatchId === swatchId) {
        strips.push({ groupingId: grouping.id, groupingName: grouping.name || '', stripId, name: names[stripId] || stripId });
      }
    }
  }
  for (const entry of Array.isArray(playlist) ? playlist : []) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
    if (!entry.changes.some(change => change?.swatchId === swatchId)) continue;
    moments.push({ momentId: entry.id, groupingId: entry.groupingId || '', label: entry.label || 'Moment' });
  }
  return { layers, strips, moments, total: layers.length + strips.length + moments.length };
}

// The usage line's names, up to `limit`, then how many more. Each item keeps
// what the click needs: kind 'layer' | 'strip' | 'moment' and the source record.
export function swatchWhereList(where, limit = 4) {
  const all = [
    ...where.layers.map(item => ({ kind: 'layer', key: `l:${item.groupingId}:${item.layerId}`, name: item.name, item })),
    ...where.strips.map(item => ({ kind: 'strip', key: `s:${item.groupingId}:${item.stripId}`, name: item.name, item })),
    ...where.moments.map(item => ({ kind: 'moment', key: `m:${item.momentId}`, name: item.label, item })),
  ];
  return { shown: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}
