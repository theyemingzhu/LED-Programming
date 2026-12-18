// Pattern pace: what a speed means on the wall, in seconds.
//
// A look's speed is a multiplier ("1.00x") on the pattern's own clock, which
// says nothing about what a person sees. Every card pattern has a natural
// cycle at 1x (one wave, one colour turn, one flicker), read from the card's
// renderer (firmware/lightweaver-controller/src/LightweaverPatterns.cpp: a
// `timePhase16(t, d)` sine wraps every d * 0.256 s, a `t / d` step moves every
// d ms). Dividing that cycle by the speed gives the time a person waits for the
// pattern to come round again, and that is what Studio shows.
//
// "Gallery pace" is the speed at which the pattern reads as calm on a wall:
// waves about every 24 s, flames that still flicker but do not jitter, a
// travelling light that takes about 10 s to cross 100 lights. It only ever
// slows a pattern down (never above 1x), and never below the card's slowest
// speed.
//
// Pure: no DOM, no clock. Built patterns (Explore, Builder) are read from
// their recipe; anything else Studio does not know returns null and the UI
// keeps the plain multiplier.

import { isBuiltPatternId, normalizeBuiltPattern } from './builtPattern.js';
import { builtRecipeFor } from './builtPatternRegistry.js';
import { LOOK_SPEED_MIN } from './controlScale.js';
import { CARD_PATTERN_BY_ID, connectedCardPatternBank } from './cardPatternBank.js';
import { BANK2_PATTERN_BY_ID, PATTERN_BANK_VERSION } from './cardPatternBank2.js';

const PHASE = 0.256; // seconds per timePhase16 divisor unit at 1x

// kind:
//   wave    something rolls round and comes back (target 24 s)
//   colour  the colours turn slowly through the palette (target 60 s)
//   breath  the whole piece rises and falls (target 12 s)
//   flicker flame and candle noise (target 4 s)
//   sparkle single lights wink on and off (target 1 s)
//   beat    a pulse or a ring that repeats (target 8 s)
//   travel  a head runs along the lights; `stepMs` is per light
const BASE = Object.freeze({
  aurora: { kind: 'wave', cycle: 18 * PHASE, noun: 'wave' },
  plasma: { kind: 'wave', cycle: 12 * PHASE, noun: 'swirl' },
  ocean: { kind: 'wave', cycle: 18 * PHASE, noun: 'swell' },
  wave: { kind: 'wave', cycle: 14 * PHASE, noun: 'wave' },
  calm: { kind: 'wave', cycle: 32 * PHASE, noun: 'wave' },
  drift: { kind: 'wave', cycle: 30 * PHASE, noun: 'wave' },
  lava: { kind: 'wave', cycle: 18 * PHASE, noun: 'blob' },
  bloom: { kind: 'beat', cycle: 16 * PHASE, noun: 'bloom' },
  ripple: { kind: 'beat', cycle: 8 * PHASE, noun: 'ring' },
  'pulse-ring': { kind: 'beat', cycle: 7 * PHASE, noun: 'pulse' },
  warp: { kind: 'beat', cycle: 5 * PHASE, noun: 'streak' },
  heartbeat: { kind: 'beat', cycle: 5 * 256 / 1000, noun: 'beat' },
  blocks: { kind: 'beat', cycle: 6 * 0.36, noun: 'step round' },
  rainbow: { kind: 'colour', cycle: 22 * PHASE, noun: 'colour turn' },
  neon: { kind: 'colour', cycle: 80 * PHASE, noun: 'colour turn' },
  stained: { kind: 'colour', cycle: 90 * PHASE, noun: 'colour turn' },
  sunset: { kind: 'colour', cycle: 60 * 256 / 1000, noun: 'colour turn' },
  'warm-fade': { kind: 'colour', cycle: 480, noun: 'colour turn' },
  breathe: { kind: 'breath', cycle: 9, noun: 'breath' },
  fire: { kind: 'flicker', cycle: 256 * 5 / 1000, noun: 'flicker' },
  ember: { kind: 'flicker', cycle: 256 * 7 / 1000, noun: 'flicker' },
  candle: { kind: 'flicker', cycle: 256 * 4 / 1000, noun: 'flicker' },
  twinkle: { kind: 'sparkle', cycle: 6 * PHASE, noun: 'twinkle' },
  sparkle: { kind: 'sparkle', cycle: 0.07, noun: 'sparkle' },
  confetti: { kind: 'sparkle', cycle: 0.085, noun: 'sparkle' },
  lightning: { kind: 'sparkle', cycle: 0.11, noun: 'flash' },
  meteor: { kind: 'travel', stepMs: 18, noun: 'meteor' },
  chase: { kind: 'travel', stepMs: 16, noun: 'light' },
  scanner: { kind: 'travel', stepMs: 28, noun: 'light' },
  matrix: { kind: 'travel', stepMs: 9, noun: 'stream' },
});

