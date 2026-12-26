// When Studio stores the open design on the piece by itself, so it still plays
// with Studio closed. Every store restarts the card and its lights pause for
// about 15 seconds, so it waits until the owner has been still for a while.
export const KEEP_QUIET_MS = 120000;
// After this many failed tries for one edit Studio stops and says so instead.
export const KEEP_TRIES = 2;

const KEY = 'lw_keep_on_piece_v1';

// The project this browser changed and has not stored on its piece yet. Kept
// over a reload. Opening a design never sets it: only an edit does.
export function readKeepOwed(storage = globalThis.localStorage) {
  try { return storage.getItem(KEY) || ''; } catch { return ''; }
}
export function writeKeepOwed(projectId, storage = globalThis.localStorage) {
  try { if (projectId) storage.setItem(KEY, projectId); else storage.removeItem(KEY); } catch { /* kept for this visit */ }
}

// Whether a store may be waiting to happen. `held`: something else has the card
// or the lights (an install, a light test, Stage), and a restart would break it.
export function keepIsDue({ pending, owed, projectId, held, saving, tries }) {
  return Boolean(pending && projectId && owed === projectId && !held && !saving && tries < KEEP_TRIES);
}
