// Stage, "the piece follows the life of the room". The microphone gives a level
// many times a second; this says how lively the light should be. A slow noise
// floor means a room with a fan still reads as quiet. There is no clock here:
// dimming by time of day belongs to someone else.
//
// Nothing here can flash: the glow only slides, and a ripple comes at most once
// every two seconds. Pure: tick() takes a time and a level and returns numbers.

export const ROOM_SENTENCES = Object.freeze({
  quiet: 'The room is quiet. The piece rests.',
  talk: 'People are talking. The piece warms.',
  music: 'Music is playing. The piece joins in.',
});

const QUIET_GLOW = 0.55;
const RISE_PER_S = (1 - QUIET_GLOW) / 3;
const FALL_PER_S = (1 - QUIET_GLOW) / 8;
const ABOVE = 0.06; // this far over the floor is a sound
const BUCKET_MS = 15000;
const BUCKETS = 12; // the floor is the lowest level of the last three minutes
const FLOOR_MAX = 0.3; // so that long loud music is never taken for the room itself
const HISTORY_MS = 10000;
const QUIET_MS = 6000;
const HOLD_MS = 2000; // a new state must last this long before it is taken
const RIPPLE_STEP = 0.3;
const RIPPLE_GAP_MS = 2000;

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
const mean = values => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

export function createRoomFollower({ now = 0 } = {}) {
  let started, last, state, glow, short, recent, previous, rippledAt, history, buckets, pending, pendingSince;

  const reset = nowMs => {
    started = last = Number(nowMs) || 0;
    state = 'quiet';
    glow = QUIET_GLOW;
    short = recent = previous = null;
    rippledAt = -Infinity;
    history = [];
    buckets = [];
    pending = null;
    pendingSince = 0;
  };
  reset(now);

  const floorAt = time => {
    const slot = Math.floor((time - started) / BUCKET_MS);
    const bucket = buckets[buckets.length - 1];
    if (bucket?.slot === slot) bucket.low = Math.min(bucket.low, short);
    else buckets.push({ slot, low: short });
    buckets = buckets.filter(item => item.slot > slot - BUCKETS);
    return Math.min(FLOOR_MAX, ...buckets.map(item => item.low));
  };

  // What the last few seconds sound like.
  const heard = time => {
    const share = samples => samples.filter(sample => sample.above).length / (samples.length || 1);
    if (share(history.filter(sample => time - sample.t <= QUIET_MS)) < 0.1) return 'quiet';
    if (time - history[0].t >= HISTORY_MS * 0.95 && share(history) >= 0.9) {
      const seconds = new Map();
      for (const sample of history) {
        const second = Math.floor((time - sample.t) / 1000);
        if (!seconds.has(second)) seconds.set(second, []);
        seconds.get(second).push(sample.level);
      }
      const means = [...seconds.values()].map(mean);
      const average = mean(means);
      // Speech swings from second to second; music holds.
      if (Math.sqrt(mean(means.map(value => (value - average) ** 2))) < average * 0.35) return 'music';
    }
    // A single clap is not talk: it needs sound in more than one second.
    const sounding = history.filter(sample => sample.above);
    return sounding.length && sounding[sounding.length - 1].t - sounding[0].t >= 1000 ? 'talk' : state;
  };

  return {
    reset,
    tick(nowMs, level) {
      const time = Math.max(last, Number(nowMs) || 0);
      const dt = Math.min(0.25, (time - last) / 1000);
      last = time;
      const value = clamp01(Number(level));
      if (short === null) short = recent = previous = value;
      short += (value - short) * (1 - Math.exp(-dt / 0.3));
      const floor = floorAt(time);

      // A burst: well above the last couple of seconds, and sudden.
      const ripple = value - recent >= RIPPLE_STEP && value - floor >= RIPPLE_STEP
        && value - previous >= RIPPLE_STEP / 2 && time - rippledAt >= RIPPLE_GAP_MS;
      if (ripple) rippledAt = time;
      previous = value;
      recent += (value - recent) * (1 - Math.exp(-dt / 2));

      history.push({ t: time, level: value, above: value > floor + ABOVE });
      while (time - history[0].t > HISTORY_MS) history.shift();

      const next = heard(time);
      if (next === state) pending = null;
      else {
        if (next !== pending) { pending = next; pendingSince = time; }
        if (time - pendingSince >= HOLD_MS) { state = next; pending = null; }
      }

      const target = state === 'quiet' ? QUIET_GLOW : 1;
      glow = target > glow ? Math.min(target, glow + RISE_PER_S * dt) : Math.max(target, glow - FALL_PER_S * dt);
      return { state, glow, ripple };
    },
  };
}