// How long one cycle should take on a wall, by kind.
export const GALLERY_TARGET_SECONDS = Object.freeze({
  wave: 24, colour: 60, breath: 12, flicker: 4, sparkle: 1, beat: 8, travel: 10,
});
const TRAVEL_LIGHTS = 100; // a travelling light is timed across this many lights

export const PACE_FEELS = Object.freeze(['restless', 'lively', 'calm', 'very slow']);

const finite = value => Number.isFinite(value) && value > 0;
const round2 = value => Math.round(value * 100) / 100;

/** A built recipe's pace: its fastest moving layer. Null when nothing moves. */
export function builtPace(recipe) {
  const clean = normalizeBuiltPattern(recipe);
  if (!clean) return null;
  let best = null;
  for (const layer of clean.layers) {
    const { node, speed } = layer.source;
    const rate = Math.abs(speed);
    let entry = null;
    if (node === 'palette' || node === 'wave') {
      if (rate > 0) entry = { kind: 'wave', cycle: 1 / rate, noun: 'wave' };
    } else if (node === 'fastled-noise') {
      entry = { kind: 'wave', cycle: 1 / (0.05 + rate * 1.5), noun: 'drift' };
    } else if (node === 'hash-sparkle') {
      entry = { kind: 'sparkle', cycle: 1 / (0.5 + 6 * rate), noun: 'sparkle' };
    }
    if (!entry) continue;
    const ratio = entry.cycle / GALLERY_TARGET_SECONDS[entry.kind];
    if (!best || ratio < best.ratio) best = { ...entry, ratio };
  }
  if (!best) return null;
  const { ratio, ...base } = best;
  return base;
}

/** The pattern's cycle at 1x, or null when Studio does not know it. */
export function basePace(patternId) {
  if (typeof patternId !== 'string' || !patternId) return null;
  if (isBuiltPatternId(patternId)) {
    const recipe = builtRecipeFor(patternId);
    return recipe ? builtPace(recipe) : null;
  }
  const played = runtimePatternId(patternId);
  return BANK2_PATTERN_BY_ID.get(played)?.pace || BASE[played] || null;
}

/**
 * The pattern the card really plays for an id. Most of the card bank's names
 * (Jellyfish, Deep Sea, Watercolor Wash...) are other names for one of about 30
 * built-in patterns (`preset` in lib/cardPatternBank.js); they look and move
 * exactly like it on the wall.
 */
export function runtimePatternId(patternId) {
  if (typeof patternId !== 'string' || !patternId) return '';
  const card = CARD_PATTERN_BY_ID.get(patternId);
  // Connected to a card with pattern bank 2, a bank 2 name is its own pattern.
  if (card?.nativeBank && connectedCardPatternBank() >= PATTERN_BANK_VERSION) return patternId;
  const preset = card?.preset;
  return typeof preset === 'string' && preset ? preset : patternId;
}

