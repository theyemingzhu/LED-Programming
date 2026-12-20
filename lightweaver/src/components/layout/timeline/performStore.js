import { useSyncExternalStore } from 'react';
import { applyTake, tidyTake } from '../../../lib/performTake.js';

// Perform and record (docs/timeline.md). One module store, because the Comps
// bar, the Timeline header and the Timeline body all take part in one take.
// The Timeline registers itself as the host (the clock, the playlist, how to
// write it); a click anywhere else is handed to `recordEvent`.
//
// While a take runs the playlist it would make is held here as a draft, and
// useTimelineStore reads it instead of the saved one, so the canvas and the
// Timeline show the take as it is made. Stop writes it once (one undo step).

const LIVE_AHEAD_MS = 3000; // the Moment being played runs a little ahead of the playhead

let host = null;
let state = {
  phase: 'idle', // 'idle' | 'armed' | 'recording'
  draft: null, // the playlist the take makes so far
  counts: null,
  sentence: '', // the one sentence about the card's room
  span: null, // { startSec, endSec } of the take so far
  last: null, // { takeIds, span } while the take is marked
  undo: [], // raw playlists to go back to, newest last
};
let take = null; // { events, punchMs, base, raw }
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());
const set = patch => { state = { ...state, ...patch }; emit(); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const usePerform = () => useSyncExternalStore(subscribe, () => state, () => state);
export const performState = () => state;
export const isPerforming = () => state.phase !== 'idle';
export const isRecordingTake = () => state.phase === 'recording';
export const performDraft = () => state.draft;
export const subscribePerform = subscribe;

/** The Timeline says how to reach its clock and playlist. Returns a function that lets go. */
export function registerPerformHost(next) {
  host = next;
  return () => { if (host === next) { host = null; if (state.phase !== 'idle') cancelTake(); } };
}

function recompute() {
  if (!host || !take) return;
  const result = applyTake(take.base, { punchMs: take.punchMs, events: take.events, stopMs: host.now() + LIVE_AHEAD_MS }, { fade: host.fade() });
  set({ draft: result.playlist, counts: result.counts, sentence: result.sentence, span: result.span });
}
export const tickTake = () => { if (state.phase === 'recording') recompute(); };

function begin() {
  host.normalize();
  take = { events: [], punchMs: host.now(), base: host.base(), raw: host.raw() };
  set({ phase: 'recording', last: null });
  host.engage();
  recompute();
}

/** Press Record: arm (the first click starts the clock), or punch in at once when already playing. */
export function armTake() {
  if (!host || state.phase !== 'idle') return;
  set({ phase: 'armed', sentence: '' });
  if (host.playing()) begin();
}

/** A click on a comp chip or a cell. Returns true when the take took it (the click still previews). */
export function recordEvent(event) {
  if (!host || state.phase === 'idle') return false;
  if (state.phase === 'armed') { begin(); host.play(); }
  take.events.push({ ...event, t: host.now() });
  recompute();
  return true;
}

/** Stop: write the take as one step. Returns the result, or null when nothing was clicked. */
export function stopTake() {
  if (!host || state.phase === 'idle') return null;
  const done = take;
  take = null;
  if (!done || !done.events.length) { set({ phase: 'idle', draft: null, counts: null, sentence: '', span: null }); return null; }
  const result = applyTake(done.base, { punchMs: done.punchMs, events: done.events, stopMs: host.now() }, { fade: host.fade() });
  host.commit(result.playlist);
  set({
    phase: 'idle', draft: null, span: null, counts: result.counts, sentence: result.sentence,
    last: result.takeIds.length || result.span ? { takeIds: result.takeIds, span: result.span } : null,
    undo: [...state.undo, done.raw],
  });
  host.pause();
  return result;
}

export function cancelTake() { take = null; set({ phase: 'idle', draft: null, counts: null, sentence: '', span: null }); }

/** Snap the take's Moment starts to 5 s. One more undo step. */
export function tidyLastTake() {
  if (!host || !state.last?.takeIds?.length) return false;
  const raw = host.raw();
  const next = tidyTake(host.base(), state.last.takeIds);
  if (next === host.base()) return false;
  host.commit(next);
  set({ undo: [...state.undo, raw] });
  return true;
}

/** Go back one take step. */
export function undoTake() {
  if (!host || !state.undo.length) return false;
  const raw = state.undo[state.undo.length - 1];
  host.restore(raw);
  const undo = state.undo.slice(0, -1);
  set({ undo, last: undo.length ? state.last : null, sentence: '' });
  return true;
}

