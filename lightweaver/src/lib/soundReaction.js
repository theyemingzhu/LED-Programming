// A sound reaction is a ready-made way a swatch answers the room's sound. It is
// stored on the swatch as `react` (an id, or a custom object), travels to the
// card as bytes, and is a post-pass over a zone's finished pixels: sound changes
// HOW MUCH, never HOW FAST.
//
// A ready-made reaction moves across the piece (lib/soundMotion.js). A custom one
// is the older kind, the whole zone at once: its arithmetic here is the contract
// the card firmware repeats exactly (soundReaction.golden.json). Its 11 bytes are
// also what a card that cannot play movement yet gets for a ready-made one.

import { MOTION_STYLES } from './soundMotion.js';

export const REACTIONS = Object.freeze([
  Object.freeze({ id: 'off', name: 'Off', description: 'No reaction.' }),
  Object.freeze({ id: 'pulse', name: 'Pulse', description: 'Bass pushes the light out from the middle.' }),
  Object.freeze({ id: 'kick', name: 'Kick', description: 'Each beat throws a ring of light outward.' }),
  Object.freeze({ id: 'swell', name: 'Swell', description: 'The room fills the piece from the bottom up.' }),
  Object.freeze({ id: 'bloom', name: 'Bloom', description: 'Voices and melody climb the piece as color.' }),
  Object.freeze({ id: 'sparkle', name: 'Sparkle', description: 'High sounds throw white sparks.' }),
  Object.freeze({ id: 'full', name: 'Full', description: 'Bass rings, voices climb in color, highs spark.' }),
]);

export const DEFAULT_REACTION = 'off';
const IDS = new Set(REACTIONS.map(reaction => reaction.id));
export const isReactionId = id => typeof id === 'string' && IDS.has(id);

export const SOUND_REACTIONS_UPDATE_MESSAGE = 'Update this card to react to sound.';
export const CARD_MAX_REACTIONS = 8;
export const cardPlaysReactions = capabilities => Number(capabilities?.soundReactions) >= 1;
// A card that moves the sound across the piece itself. Others play the simpler
// whole-zone form whenever Studio is not sending them the picture.
export const cardPlaysMotion = capabilities => Number(capabilities?.soundReactions) >= 2;
export const SOUND_MOTION_UPDATE_MESSAGE = 'Without Studio open, this card plays a simpler version until its next update.';
// Does this card config name a reaction that moves? Those read where each light
// sits, so the save brings the position table. Without it the sound still moves,
// along the line of lights.
export const configMovesWithSound = config => (config?.reactions || []).some(recipe => recipe?.length > 11 && recipe[11] > 0);
// Only the sound-reaction part of a card's capabilities, or null. For a rebuild
// (a restore) that must keep what the card can play without opening the other
// gated outputs (zone sets, layer arrangements, native flow) it did not use before.
export const reactionCapabilityOnly = capabilities => (cardPlaysReactions(capabilities) ? { soundReactions: Number(capabilities.soundReactions) } : null);

const TO_VALUES = ['none', 'glow', 'colour', 'white'];
const BANDS = ['bass', 'mid', 'high'];
const band = (to = 'none', amount = 0) => ({ to, amount });

const RECIPES = {
  pulse: { quiet: 25, slow: false, bass: band('glow', 100), mid: band(), high: band() },
  // The beat detector folds each hit into the bass (lib/beatDetector.js), so
  // Kick is a deep, quick bass glow: dim between beats, full on each one.
  kick: { quiet: 15, slow: false, bass: band('glow', 100), mid: band(), high: band() },
  swell: { quiet: 25, slow: true, bass: band('glow', 45), mid: band('glow', 45), high: band('glow', 45) },
  bloom: { quiet: 45, slow: false, bass: band(), mid: band('colour', 100), high: band() },
  sparkle: { quiet: 50, slow: false, bass: band(), mid: band(), high: band('white', 100) },
  full: { quiet: 20, slow: false, bass: band('glow', 100), mid: band('colour', 100), high: band('white', 100) },
};
// A ready-made one may also glow with the part that turns or whitens it, which a
// custom one (one link for each part of the sound) cannot say.
const ALSO_GLOWS = { bloom: { mid: 100 }, sparkle: { high: 100 }, full: { mid: 40 } };

const whole = (value, fallback, min, max) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
};

function cleanBand(source) {
  const to = TO_VALUES.includes(source?.to) ? source.to : 'none';
  return to === 'none' ? band() : band(to, whole(source?.amount, 0, 0, 100));
}

export const REACT_STRENGTH_MIN = 10;

/**
 * A ready-made reaction, softer. Full strength is the plain id. A softer one is
 * stored as the custom form it amounts to plus `style` and `strength`, so a
 * Studio or card that only knows custom reactions still plays it softer.
 */
