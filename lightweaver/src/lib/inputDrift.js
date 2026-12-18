// Drift: a generated input. Three slow levels made of waves whose periods share
// no common beat (prime numbers of seconds), so the sum never lines up the same
// way twice in any length of time a wall is watched. Low swells over minutes,
// middle over tens of seconds, high glints now and then. Nothing in it moves
// faster than one rise every 5 seconds, far under the 3 a second limit.
//
// driftLevels(t) is pure: the same second always gives the same levels, so the
// preview and a recording made twice agree.

const TAU = 2 * Math.PI;
const clamp01 = value => Math.max(0, Math.min(1, value));
const wave = (t, periodS, phase = 0) => Math.sin(TAU * t / periodS + phase);

export function driftLevels(t) {
  const time = Number(t) || 0;
  const low = 0.5 + 0.30 * wave(time, 113) + 0.14 * wave(time, 47, 1.3) + 0.06 * wave(time, 293, 2.1);
  const mid = 0.45 + 0.28 * wave(time, 29, 0.7) + 0.17 * wave(time, 61, 2.6) + 0.07 * wave(time, 17, 4.0);
  // High rests low and lifts in soft glints when two of its waves meet.
  const meet = (0.5 + 0.5 * wave(time, 11, 0.4)) * (0.5 + 0.5 * wave(time, 37, 1.9));
  const high = 0.08 + 0.8 * meet ** 3;
  return { bass: clamp01(low), mid: clamp01(mid), hi: clamp01(high) };
}

/**
 * The Drift input as an engine: start() begins sending levels about 30 times a
 * second on a timer (a timer, not an animation frame, so the wall keeps
 * drifting while the tab is in the background); stop() ends it.
 */
export function createDriftInput({
  onBands = () => {},
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimer = (fn, ms) => globalThis.setInterval(fn, ms),
  clearTimer = handle => globalThis.clearInterval(handle),
  // Where in the drift to begin, in seconds; by default a different place each time.
  offsetS = Math.random() * 10000,
} = {}) {
  let timer = null;
  let startedAt = 0;
  const send = () => {
    const levels = driftLevels(offsetS + (now() - startedAt) / 1000);
    onBands({ ...levels, energy: (levels.bass + levels.mid + levels.hi) / 3 });
  };
  return {
    async start() {
      if (timer !== null) return { ok: true };
      startedAt = now();
      send();
      timer = setTimer(send, 33);
      return { ok: true };
    },
    stop() {
      if (timer === null) return;
      clearTimer(timer);
      timer = null;
    },
    isActive: () => timer !== null,
  };
}
