// When Studio stores the open design on the piece by itself, so it still plays
// with Studio closed. Every store restarts the card and its lights pause for
// about 15 seconds, so it waits until the owner has been still for a while.
export const KEEP_QUIET_MS = 120000;
// After this many failed tries for one edit Studio stops and says so instead.
export const KEEP_TRIES = 2;

const KEY = 'lw_keep_on_piece_v1';
const EDITS = 'lw_keep_on_piece_edits_v1';

// Reloading keeps the draft but drops this window's grant to store it.
// Defer updates independently for each active countdown or save. Counting
// this as a hardware operation would stop Layout's own quiet timer.
const updateHolds = new Set();
export function holdUpdateForCardSave() {
  const token = Symbol();
  updateHolds.add(token);
  return () => { updateHolds.delete(token); };
}
export function cardSaveHoldsUpdate() {
  return updateHolds.size > 0;
}

// The projects this browser changed and has not stored on their pieces yet. Kept
// over a reload, and over working on another piece in between. Opening a design
// never adds it: only an edit does.
export function readKeepOwed(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(id => typeof id === 'string' && id) : [];
  } catch { return []; }
}
// Leave the existing project list readable by older Studio versions. An edit
// token identifies who may retire a marker, never who may write to the card.
function readEdits(storage) {
  try {
    const edits = JSON.parse(storage.getItem(EDITS) || '[]');
    return edits.filter(e => e?.projectId && e.cardId && e.token).slice(-20);
  } catch { return []; }
}
// Both lists are shared, even when the edits are on different cards. Read
// them only after acquiring the same origin-wide lock, and release it before
// doing anything asynchronous (in particular, before waiting on a card).
export async function setKeepOwed(projectId, owed, storage = globalThis.localStorage, edit, locks = globalThis.navigator?.locks) {
  const update = () => updateKeepOwed(projectId, owed, storage, edit);
  if (typeof locks?.request !== 'function') return update();
  try { return await locks.request(KEY, { mode: 'exclusive' }, update); }
  catch { return readKeepOwed(storage); }
}

function updateKeepOwed(projectId, owed, storage, edit) {
  const current = readKeepOwed(storage);
  const edits = readEdits(storage);
  const same = e => e.projectId === projectId && e.cardId === edit?.cardId;
  if (!owed) {
    const scoped = edit !== undefined || edits.some(e => e.projectId === projectId);
    if (scoped && !edits.some(e => same(e) && e.token === edit?.token)) return current;
  }
  const remaining = edits.filter(e => !same(e));
  if (owed && edit?.cardId && edit.token) remaining.push({ projectId, cardId: edit.cardId, token: edit.token });
  const otherCardOwes = !owed && remaining.some(e => e.projectId === projectId);
  const others = current.filter(id => id !== projectId || otherCardOwes);
  const next = owed && projectId ? [...others, projectId].slice(-20) : others;
  const markers = remaining.filter(e => next.includes(e.projectId)).slice(-20);
  try { if (markers.length) storage.setItem(EDITS, JSON.stringify(markers)); else storage.removeItem(EDITS); } catch { /* kept for this visit */ }
  try { if (next.length) storage.setItem(KEY, JSON.stringify(next)); else storage.removeItem(KEY); } catch { /* kept for this visit */ }
  return next;
}

// Returning to the original in-editor state (e.g. Undo) can settle that
// editor's change. A verified save may also span an editor switch and reboot.
export function canSettleKeep(edit, { screen, generation, savingEdit }) {
  return Boolean(edit && (edit === savingEdit || (edit.screen === screen
    && Number.isSafeInteger(generation) && edit.generation === generation)));
}

// Whether a store may be waiting to happen. `held`: something else has the card
// or the lights (an install, a light test, Stage), and a restart would break it.
export function keepIsDue({ pending, owed, projectId, held, saving, tries, generation, editGeneration, follow }) {
  if (generation !== editGeneration || ['preview-stopped', 'preview-waiting', 'viewing', 'window', 'paused', 'light-test'].includes(follow)) return false;
  return Boolean(pending && projectId && owed.includes(projectId) && !held && !saving && tries < KEEP_TRIES);
}

// A restored receipt is only a memory until reverifyInstallation has confirmed
// it. A later install may have identical content but a different revision.
export function cardHoldsDesign({ installation, readiness, cardId, projectId }) {
  if (!projectId || !cardId || installation?.verified !== true || installation.cardId !== cardId
    || readiness?.cardId !== cardId || (readiness.projectId ?? readiness.piece?.id) !== projectId
    || !Number.isSafeInteger(readiness.projectRevision) || readiness.projectRevision < 0
    || readiness.projectRevision !== installation.projectRevision) return false;
  const fingerprint = readiness.projectFingerprint;
  // Older firmware reports an empty fingerprint (omitted by firmware-info
  // normalization). Only a verified record made that way has a stand-in.
  if (installation.projectFingerprint === '') {
    return (fingerprint === '' || fingerprint === undefined) && /^[a-f0-9]{16,64}$/.test(installation.studioFingerprint);
  }
  return typeof fingerprint === 'string' && /^[a-f0-9]{16,64}$/.test(installation.projectFingerprint)
    && fingerprint.trim().toLowerCase() === installation.projectFingerprint;
}

// Every preflight answer must still name the installation that armed the timer.
export function stillHoldsDesign(link, installation, projectId, ...readings) {
  const cardId = link?.card?.id;
  const bootId = link?.validatedBootId;
  return Boolean(bootId && [link.readiness, ...readings].every(readiness =>
    readiness?.bootId === bootId && cardHoldsDesign({ installation, readiness, cardId, projectId })));
}