export function reactAtStrength(id, strength = 100) {
  if (!isReactionId(id) || id === 'off') return null;
  const pct = whole(strength, 100, REACT_STRENGTH_MIN, 100);
  if (pct === 100) return id;
  const base = RECIPES[id];
  const soft = key => (base[key].to === 'none' ? band() : band(base[key].to, Math.round(base[key].amount * pct / 100)));
  return { quiet: Math.round(100 - (100 - base.quiet) * pct / 100), slow: base.slow, bass: soft('bass'), mid: soft('mid'), high: soft('high'), style: id, strength: pct };
}
/** The ready-made reaction a value is, at any strength, or null (off, or a custom one). */
export const reactStyle = react => {
  const clean = normalizeReact(react);
  return typeof clean === 'string' ? clean : clean?.style || null;
};
/** 10 to 100. */
export const reactStrength = react => normalizeReact(react)?.strength || 100;

// null for off or anything invalid, a ready-made id, or a clean custom object
// (a softer ready-made one also says its `style` and `strength`).
export function normalizeReact(value) {
  if (typeof value === 'string') return value !== 'off' && isReactionId(value) ? value : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (isReactionId(value.style) && value.style !== 'off' && Number.isFinite(value.strength)) return reactAtStrength(value.style, value.strength);
  const custom = {
    quiet: whole(value.quiet, 0, 0, 100),
    slow: value.slow === true,
    bass: cleanBand(value.bass),
    mid: cleanBand(value.mid),
    high: cleanBand(value.high),
  };
  return BANDS.some(key => custom[key].to !== 'none' && custom[key].amount > 0) ? custom : null;
}

// The custom-object form for an id or a custom value (null for off).
export function reactRecipe(react) {
  const clean = normalizeReact(react);
  if (!clean) return null;
  const recipe = typeof clean === 'string' ? RECIPES[clean] : clean;
  return { quiet: recipe.quiet, slow: recipe.slow, bass: { ...recipe.bass }, mid: { ...recipe.mid }, high: { ...recipe.high } };
}

export const sameReact = (a, b) => JSON.stringify(normalizeReact(a)) === JSON.stringify(normalizeReact(b));

const toByte = pct => Math.round(pct * 255 / 100);

export const REACT_BYTES = 11;
export const isReactBytes = bytes => Array.isArray(bytes) && (bytes.length === REACT_BYTES || bytes.length === REACT_BYTES + 1);
// The movement a reaction's bytes ask for (soundMotion.js), 0 for none.
export const motionStyleOf = bytes => (isReactBytes(bytes) ? bytes[REACT_BYTES] || 0 : 0);

// [quiet, slow, glowB, glowM, glowH, colourB, colourM, colourH, whiteB, whiteM, whiteH]
// and, for a ready-made reaction, its movement style.
export function reactBytes(react) {
  const recipe = reactRecipe(react);
  if (!recipe) return null;
  const slot = kind => BANDS.map(key => (recipe[key].to === kind ? toByte(recipe[key].amount) : 0));
  const id = reactStyle(react);
  const strength = reactStrength(react) / 100;
  const glow = slot('glow');
  for (const [key, amount] of Object.entries(ALSO_GLOWS[id] || {})) glow[BANDS.indexOf(key)] = toByte(amount * strength);
  return [toByte(recipe.quiet), recipe.slow ? 1 : 0, ...glow, ...slot('colour'), ...slot('white'), ...(id ? [MOTION_STYLES[id]] : [])];
}

const pctOf = byte => Math.round(byte * 100 / 255);

// 0..1: how strongly a ready-made reaction's bytes play. The quiet byte says it, so
// the bytes stay the 12 a card already reads.
export function reactBytesStrength(bytes) {
  const id = Object.keys(MOTION_STYLES).find(key => MOTION_STYLES[key] === motionStyleOf(bytes));
  return id ? Math.max(0, Math.min(1, (255 - bytes[0]) / (255 - toByte(RECIPES[id].quiet)))) : 1;
}

// The custom object a byte recipe stands for (a band gets its largest slot).
export function reactFromBytes(bytes) {
  if (!isReactBytes(bytes) || !bytes.every(Number.isInteger)) return null;
  const readyMade = Object.keys(MOTION_STYLES).find(id => MOTION_STYLES[id] === motionStyleOf(bytes));
  if (readyMade) return reactAtStrength(readyMade, reactBytesStrength(bytes) * 100);
  const pick = i => {
    const slots = [['glow', bytes[2 + i]], ['colour', bytes[5 + i]], ['white', bytes[8 + i]]];
    const [to, amount] = slots.reduce((best, slotEntry) => (slotEntry[1] > best[1] ? slotEntry : best));
    return amount > 0 ? band(to, pctOf(amount)) : band();
  };
  return normalizeReact({ quiet: pctOf(bytes[0]), slow: bytes[1] === 1, bass: pick(0), mid: pick(1), high: pick(2) });
}

// ---- the shared sound state

const MAX_DT_MS = 250;
const TAU = { quickRise: 60, quickFall: 200, slowRise: 400, slowFall: 2000 };
const PRESENCE_PER_MS = 1 / 1500;
const BAND_KEYS = ['bass', 'mid', 'hi'];

const follow = (current, target, dt, rise, fall) => current + (target - current) * (1 - Math.exp(-dt / (target > current ? rise : fall)));

