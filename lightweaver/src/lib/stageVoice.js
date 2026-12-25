// Stage, "Hum to it": a few seconds of a voice become a look. A person hums or
// says their name; the pitch, how even it is and how it bursts choose the four
// "Make" choices (lib/ownerMake.js), so the look is slow and soft like any
// other and can be opened and changed. Pure: numbers in, plain data out.

import { OWNER_PALETTES, normalizeMake } from './ownerMake.js';

const SOUND = 0.08; // a frame above this level is someone making a sound
const LOW_HZ = 80;
const HIGH_HZ = 400;
const BURST_STEP = 0.15; // a fall and then a rise of this much is one burst

// Low voice to high voice: deep warm (ember, rose, sunset, gold), then violet
// (orchid, dusk), then cool (peacock, moss, jade), then the palest (tide, ice).
export const VOICE_PALETTE_ORDER = Object.freeze([
  'ember', 'rose', 'sunset', 'gold', 'orchid', 'dusk', 'peacock', 'moss', 'jade', 'tide', 'ice',
]);

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
const mean = values => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const deviation = values => { const m = mean(values); return Math.sqrt(mean(values.map(v => (v - m) ** 2))); };

/** The pitch of one buffer (about 2048 samples) in Hz, or null when there is no clear one. */
export function detectPitch(samples, sampleRate, { minHz = 70, maxHz = 700 } = {}) {
  const n = samples?.length || 0;
  if (n < 64 || !(sampleRate > 0)) return null;
  const centre = mean(Array.from(samples));
  const x = Float64Array.from(samples, value => value - centre);
  let energy = 0;
  for (let i = 0; i < n; i += 1) energy += x[i] * x[i];
  if (!(Math.sqrt(energy / n) >= 0.01)) return null;

  const first = Math.max(2, Math.floor(sampleRate / maxHz));
  const last = Math.min(n >> 1, Math.ceil(sampleRate / minHz));
  // How alike the buffer is to itself `lag` samples later, -1..1.
  const match = new Float64Array(last + 2);
  for (let lag = 1; lag <= last + 1; lag += 1) {
    let same = 0;
    let size = 0;
    for (let i = 0; i + lag < n; i += 1) {
      same += x[i] * x[i + lag];
      size += x[i] * x[i] + x[i + lag] * x[i + lag];
    }
    match[lag] = size > 0 ? (2 * same) / size : 0;
  }
  // Skip the peak at no delay at all.
  let start = 1;
  while (start <= last && match[start] > 0) start += 1;
  const peaks = [];
  for (let lag = Math.max(first, start); lag <= last; lag += 1) {
    if (match[lag] >= match[lag - 1] && match[lag] > match[lag + 1]) peaks.push(lag);
  }
  const best = Math.max(0, ...peaks.map(lag => match[lag]));
  if (best < 0.6) return null;
  // The first strong peak is the note; later ones are two or three waves of it.
  const lag = peaks.find(peak => match[peak] >= best * 0.9);
  const [a, b, c] = [match[lag - 1], match[lag], match[lag + 1]];
  const bend = a - 2 * b + c;
  const hz = sampleRate / (lag + (bend ? (0.5 * (a - c)) / bend : 0));
  return hz >= minHz && hz <= maxHz ? hz : null;
}

// Rises after dips.
function countBursts(levels) {
  let bursts = 0;
  let edge = levels[0] || 0;
  let fallen = false;
  for (const level of levels) {
    if (fallen) {
      edge = Math.min(edge, level);
      if (level - edge >= BURST_STEP) { bursts += 1; fallen = false; edge = level; }
    } else {
      edge = Math.max(edge, level);
      if (edge - level >= BURST_STEP) { fallen = true; edge = level; }
    }
  }
  return bursts;
}

/**
 * What the voice was like. `frames` are { level, pitchHz } sampled `fps` times a
 * second. Returns { heard, pitch, steadiness, brightness, liveliness }.
 */
