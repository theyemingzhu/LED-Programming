import { activeGrouping, groupingsAreEmpty, seedGrouping } from './groupings.js';
import { guardLockedComps } from './compLock.js';
import { svgLayerStripId } from './svgLayerWiring.js';
import { formatGpio } from './cardPinout.js';

export const pinBuckets = gpioColors => (gpioColors?.groups || [])
  .map(group => ({ name: formatGpio(group.output.pin), stripIds: group.strips.filter(Boolean).map(strip => strip.id) }))
  .filter(bucket => bucket.stripIds.length);

// Layout can offer a first comp without replacing a project's section zones.
// Existing arrangements, including an intentionally empty one, are authoritative.
export function editorGroupings(saved, strips, gpioColors, vectorLayers) {
  if (!strips.length || !groupingsAreEmpty(saved)) return saved;
  const vectorOf = strip => svgLayerStripId(strip) ?? strip.sourceLayerId ?? null;
  const names = new Map((vectorLayers || []).map(layer => [layer.layerId, layer.name]));
  const counts = new Map();
  const byStrip = new Map();
  for (const strip of strips) {
    const id = vectorOf(strip);
    byStrip.set(strip.id, id);
    if (id != null) counts.set(id, (counts.get(id) || 0) + 1);
  }
  let buckets = pinBuckets(gpioColors).map(bucket => {
    // A pin takes the artwork name only if it contains exactly that layer.
    const keys = new Set(bucket.stripIds.map(id => byStrip.get(id)));
    const [only] = keys;
    return keys.size === 1 && only != null && names.get(only) && counts.get(only) === bucket.stripIds.length
      ? { ...bucket, name: names.get(only) } : bucket;
  });
  if (!buckets.length) {
    buckets = (vectorLayers || []).map(layer => ({
      name: layer.name, stripIds: strips.filter(strip => vectorOf(strip) === layer.layerId).map(strip => strip.id),
    }));
  }
  return seedGrouping(saved, activeGrouping(saved).id, buckets);
}

// Compare with what the editor showed, not what it would save. Merely
// selecting the current comp must not materialize its proposed layers.
export function editGroupingView(saved, shown, change) {
  const wanted = typeof change === 'function' ? change(shown) : change;
  if (!wanted || wanted === shown) return saved;
  const next = guardLockedComps(shown, wanted);
  return JSON.stringify(next) === JSON.stringify(shown) ? saved : next;
}
