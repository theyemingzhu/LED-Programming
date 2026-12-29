// Sound that moves across the piece. A ready-made reaction is not one brightness
// for the whole piece: every light answers from where it sits.
//
//   Bass   starts in the middle and travels outward.
//   Voice  (the middle of the sound) climbs from the bottom to the top and turns
//          the colours as it goes.
//   Highs  throw white sparks at lights here and there.
//   Notes  each light one petal: an eighth of the piece, in the note's own colour.
//
// "Full" plays the piece by instrument: drums from the middle, melody on the
// petals, cymbals on the rim.
//
// Everything is worked out from the same three levels every input fills, so a
// music file, the room, a video and a headband all work, and a card needs nothing
// new sent to it. Like the older reactions it changes how much, never how fast: no
// pattern clock is read or written. No light goes above the brightest light the
// look itself is showing (`ceiling`), so a piece never draws more than its look can.
//
// Flashing: a new wave, and a rise of any level, begins at most every 340 ms
// (flashGuard.js), so no more than three a second whatever the music does. Sparks
// may come quicker because each lights only a few percent of the piece.
//
// The card repeats this arithmetic (firmware LightweaverSoundMotion.h;
// soundMotion.golden.json holds the shared numbers), so keep it to plain sums.

import { FLASH_GAP_MS, createFlashGuard } from './flashGuard.js';

// The style number a card reads as the twelfth byte of a reaction.
export const MOTION_STYLES = Object.freeze({ pulse: 1, kick: 2, swell: 3, bloom: 4, sparkle: 5, full: 6 });
const { pulse: PULSE, kick: KICK, swell: SWELL, bloom: BLOOM, sparkle: SPARKLE, full: FULL } = MOTION_STYLES;

export const WAVE_COUNT = 4;
export const WAVE_LIFE_MS = 1100;
export const WAVE_CROSS_MS = 620; // from the middle to the farthest light
export const SPARK_COUNT = 5;
export const SPARK_LIFE_MS = 420;
export const SPARK_GAP_MS = 110;
export const HISTORY_COUNT = 20;
export const HISTORY_STEP_MS = 40;
export const CLIMB_MS = 640; // from the bottom to the top
export const VOICE_HUE_STEPS = -110; // of 256 around the wheel: amber turns rose, then violet

export const NOTE_COUNT = 6;
export const NOTE_LIFE_MS = 1700;
export const NOTE_GAP_MS = 150; // between two notes on different petals
export const PETALS = 8;

const MAX_DT_MS = 250;
const fract = value => value - Math.floor(value);
const clamp01 = value => (value > 0 ? Math.min(1, value) : 0);
const smooth = value => { const x = clamp01(value); return x * x * (3 - 2 * x); };
const follow = (from, to, dt, rise, fall) => from + (to - from) * (1 - Math.exp(-dt / (to > from ? rise : fall)));

// Says when a level jumps: up by `rise` from its last low, and at most every `gapMs`.
function createJump(rise, gapMs) {
  let low = 0;
  let peak = 0;
  let armed = true;
  let last = Number.NEGATIVE_INFINITY;
  return (level, nowMs) => {
    if (!armed) {
      peak = Math.max(peak, level);
      if (level < peak - rise * 0.5) { armed = true; low = level; }
      return 0;
    }
    low = Math.min(low, level);
    if (level - low < rise || nowMs - last < gapMs) return 0;
    armed = false;
    peak = level;
    last = nowMs;
    return clamp01(0.55 + (level - low) * 0.5);
  };
}

