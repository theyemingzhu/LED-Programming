import { useSyncExternalStore } from 'react';

// The Comps grid's open state and the one cell to point at. Open is
// remembered like the Timeline's; the mark is a way of looking, never saved.

const OPEN_KEY = 'lw_comps_grid_open';
const readOpen = () => { try { return window.localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; } };

let open = readOpen();
let mark = null; // { groupingId, columnId, rowId, n }
let markTimer = 0;
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const isCompsGridOpen = () => open;
export function setCompsGridOpen(next) {
  if (open === next) return;
  open = next;
  try { window.localStorage.setItem(OPEN_KEY, next ? '1' : '0'); } catch { /* Kept for this visit only. */ }
  emit();
}
export const useCompsGridOpen = () => useSyncExternalStore(subscribe, () => open, () => false);

/** Point at a cell for a few seconds (a take that just landed). */
export function markGridCell(cell) {
  mark = cell ? { ...cell, n: (mark?.n || 0) + 1 } : null;
  window.clearTimeout(markTimer);
  if (mark) markTimer = window.setTimeout(() => markGridCell(null), 5000);
  emit();
}
export const useGridMark = () => useSyncExternalStore(subscribe, () => mark, () => null);

// ---- the rows of the table under the cards (remembered like open)
const ROWS_KEY = 'lw_comps_grid_rows';
const readRows = () => { try { return window.localStorage.getItem(ROWS_KEY) !== '0'; } catch { return true; } };
let rows = readRows();
export function setCompsGridRows(next) {
  if (rows === next) return;
  rows = next;
  try { window.localStorage.setItem(ROWS_KEY, next ? '1' : '0'); } catch { /* Kept for this visit only. */ }
  emit();
}
export const useCompsGridRows = () => useSyncExternalStore(subscribe, () => rows, () => true);

// ---- Strip (the open comp on the canvas) or All (every comp as its own board). Never saved.
let view = 'strip';
export function setCompsView(next) {
  const value = next === 'all' ? 'all' : 'strip';
  if (view === value) return;
  view = value;
  audition = null;
  emit();
}
export const useCompsView = () => useSyncExternalStore(subscribe, () => view, () => 'strip');

// ---- the fade a click takes between comps, in ms (0 is a cut)
export const FADES = [{ ms: 0, label: 'Cut' }, { ms: 1000, label: '1 s' }, { ms: 2000, label: '2 s' }, { ms: 5000, label: '5 s' }];
const FADE_KEY = 'lw_comps_fade_ms';
const readFade = () => {
  try {
    const value = Number(window.localStorage.getItem(FADE_KEY));
    return window.localStorage.getItem(FADE_KEY) !== null && FADES.some(item => item.ms === value) ? value : 2000;
  } catch { return 2000; }
};
let fadeMs = readFade();
export function setCompsFade(next) {
  if (fadeMs === next || !FADES.some(item => item.ms === next)) return;
  fadeMs = next;
  try { window.localStorage.setItem(FADE_KEY, String(next)); } catch { /* Kept for this visit only. */ }
  emit();
}
export const getCompsFade = () => fadeMs;
export const useCompsFade = () => useSyncExternalStore(subscribe, () => fadeMs, () => 2000);

// ---- what the canvas shows instead of the real frame, for a moment (never saved)
let audition = null; // column id hovered in the strip
let crossfade = null; // { from, to, at, ms }
export function setAudition(columnId) {
  const next = columnId || null;
  if (audition === next) return;
  audition = next;
  emit();
}
export const useAudition = () => useSyncExternalStore(subscribe, () => audition, () => null);
export function startCrossfade(from, to, ms = fadeMs) {
  audition = null;
  crossfade = from && to && from !== to && ms > 0 ? { from, to, at: Date.now(), ms } : null;
  emit();
}
export const getCrossfade = () => crossfade;
export const useCrossfade = () => useSyncExternalStore(subscribe, () => crossfade, () => null);
export function clearCrossfade() { if (crossfade) { crossfade = null; emit(); } }
