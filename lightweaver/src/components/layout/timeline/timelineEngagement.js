import { useSyncExternalStore } from 'react';

// The Timeline, when engaged, owns what the Layout canvas draws. The bar
// publishes the mixed frame here; LayoutScreen swaps it in for the plain
// preview frame (which also is what the Live button sends to the wall).
// One small store, because the bar and the canvas are siblings.

const idle = { engaged: false, frame: null, error: null, retry: null, label: '' };
let current = idle;
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());

export function publishTimelineFrame(view) {
  const next = view.engaged ? view : idle;
  if (next.engaged === current.engaged && next.frame === current.frame &&
      next.error === current.error && next.retry === current.retry && next.label === current.label) return;
  current = next;
  emit();
}
export const readTimelineEngagement = () => current;
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

// The picture the Timeline shows, or null: read by the canvas, once per picture.
const readFrame = () => (current.engaged ? current.frame : null);
export const useTimelinePicture = () => useSyncExternalStore(subscribe, readFrame, readFrame);

// Everything but the picture, so the Layout screen is not drawn again for each one.
const readEngaged = () => current.engaged;
const readError = () => current.error;
const readRetry = () => current.retry;
const readLabel = () => current.label || '';
const readReady = () => Boolean(current.frame);
export function useTimelineEngagementState() {
  const engaged = useSyncExternalStore(subscribe, readEngaged, readEngaged);
  const error = useSyncExternalStore(subscribe, readError, readError);
  const retry = useSyncExternalStore(subscribe, readRetry, readRetry);
  const label = useSyncExternalStore(subscribe, readLabel, readLabel);
  const ready = useSyncExternalStore(subscribe, readReady, readReady);
  return { engaged, error, retry, label, ready };
}

// Choosing a comp by hand (a comp chip, an arrangement tab) is the newest
// thing asked for, so the Timeline lets go and the canvas shows that comp.
// Playing or scrubbing the Timeline takes the canvas back. A take being
// recorded keeps it.
export const TIMELINE_RELEASE_EVENT = 'lw:timeline-release';
export function releaseTimeline() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TIMELINE_RELEASE_EVENT));
}
