import { useCallback, useLayoutEffect, useRef } from 'react';
import { quietMs } from '../../../lib/quietMotion.js';

// How tall the open Timeline is. Until the owner drags it, it is as tall as its rows, up to `fitMax`;
// once dragged it is exactly `height`.
const FIT_KEY = 'lw_timeline_height'; // the earlier setting: a limit, not a height
const SIZE_KEY = 'lw_timeline_size_v1';
export const DEFAULT_FIT_MAX = 280;
export const MIN_HEIGHT = 120;
// Dragged lower than this it shuts.
export const SHUT_BELOW = 80;
const MAX_SHARE = 0.7;

const read = key => { try { const n = Number(window.localStorage.getItem(key)); return n >= MIN_HEIGHT ? n : null; } catch { return null; } };
export const readTimelineSize = () => ({ fitMax: read(FIT_KEY) ?? DEFAULT_FIT_MAX, height: read(SIZE_KEY) });
export function writeTimelineSize({ height }) {
  try { height == null ? window.localStorage.removeItem(SIZE_KEY) : window.localStorage.setItem(SIZE_KEY, String(height)); } catch { /* Kept for this visit only. */ }
}

// The height a drag asks for, kept between the least and most it may be; 0 means shut.
export function heightForDrag(asked, windowHeight) {
  if (asked < SHUT_BELOW) return 0;
  return Math.max(MIN_HEIGHT, Math.min(Math.round(windowHeight * MAX_SHARE), Math.round(asked)));
}

// Opening and closing glide in height instead of jumping. Returns a function that skips the next glide,
// for a drag that has already put the edge where it belongs.
export function useGlideHeight(ref, open) {
  const seen = useRef(0);
  const last = useRef(open);
  const skip = useRef(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(() => { seen.current = node.getBoundingClientRect().height; });
    watch.observe(node);
    return () => watch.disconnect();
  }, [ref]);
  useLayoutEffect(() => {
    if (last.current === open) return;
    last.current = open;
    const skipped = skip.current;
    skip.current = false;
    const node = ref.current;
    const from = seen.current;
    node.getAnimations?.().filter(item => item.id === 'tl-glide').forEach(item => item.cancel());
    const to = node.getBoundingClientRect().height;
    const ms = skipped ? 0 : quietMs();
    if (!ms || !from || Math.abs(from - to) < 4 || !node.animate) return;
    node.dataset.gliding = 'true';
    const glide = node.animate([{ height: `${from}px` }, { height: `${to}px` }], { id: 'tl-glide', duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    const done = () => { delete node.dataset.gliding; };
    glide.finished.then(done, done);
  }, [ref, open]);
  return useCallback(() => { skip.current = true; }, []);
}