export function createSoundMotion() {
  let last = null;
  let presence = 0;
  let voice = 0;
  let high = 0;
  let room = 0;
  let fill = 0;
  let sinceStep = 0;
  let seed = 0;
  let waves = [];
  let sparks = [];
  let notes = [];
  let petal = 0;
  let heard = null; // the last note, when the input names them
  let lastNote = Number.NEGATIVE_INFINITY;
  const petalAt = new Array(PETALS).fill(Number.NEGATIVE_INFINITY);
  const history = new Array(HISTORY_COUNT).fill(0); // newest first
  // Colour follows more slowly than light, so a syllable tints and does not flicker.
  const bassGuard = createFlashGuard();
  const voiceGuard = createFlashGuard();
  const bassJump = createJump(0.3, FLASH_GAP_MS);
  const voiceJump = createJump(0.2, NOTE_GAP_MS);
  const highJump = createJump(0.16, SPARK_GAP_MS);
  const tones = new Array(HISTORY_COUNT).fill(0);
  let bass = 0;
  let tone = 0; // the colour the voice has now, 0..1 around VOICE_HUE_STEPS
  return {
    // `levels` 0..1 as they arrive, before any smoothing. Returns plain data.
    tick(nowMs, levels = {}, alive = false) {
      const dt = last === null ? 0 : Math.max(0, Math.min(MAX_DT_MS, nowMs - last));
      last = nowMs;
      const raw = [levels.bass, levels.mid, levels.hi].map(value => clamp01(Number(value) || 0));
      bass = follow(bass, bassGuard.step(raw[0], nowMs), dt, 20, 170);
      voice = follow(voice, voiceGuard.step(raw[1], nowMs), dt, 90, 420);
      high = follow(high, raw[2], dt, 10, 120);
      room = follow(room, Math.max(raw[0] * 0.8, raw[1], raw[2] * 0.7), dt, 700, 2600);
      fill = follow(fill, Math.min(1, bass * 0.45 + voice * 0.5 + high * 0.3), dt, 260, 800);
      presence = clamp01(presence + (alive ? dt : -dt) / 1200);

      waves = waves.map(wave => ({ ...wave, age: wave.age + dt })).filter(wave => wave.age < WAVE_LIFE_MS);
      const hit = bassJump(raw[0], nowMs);
      if (hit) waves = [{ age: 0, strength: hit }, ...waves].slice(0, WAVE_COUNT);

      sparks = sparks.map(spark => ({ ...spark, age: spark.age + dt })).filter(spark => spark.age < SPARK_LIFE_MS);
      const glint = highJump(raw[2], nowMs);
      if (glint) { seed = (seed + 1) & 0xffff; sparks = [{ age: 0, strength: glint, seed }, ...sparks].slice(0, SPARK_COUNT); }

      // A note: the voice jumps up, or (when the input can tell) it moves to another
      // note. A named note always has the same petal; otherwise the next one along.
      notes = notes.map(note => ({ ...note, age: note.age + dt })).filter(note => note.age < NOTE_LIFE_MS);
      const named = Number.isInteger(levels.note) && levels.note >= 0 ? levels.note % 12 : null;
      const sung = voiceJump(raw[1], nowMs);
      const moved = named !== null && named !== heard && raw[1] > 0.3;
      if ((sung || moved) && nowMs - lastNote >= NOTE_GAP_MS) {
        const next = named === null ? (petal + 3) % PETALS : (named * 5) % PETALS;
        if (nowMs - petalAt[next] >= FLASH_GAP_MS) {
          petal = next;
          petalAt[next] = nowMs;
          lastNote = nowMs;
          heard = named;
          notes = [{ age: 0, strength: clamp01(0.45 + raw[1] * 0.55), petal, tint: named === null ? petal * 1.5 : named }, ...notes].slice(0, NOTE_COUNT);
        }
      }

      tone = follow(tone, notes.length ? 0.2 + 0.8 * notes[0].tint / 11 : 0.5, dt, 160, 160);
      sinceStep += dt;
      while (sinceStep >= HISTORY_STEP_MS) {
        sinceStep -= HISTORY_STEP_MS;
        history.pop();
        history.unshift(voice);
        tones.pop();
        tones.unshift(tone);
      }
      return { presence, bass, voice, high, room, fill, waves, sparks, notes, history: [...history], tones: [...tones], sinceStep };
    },
  };
}

// How strongly spark `seed` lights light number `index`: 0 or 1.
export function sparkPicks(index, seed, share) {
  let x = (Math.imul(index + 1, 0x9E3779B1) ^ Math.imul(seed + 7, 0x85EBCA6B)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x2C1B3C6D) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return (x & 0xffff) < share * 65536;
}

const waveAt = (motion, u) => {
  let light = 0;
  for (const wave of motion.waves) {
    const behind = wave.age / WAVE_CROSS_MS * 1.15 - u; // how far the front is past this light
    if (behind < -0.1 || behind > 0.75) continue;
    const shape = behind < 0 ? 1 + behind / 0.1 : 1 - behind / 0.75;
    const fade = 1 - 0.45 * wave.age / WAVE_LIFE_MS;
    light = Math.max(light, shape * shape * wave.strength * fade);
  }
  return light;
};

const climbAt = (motion, list, v) => {
  const at = Math.max(0, (v * CLIMB_MS + motion.sinceStep) / HISTORY_STEP_MS);
  const index = Math.min(HISTORY_COUNT - 2, Math.floor(at));
  const part = Math.min(1, at - index);
  return list[index] * (1 - part) + list[index + 1] * part;
};

const sparkAt = (motion, index, more = 1) => {
  let light = 0;
  for (const spark of motion.sparks) {
    if (!sparkPicks(index, spark.seed, (0.02 + 0.04 * spark.strength) * more)) continue;
    const left = 1 - spark.age / SPARK_LIFE_MS;
    light = Math.max(light, left * left * (0.5 + 0.5 * spark.strength));
  }
  return light;
};

// The note on this light's petal: { light 0..1, tint 0..11 }.
const noteAt = (motion, place) => {
  let light = 0;
  let tint = 0;
  for (const note of motion.notes) {
    let away = Math.abs(fract(place.a - note.petal / PETALS + 0.5) - 0.5) * PETALS; // 0 on its middle, 0.5 at its edge
    away = clamp01((0.62 - away) / 0.24);
    if (!away) continue;
    const left = 1 - note.age / NOTE_LIFE_MS;
    const start = Math.min(1, note.age / 40);
    const here = away * start * left * (0.4 + 0.6 * left) * note.strength * clamp01((place.u - 0.38) / 0.2);
    if (here > light) { light = here; tint = note.tint; }
  }
  return { light, tint };
};
const noteHue = tint => Math.round(14 - tint * 10); // amber through rose to violet