export function createSoundState() {
  let last = null;
  const state = { quick: [0, 0, 0], slow: [0, 0, 0], presence: 0 };
  return {
    // Advance by the time since the last tick. The first tick has dt 0.
    tick(nowMs, rawBands = {}, alive = false) {
      const dt = last === null ? 0 : Math.max(0, Math.min(MAX_DT_MS, nowMs - last));
      last = nowMs;
      BAND_KEYS.forEach((key, i) => {
        const raw = Math.max(0, Math.min(1, Number(rawBands?.[key]) || 0));
        let quick = follow(state.quick[i], raw, dt, TAU.quickRise, TAU.quickFall);
        if (raw === 0 && quick < 0.05) quick = 0;
        state.quick[i] = quick;
        state.slow[i] = follow(state.slow[i], quick, dt, TAU.slowRise, TAU.slowFall);
      });
      const step = dt * PRESENCE_PER_MS;
      state.presence = Math.max(0, Math.min(1, state.presence + (alive ? step : -step)));
      return { quick: [...state.quick], slow: [...state.slow], presence: state.presence };
    },
  };
}

// The post-pass numbers for a zone: brightness scale byte, extra hue steps,
// saturation multiplier. Null when there is nothing to apply.
export function reactionEffect(bytes, sound) {
  if (!isReactBytes(bytes) || !sound || !(sound.presence > 0)) return null;
  const levels = bytes[1] ? sound.slow : sound.quick;
  const sum = at => Math.min(1, [0, 1, 2].reduce((total, i) => total + (bytes[at + i] / 255) * levels[i], 0));
  const quiet = bytes[0] / 255;
  const hasGlow = bytes[2] > 0 || bytes[3] > 0 || bytes[4] > 0;
  let brightness = hasGlow ? quiet + (1 - quiet) * sum(2) : 1;
  brightness = 1 + (brightness - 1) * sound.presence;
  return {
    brightScale: Math.max(0, Math.min(255, Math.round(brightness * 255))),
    hueShift: Math.round(42 * sum(5) * sound.presence),
    satScale: 1 - 0.6 * sum(8) * sound.presence,
  };
}

// ---- test sound: silent, a pure function of seconds

export const TEST_SOUNDS = Object.freeze([
  Object.freeze({ id: 'beat', name: 'Beat' }),
  Object.freeze({ id: 'music', name: 'Music' }),
  Object.freeze({ id: 'room', name: 'Room' }),
]);

const clamp01 = value => Math.max(0, Math.min(1, value));
const frac = value => value - Math.floor(value);
const TAU2 = 2 * Math.PI;

export function testSoundLevels(kind, t) {
  const time = Number(t) || 0;
  if (kind === 'beat') {
    return {
      bass: clamp01(Math.exp(-6 * frac(time * 2))),
      mid: 0.2,
      hi: clamp01(0.6 * Math.exp(-12 * frac(time * 2 + 0.5))),
    };
  }
  if (kind === 'music') {
    return {
      bass: clamp01((0.5 + 0.5 * Math.sin(TAU2 * time / 2.4)) ** 2),
      mid: clamp01(0.5 + 0.4 * Math.sin(TAU2 * time / 7.1 + 1)),
      hi: clamp01(0.35 + 0.35 * Math.sin(TAU2 * time / 1.3 + 2)),
    };
  }
  if (kind === 'room') {
    return {
      bass: clamp01(0.12 + 0.08 * Math.sin(TAU2 * time / 9)),
      mid: clamp01(0.35 + 0.25 * Math.sin(TAU2 * time / 5.3) + 0.15 * Math.sin(TAU2 * time / 1.7)),
      hi: clamp01(0.1 + 0.1 * Math.sin(TAU2 * time / 3.1 + 1)),
    };
  }
  return { bass: 0, mid: 0, hi: 0 };
}

// ---- card save helper: distinct recipes in use, first come, at most 8

// Replaces each zone's `react` byte array with a 1-based index into the returned
// `reactions`. Zones whose recipe did not fit lose `react`. Works on any list of
// zones (live zones and look zones share one table). `motion` keeps the movement
// byte, for a card that plays it. Returns { lists, reactions }.
export function indexReactions(zoneLists, { motion = false } = {}) {
  const reactions = [];
  const keyOf = bytes => bytes.join(',');
  const indexOf = bytes => {
    const at = reactions.findIndex(entry => keyOf(entry) === keyOf(bytes));
    if (at >= 0) return at + 1;
    if (reactions.length >= CARD_MAX_REACTIONS) return 0;
    reactions.push(bytes);
    return reactions.length;
  };
  const lists = zoneLists.map(zones => (Array.isArray(zones) ? zones.map(zone => {
    if (!zone || !Object.hasOwn(zone, 'react')) return zone;
    const { react, ...rest } = zone;
    const index = isReactBytes(react) ? indexOf(motion ? react : react.slice(0, REACT_BYTES)) : 0;
    return index ? { ...rest, react: index } : rest;
  }) : zones));
  return { lists, reactions };
}
