// The one quiet sentence shown when a card save worked but the version could
// not be recorded online. A small store, so it outlives the control that
// started the work (a save can hand the owner straight on to another screen).

let current = null;
const listeners = new Set();

export function getArtworkSendNotice() {
  return current;
}

export function subscribeArtworkSendNotice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// { sentence, retry? } or null. retry is a function that runs the work again.
export function setArtworkSendNotice(next) {
  current = next || null;
  for (const listener of [...listeners]) listener();
}
