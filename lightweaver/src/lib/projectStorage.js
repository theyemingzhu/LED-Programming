import { createProjectId, migrateProject, PROJECT_VERSION } from './projectModel.js';

export const PROJECT_LIBRARY_STORAGE_KEY = 'lw_project_library_v1';
export const PROJECT_LIBRARY_BACKUP_STORAGE_KEY = 'lw_project_library_v1_backup';
export const PROJECT_ACTIVE_RECORD_STORAGE_KEY = 'lw_project_active_record_v1';
export const PROJECT_ACTIVE_RECORD_OWNERSHIP_STORAGE_KEY = 'lw_project_active_record_ownership_v1';
export const PROJECT_LIBRARY_SAVE_BLOCKED_SESSION_KEY = 'lw_project_library_save_blocked_v1';
export const AUTOSAVE_QUARANTINE_STORAGE_KEY = 'lw_autosave_v3_quarantine';
export const PROJECT_LIFECYCLE_STORAGE_KEY = 'lw_project_lifecycle_v1';
export const PROJECT_LIBRARY_CHANGED_EVENT = 'lightweaver-project-library-changed';
export const PROJECT_LIBRARY_VERSION = 1;
export const PROJECT_LIBRARY_LIMIT = 24;
export const PROJECT_LIBRARY_FULL = Object.freeze({
  ok: false, reason: 'library-full',
  message: 'The browser library is full. Nothing was replaced. In Projects, open “On this device” to back up your work and make room.',
});
export class ProjectLibraryFullError extends Error {}
export const PROJECT_LIBRARY_SAVE_LOCK = 'lightweaver-project-library-save-v1';

let projectLibrarySaveBlocked = false;

export function setProjectLibrarySaveBlocked(blocked) {
  projectLibrarySaveBlocked = blocked === true;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (projectLibrarySaveBlocked) sessionStorage.setItem(PROJECT_LIBRARY_SAVE_BLOCKED_SESSION_KEY, 'true');
      else sessionStorage.removeItem(PROJECT_LIBRARY_SAVE_BLOCKED_SESSION_KEY);
    }
  } catch {
    // The in-memory block still protects this document.
  }
}

export function isProjectLibrarySaveBlocked() {
  if (projectLibrarySaveBlocked) return true;
  try {
    return typeof sessionStorage !== 'undefined'
      && sessionStorage.getItem(PROJECT_LIBRARY_SAVE_BLOCKED_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

function getDefaultStorage() {
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

function makeId() {
  const random = Math.random().toString(36).slice(2, 8);
  return `project-${Date.now().toString(36)}-${random}`;
}

function makeAssociationOwnershipToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function storageRoundTrip(value) {
  return JSON.parse(JSON.stringify(value));
}

function storageFromOptions(options = {}) {
  return options.storage || getDefaultStorage();
}

export function readStorageJsonWithBackup(primaryKey, backupKey, options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return null;
  const keys = [primaryKey, backupKey].filter(Boolean);
  for (const key of keys) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      return JSON.parse(raw);
    } catch {
      // Try the next copy.
    }
  }
  return null;
}

// ── Storage-limited signal (defect C-1: quota / private-mode writes) ───────
//
// A browser at its storage quota (or in a mode that refuses persistent
// writes) throws synchronously from `setItem` — before anything is written,
// so the previous good copy under that key is left exactly as it was. The
// autosave flush already treats that throw as "did not save" (it never
// records a fresh `lastSaved`), so a false "Saved" is never claimed. What was
// missing is a way for the UI to say so out loud and point at the escape
// hatch (export). This module owns that signal — a tiny in-memory marker plus
// a same-tab event — because the write call sites that can hit it
// (autosave flush, library saves) are outside this ticket's file boundary;
// a mounted panel can still show it without those call sites changing.
export const AUTOSAVE_STORAGE_LIMITED_EVENT = 'lightweaver-autosave-storage-limited';

let autosaveStorageLimitedMarker = null;

function isStorageQuotaError(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  // Legacy DOMException error codes for the same condition (older Firefox/IE).
  return error.code === 22 || error.code === 1014;
}

function setAutosaveStorageLimited(marker) {
  autosaveStorageLimitedMarker = marker;
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(AUTOSAVE_STORAGE_LIMITED_EVENT, { detail: marker }));
  }
}

// The most recent unresolved storage-limited write, or null once a write to
// that same key has since succeeded. Shape: { key, reason, at }.
export function readAutosaveStorageLimited() {
  return autosaveStorageLimitedMarker;
}

