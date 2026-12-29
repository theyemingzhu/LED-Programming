// Remembered project files on this computer. Chrome and the installed app give
// Studio file handles; they are kept in IndexedDB so a file can be opened or
// saved to again without picking it a second time. A handle only works after
// the browser says yes, so every read or write asks for permission first.

export const PROJECT_FILES_CHANGED_EVENT = 'lw-project-files-changed';
const DB_NAME = 'lw-project-files';
const STORE_NAME = 'files';
const PICKER_TYPES = [{ description: 'Lightweaver project', accept: { 'application/json': ['.lw.json'] } }];
const OPEN_TYPES = [{ description: 'Lightweaver project', accept: { 'application/json': ['.lw.json', '.lwproj.json', '.json'] } }];

export function fileAccessSupported(win = globalThis) {
  return typeof win?.showSaveFilePicker === 'function'
    && typeof win?.showOpenFilePicker === 'function'
    && Boolean(win?.indexedDB || globalThis.indexedDB);
}

// A store is { list(), get(key), put(entry), delete(key) }, all async.
export function createMemoryProjectFileStore() {
  const rows = new Map();
  return {
    async list() { return [...rows.values()]; },
    async get(key) { return rows.get(key) || null; },
    async put(entry) { rows.set(entry.key, entry); },
    async delete(key) { rows.delete(key); },
  };
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function createIndexedDbStore(idb = globalThis.indexedDB) {
  let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = idb.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => { opening = null; reject(request.error); };
      });
    }
    return opening;
  };
  const run = async (mode, action) => {
    const db = await open();
    const tx = db.transaction(STORE_NAME, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const result = await requestToPromise(action(tx.objectStore(STORE_NAME)));
    if (mode === 'readwrite') await done;
    return result;
  };
  return {
    list: () => run('readonly', store => store.getAll()),
    get: key => run('readonly', store => store.get(key)).then(row => row || null),
    put: entry => run('readwrite', store => store.put(entry)),
    delete: key => run('readwrite', store => store.delete(key)),
  };
}

let defaultStore = null;
function resolveStore(store) {
  if (store) return store;
  if (!defaultStore) {
    if (!globalThis.indexedDB) return null;
    defaultStore = createIndexedDbStore();
  }
  return defaultStore;
}

function announce() {
  try { globalThis.dispatchEvent?.(new Event(PROJECT_FILES_CHANGED_EVENT)); } catch { /* no window */ }
}

