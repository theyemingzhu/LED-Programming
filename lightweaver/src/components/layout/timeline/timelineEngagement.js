import { useSyncExternalStore } from 'react';

// The Timeline, when engaged, owns what the Layout canvas draws. The bar
// publishes the mixed frame here; LayoutScreen swaps it in for the plain
// preview frame (which also is what the Live button sends to the wall).
// One small store, because the bar and the canvas are siblings.

const idle = { engaged: false, frame: null, error: null, retry: null };
let current = idle;
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());

export function publishTimelineFrame(view) {
  const next = view.engaged ? view : idle;
  if (next.engaged === current.engaged && next.frame === current.frame &&
      next.error === current.error && next.retry === current.retry) return;
  current = next;
  emit();
}
export const readTimelineEngagement = () => current;
export function useTimelineEngagement() {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener); },
    readTimelineEngagement, readTimelineEngagement,
  );
}

// Choosing a comp by hand (a comp chip, an arrangement tab) is the newest
// thing asked for, so the Timeline lets go and the canvas shows that comp.
// Playing or scrubbing the Timeline takes the canvas back. A take being
// recorded keeps it.
export const TIMELINE_RELEASE_EVENT = 'lw:timeline-release';
export function releaseTimeline() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TIMELINE_RELEASE_EVENT));
}
