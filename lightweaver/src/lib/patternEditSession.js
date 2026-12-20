// Browser-only working copies. They never change the project or authorize a card command.
const PREFIX = 'lw_pattern_edit_v1:';
const HANDOFF_PREFIX = 'lw_card_handoff_pattern_scope_v1:';
const workingCopiesInThisPage = new Map();
function key(projectId, surface) { return `${PREFIX}${encodeURIComponent(String(projectId || 'untitled'))}:${surface}`; }
function handoffScopeKey(projectId) { return `${HANDOFF_PREFIX}${encodeURIComponent(String(projectId || 'untitled'))}`; }
function storageOrDefault(storage, projectId) {
  if (storage !== undefined) return storage;
  try {
    if (globalThis.sessionStorage?.getItem(handoffScopeKey(projectId)) === '1') return globalThis.sessionStorage;
  } catch { /* Normal browser recovery can still be available. */ }
  return globalThis.localStorage;
}

function verifyTabCopy(tab, draftKey, serialized) {
  if (tab.getItem(draftKey) === serialized) return true;
  if (serialized === null) tab.removeItem(draftKey);
  else tab.setItem(draftKey, serialized);
  return tab.getItem(draftKey) === serialized;
}

export function stagePatternEditHandoff(projectId) {
  try {
    const tab = globalThis.sessionStorage;
    const scope = handoffScopeKey(projectId);
    const prefix = key(projectId, '');
    const currentCopies = [...workingCopiesInThisPage].filter(([draftKey]) => draftKey.startsWith(prefix));
    if (tab.getItem(scope) === '1') {
      return currentCopies.every(([draftKey, saved]) => verifyTabCopy(tab, draftKey, saved));
    }
    const shared = globalThis.localStorage;
    const copies = new Map();
    for (let index = 0; index < shared.length; index += 1) {
      const draftKey = shared.key(index);
      if (draftKey?.startsWith(prefix)) copies.set(draftKey, shared.getItem(draftKey));
    }
    // A peer may have written to the shared key while this tab was editing.
    // This tab's observed copies, writes and deletions take precedence.
    for (const [draftKey, saved] of currentCopies) copies.set(draftKey, saved);
    // Clean up any incomplete copy from a previous attempt before staging it.
    for (let index = tab.length - 1; index >= 0; index -= 1) {
      const draftKey = tab.key(index);
      if (!draftKey?.startsWith(prefix)) continue;
      if (!verifyTabCopy(tab, draftKey, null)) return false;
    }
    for (const [draftKey, saved] of copies) {
      if (!verifyTabCopy(tab, draftKey, saved)) return false;
    }
    tab.setItem(scope, '1');
    return tab.getItem(scope) === '1';
  } catch { return false; }
}

export function readPatternEditSession(projectId, surface, storage) {
  try {
    const draftKey = key(projectId, surface);
    const raw = storageOrDefault(storage, projectId)?.getItem(draftKey);
    const value = JSON.parse(raw || 'null');
    if (value?.version !== 1 || value.projectId !== String(projectId || 'untitled')) return null;
    if (storage === undefined && !workingCopiesInThisPage.has(draftKey)) {
      workingCopiesInThisPage.set(draftKey, raw);
    }
    return value.value;
  } catch { return null; }
}
export function writePatternEditSession(projectId, surface, value, storage) {
  try {
    const serialized = JSON.stringify({ version: 1, projectId: String(projectId || 'untitled'), value });
    const draftKey = key(projectId, surface);
    if (storage === undefined) workingCopiesInThisPage.set(draftKey, serialized);
    const target = storageOrDefault(storage, projectId);
    if (!target?.setItem) throw new Error('Browser storage is unavailable.');
    target.setItem(draftKey, serialized);
    if (target.getItem(draftKey) !== serialized) throw new Error('Browser storage did not retain the working copy.');
    return { ok: true, error: '' };
  } catch (error) { return { ok: false, error: `Working copy could not be stored: ${error?.message || error}` }; }
}
export function clearPatternEditSession(projectId, surface, storage) {
  try {
    const draftKey = key(projectId, surface);
    if (storage === undefined) workingCopiesInThisPage.set(draftKey, null);
    storageOrDefault(storage, projectId)?.removeItem(draftKey);
    return { ok: true };
  }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}
export function writePatternLabEditHandoff(projectId, value, storage) {
  return writePatternEditSession(projectId, 'lab-handoff', value, storage);
}
export function consumePatternLabEditHandoff(projectId, storage) {
  const value = readPatternEditSession(projectId, 'lab-handoff', storage);
  if (value) clearPatternEditSession(projectId, 'lab-handoff', storage);
  return value;
}

// Each named stack owns a separate recoverable working copy. Empty identity is the new-stack draft.
function stackSurface(stackId) { return `stack:${encodeURIComponent(String(stackId || '__new__'))}`; }
export function readProjectStackDraft(projectId, stackId, storage) { return readPatternEditSession(projectId, stackSurface(stackId), storage); }
export function writeProjectStackDraft(projectId, stackId, value, storage) { return writePatternEditSession(projectId, stackSurface(stackId), value, storage); }
export function clearProjectStackDraft(projectId, stackId, storage) { return clearPatternEditSession(projectId, stackSurface(stackId), storage); }

// Call once when opening a project's Patterns surface, with its actual active
// stack. Claim the old single draft before copying so a cleanup failure or a
// later stack switch cannot assign the same unsaved work to another stack.
export function migrateLegacyPatternDraft(projectId, activeStackId, storage) {
  const stackId = String(activeStackId || '');
  const existing = readProjectStackDraft(projectId, stackId, storage);
  const legacy = readPatternEditSession(projectId, 'patterns', storage);
  if (!legacy) return { ok: true, migrated: false, value: existing, error: '' };
  const claim = readPatternEditSession(projectId, 'patterns-migration', storage);
  if (claim && claim.stackId !== stackId) return { ok: true, migrated: false, value: existing, error: '' };
  const claimed = writePatternEditSession(projectId, 'patterns-migration', { stackId }, storage);
  if (!claimed.ok) return { ...claimed, migrated: false, value: existing || legacy };
  if (!existing) {
    const written = writeProjectStackDraft(projectId, stackId, legacy, storage);
    if (!written.ok) return { ...written, migrated: false, value: legacy };
  }
  // The destination has been read/verified; retain the claim even when browser
  // storage refuses cleanup, rather than ever replaying stale legacy work.
  const cleanup = clearPatternEditSession(projectId, 'patterns', storage);
  return { ok: cleanup.ok, migrated: !existing, value: existing || legacy, error: cleanup.error || '' };
}