function makeKey() {
  try { if (globalThis.crypto?.randomUUID) return `file-${globalThis.crypto.randomUUID()}`; } catch { /* fall through */ }
  return `file-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The public entry leaves the handle behind.
function publicEntry(row) {
  if (!row) return null;
  const { handle, ...entry } = row;
  return entry;
}

function newest(a, b) {
  return (b.updatedAt || 0) - (a.updatedAt || 0);
}

async function allRows(store) {
  try { return (await store.list()) || []; } catch { return []; }
}

export async function listProjectFiles({ store } = {}) {
  const target = resolveStore(store);
  if (!target) return [];
  return (await allRows(target)).sort(newest).map(publicEntry);
}

async function sameHandle(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (typeof a.isSameEntry === 'function') {
    try { return Boolean(await a.isSameEntry(b)); } catch { return false; }
  }
  return false;
}

export async function rememberProjectFile(handle, meta = {}, { store } = {}) {
  const target = resolveStore(store);
  if (!target || !handle) return null;
  const rows = await allRows(target);
  const fileName = String(handle.name || meta.fileName || 'project.lw.json');
  const projectId = String(meta.projectId || '');
  let existing = null;
  for (const row of rows) {
    if (await sameHandle(handle, row.handle)) { existing = row; break; }
  }
  if (!existing && typeof handle.isSameEntry !== 'function') {
    existing = rows.find(row => row.fileName === fileName && row.projectId === projectId) || null;
  }
  const now = Date.now();
  const savedAt = Number(meta.savedAt) || existing?.savedAt || 0;
  const openedAt = Number(meta.openedAt) || existing?.openedAt || 0;
  const row = {
    key: existing?.key || makeKey(),
    handle,
    fileName,
    projectId: projectId || existing?.projectId || '',
    projectName: String(meta.projectName || existing?.projectName || ''),
    summary: meta.summary ?? existing?.summary ?? null,
    savedAt,
    openedAt,
    updatedAt: Math.max(savedAt, openedAt) || now,
  };
  await target.put(row);
  announce();
  return publicEntry(row);
}

export async function forgetProjectFile(key, { store } = {}) {
  const target = resolveStore(store);
  if (!target) return;
  try { await target.delete(key); } catch { /* already gone */ }
  announce();
}

export async function fileEntryForProject(projectId, { store } = {}) {
  const id = String(projectId || '');
  if (!id) return null;
  const rows = (await allRows(resolveStore(store) || createMemoryProjectFileStore())).filter(row => row.projectId === id);
  return rows.sort(newest).map(publicEntry)[0] || null;
}

async function ensurePermission(handle, mode) {
  const options = { mode };
  try {
    if (typeof handle.queryPermission === 'function' && await handle.queryPermission(options) === 'granted') return true;
    if (typeof handle.requestPermission === 'function') return (await handle.requestPermission(options)) === 'granted';
    // A handle with no permission methods is always usable.
    return typeof handle.queryPermission !== 'function';
  } catch {
    return false;
  }
}

function notFound(error) {
  return error?.name === 'NotFoundError';
}

export async function readRememberedProjectFile(key, { store } = {}) {
  const target = resolveStore(store);
  const row = target ? await target.get(key).catch(() => null) : null;
  if (!row?.handle) return { ok: false, reason: 'missing' };
  if (!await ensurePermission(row.handle, 'read')) return { ok: false, reason: 'denied' };
  try {
    const file = await row.handle.getFile();
    return { ok: true, file, handle: row.handle };
  } catch (error) {
    return { ok: false, reason: notFound(error) ? 'missing' : 'error', error };
  }
}

export async function writeRememberedProjectFile(key, text, { store, projectId } = {}) {
  const target = resolveStore(store);
  const row = target ? await target.get(key).catch(() => null) : null;
  if (!row?.handle) return { ok: false, reason: 'missing' };
  if (projectId != null && row.projectId !== projectId) return { ok: false, reason: 'changed' };
  if (!await ensurePermission(row.handle, 'readwrite')) return { ok: false, reason: 'denied' };
  // The picker can stay open while another tab forgets or reuses this file.
  if (projectId != null) {
    const current = await target.get(key).catch(() => null);
    if (current?.projectId !== projectId || !await sameHandle(row.handle, current.handle)) {
      return { ok: false, reason: 'changed' };
    }
  }
  try {
    const writable = await row.handle.createWritable();
    await writable.write(text);
    await writable.close();
  } catch (error) {
    return { ok: false, reason: error?.name === 'NotFoundError' ? 'missing' : 'error', error };
  }
  const now = Date.now();
  const next = { ...row, savedAt: now, updatedAt: now };
  try { await target.put(next); } catch { /* the file was written; the list just stays old */ }
  announce();
  return { ok: true, entry: publicEntry(next) };
}

export async function pickAndWriteNewProjectFile({
  suggestedName = 'project.lw.json', text = '', meta = {}, win = globalThis, store,
} = {}) {
  if (typeof win?.showSaveFilePicker !== 'function') return { ok: false, reason: 'unsupported' };
  let handle;
  try {
    handle = await win.showSaveFilePicker({ suggestedName, types: PICKER_TYPES });
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'cancelled' : 'error', error };
  }
  try {
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
  } catch (error) {
    return { ok: false, reason: 'error', error };
  }
  const fileName = handle.name || meta.fileName || suggestedName;
  const entry = await rememberProjectFile(handle, { ...meta, fileName, savedAt: Date.now() }, { store }).catch(() => null);
  return { ok: true, entry, handle, fileName };
}

export async function pickProjectFileToOpen({ win = globalThis } = {}) {
  if (typeof win?.showOpenFilePicker !== 'function') return { ok: false, reason: 'unsupported' };
  try {
    const [handle] = await win.showOpenFilePicker({ types: OPEN_TYPES, multiple: false });
    if (!handle) return { ok: false, reason: 'cancelled' };
    return { ok: true, file: await handle.getFile(), handle };
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'cancelled' : 'error', error };
  }
}