export function writeStorageJsonWithBackup(primaryKey, backupKey, value, options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return false;
  const text = JSON.stringify(value);
  const { expectedCopies, onMirrored } = options;
  if (expectedCopies !== undefined
    && (!expectedCopies || storage.getItem(primaryKey) !== expectedCopies.primary
      || (backupKey && storage.getItem(backupKey) !== expectedCopies.backup))) return false;
  try {
    storage.setItem(primaryKey, text);
  } catch (error) {
    if (isStorageQuotaError(error)) {
      // Nothing was written — `setItem` either lands whole or throws whole —
      // so the previous copy under `primaryKey` (and any backup) is intact.
      setAutosaveStorageLimited({ key: primaryKey, reason: 'quota', at: Date.now() });
      return false;
    }
    throw error;
  }
  if (autosaveStorageLimitedMarker?.key === primaryKey) setAutosaveStorageLimited(null);
  if (backupKey) {
    try {
      // Leave the backup alone if either copy changed during this exit write.
      if (expectedCopies !== undefined && (storage.getItem(primaryKey) !== text
        || storage.getItem(backupKey) !== expectedCopies.backup)) return false;
      storage.setItem(backupKey, text);
      onMirrored?.(text);
    } catch {
      // Primary write succeeded; the backup is best-effort.
    }
  }
  return true;
}

export function writeRestorableProjectJsonWithBackup(primaryKey, backupKey, project, options = {}) {
  // A live edit can briefly produce a structurally incomplete snapshot. It
  // must not replace either recovery copy with a project boot would reject.
  try {
    if (!migrateProject(project)) return false;
  } catch {
    return false;
  }
  return writeStorageJsonWithBackup(primaryKey, backupKey, project, options);
}

// ── Restorable autosave read + quarantine (defect B-2) ─────────────────────
//
// `readStorageJsonWithBackup` only recovers from a corrupt *primary* copy. It
// cannot tell the boot path WHY nothing restored, so an unrestorable-but-real
// payload (forward version, junk JSON in both copies) used to be silently
// replaced by the very next autosave flush — destroying user data. This pair
// of helpers (a) tries every copy and keeps the raw payload + reason when
// nothing restores, and (b) quarantines that raw payload under a dedicated
// key the autosave flush never writes.

function classifyUnrestorableProject(parsed) {
  const version = parsed && typeof parsed === 'object' ? Number(parsed.version) : NaN;
  if (Number.isFinite(version) && version > PROJECT_VERSION) return 'unsupported-version';
  return 'invalid';
}

// Read the first copy (primary, then backup) that parses AND migrates into a
// valid project. Returns:
//   payload      — the parsed, restorable project payload (or null)
//   restoredFrom — 'primary' | 'backup' | null
//   failure      — { reason, raw } when raw data exists but NO copy restores
//                  (reason: 'parse-error' | 'unsupported-version' | 'invalid');
//                  null when a copy restored or nothing was stored at all.
export function readRestorableProjectJson(primaryKey, backupKey, options = {}) {
  const storage = storageFromOptions(options);
  const none = { payload: null, restoredFrom: null, failure: null };
  if (!storage) return none;
  let failure = null;
  let primaryFailure = null;
  const copies = [['primary', primaryKey], ['backup', backupKey]];
  for (const [role, key] of copies) {
    if (!key) continue;
    let raw = null;
    try {
      raw = storage.getItem(key);
    } catch {
      continue;
    }
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (!failure) failure = { reason: 'parse-error', raw };
      if (role === 'primary') primaryFailure = { reason: 'parse-error', raw };
      continue;
    }
    let restorable;
    try { restorable = migrateProject(parsed); } catch { restorable = null; }
    if (!restorable) {
      if (!failure) failure = { reason: classifyUnrestorableProject(parsed), raw };
      if (role === 'primary') primaryFailure = { reason: classifyUnrestorableProject(parsed), raw };
      continue;
    }
    return { payload: parsed, restoredFrom: role, failure: null,
      ...(primaryFailure ? { primaryFailure } : {}) };
  }
  return { ...none, failure };
}

// The online origin holds this copy in the same top-level tab while the card
// origin is open. No draft data or recovery key travels in the card URL.
export const ONLINE_CARD_HANDOFF_DRAFT_KEY = 'lw_online_card_handoff_draft_v1';

export function readOnlineCardHandoffDraft(storage) {
  try {
    storage ??= globalThis.sessionStorage;
    return storage ? readRestorableProjectJson(ONLINE_CARD_HANDOFF_DRAFT_KEY, null, { storage }).payload : null;
  } catch {
    return null;
  }
}

