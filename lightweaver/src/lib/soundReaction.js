// A sound reaction is a ready-made way a swatch answers the room's sound. It is
// stored on the swatch as `react` (an id, or a custom object), travels to the
// card as 11 bytes, and is a post-pass over a zone's finished pixels: sound
// changes HOW MUCH, never HOW FAST. The arithmetic here is the contract the card
// firmware repeats exactly (soundReaction.golden.json holds the shared numbers).

export const REACTIONS = Object.freeze([
  Object.freeze({ id: 'off', name: 'Off', description: 'No reaction.' }),
  Object.freeze({ id: 'pulse', name: 'Pulse', description: 'Brightness follows the bass.' }),
  Object.freeze({ id: 'kick', name: 'Kick', description: 'The light jumps on each beat, then falls away.' }),
  Object.freeze({ id: 'swell', name: 'Swell', description: 'Brightness rises slowly with the room.' }),
  Object.freeze({ id: 'bloom', name: 'Bloom', description: 'Voices and melody turn the colours.' }),
  Object.freeze({ id: 'sparkle', name: 'Sparkle', description: 'High sounds glint toward white.' }),
  Object.freeze({ id: 'full', name: 'Full', description: 'Bass glows, mids turn colour, highs glint.' }),
]);

export const DEFAULT_REACTION = 'off';
const IDS = new Set(REACTIONS.map(reaction => reaction.id));
export const isReactionId = id => typeof id === 'string' && IDS.has(id);

export const SOUND_REACTIONS_UPDATE_MESSAGE = 'Update this card to react to sound.';
export const CARD_MAX_REACTIONS = 8;
export const cardPlaysReactions = capabilities => Number(capabilities?.soundReactions) >= 1;
// Only the sound-reaction part of a card's capabilities, or null. For a rebuild
// (a restore) that must keep what the card can play without opening the other
// gated outputs (zone sets, layer arrangements, native flow) it did not use before.
export const reactionCapabilityOnly = capabilities => (cardPlaysReactions(capabilities) ? { soundReactions: Number(capabilities.soundReactions) } : null);

const TO_VALUES = ['none', 'glow', 'colour', 'white'];
const BANDS = ['bass', 'mid', 'high'];
const band = (to = 'none', amount = 0) => ({ to, amount });

const RECIPES = {
  pulse: { quiet: 55, slow: false, bass: band('glow', 100), mid: band(), high: band() },
  // The beat detector folds each hit into the bass (lib/beatDetector.js), so
  // Kick is a deep, quick bass glow: dim between beats, full on each one.
  kick: { quiet: 30, slow: false, bass: band('glow', 100), mid: band(), high: band() },
  swell: { quiet: 65, slow: true, bass: band('glow', 33), mid: band('glow', 33), high: band('glow', 33) },
  bloom: { quiet: 100, slow: true, bass: band(), mid: band('colour', 100), high: band() },
  sparkle: { quiet: 100, slow: false, bass: band(), mid: band(), high: band('white', 100) },
  full: { quiet: 60, slow: false, bass: band('glow', 100), mid: band('colour', 67), high: band('white', 67) },
};

const whole = (value, fallback, min, max) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
};

function cleanBand(source) {
  const to = TO_VALUES.includes(source?.to) ? source.to : 'none';
  return to === 'none' ? band() : band(to, whole(source?.amount, 0, 0, 100));
}

// null for off or anything invalid, a ready-made id, or a clean custom object.
export function normalizeReact(value) {
  if (typeof value === 'string') return value !== 'off' && isReactionId(value) ? value : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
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

export const sameReact = (a, b) => JSON.stringify(reactRecipe(a)) === JSON.stringify(reactRecipe(b));

const toByte = pct => Math.round(pct * 255 / 100);

// [quiet, slow, glowB, glowM, glowH, colourB, colourM, colourH, whiteB, whiteM, whiteH]
export function reactBytes(react) {
  const recipe = reactRecipe(react);
  if (!recipe) return null;
  const slot = kind => BANDS.map(key => (recipe[key].to === kind ? toByte(recipe[key].amount) : 0));
  return [toByte(recipe.quiet), recipe.slow ? 1 : 0, ...slot('glow'), ...slot('colour'), ...slot('white')];
}

const pctOf = byte => Math.round(byte * 100 / 255);

// The custom object a byte recipe stands for (a band gets its largest slot).
export function reactFromBytes(bytes) {
  if (!Array.isArray(bytes) || bytes.length !== 11 || !bytes.every(Number.isInteger)) return null;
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
  if (!Array.isArray(bytes) || bytes.length !== 11 || !sound || !(sound.presence > 0)) return null;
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
// zones (live zones and look zones share one table). Returns { zones, reactions }.
export function indexReactions(zoneLists) {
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
    const index = Array.isArray(react) && react.length === 11 ? indexOf(react) : 0;
    return index ? { ...rest, react: index } : rest;
  }) : zones));
  return { lists, reactions };
}