/**
 * What one light does. `place` is { u: 0 middle .. 1 farthest, v: 0 bottom .. 1 top,
 * a: 0..1 around, index }. Returns { light 0..1 (0.7 leaves the look as it is), hue (steps of 256),
 * rich 0..1 (more saturation), spark 0..1 (toward white) }.
 */
export function motionAt(style, motion, place) {
  // With little sound the piece rests at a calm glow. The more there is, the darker
  // it waits between sounds, so each one stands out.
  const awake = smooth(motion.room / 0.35);
  const rest = 0.5 + (0.13 - 0.5) * awake;
  const out = { light: rest, hue: 0, rich: 0, spark: 0 };
  if (style === PULSE) {
    const edge = motion.bass * 1.3 - place.u;
    out.light = rest + (1 - rest) * smooth(0.25 + edge / 0.4) * Math.min(1, motion.bass * 4);
    out.hue = Math.round(22 * clamp01(1 - Math.abs(edge) / 0.3) * Math.min(1, motion.bass * 2));
  } else if (style === KICK) {
    out.light = rest + (1 - rest) * waveAt(motion, place.u);
  } else if (style === SWELL) {
    out.light = rest + (1 - rest) * smooth(0.5 + (motion.fill * 1.2 - 0.12 - place.v) / 0.26) * awake;
  } else if (style === BLOOM) {
    const voice = climbAt(motion, motion.history, place.v);
    out.light = rest + 0.12 + (0.88 - rest) * voice;
    out.hue = Math.round(VOICE_HUE_STEPS * voice * climbAt(motion, motion.tones, place.v));
    out.rich = 0.5 * voice;
  } else if (style === SPARKLE) {
    out.light = 0.5 - 0.18 * awake;
    out.spark = sparkAt(motion, place.index);
  } else if (style === FULL) {
    // Drums keep the look's own colour and stay in the middle, clear of the
    // petals, so no light answers both. A note turns its petal. Cymbals are white
    // and mostly on the rim.
    const wave = Math.min(1, waveAt(motion, place.u) * 1.35) * clamp01((0.66 - place.u) / 0.2);
    const note = noteAt(motion, place);
    const floor = rest + 0.1 * awake;
    out.light = floor + (1 - floor) * Math.max(wave, note.light);
    out.hue = Math.round(noteHue(note.tint) * Math.min(1, note.light * 2.5));
    out.rich = 0.6 * note.light;
    out.spark = sparkAt(motion, place.index, place.u > 0.7 ? 1.6 : 0.4);
  }
  return out;
}

export const NEUTRAL_LIGHT = 0.7;

/** What one light does at less than full strength (0..1): the same movement, nearer to the look itself. */
export const softerMotion = (at, strength) => (strength >= 1 ? at : {
  light: NEUTRAL_LIGHT + (at.light - NEUTRAL_LIGHT) * strength, hue: Math.round(at.hue * strength), rich: at.rich * strength, spark: at.spark * strength,
});

// A light's value (0..255) after `light`: dimmed under 0.7, lifted toward the
// look's own brightest light above it.
export function motionValue(value, light, ceiling) {
  if (light <= NEUTRAL_LIGHT) return value * light / NEUTRAL_LIGHT;
  return value + Math.max(0, ceiling - value) * 0.8 * (light - NEUTRAL_LIGHT) / (1 - NEUTRAL_LIGHT);
}

/**
 * Where every light sits in the whole piece, from drawing positions (y grows
 * downward). `segments` is [{ pixels: [{ x, y }] }]; the answer has the same shape.
 * A piece that is one line runs along itself.
 */
export function motionPlaces(segments = []) {
  const all = segments.flatMap(segment => segment?.pixels || []);
  const placed = all.filter(pixel => Number.isFinite(pixel?.x) && Number.isFinite(pixel?.y));
  let index = 0;
  if (!placed.length) {
    const span = Math.max(1, all.length - 1);
    return segments.map(segment => (segment?.pixels || []).map(() => {
      const along = index / span;
      return { u: Math.abs(along * 2 - 1), v: along, a: along, index: index++ };
    }));
  }
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, y } of placed) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  let far = 1e-6;
  for (const { x, y } of placed) far = Math.max(far, Math.hypot(x - cx, y - cy));
  const flat = y1 - y0 < (x1 - x0) * 0.05;
  const v = flat ? ({ x }) => (x - x0) / Math.max(1e-6, x1 - x0) : ({ y }) => (y1 - y) / Math.max(1e-6, y1 - y0);
  return segments.map(segment => (segment?.pixels || []).map(pixel => {
    const at = index++;
    if (!Number.isFinite(pixel?.x) || !Number.isFinite(pixel?.y)) return { u: 0.5, v: 0.5, a: 0, index: at };
    return { u: Math.hypot(pixel.x - cx, pixel.y - cy) / far, v: v(pixel), a: flat ? v(pixel) : fract(Math.atan2(cy - pixel.y, pixel.x - cx) / (2 * Math.PI)), index: at };
  }));
}
