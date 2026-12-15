import { useSyncExternalStore } from 'react';

// Which layer's flow the canvas should show an arrow or a centre dot for. The
// Layers panel knows the selection; the canvas draws the handles. Like the
// overlay selection it is a way of looking, never saved: the flow itself lives
// on the layer in the project's arrangement record (lib/groupings.js).

let current = null; // { groupingId, layerId } | null
const listeners = new Set();

export function showFlowFor(groupingId, layerId) {
  const next = groupingId && layerId ? { groupingId, layerId } : null;
  if (next?.groupingId === current?.groupingId && next?.layerId === current?.layerId) return;
  current = next;
  listeners.forEach(listener => listener());
}

const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useFlowShown() {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
