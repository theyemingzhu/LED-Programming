import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  LIVE_TAKE_ID, TAKE_COLOURS, TAKE_HOLD_MS, addPoint, endStroke, finishTake, hold, ledBounds, setLiveTake, startTake, tap,
} from '../../../lib/paintTake.js';

// Paint live: the Layout canvas as a place to draw light with a finger or a
// mouse. In-session only, like the look designer's store: the state here is
// never saved. What is saved is the TAKE that Stop makes (lib/paintTake.js).
//
// One working take is always being built. Before Rec it is a scratch: touching
// previews, and the scratch starts over after a few quiet seconds. Rec starts a
// fresh one whose clock begins then; Stop turns it into the real take.
//
//   state { active, recording, brush, colourId, fold, startedAt, say }
const OFF = Object.freeze({ active: false, recording: false, brush: 'trail', colourId: 'white', fold: 4, startedAt: 0, say: '' });
let state = OFF;
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const getPaintLive = () => state;
export const usePaintLive = () => useSyncExternalStore(subscribe, getPaintLive, () => OFF);
function set(patch) { state = { ...state, ...patch }; emit(); }

const SCRATCH_QUIET_MS = 4000;
const clockNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// The engine: the working take and the gesture under the finger.
let engine = null; // { rec, bounds, hold: open hold event | null, lastActive }

const colourRgb = () => (TAKE_COLOURS.find(item => item.id === state.colourId) || TAKE_COLOURS[0]).rgb;

function fresh(now, bounds) {
  return {
    rec: startTake({ id: 'take', name: 'Take', brush: state.brush, colour: colourRgb(), fold: state.fold, centre: bounds.centre, diag: bounds.diag }, now),
    bounds, hold: null, lastActive: now,
  };
}

export function enterPaintLive(fold = null) {
  engine = null;
  setLiveTake(null);
  state = { ...OFF, active: true, fold: fold || OFF.fold };
  emit();
}

export function exitPaintLive() {
  engine = null;
  setLiveTake(null);
  state = OFF;
  emit();
}

export function setPaintBrush(brush) { if (!state.recording) set({ brush }); }
export function setPaintColour(colourId) { if (!state.recording) set({ colourId }); }
export function setPaintFold(fold) { if (!state.recording) set({ fold }); }
export const sayPaint = say => set({ say });

/** Rec: a fresh take whose clock starts now. */
export function startPaintRecording(strips, now = clockNow()) {
  if (!state.active || state.recording) return;
  engine = fresh(now, ledBounds(strips));
  set({ recording: true, startedAt: now, say: '' });
}

/** Stop: the finished take (not yet stored), or null when nothing was drawn. */
export function stopPaintRecording(now = clockNow()) {
  if (!state.recording || !engine) return null;
  const { rec } = engine;
  if (engine.hold) { engine.hold.t1 = Math.max(engine.hold.t0 + 1, Math.round(now - rec.t0)); engine.hold = null; }
  const take = finishTake(rec, now);
  engine = null;
  setLiveTake(null);
  set({ recording: false, startedAt: 0, say: take ? '' : 'Nothing drawn yet. Draw, tap or hold, then Stop.' });
  return take;
}

// ---- gestures (called by PaintLiveTouch with artwork points and clock ms)

function working(now, strips) {
  if (!engine) engine = fresh(now, ledBounds(strips));
  const { rec } = engine;
  // A scratch that has been quiet a while starts over, so its clock stays small.
  if (!state.recording && !rec.open && !engine.hold && now - engine.lastActive > SCRATCH_QUIET_MS) engine = fresh(now, engine.bounds);
  // The scratch follows the dock; a recording keeps what it began with.
  if (!state.recording) {
    engine.rec.take.brush = state.brush;
    engine.rec.take.colour = [...colourRgb()];
    engine.rec.take.fold = state.fold;
  }
  engine.lastActive = now;
  return engine;
}

export function paintStroke(point, now, strips) { addPoint(working(now, strips).rec, point.x, point.y, now); }
export function paintEndStroke(now) { if (engine) { endStroke(engine.rec); engine.lastActive = now; } }
export function paintTap(point, now, strips) { tap(working(now, strips).rec, point.x, point.y, now); }
export function paintHoldStart(point, now, strips) {
  const e = working(now, strips);
  hold(e.rec, point.x, point.y, now, now + 1);
  e.hold = e.rec.take.events[e.rec.take.events.length - 1];
}
export function paintHoldEnd(now) {
  if (!engine?.hold) return;
  engine.hold.t1 = Math.max(engine.hold.t0 + 1, Math.round(now - engine.rec.t0));
  engine.rec.take.durationMs = Math.max(engine.rec.take.durationMs, engine.hold.t1);
  engine.hold = null;
  engine.lastActive = now;
}

/**
 * The take to draw at clock `now` and the seconds into it, or null when
 * nothing has been touched. An open hold keeps lengthening as it is held.
 */
export function paintLiveAt(now) {
  if (!engine || !engine.rec.take.events.length) { setLiveTake(null); return null; }
  const { rec } = engine;
  if (engine.hold) engine.hold.t1 = Math.max(engine.hold.t0 + 1, Math.round(now - rec.t0));
  setLiveTake({ ...rec.take, id: LIVE_TAKE_ID });
  return { seconds: Math.max(0, now - rec.t0) / 1000 };
}

export const paintElapsedMs = (now = clockNow()) => (state.recording && engine ? Math.max(0, now - engine.rec.t0) : 0);
export { TAKE_HOLD_MS };

/** The clock Paint live draws by: performance.now() about 30 times a second while the mode is on. */
export function usePaintLiveClock(active) {
  const [now, setNow] = useState(() => clockNow());
  useEffect(() => {
    if (!active) return undefined;
    let frame = 0;
    let last = 0;
    const tick = at => {
      if (at - last >= 33) { last = at; setNow(clockNow()); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return now;
}