// Patterns that flash, step or strobe by nature: no speed makes them calm, so
// a calm loop leaves them out.
const NEVER_CALM = new Set(['lightning', 'confetti', 'heartbeat', 'blocks', 'neon', 'matrix']);
export const calmSuitable = patternId => !NEVER_CALM.has(runtimePatternId(patternId));

const cycleOf = (base, lights) => (base.kind === 'travel'
  ? (base.stepMs * (finite(lights) ? lights : TRAVEL_LIGHTS)) / 1000
  : base.cycle);

/** "3.1 s", "24 s", "2 min 10 s", "8 min". */
export function formatPaceSeconds(seconds) {
  if (!finite(seconds)) return '';
  if (seconds < 1) return `${seconds.toFixed(2)} s`;
  if (seconds < 10) return `${seconds.toFixed(1).replace(/\.0$/, '')} s`;
  if (seconds < 90) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  if (minutes >= 5 || rest === 0) return `${Math.round(seconds / 60)} min`;
  return `${minutes} min ${rest} s`;
}

function feelOf(ratio) {
  if (ratio < 0.3) return 'restless';
  if (ratio < 0.7) return 'lively';
  if (ratio < 1.6) return 'calm';
  return 'very slow';
}

/**
 * paceOf(patternId, speed) -> null | {
 *   seconds    one cycle at this speed (for travel: across `lights` lights)
 *   kind, noun
 *   feel       'restless' | 'lively' | 'calm' | 'very slow'
 *   busy       true when it will read as fast on a wall
 *   gallerySpeed  the speed for gallery pace (never above 1, never below the card's slowest)
 *   atGallery  true when the speed is already at or below gallery pace
 *   short      "24 s"
 *   sentence   "One wave every 24 s." / "Crosses 100 lights in 10 s."
 * }
 */
export function paceOf(patternId, speed = 1, { lights = TRAVEL_LIGHTS } = {}) {
  const base = basePace(patternId);
  if (!base) return null;
  const rate = finite(speed) ? speed : 1;
  const cycle1x = cycleOf(base, lights);
  const seconds = cycle1x / rate;
  const target = GALLERY_TARGET_SECONDS[base.kind];
  const ratio = seconds / target;
  const gallerySpeed = Math.max(LOOK_SPEED_MIN, Math.min(1, round2(cycle1x / target)));
  const short = formatPaceSeconds(seconds);
  const sentence = base.kind === 'travel'
    ? `Crosses ${finite(lights) ? Math.round(lights) : TRAVEL_LIGHTS} lights in ${short}.`
    : base.kind === 'sparkle' && base.noun !== 'twinkle'
      ? `The ${base.noun === 'flash' ? 'flashes' : `${base.noun}s`} change every ${short}.`
      : `One ${base.noun} every ${short}.`;
  return {
    seconds, kind: base.kind, noun: base.noun, feel: feelOf(ratio), busy: ratio < 0.5,
    gallerySpeed, atGallery: rate <= gallerySpeed + 0.005, short, sentence,
  };
}

/** The speed that gives this pattern gallery pace, or null when unknown. */
export const gallerySpeedOf = patternId => paceOf(patternId, 1)?.gallerySpeed ?? null;

/** The pace a person reads: "One wave every 24 s, calm." */
export function paceWords(pace) {
  if (!pace) return '';
  return `${pace.sentence.replace(/\.$/, '')}, ${pace.feel}.`;
}

/**
 * The cycle in seconds of the busiest of several looks ({ patternId, speed }),
 * as a share of its gallery target: below 1 means faster than gallery pace.
 * Null when none of them is known. Used to slow a whole Moment.
 */
export function busiestRatio(looks = []) {
  let worst = null;
  for (const look of looks || []) {
    const pace = paceOf(look?.patternId, look?.speed ?? 1);
    if (!pace) continue;
    const ratio = pace.seconds / GALLERY_TARGET_SECONDS[pace.kind];
    if (worst === null || ratio < worst) worst = ratio;
  }
  return worst;
}

export const KNOWN_PACE_IDS = Object.freeze(Object.keys(BASE));
