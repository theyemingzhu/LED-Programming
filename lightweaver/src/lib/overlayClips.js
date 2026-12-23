// Your videos: the GIFs and videos the owner has loaded, ready to use again.
//
// An overlay keeps its own copy of its clip inside the project (a small strip
// of frames, lib/overlayMedia.js), so a project always plays without this list.
// The list is what the Overlays panel offers: every clip loaded in this browser
// (kept in IndexedDB, for any project), plus every clip the open project uses.
// Losing the browser's copy never changes a project.

import { normalizeOverlayMedia } from './overlayMedia.js';

const DB_NAME = 'lw-overlay-clips';
const STORE_NAME = 'clips';
export const MAX_STORED_CLIPS = 60;

/** A clip's id: the same frames are the same clip, whatever the file is called. */
export function clipId(media) {
  let hash = 2166136261;
  const text = `${media.width}x${media.height}:${media.delays.join(',')}:${media.data}`;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `c${(hash >>> 0).toString(36)}${media.data.length.toString(36)}`;
}

/** Its name without the file ending, or "Clip". */
export const clipName = media => String(media?.name || '').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60) || 'Clip';

/** Every clip used by an overlay anywhere in the project's arrangement record. */
export function clipsInProject(groupings) {
  const found = new Map();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (value.mode === 'media' && value.media) {
      const media = normalizeOverlayMedia(value.media);
      if (media) { const id = clipId(media); if (!found.has(id)) found.set(id, { id, media }); }
      return;
    }
    for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item);
  };
  walk(groupings?.groupings);
  return [...found.values()];
}

/** The list to show: this browser's clips newest first, then the project's others. `used` marks the project's. */
export function clipLibrary(stored = [], inProject = []) {
  const used = new Set(inProject.map(clip => clip.id));
  const have = new Set(stored.map(clip => clip.id));
  return [
    ...[...stored].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).map(clip => ({ ...clip, used: used.has(clip.id) })),
    ...inProject.filter(clip => !have.has(clip.id)).map(clip => ({ ...clip, used: true })),
  ];
}

const settle = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function createIndexedDbRows(idb) {
  let opening = null;
  const open = () => {
    opening ||= new Promise((resolve, reject) => {
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { opening = null; reject(request.error); };
    });
    return opening;
  };
  const store = async mode => (await open()).transaction(STORE_NAME, mode).objectStore(STORE_NAME);
  return {
    list: async () => settle((await store('readonly')).getAll()),
    put: async row => settle((await store('readwrite')).put(row)),
    remove: async id => settle((await store('readwrite')).delete(id)),
  };
}

/**
 * The browser's clips as a small store for useSyncExternalStore. `rows` is
 * `{ list, put, remove }`; without one (no IndexedDB, or it refuses) the clips
 * are kept for this visit only.
 */
export function createClipStore({ rows = null, now = () => Date.now() } = {}) {
  let clips = [];
  let loaded = null;
  const listeners = new Set();
  const set = next => { clips = next; listeners.forEach(listener => listener()); };
  const load = () => {
    loaded ||= (async () => {
      let saved = [];
      try { saved = await rows?.list() || []; } catch { saved = []; }
      const clean = saved.map(row => ({ id: row?.id, addedAt: Number(row?.addedAt) || 0, media: normalizeOverlayMedia(row?.media) })).filter(row => row.id && row.media);
      if (clean.length) set([...clips, ...clean.filter(row => !clips.some(clip => clip.id === row.id))]);
    })();
    return loaded;
  };
  return {
    subscribe(listener) { listeners.add(listener); void load(); return () => listeners.delete(listener); },
    getClips: () => clips,
    load,
    async add(media) {
      const clip = { id: clipId(media), media, addedAt: now() };
      const kept = [clip, ...clips.filter(item => item.id !== clip.id)].sort((a, b) => b.addedAt - a.addedAt);
      set(kept.slice(0, MAX_STORED_CLIPS));
      try {
        await rows?.put(clip);
        for (const old of kept.slice(MAX_STORED_CLIPS)) await rows?.remove(old.id);
      } catch { /* No room or no database: it stays for this visit. */ }
      return clip;
    },
    async remove(id) {
      set(clips.filter(clip => clip.id !== id));
      try { await rows?.remove(id); } catch { /* already gone */ }
    },
  };
}

const browserRows = () => { try { return globalThis.indexedDB ? createIndexedDbRows(globalThis.indexedDB) : null; } catch { return null; } };
export const overlayClips = createClipStore({ rows: browserRows() });
