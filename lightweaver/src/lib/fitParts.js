import { findLayer, setStripLook } from './groupings.js';

// A card plays a piece as a number of separate parts. When single strips carry
// patterns of their own there can be more parts than it holds. This gives those
// strips back to their layer, one layer at a time, starting with the layer that
// frees most, and stops as soon as the piece fits. Every other choice stays.

const stripsIn = layer => (layer?.children || []).flatMap(node => (node?.stripId ? [node.stripId] : stripsIn(node)));
const layersOf = (grouping, layers = grouping?.layers) => (layers || []).flatMap(layer => [layer, ...layersOf(grouping, (layer.children || []).filter(node => node && !node.stripId))]);

/** `{ state, layers: [names] }`, or null when giving strips back would not be enough. */
export function fitParts(state, groupingId, over) {
  const grouping = state?.groupings?.find(item => item.id === groupingId);
  if (!grouping || !(over > 0)) return null;
  const own = Object.keys(grouping.stripLooks || {});
  // The nearest layer of each strip: the deepest one that holds it directly.
  const rows = layersOf(grouping)
    .map(layer => ({ id: layer.id, name: layer.name, strips: (layer.children || []).filter(node => node?.stripId && own.includes(node.stripId)).map(node => node.stripId) }))
    .filter(row => row.strips.length)
    .sort((a, b) => b.strips.length - a.strips.length);
  let next = state; let freed = 0; const changed = [];
  for (const row of rows) {
    if (freed >= over) break;
    for (const stripId of row.strips) next = setStripLook(next, groupingId, stripId, null);
    // The layer itself may start to show where all its strips had their own.
    freed += row.strips.length - ((findLayer(grouping, row.id)?.children || []).length === row.strips.length ? 1 : 0);
    changed.push(row.name);
  }
  return freed >= over ? { state: next, layers: changed } : null;
}
