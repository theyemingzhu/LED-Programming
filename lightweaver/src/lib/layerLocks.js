// Which strips the Layers panel has locked. The panel keeps its locks beside
// the open arrangement; it publishes the strip ids here so the canvas can
// leave them out of a rotate or flip.
let locked = new Set();
const listeners = new Set();

export function publishLockedStripIds(ids) {
  const next = new Set(ids);
  if (next.size === locked.size && [...next].every(id => locked.has(id))) return;
  locked = next;
  listeners.forEach(listener => listener());
}
export const getLockedStripIds = () => locked;
export function subscribeLockedStripIds(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