export function writeOnlineCardHandoffDraft(project, storage) {
  try {
    storage ??= globalThis.sessionStorage;
    if (!storage || !writeRestorableProjectJsonWithBackup(ONLINE_CARD_HANDOFF_DRAFT_KEY, null, project, { storage })) {
      return false;
    }
    return storage.getItem(ONLINE_CARD_HANDOFF_DRAFT_KEY) === JSON.stringify(project);
  } catch {
    return false;
  }
}

export function hasOnlineCardHandoffDraft() {
  try { return Boolean(globalThis.sessionStorage?.getItem(ONLINE_CARD_HANDOFF_DRAFT_KEY)); } catch { return false; }
}

// An explicit Save project is a verified browser-library copy. If the live
// autosave primary cannot open, prefer that active saved copy over an older
// automatic backup. A valid primary always wins so unsaved edits survive a
// reload. Selection is read-only; the caller handles recovery/quarantine.
export function readPreferredStartupProject(primaryKey, backupKey, options = {}) {
  const autosave = readRestorableProjectJson(primaryKey, backupKey, options);
  if (autosave.restoredFrom === 'primary') return autosave;
  try {
    const activeId = readActiveProjectLibraryRecordId(options);
    const record = activeId ? readProjectLibraryRecordSnapshot(activeId, options).record : null;
    if (record?.project) return { ...autosave, payload: record.project, restoredFrom: 'library' };
  } catch { /* keep the restorable backup, if there is one */ }
  return autosave;
}

export function deferAutosaveForSavedLibraryRestore(restoredFromLibrary, lifecycle) {
  return restoredFromLibrary === true
    && lifecycle?.generation === 0
    && lifecycle?.editedRevision === 0;
}

function sanitizeQuarantineRecord(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.payload !== 'string' || !value.payload) return null;
  return {
    at: Number(value.at) || 0,
    reason: String(value.reason || 'invalid'),
    payload: value.payload,
  };
}

export function readAutosaveQuarantine(options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return null;
  try {
    return sanitizeQuarantineRecord(JSON.parse(storage.getItem(AUTOSAVE_QUARANTINE_STORAGE_KEY) || 'null'));
  } catch {
    return null;
  }
}

// Copy an unrestorable RAW autosave payload into the quarantine slot before
// the first flush can overwrite the live keys. Keeps at most one record: an
// existing (not yet dismissed) record is preserved rather than overwritten —
// the first loss is the one most likely to hold real user work. Returns the
// record now occupying the slot (existing or newly written), or null when
// nothing could be stored.
export function quarantineAutosavePayload(rawPayload, { reason = 'invalid', now = Date.now(), ...options } = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return null;
  const existing = readAutosaveQuarantine({ storage });
  if (existing) return existing;
  if (typeof rawPayload !== 'string' || !rawPayload) return null;
  const record = { at: now, reason: String(reason || 'invalid'), payload: rawPayload };
  try {
    storage.setItem(AUTOSAVE_QUARANTINE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    return null;
  }
  return record;
}

export function clearAutosaveQuarantine(options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_QUARANTINE_STORAGE_KEY);
  } catch {
    // Best effort.
  }
}

// ── Persisted lifecycle record (defect B-1) ────────────────────────────────
// Tiny sanitized summary kept alongside the autosave so a reload can tell a
// saved project from restored-unsaved work. Shape is owned by
// projectLifecycle.js (lifecycleRecordFromState / lifecycleForRestoredProject).

