// Beat detection: finds the kick in any sound (the room microphone, a music
// file, a shared browser tab) from the bass level the analyser already makes,
// and turns each hit into a short flash that falls away.
//
// How it hears a hit. The bass level is compared with its own recent average
// and spread (a few seconds of memory, so a quiet room and a loud club both
// work). A hit is a bass level that jumps clearly above that average, rising
// fast. A steady hum never counts, however loud.
//
// How it lands on the beat. After a few hits it learns the tempo from the gaps
// between them (40 to 180 beats a minute; a gap of two beats is folded back to
// one). Once the gaps agree, it fires on the beat it expects, a little BEFORE
// the sound arrives, so the light lands with the beat instead of after it. A
// real hit close to an expected one only corrects the timing. When the music
// stops, it stops guessing after two missed beats.
//
// The safety rule every input keeps (lib/lightInputs.js): never more than three
// flashes a second. Above 180 beats a minute it simply skips every other hit.
//
// Pure: step() takes a level and a time and returns numbers; nothing here
// touches the browser. The detector never makes a pattern run faster; it only
// says how strongly the light should jump right now.

import { MAX_FLASHES_PER_SECOND } from './lightInputs.js';

export const BEAT_MIN_GAP_S = 1 / MAX_FLASHES_PER_SECOND;
export const BEAT_MIN_BPM = 40;
export const BEAT_MAX_BPM = 180;
// A flash holds full for a moment (the reactions' followers take about 60 ms
// to rise, so a bare spike would only reach half way), then falls away.
export const BEAT_HOLD_S = 0.08;
// How long a flash takes to fall away (time constant, seconds).
export const BEAT_DECAY_S = 0.18;
// How far ahead of the expected beat the flash fires, to cover the time the
// light takes to reach the wall.
export const BEAT_LEAD_S = 0.05;

const MIN_PERIOD = 60 / BEAT_MAX_BPM;
const MAX_PERIOD = 60 / BEAT_MIN_BPM;
const MEMORY_S = 2.5;
const MAX_INTERVALS = 8;
const AGREE = 0.15; // gaps within 15% of the median agree (a busy computer reads sound unevenly)
const ABSORB_S = 0.14; // a real hit this close to an expected one is the same beat

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// A gap folded into one beat's length: two beats is halved, half a beat doubled.
function foldGap(gap, period) {
  if (!(period > 0)) return gap;
  let folded = gap;
  while (folded > period * 1.5 && folded / 2 >= MIN_PERIOD) folded /= 2;
  while (folded < period * 0.67 && folded * 2 <= MAX_PERIOD) folded *= 2;
  return folded;
}

export function createBeatDetector({
  minGapS = BEAT_MIN_GAP_S,
  decayS = BEAT_DECAY_S,
  leadS = BEAT_LEAD_S,
} = {}) {
  let mean = 0;
  let spread = 0;
  let previous = 0;
  let warm = 0; // seconds of sound heard, so the average settles before hits count
  let lastFire = Number.NEGATIVE_INFINITY; // when a flash last fired (real or expected)
  let lastReal = Number.NEGATIVE_INFINITY; // when a real hit was last heard
  let lastOnset = Number.NEGATIVE_INFINITY;
  let intervals = [];
  let period = 0;
  let locked = false;
  let nextBeat = Number.POSITIVE_INFINITY;
  let strength = 0;
  let firedPredicted = false;
  let hits = 0;

  const fire = (t, power, predicted) => {
    lastFire = t;
    strength = Math.max(0.8, clamp01(power));
    firedPredicted = predicted;
    hits += 1;
  };

  const learn = t => {
    if (Number.isFinite(lastOnset)) {
      const gap = t - lastOnset;
      if (gap >= MIN_PERIOD * 0.9 && gap <= MAX_PERIOD * 2.1) {
        intervals.push(foldGap(gap, period || median(intervals)));
        if (intervals.length > MAX_INTERVALS) intervals = intervals.slice(-MAX_INTERVALS);
      } else if (gap > MAX_PERIOD * 2.1) intervals = [];
    }
    lastOnset = t;
    const guess = median(intervals);
    const agreeing = intervals.filter(value => Math.abs(value - guess) <= guess * AGREE).length;
    locked = intervals.length >= 3 && agreeing >= Math.max(3, Math.ceil(intervals.length * 0.6));
    period = guess >= MIN_PERIOD && guess <= MAX_PERIOD ? guess : 0;
    if (!period) locked = false;
  };

  return {
    /**
     * `bass` 0..1 at `t` seconds, `dt` seconds since the last call. Returns
     * { kick, hit, bpm, locked }: `kick` the flash level 0..1 now, `hit` true
     * on the step a flash fires, `bpm` the tempo it follows (0 when unsure).
     */
    step(bass, t, dt) {
      const level = clamp01(bass);
      const step = Math.max(0, Math.min(0.5, Number(dt) || 0));
      const time = Number(t) || 0;
      const rise = level - previous;
      previous = level;
      const threshold = mean + Math.max(0.1, 1.6 * spread);
      let hit = false;

      // A real hit: clearly above the recent average, and rising fast.
      const isOnset = warm >= 0.6 && level > threshold && rise > 0.05 && level > 0.12;
      if (isOnset && time - lastOnset >= MIN_PERIOD * 0.9) {
        lastReal = time;
        const nearExpected = locked && firedPredicted && time - lastFire <= ABSORB_S;
        if (nearExpected) {
          // The flash already fired for this beat: only correct the timing.
          learn(time);
          nextBeat = time + period;
        } else {
          learn(time);
          if (time - lastFire >= minGapS) { fire(time, (level - mean) * 2.2, false); hit = true; }
          nextBeat = period ? time + period : Number.POSITIVE_INFINITY;
        }
      } else if (locked && period && time >= nextBeat - leadS) {
        // The beat it expects: fire ahead of the sound, unless the music has stopped.
        if (time - lastReal <= period * 2.2) {
          if (time - lastFire >= minGapS) { fire(time, strength, true); hit = true; }
          nextBeat += period;
        } else {
          // Stop guessing; the tempo it learned stays, so the next hits relock at once.
          locked = false;
          nextBeat = Number.POSITIVE_INFINITY;
        }
      }

      // The average and spread follow the bass, but a hit barely moves them.
      const k = 1 - Math.exp(-step / MEMORY_S);
      const toward = isOnset ? mean + (level - mean) * 0.25 : level;
      mean += (toward - mean) * k;
      spread += (Math.abs(level - mean) - spread) * k;
      if (level > 0.02) warm += step;

      const since = time - lastFire;
      const fall = Math.max(0, since - BEAT_HOLD_S);
      const kick = since >= 0 && Number.isFinite(since) ? clamp01(strength * Math.exp(-fall / decayS)) : 0;
      return { kick: kick < 0.01 ? 0 : kick, hit, bpm: locked && period ? Math.round(60 / period) : 0, locked };
    },
    reset() {
      mean = 0; spread = 0; previous = 0; warm = 0;
      lastFire = Number.NEGATIVE_INFINITY; lastReal = Number.NEGATIVE_INFINITY; lastOnset = Number.NEGATIVE_INFINITY;
      intervals = []; period = 0; locked = false; nextBeat = Number.POSITIVE_INFINITY; strength = 0; firedPredicted = false; hits = 0;
    },
    get hits() { return hits; },
  };
}

/**
 * The bass the reactions read with the kick folded in: the louder of the two.
 * Every card that plays sound reactions follows the bass, so the kick reaches
 * today's cards with no card update.
 */
export const bassWithKick = (bass, kick) => Math.max(clamp01(bass), clamp01(kick));
