// A save to the card whose outcome this page may never learn: the reply is
// lost when the card restarts, the owner reloads or closes the tab, or the
// card answers only after Studio's restart wait. A receipt lets Studio check
// its draft against fresh card evidence. It never supplies project content.
import { sanitizeProjectId } from './projectIdentity.js';
import { sha256Canonical } from './projectRepository.js';

const LEGACY = 'lw_pending_card_save_v1';
const PREFIX = 'lw_pending_card_save_v2:';
const headKey = id => PREFIX + encodeURIComponent(id);
const noteKey = (id, attempt) => headKey(id) + ':' + encodeURIComponent(attempt);
// A note older than this describes a save nobody is waiting for any more.
export const PENDING_CARD_SAVE_MAX_AGE_MS = 30 * 60 * 1000;

function storage(override) {
  if (override) return override;
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function writePendingCardSave(entry, { store, now = Date.now() } = {}) {
  const target = storage(store);
  if (!target || !entry?.projectId || !entry?.cardId || !/^[a-f0-9]{16,64}$/.test(String(entry.projectFingerprint || '').toLowerCase())) return false;
  try {
    const { cardId, attemptId = newSaveAttemptId() } = entry;
    const previous = target.getItem(headKey(cardId));
    const key = noteKey(cardId, attemptId);
    target.setItem(key, JSON.stringify({ ...entry, version: 2, at: now, attemptId, projectFingerprint: String(entry.projectFingerprint).toLowerCase() }));
    try { target.setItem(headKey(cardId), attemptId); }
    catch { target.removeItem(key); return false; }
    // A superseded attempt is never a fallback, even if the new one fails.
    if (previous && previous !== attemptId) target.removeItem(noteKey(cardId, previous));
    // Compatibility with the old unscoped API. Studio always supplies both
    // the selected card and an attempt and never follows this hint.
    if (!entry.attemptId) target.setItem(PREFIX, cardId);
    return true;
  } catch { return false; }
}

export function newSaveAttemptId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Pattern choices live in a separate working copy. They can change without
// incrementing the project's edit counter. Store a digest, never a second
// editable board or a copy of every timeline asset.
export function pendingDraftFingerprint(board, controller, draftLooks) {
  return sha256Canonical({ board, controller, draftLooks });
}

function readNote(target, cardId = target.getItem(PREFIX)) {
  const attempt = cardId && target.getItem(headKey(cardId));
  if (!attempt) {
    const old = JSON.parse(target.getItem(LEGACY) || 'null');
    return old?.version === 1 && (!cardId || old.cardId === cardId) ? old : null;
  }
  const note = JSON.parse(target.getItem(noteKey(cardId, attempt)) || 'null');
  return note?.version === 2 && note.cardId === cardId && note.attemptId === attempt ? note : null;
}

export function readPendingCardSave({ store, cardId, now = Date.now() } = {}) {
  const target = storage(store);
  if (!target) return null;
  try {
    const value = readNote(target, cardId);
    if (!value || !Number.isFinite(value.at) || value.at > now || now - value.at >= PENDING_CARD_SAVE_MAX_AGE_MS) return null;
    return value;
  } catch { return null; }
}

export function clearPendingCardSave({ store, pending } = {}) {
  try {
    const target = storage(store);
    if (!target || pending === null) return false;
    const note = readNote(target, pending?.cardId);
    if (!note || (pending && pending.attemptId !== note.attemptId)) return false;
    if (note.version === 1) {
      if (pending && JSON.stringify(note) !== JSON.stringify(pending)) return false;
      target.removeItem(LEGACY);
      return true;
    }
    // Never remove the shared pointer. A new window can publish a second
    // attempt between our read and removal, even for the very same look.
    target.removeItem(noteKey(note.cardId, note.attemptId));
    return target.getItem(headKey(note.cardId)) === note.attemptId;
  } catch { return false; }
}

/**
 * The pending save the connected card proves it holds, or null: same card,
 * same project, and the card's own fingerprint equal to what was sent.
 */
export function pendingSaveHeldByCard(pending, evidence = {}, {
  projectId, attemptId, openedAt, draftFingerprint, generation, editedRevision,
} = {}) {
  if (!pending) return null;
  const fingerprint = String(evidence.projectFingerprint || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(fingerprint) || fingerprint !== pending.projectFingerprint) return null;
  if (String(evidence.cardId || '') !== String(pending.cardId)) return null;
  if (projectId && String(projectId) !== String(pending.projectId)) return null;
  if (evidence.projectId != null && sanitizeProjectId(evidence.projectId) !== sanitizeProjectId(pending.projectId)) return null;
  if (pending.projectRevision !== undefined || pending.draftFingerprint || (openedAt != null && pending.version === 2)) {
    if (!evidence.projectId || !Number.isSafeInteger(pending.projectRevision) || pending.projectRevision < 0
      || evidence.projectRevision !== pending.projectRevision || !draftFingerprint || draftFingerprint !== pending.draftFingerprint) return null;
    // A reload resets local edit counters. Only an unchanged copy opened
    // after dispatch can use a note from another document.
    if (attemptId ? (attemptId !== pending.attemptId || generation !== pending.generation || editedRevision !== pending.projectRevision)
      : !(pending.at < openedAt && editedRevision === 0)) return null;
  } else if (openedAt != null && !(pending.version === 1 && pending.at < openedAt && editedRevision === 0 && !attemptId)) return null;
  return pending;
}