export function readProjectLifecycleRecord(options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(PROJECT_LIFECYCLE_STORAGE_KEY) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeProjectLifecycleRecord(record, options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return false;
  try {
    if (!record || typeof record !== 'object') storage.removeItem(PROJECT_LIFECYCLE_STORAGE_KEY);
    else storage.setItem(PROJECT_LIFECYCLE_STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

function parseEnvelopePayload(payload) {
  if (!payload) return null;
  const records = Array.isArray(payload?.records)
    ? payload.records
    : Array.isArray(payload)
      ? payload
      : null;
  if (!records) return null;
  return { version: PROJECT_LIBRARY_VERSION, records };
}

function readEnvelope({ storage = getDefaultStorage() } = {}) {
  if (!storage) return { version: PROJECT_LIBRARY_VERSION, records: [] };
  const parsed = readStorageJsonWithBackup(
    PROJECT_LIBRARY_STORAGE_KEY,
    PROJECT_LIBRARY_BACKUP_STORAGE_KEY,
    { storage },
  );
  return parseEnvelopePayload(parsed) || { version: PROJECT_LIBRARY_VERSION, records: [] };
}

function writeEnvelope(records, { storage = getDefaultStorage() } = {}) {
  if (!storage) return false;
  const payload = {
    version: PROJECT_LIBRARY_VERSION,
    records,
  };
  return writeStorageJsonWithBackup(
    PROJECT_LIBRARY_STORAGE_KEY,
    PROJECT_LIBRARY_BACKUP_STORAGE_KEY,
    payload,
    { storage },
  );
}

function requireStorage(storage) {
  if (!storage) {
    throw new Error('Project library storage is unavailable in this browser');
  }
}

function notifyProjectLibraryChanged(detail = {}) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(PROJECT_LIBRARY_CHANGED_EVENT, { detail }));
}

function normalizeRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const project = migrateProject(record.project);
  if (!project) return null;
  const id = String(record.id || '').trim();
  if (!id) return null;
  const name = String(record.name || project.name || 'Untitled Project').trim() || 'Untitled Project';
  const createdAt = Number(record.createdAt || record.updatedAt || Date.now());
  const updatedAt = Number(record.updatedAt || createdAt);
  return {
    id,
    name,
    createdAt,
    updatedAt,
    projectVersion: project.version || PROJECT_VERSION,
    project: {
      ...project,
      name,
    },
  };
}

function sortedRecords(records = []) {
  return records
    .map(normalizeRecord)
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

export function createProjectLibraryRecord(project, { id = makeId(), now = Date.now() } = {}) {
  const migrated = migrateProject(project);
  if (!migrated) {
    throw new Error('Invalid Lightweaver project');
  }
  const name = String(migrated.name || 'Untitled Project').trim() || 'Untitled Project';
  return {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    projectVersion: migrated.version || PROJECT_VERSION,
    project: {
      ...migrated,
      name,
    },
  };
}

export function listProjectLibraryRecords(options = {}) {
  const storage = storageFromOptions(options);
  return sortedRecords(readEnvelope({ storage }).records);
}

// One read-only snapshot per mounted library session. Always check the actual
// bytes: another tab can replace artwork without changing the ID or timestamp.
// Writers and project opens keep their own independent, guarded reads.
export function createRecentProjectReader(current = () => true) {
  const empty = Object.freeze([]);
  let last;
  return (options = {}) => {
    let storage;
    try { if (current()) storage = storageFromOptions(options); } catch { /* storage denied */ }
    if (storage) for (const key of [PROJECT_LIBRARY_STORAGE_KEY, PROJECT_LIBRARY_BACKUP_STORAGE_KEY]) {
      let raw, payload;
      try {
        raw = storage.getItem(key);
        if (!raw) continue;
        if (last?.storage === storage && last.key === key && last.raw === raw) return last.records;
        payload = JSON.parse(raw);
      } catch { continue; }
      // Match readStorageJsonWithBackup: any parseable primary takes precedence.
      last = null;
      const rows = parseEnvelopePayload(payload)?.records;
      if (!rows?.length) return empty;
      // Don't clone large libraries at startup or pin generated IDs and dates.
      if (raw.length > 128 * 1024 || rows.length > PROJECT_LIBRARY_LIMIT
        || !rows.every(row => row?.createdAt && row.updatedAt && row.project?.version === PROJECT_VERSION
          && /^[a-z0-9_][a-z0-9_-]*$/.test(row.project.id || ''))) return sortedRecords(rows);
      const records = deepFreeze(structuredClone(sortedRecords(rows)));
      last = { storage, key, raw, records };
      return records;
    }
    last = null;
    return empty;
  };
}

export function readActiveProjectLibraryRecordId(options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return '';
  try {
    return String(storage.getItem(PROJECT_ACTIVE_RECORD_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function readProjectLibraryRecordSnapshot(recordId, options = {}) {
  const id = String(recordId || '');
  const record = id
    ? listProjectLibraryRecords(options).find(candidate => candidate.id === id) || null
    : null;
  return deepFreeze(structuredClone({ recordId: id, record }));
}

export function sameProjectLibraryRecordSnapshot(expected, actual) {
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  return canonicalJson(expected) === canonicalJson(actual);
}

function isValidProjectLibraryRecordSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  if (!Object.hasOwn(snapshot, 'recordId') || typeof snapshot.recordId !== 'string') return false;
  if (!Object.hasOwn(snapshot, 'record')) return false;
  if (snapshot.record === null) return true;
  return typeof snapshot.record === 'object'
    && !Array.isArray(snapshot.record)
    && snapshot.record.id === snapshot.recordId;
}

export function writeActiveProjectLibraryRecordId(id, options = {}) {
  const storage = storageFromOptions(options);
  if (!storage) return '';
  const value = String(id || '');
  if (value) storage.setItem(PROJECT_ACTIVE_RECORD_STORAGE_KEY, value);
  else storage.removeItem(PROJECT_ACTIVE_RECORD_STORAGE_KEY);
  storage.removeItem(PROJECT_ACTIVE_RECORD_OWNERSHIP_STORAGE_KEY);
  notifyProjectLibraryChanged({ action: 'active', id: value });
  return value;
}

function readProjectLibraryAssociationOwnership({ storage }) {
  try {
    const value = JSON.parse(storage.getItem(PROJECT_ACTIVE_RECORD_OWNERSHIP_STORAGE_KEY) || 'null');
    if (!value || typeof value !== 'object') return null;
    const recordId = String(value.recordId || '');
    const ownershipToken = String(value.ownershipToken || '');
    return recordId && ownershipToken ? { recordId, ownershipToken } : null;
  } catch {
    return null;
  }
}

function writeProjectLibraryAssociationOwnership(ownership, { storage }) {
  storage.setItem(PROJECT_ACTIVE_RECORD_OWNERSHIP_STORAGE_KEY, JSON.stringify(ownership));
}

export function saveProjectLibraryRecord(record, options = {}) {
  const storage = storageFromOptions(options);
  requireStorage(storage);
  const incoming = normalizeRecord(record);
  if (!incoming) {
    throw new Error('Invalid Lightweaver project library record');
  }

  const existingRecords = listProjectLibraryRecords({ storage });
  const existing = existingRecords.find(item => item.id === incoming.id);
  // A backup made during a card swap must never displace a saved original.
  if (!existing && existingRecords.length >= PROJECT_LIBRARY_LIMIT) {
    throw new ProjectLibraryFullError(PROJECT_LIBRARY_FULL.message);
  }
  const next = {
    ...incoming,
    createdAt: existing?.createdAt || incoming.createdAt,
    updatedAt: Number(options.now || incoming.updatedAt || Date.now()),
  };
  const records = [
    next,
    ...existingRecords.filter(item => item.id !== incoming.id),
  ];
  if (!writeEnvelope(sortedRecords(records), { storage })) {
    throw new Error('Project library storage is unavailable in this browser');
  }
  notifyProjectLibraryChanged({ action: 'save', id: next.id });
  return next;
}

export function deleteProjectLibraryRecord(id, options = {}) {
  const storage = storageFromOptions(options);
  const target = String(id || '');
  const records = listProjectLibraryRecords({ storage }).filter(record => record.id !== target);
  writeEnvelope(records, { storage });
  if (readActiveProjectLibraryRecordId({ storage }) === target) {
    writeActiveProjectLibraryRecordId('', { storage });
  }
  notifyProjectLibraryChanged({ action: 'delete', id: target });
  return records;
}

function duplicateLibraryRecord(source, { storage, id, now } = {}) {
  const name = `${source.name} copy`;
  const duplicate = createProjectLibraryRecord(
    { ...source.project, id: createProjectId(), name },
    { id: id || makeId(), now: now || Date.now() },
  );
  return saveProjectLibraryRecord(duplicate, { storage });
}

export function duplicateProjectLibraryRecord(id, options = {}) {
  const storage = storageFromOptions(options);
  const records = listProjectLibraryRecords({ storage });
  if (records.length >= PROJECT_LIBRARY_LIMIT) return null;
  const source = records.find(record => record.id === id);
  return source ? duplicateLibraryRecord(source, { ...options, storage }) : null;
}

export async function duplicateProjectLibraryRecordGuarded(expected, options = {}) {
  if (!isValidProjectLibraryRecordSnapshot(expected) || !expected.record) {
    return { ok: false, reason: 'browser-conflict' };
  }
  const storage = storageFromOptions(options);
  if (!storage) return { ok: false, reason: 'browser-library-failed' };
  const lockManager = options.lockManager ?? (typeof navigator !== 'undefined' ? navigator.locks : null);
  const copyConfirmedRecord = () => {
    const current = readProjectLibraryRecordSnapshot(expected.recordId, { storage });
    if (!sameProjectLibraryRecordSnapshot(expected, current)) return { ok: false, reason: 'browser-conflict' };
    if (listProjectLibraryRecords({ storage }).length >= PROJECT_LIBRARY_LIMIT) return { ok: false, reason: 'library-full' };
    const record = duplicateLibraryRecord(current.record, { ...options, storage });
    const persisted = readProjectLibraryRecordSnapshot(record.id, { storage });
    return sameProjectLibraryRecordSnapshot({ recordId: record.id, record }, persisted)
      ? { ok: true, record: persisted.record }
      : { ok: false, reason: 'browser-readback-failed' };
  };

  try {
    return typeof lockManager?.request === 'function'
      ? await lockManager.request(PROJECT_LIBRARY_SAVE_LOCK, { mode: 'exclusive' }, copyConfirmedRecord)
      : copyConfirmedRecord();
  } catch {
    return { ok: false, reason: 'browser-library-failed' };
  }
}

// Rename a stored browser-library record in place. Serialized under the same
// Web Lock as every interactive library write, with a post-write readback so a
// rename that did not land is reported instead of assumed — the module's
// guarded save pattern applied to the one record field a rename may change.
export async function renameProjectLibraryRecordGuarded(id, name, options = {}) {
  const recordId = String(id || '');
  const cleanName = String(name || '').trim();
  if (!recordId || !cleanName) return { ok: false, reason: 'invalid-name' };
  const storage = storageFromOptions(options);
  if (!storage) return { ok: false, reason: 'browser-library-failed' };
  const lockManager = options.lockManager
    ?? (typeof navigator !== 'undefined' ? navigator.locks : null);
  if (!lockManager || typeof lockManager.request !== 'function') {
    return { ok: false, reason: 'locking-unavailable' };
  }

  try {
    const result = await lockManager.request(
      PROJECT_LIBRARY_SAVE_LOCK,
      { mode: 'exclusive' },
      async () => {
        const source = listProjectLibraryRecords({ storage }).find(record => record.id === recordId);
        if (!source) return { ok: false, reason: 'record-missing' };
        let saved;
        try {
          saved = saveProjectLibraryRecord({
            ...source,
            name: cleanName,
            project: { ...source.project, name: cleanName },
          }, { storage, now: options.now });
        } catch {
          return { ok: false, reason: 'browser-library-failed' };
        }
        let readback;
        try {
          readback = listProjectLibraryRecords({ storage }).find(record => record.id === recordId);
        } catch {
          return { ok: false, reason: 'browser-readback-failed' };
        }
        if (readback?.name !== cleanName || readback?.project?.name !== cleanName) {
          return { ok: false, reason: 'browser-readback-failed' };
        }
        return { ok: true, record: saved };
      },
    );
    return result && typeof result === 'object'
      ? result
      : { ok: false, reason: 'locking-failed' };
  } catch {
    return { ok: false, reason: 'locking-failed' };
  }
}

// Legacy synchronous entry point retained for migrations and existing callers.
// Interactive UI saves should use saveCurrentProjectToLibraryGuarded so every
// participating tab shares one serialized read/validate/write boundary.
export function saveCurrentProjectToLibrary(project, options = {}) {
  if (isProjectLibrarySaveBlocked()) {
    throw new Error('Project library saving is blocked until a safe project destination is established');
  }
  const storage = storageFromOptions(options);
  requireStorage(storage);
  const activeId = options.id || readActiveProjectLibraryRecordId({ storage });
  const existing = activeId
    ? listProjectLibraryRecords({ storage }).find(record => record.id === activeId)
    : null;
  const existingMatchesProject = existing?.project?.id === project?.id;
  const record = createProjectLibraryRecord(project, {
    // An active-record pointer is only authority to update that same project.
    // A stale pointer after reload/tab races must create a new record instead
    // of overwriting a different project's last acknowledged save.
    id: existing && !existingMatchesProject
      ? makeId()
      : existing?.id || options.id || activeId || makeId(),
    now: options.now || Date.now(),
  });
  const saved = saveProjectLibraryRecord(record, { storage, now: options.now });
  writeActiveProjectLibraryRecordId(saved.id, { storage });
  return saved;
}

export async function associateProjectLibraryRecordGuarded(expectedAssociationSnapshot, options = {}) {
  let expectedAssociation;
  try {
    expectedAssociation = deepFreeze(structuredClone(expectedAssociationSnapshot));
  } catch {
    return { ok: false, reason: 'browser-conflict' };
  }

  const storage = storageFromOptions(options);
  if (!storage) return { ok: false, reason: 'browser-library-failed' };
  const lockManager = options.lockManager
    ?? (typeof navigator !== 'undefined' ? navigator.locks : null);
  if (!lockManager || typeof lockManager.request !== 'function') {
    return { ok: false, reason: 'locking-unavailable' };
  }

  try {
    const result = await lockManager.request(
      PROJECT_LIBRARY_SAVE_LOCK,
      { mode: 'exclusive' },
      async () => {
        if (!isValidProjectLibraryRecordSnapshot(expectedAssociation)
          || expectedAssociation.record === null) {
          return { ok: false, reason: 'browser-conflict' };
        }

        let beforeAssociation;
        try {
          beforeAssociation = readProjectLibraryRecordSnapshot(expectedAssociation.recordId, { storage });
        } catch {
          return { ok: false, reason: 'browser-library-failed' };
        }
        if (!sameProjectLibraryRecordSnapshot(expectedAssociation, beforeAssociation)) {
          return { ok: false, reason: 'browser-conflict' };
        }

        const associationOwnershipToken = makeAssociationOwnershipToken();
        try {
          writeActiveProjectLibraryRecordId(expectedAssociation.recordId, { storage });
          writeProjectLibraryAssociationOwnership({
            recordId: expectedAssociation.recordId,
            ownershipToken: associationOwnershipToken,
          }, { storage });
        } catch {
          return { ok: false, reason: 'browser-library-failed' };
        }

        let afterAssociation;
        try {
          afterAssociation = readProjectLibraryRecordSnapshot(expectedAssociation.recordId, { storage });
        } catch {
          return { ok: false, reason: 'browser-readback-failed' };
        }
        if (!sameProjectLibraryRecordSnapshot(expectedAssociation, afterAssociation)) {
          try {
            if (readActiveProjectLibraryRecordId({ storage }) === expectedAssociation.recordId) {
              writeActiveProjectLibraryRecordId('', { storage });
            }
          } catch {
            // The association remains unacknowledged; callers keep saving blocked.
          }
          return { ok: false, reason: 'browser-conflict' };
        }
        const ownership = readProjectLibraryAssociationOwnership({ storage });
        if (readActiveProjectLibraryRecordId({ storage }) !== expectedAssociation.recordId
          || ownership?.recordId !== expectedAssociation.recordId
          || ownership?.ownershipToken !== associationOwnershipToken) {
          return { ok: false, reason: 'browser-readback-failed' };
        }

        return { ok: true, associationSnapshot: afterAssociation, associationOwnershipToken };
      },
    );
    return result && typeof result === 'object'
      ? result
      : { ok: false, reason: 'locking-failed' };
  } catch {
    return { ok: false, reason: 'locking-failed' };
  }
}

export async function clearProjectLibraryAssociationGuarded(expectedOwnership, options = {}) {
  const recordId = String(expectedOwnership?.recordId || '');
  const ownershipToken = String(expectedOwnership?.ownershipToken || '');
  if (!recordId || !ownershipToken) return { ok: false, reason: 'ownership-invalid' };

  const storage = storageFromOptions(options);
  if (!storage) return { ok: false, reason: 'browser-library-failed' };
  const lockManager = options.lockManager
    ?? (typeof navigator !== 'undefined' ? navigator.locks : null);
  if (!lockManager || typeof lockManager.request !== 'function') {
    return { ok: false, reason: 'locking-unavailable' };
  }

  try {
    const result = await lockManager.request(
      PROJECT_LIBRARY_SAVE_LOCK,
      { mode: 'exclusive' },
      async () => {
        const currentOwnership = readProjectLibraryAssociationOwnership({ storage });
        if (readActiveProjectLibraryRecordId({ storage }) !== recordId
          || currentOwnership?.recordId !== recordId
          || currentOwnership?.ownershipToken !== ownershipToken) {
          return { ok: false, reason: 'ownership-changed' };
        }
        try {
          writeActiveProjectLibraryRecordId('', { storage });
        } catch {
          return { ok: false, reason: 'browser-library-failed' };
        }
        if (readActiveProjectLibraryRecordId({ storage }) !== ''
          || readProjectLibraryAssociationOwnership({ storage }) !== null) {
          return { ok: false, reason: 'browser-readback-failed' };
        }
        return { ok: true };
      },
    );
    return result && typeof result === 'object'
      ? result
      : { ok: false, reason: 'locking-failed' };
  } catch {
    return { ok: false, reason: 'locking-failed' };
  }
}

export async function saveCurrentProjectToLibraryGuarded(project, options = {}) {
  if (isProjectLibrarySaveBlocked()) {
    return { ok: false, reason: 'association-handoff-failed' };
  }

  let projectSnapshot;
  try {
    projectSnapshot = deepFreeze(structuredClone(project));
    if (!migrateProject(projectSnapshot)) return { ok: false, reason: 'snapshot-invalid' };
  } catch {
    return { ok: false, reason: 'snapshot-invalid' };
  }

  const storage = storageFromOptions(options);
  if (!storage) return { ok: false, reason: 'browser-library-failed' };
  const lockManager = options.lockManager
    ?? (typeof navigator !== 'undefined' ? navigator.locks : null);
  if (!lockManager || typeof lockManager.request !== 'function') {
    return { ok: false, reason: 'locking-unavailable' };
  }

  const hasExpectedAssociation = options.expectedAssociationSnapshot !== undefined;
  const adoptCurrentAssociation = options.adoptCurrentAssociation === true;
  let expectedAssociation = null;
  if (hasExpectedAssociation) {
    try {
      expectedAssociation = deepFreeze(structuredClone(options.expectedAssociationSnapshot));
    } catch {
      return { ok: false, reason: 'browser-conflict' };
    }
  } else if (adoptCurrentAssociation) {
    const recordId = String(options.id || readActiveProjectLibraryRecordId({ storage }) || '');
    try {
      expectedAssociation = readProjectLibraryRecordSnapshot(recordId, { storage });
    } catch {
      return { ok: false, reason: 'browser-library-failed' };
    }
  }

  const requestedRecordId = String(options.id || '');

  try {
    const result = await lockManager.request(
      PROJECT_LIBRARY_SAVE_LOCK,
      { mode: 'exclusive' },
      async () => {
        if (isProjectLibrarySaveBlocked()) {
          return { ok: false, reason: 'association-handoff-failed' };
        }

        if (hasExpectedAssociation
          && (!isValidProjectLibraryRecordSnapshot(expectedAssociation)
            || (options.id !== undefined && String(options.id) !== expectedAssociation.recordId))) {
          return { ok: false, reason: 'browser-conflict' };
        }

        let targetId = '';
        if (hasExpectedAssociation || adoptCurrentAssociation) {
          let currentAssociation;
          try {
            currentAssociation = readProjectLibraryRecordSnapshot(expectedAssociation.recordId, { storage });
          } catch {
            return { ok: false, reason: 'browser-library-failed' };
          }
          if (!sameProjectLibraryRecordSnapshot(expectedAssociation, currentAssociation)) {
            return { ok: false, reason: 'browser-conflict' };
          }

          const expectedSameProject = expectedAssociation.record?.project?.id === projectSnapshot.id;
          const expectedSlotIsEmpty = expectedAssociation.record === null;
          targetId = expectedSameProject || expectedSlotIsEmpty
            ? expectedAssociation.recordId
            : '';
        } else if (requestedRecordId) {
          let requestedAssociation;
          try {
            requestedAssociation = readProjectLibraryRecordSnapshot(requestedRecordId, { storage });
          } catch {
            return { ok: false, reason: 'browser-library-failed' };
          }
          if (requestedAssociation.record === null) targetId = requestedRecordId;
        }
        if (!targetId) targetId = makeId();

        let saved;
        try {
          const record = createProjectLibraryRecord(projectSnapshot, {
            id: targetId,
            now: options.now || Date.now(),
          });
          saved = saveProjectLibraryRecord(record, { storage, now: options.now });
          writeActiveProjectLibraryRecordId(saved.id, { storage });
        } catch (error) {
          return { ok: false, reason: error instanceof ProjectLibraryFullError ? 'library-full' : 'browser-library-failed' };
        }

        let readback;
        try {
          readback = readProjectLibraryRecordSnapshot(saved.id, { storage });
        } catch {
          return { ok: false, reason: 'browser-readback-failed' };
        }
        // localStorage persists JSON, so optional object properties whose value
        // is `undefined` are intentionally absent when the record is read back.
        // Compare against that persisted representation instead of reporting a
        // valid write as corrupt solely because the live object still has the
        // optional key.
        const expectedReadback = deepFreeze({
          recordId: saved.id,
          record: normalizeRecord(storageRoundTrip(saved)),
        });
        if (readActiveProjectLibraryRecordId({ storage }) !== saved.id
          || !sameProjectLibraryRecordSnapshot(expectedReadback, readback)) {
          return { ok: false, reason: 'browser-readback-failed' };
        }

        return {
          ok: true,
          record: saved,
          projectSnapshot,
          associationSnapshot: readback,
        };
      },
    );
    return result && typeof result === 'object'
      ? result
      : { ok: false, reason: 'locking-failed' };
  } catch {
    return { ok: false, reason: 'locking-failed' };
  }
}
