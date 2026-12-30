// Where the two big parts of Layout beside the canvas sit. The Timeline (with the Comps bar over it) runs the whole
// width, under the side panels too, or under the canvas only (the default). The side panels stand on the right (the
// default) or on the left. Saved per browser; dragging a bar, the Window menu and workspaces set them.
import { useSyncExternalStore } from 'react';

function keptSwitch(key, changed) {
  const read = () => { try { return window.localStorage.getItem(key) === '1'; } catch { return false; } };
  const set = on => {
    try { on ? window.localStorage.setItem(key, '1') : window.localStorage.removeItem(key); } catch { /* Stays as it was. */ }
    window.dispatchEvent(new CustomEvent(changed));
  };
  const subscribe = listener => {
    window.addEventListener(changed, listener);
    window.addEventListener('storage', listener);
    return () => { window.removeEventListener(changed, listener); window.removeEventListener('storage', listener); };
  };
  return [read, set, () => useSyncExternalStore(subscribe, read, () => false)];
}

export const [readTimelineWide, setTimelineWide, useTimelineWide] = keptSwitch('lw_layout_timeline_wide_v1', 'lw:timeline-wide');
export const [readSideLeft, setSideLeft, useSideLeft] = keptSwitch('lw_layout_side_left_v1', 'lw:side-left');
