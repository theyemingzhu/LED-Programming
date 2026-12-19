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
