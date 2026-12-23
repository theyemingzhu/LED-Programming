// Whether the Timeline (and the Comps bar over it) runs the whole width of Layout, under the side panels too,
// or sits under the canvas only (the default). Saved per browser; the Window menu and workspaces set it.
import { useSyncExternalStore } from 'react';

export const TIMELINE_WIDE_KEY = 'lw_layout_timeline_wide_v1';
const CHANGED = 'lw:timeline-wide';

export function readTimelineWide() {
  try { return window.localStorage.getItem(TIMELINE_WIDE_KEY) === '1'; } catch { return false; }
}
export function setTimelineWide(wide) {
  try { wide ? window.localStorage.setItem(TIMELINE_WIDE_KEY, '1') : window.localStorage.removeItem(TIMELINE_WIDE_KEY); } catch { /* Stays as it was. */ }
  window.dispatchEvent(new CustomEvent(CHANGED));
}
function subscribe(listener) {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => { window.removeEventListener(CHANGED, listener); window.removeEventListener('storage', listener); };
}
export const useTimelineWide = () => useSyncExternalStore(subscribe, readTimelineWide, () => false);
