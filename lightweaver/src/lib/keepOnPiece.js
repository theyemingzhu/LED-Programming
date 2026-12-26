// When Studio stores the open design on the piece by itself, so it still plays
// with Studio closed. Every store restarts the card and its lights pause for
// about 15 seconds, so it waits until the owner has been still for a while.
export const KEEP_QUIET_MS = 120000;
// After this many failed tries for one edit Studio stops and says so instead.
export const KEEP_TRIES = 2;

const KEY = 'lw_keep_on_piece_v1';

// The projects this browser changed and has not stored on their pieces yet. Kept
// over a reload, and over working on another piece in between. Opening a design
// never adds it: only an edit does.
export function readKeepOwed(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(id => typeof id === 'string' && id) : [];
  } catch { return []; }
}
// Reads before it writes: another window may have changed another piece.
export function setKeepOwed(projectId, owed, storage = globalThis.localStorage) {
  const others = readKeepOwed(storage).filter(id => id !== projectId);
  const next = owed && projectId ? [...others, projectId].slice(-20) : others;
  try { if (next.length) storage.setItem(KEY, JSON.stringify(next)); else storage.removeItem(KEY); } catch { /* kept for this visit */ }
  return next;
}

// Studio also changes a design by itself: the first time Layout opens one with no
// layers it adds a layer per GPIO. That is not an edit, so it says so right
// before it writes, and the change that follows owes the piece nothing.
let ownChangeAt = -Infinity;
export function markStudioChange(now = Date.now()) { ownChangeAt = now; }
export function takeStudioChange(now = Date.now()) {
  const own = now - ownChangeAt < 1000;
  ownChangeAt = -Infinity;
  return own;
}

// Whether a store may be waiting to happen. `held`: something else has the card
// or the lights (an install, a light test, Stage), and a restart would break it.
export function keepIsDue({ pending, owed, projectId, held, saving, tries }) {
  return Boolean(pending && projectId && owed.includes(projectId) && !held && !saving && tries < KEEP_TRIES);
}

// Whether the card that answers is the one this browser saved this design to,
// and still says it holds it. An erased card says nothing, a card with another
// piece says another name, and neither is ever written without a press.
export function cardHoldsDesign({ installation, readiness, cardId, projectId }) {
  return Boolean(projectId && cardId && installation?.cardId === cardId && readiness?.projectId === projectId);
}
