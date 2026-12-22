// The player's Pace control: one slider from calmer to livelier, centre 1x.
// It drives the playing look's speed (the card's look tuning), which the card
// eases into, so the sends can follow a dragging finger.

export const PACE_MIN = 0.25;
export const PACE_MAX = 2;
export const PACE_STEPS = 100; // slider runs -PACE_STEPS to PACE_STEPS

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Each half is its own log scale, so the middle of the slider is exactly 1x.
export function paceFromSlider(position, min = PACE_MIN, max = PACE_MAX) {
  const at = clamp(position / PACE_STEPS, -1, 1);
  const speed = at < 0 ? PACE_MIN ** -at : PACE_MAX ** at;
  return clamp(Math.round(speed * 100) / 100, Math.max(min, PACE_MIN), Math.min(max, PACE_MAX));
}

export function sliderFromPace(speed) {
  const value = clamp(Number.isFinite(speed) ? speed : 1, PACE_MIN, PACE_MAX);
  const at = value < 1 ? -Math.log(value) / Math.log(PACE_MIN) : Math.log(value) / Math.log(PACE_MAX);
  return Math.round(at * PACE_STEPS);
}

// Sends the newest value at most once per `delay`, one request at a time. A
// value that arrives while one is in flight replaces any older waiting one, so
// the last position of the finger always reaches the card. `send` answers
// false to be asked again later.
export function createLatestSender(send, { delay = 150, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let waiting = null;
  let timer = null;
  let sending = false;
  const arm = () => {
    if (timer !== null || sending || waiting === null) return;
    timer = setTimer(run, delay);
  };
  const run = async () => {
    timer = null;
    const value = waiting;
    waiting = null;
    sending = true;
    try {
      if (await send(value) === false && waiting === null) waiting = value;
    } finally {
      sending = false;
      arm();
    }
  };
  return {
    push(value) { waiting = value; arm(); },
    busy: () => sending || waiting !== null,
    cancel() { waiting = null; if (timer !== null) clearTimer(timer); timer = null; },
  };
}