export function voiceTraits(frames, { fps = 30 } = {}) {
  const list = (Array.isArray(frames) ? frames : []).map(frame => ({
    level: clamp01(Number(frame?.level)),
    hz: Number.isFinite(frame?.pitchHz) && frame.pitchHz > 0 ? frame.pitchHz : null,
  }));
  const sounding = list.filter(frame => frame.level > SOUND);
  const heard = sounding.length >= fps;
  if (!sounding.length) return { heard, pitch: 0.5, steadiness: 0, brightness: 0, liveliness: 0 };

  const voiced = sounding.filter(frame => frame.hz);
  let pitch = 0.5;
  let jumps = 2.5; // with no note at all, call it half unsteady
  if (voiced.length) {
    const hz = voiced.map(frame => frame.hz).sort((a, b) => a - b);
    const middle = (hz[(hz.length - 1) >> 1] + hz[hz.length >> 1]) / 2;
    pitch = clamp01(Math.log(middle / LOW_HZ) / Math.log(HIGH_HZ / LOW_HZ));
    jumps = deviation(hz.map(value => 12 * Math.log2(value)));
  }
  const levels = sounding.map(frame => frame.level);
  const wobble = deviation(levels) / mean(levels);
  // A little wander is how people hum; only more than that counts against it.
  const steadiness = clamp01(1 - Math.max(0, jumps - 0.5) / 5 - Math.max(0, wobble - 0.1) / 0.6);
  const brightness = clamp01(mean((voiced.length ? voiced : sounding).map(frame => frame.level)));

  const from = list.findIndex(frame => frame.level > SOUND);
  let to = list.length - 1;
  while (list[to].level <= SOUND) to -= 1;
  const span = list.slice(from, to + 1).map(frame => frame.level);
  const perSecond = countBursts(span) / Math.max(1, span.length / fps);
  const liveliness = clamp01((perSecond - 0.5) / 3.5);
  return { heard, pitch, steadiness, brightness, liveliness };
}

// A laugh jumps, an even voice makes waves, anything between drifts.
const movementFor = ({ steadiness, liveliness }) => (liveliness >= 0.5 ? 'sparkle' : steadiness >= 0.6 ? 'waves' : 'drift');

/** The "Make" choices for these traits. Same traits, same look. */
export function voiceMake(traits) {
  const pitch = clamp01(traits?.pitch ?? 0.5);
  const steadiness = clamp01(traits?.steadiness);
  const liveliness = clamp01(traits?.liveliness);
  const id = VOICE_PALETTE_ORDER[Math.round(pitch * (VOICE_PALETTE_ORDER.length - 1))];
  return normalizeMake({
    colors: OWNER_PALETTES.find(palette => palette.id === id).colors,
    movement: movementFor({ steadiness, liveliness }),
    // 12 to 62: a voice never reaches the fastest third.
    pace: 12 + 22 * (1 - steadiness) + 28 * liveliness,
    // 100 is broad (low voice), 0 is fine (high voice).
    size: 85 - 70 * pitch,
  });
}

/** One sentence for the person about what was heard and what it made. */
export function voiceSentence(traits) {
  if (!traits?.heard) return 'I could not hear you. Hold the button and hum for a few seconds.';
  const movement = movementFor(traits);
  if (movement === 'sparkle') return 'A laugh: light that jumps.';
  const tone = traits.pitch < 0.35 ? 'low' : traits.pitch > 0.65 ? 'high' : 'middle';
  if (movement === 'waves') {
    if (tone === 'low') return 'A low, steady voice: slow, deep waves.';
    if (tone === 'high') return `A high, ${traits.brightness >= 0.5 ? 'bright' : 'soft'} voice: fine shimmer.`;
    return 'A middle, steady voice: slow, even waves.';
  }
  return `A ${tone}, moving voice: colors that drift.`;
}
