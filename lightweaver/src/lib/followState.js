import { useEffect, useSyncExternalStore } from 'react';

// What the piece is doing with the screen right now, told by whichever page has
// the lights: 'follows' | 'starting' | 'reconnecting' | 'preview-stopped' | 'window' (another Studio
// window has them) | '' (nothing on this page is lighting it). The top bar reads it.
let current = { who: '', state: '', detail: '' };
const listeners = new Set();
const set = next => {
  if (next.who === current.who && next.state === current.state && next.detail === current.detail && next.stalledTest === current.stalledTest) return;
  current = next;
  listeners.forEach(listener => listener());
};
export function publishFollow(who, state, detail = '', stalledTest) { set(stalledTest ? { who, state, detail, stalledTest } : { who, state, detail }); }
export function clearFollow(who) { if (current.who === who) set({ who: '', state: '', detail: '' }); }
export function getFollow() { return current; }
export function useFollow() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, getFollow, getFollow);
}

// From the words of a lights control (lib/lightsStateLine.js) to that state.
export function followOf(lights, problem = '') {
  if (problem) return 'reconnecting';
  return { live: 'follows', starting: 'starting', reconnecting: 'reconnecting', window: 'window' }[lights?.tone] || '';
}

export function usePublishFollow(who, active, state, detail = '', stalledTest) {
  useEffect(() => { if (active) publishFollow(who, state, detail, stalledTest); else clearFollow(who); }, [who, active, state, detail, stalledTest]);
  useEffect(() => () => clearFollow(who), [who]);
}

// How long to wait before the lights try to follow again after a fault. It
// never gives up, but a card that keeps refusing is asked less and less often.
const RETRY_MS = [3000, 6000, 12000, 30000];
export function followRetryDelay(failures) {
  return RETRY_MS[Math.min(Math.max(0, failures - 1), RETRY_MS.length - 1)];
}

// Layout says when the open wiring has to be tried on the lights before the card
// keeps it. Studio never stores such a change by itself.
let wiringNeedsTest = false;
export function wiringNeedsTestNow() { return wiringNeedsTest; }
export function usePublishWiringNeedsTest(needs) {
  useEffect(() => { wiringNeedsTest = Boolean(needs); listeners.forEach(listener => listener()); }, [needs]);
}
export function useWiringNeedsTest() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, wiringNeedsTestNow, () => false);
}
