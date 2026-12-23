// Effects on an overlay (lib/overlays.js): looping colour effects that smooth
// and slow a picture, worked out in Studio. A card never sees them: a comp
// with an overlay goes to the card as a recording (compOverlayRecording.js),
// and the recording is made with the effects in it.
//
//   overlay.effects = {
//     slow: 0.4,              // 0.05..1, the picture's time is t * slow
//     trails: 1.5,            // 0..3 seconds for a light to fade to about 5%
//     soften: 0.5,            // 0..1, a blur of the picture in artwork space
//     hue: -40,               // -180..180 degrees, turns the picture's colours
//     tint: [[r,g,b],[r,g,b]] // recolour by brightness: dark to first, bright to second
//     bright: 0.3,            // -1..1, darker or brighter
//     contrast: 0.2,          // -1..1, gentler or stronger between dark and bright
//     colour: 0.4,            // -1..1, from grey to vivid
//     warmth: 0.3,            // -1..1, towards blue or towards amber
//     lessWhite: 0.5          // 0..1, takes the white out so pale colours deepen
//   }
//
// Every value at its default is left out, and an overlay with none has no
// `effects` key, so a project without effects saves exactly as before.
//
// Order inside one overlay: sample the picture (slow, soften), then hue and
// tint, then the tones (bright, contrast, colour, warmth, lessWhite), then trails, then the overlay mixes with the strip patterns by its
// amount. Shape blend reads the processed level.
//
// Trails are the one effect with memory: each LED keeps the brightest of its
// picture now and its own last value faded a little. That runs on a fixed
// step (TRAIL_STEP_SECONDS), so the canvas, Live and the recording give the
// same lights for the same start. createOverlayTrails() is the memory; the
// Layout canvas keeps one and the recording makes its own.

export const OVERLAY_EFFECT_LIMITS = Object.freeze({
  slow: Object.freeze([0.05, 1]),
  trails: Object.freeze([0, 3]),
  soften: Object.freeze([0, 1]),
  hue: Object.freeze([-180, 180]),
  bright: Object.freeze([-1, 1]),
  contrast: Object.freeze([-1, 1]),
  colour: Object.freeze([-1, 1]),
  warmth: Object.freeze([-1, 1]),
  lessWhite: Object.freeze([0, 1]),
});
// The colour tones, in the order the controls show them.
export const OVERLAY_TONES = Object.freeze([
  Object.freeze({ id: 'bright', label: 'Brightness', title: 'Darker or brighter' }),
  Object.freeze({ id: 'contrast', label: 'Contrast', title: 'More or less difference between dark and bright' }),
  Object.freeze({ id: 'colour', label: 'Saturation', title: 'From grey to vivid' }),
  Object.freeze({ id: 'warmth', label: 'Warmth', title: 'Towards blue, or towards amber' }),
  Object.freeze({ id: 'lessWhite', label: 'Less white', title: 'Takes the white out: pale colours deepen, white fades' }),
]);
export const OVERLAY_TONES_OFF = Object.freeze({ bright: 0, contrast: 0, colour: 0, warmth: 0, lessWhite: 0 });
export const OVERLAY_EFFECT_DEFAULTS = Object.freeze({ slow: 1, trails: 0, soften: 0, hue: 0, tint: null, ...OVERLAY_TONES_OFF });
export const DEFAULT_TINT = Object.freeze([Object.freeze([40, 20, 120]), Object.freeze([255, 200, 120])]);

export const TRAIL_STEP_SECONDS = 1 / 24;
// A trail is down to this share of its light after `trails` seconds.
export const TRAIL_FLOOR = 0.05;
// Soften's widest radius, as a share of the frame's smaller half-size.
export const SOFTEN_REACH = 0.35;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = value => value !== null && value !== '' && Number.isFinite(Number(value));
const step = (value, size) => Math.round(value / size) * size;
// Rounded to the slider steps, so a stored value reads back as it was set.
const tidy = value => Math.round(value * 1000) / 1000;

function cleanColour(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const out = value.slice(0, 3).map(channel => (finite(channel) ? clamp(Math.round(Number(channel)), 0, 255) : NaN));
  return out.some(Number.isNaN) ? null : out;
}

/**
 * Effects as stored: clamped, defaults dropped. `{}` when every effect is at
 * its default (or the input is not an object).
 */
export function normalizeOverlayEffects(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  const L = OVERLAY_EFFECT_LIMITS;
  if (finite(raw.slow)) {
    const slow = tidy(step(clamp(Number(raw.slow), ...L.slow), 0.01));
    if (slow < 1) out.slow = Math.max(L.slow[0], slow);
  }
  if (finite(raw.trails)) {
    const trails = tidy(step(clamp(Number(raw.trails), ...L.trails), 0.05));
    if (trails > 0) out.trails = trails;
  }
  if (finite(raw.soften)) {
    const soften = tidy(step(clamp(Number(raw.soften), ...L.soften), 0.01));
    if (soften > 0) out.soften = soften;
  }
  if (finite(raw.hue)) {
    const hue = Math.round(clamp(Number(raw.hue), ...L.hue));
    if (hue !== 0) out.hue = hue;
  }
  if (Array.isArray(raw.tint)) {
    const a = cleanColour(raw.tint[0]);
    const b = cleanColour(raw.tint[1]);
    if (a && b) out.tint = [a, b];
  }
  for (const { id } of OVERLAY_TONES) {
    if (!finite(raw[id])) continue;
    const value = tidy(step(clamp(Number(raw[id]), ...L[id]), 0.01));
    if (value !== 0) out[id] = value;
  }
  return out;
}

/** The effects key: `{ effects }` when any effect is set, `{}` otherwise. */
export const effectsField = effects => (effects && Object.keys(effects).length ? { effects } : {});

/** Every effect with its value, defaults filled in, for the controls. */
export function overlayEffectValues(effects) {
  return { ...OVERLAY_EFFECT_DEFAULTS, ...normalizeOverlayEffects(effects) };
}

export const hasOverlayEffects = overlay => Boolean(overlay?.effects && Object.keys(overlay.effects).length);

/** A tone's value as the controls write it: "+30", "-20", "0", and "50%" for Less white. */
export const toneText = (id, value) => (id === 'lessWhite' ? `${Math.round(value * 100)}%` : `${value > 0 ? '+' : ''}${Math.round(value * 100)}`);

const seconds = value => `${Number(value.toFixed(2))} s`;

/** The words for the Effects line when it is folded: "Trails 1.5 s, Speed 40%", or "" for none. */
export function overlayEffectsSummary(effects) {
  const set = normalizeOverlayEffects(effects);
  const parts = [];
  if (set.trails) parts.push(`Trails ${seconds(set.trails)}`);
  if (set.slow) parts.push(`Speed ${Math.round(set.slow * 100)}%`);
  if (set.soften) parts.push(`Soften ${Math.round(set.soften * 100)}%`);
  if (set.hue) parts.push(`Hue ${set.hue > 0 ? '+' : ''}${set.hue}°`);
  if (set.tint) parts.push('Tint');
  for (const { id, label } of OVERLAY_TONES) if (set[id]) parts.push(`${label} ${toneText(id, set[id])}`);
  return parts.join(', ');
}

// ---- sampling

/**
 * Seven points to average for Soften: the point itself and six round it on a
 * hexagon, so a sweep's band is spread at four distances along any direction.
 * `[]` when Soften is off.
 */
export function softenOffsets(effects, frame) {
  const soften = effects?.soften || 0;
  if (!(soften > 0) || !frame) return [];
  const radius = soften * SOFTEN_REACH * Math.min(frame.halfWidth, frame.halfHeight);
  return Array.from({ length: 6 }, (_, index) => {
    const angle = index * Math.PI / 3 + Math.PI / 12;
    return { dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius };
  });
}

/**
 * The picture under `point` at time `t` with Slow and Soften. `sample(point,
 * t)` is the picture's own sampler (`{ rgb, level }` or null outside the
 * frame); `offsets` from softenOffsets. Null when the point is outside the
 * frame; a soften tap outside the frame counts as dark.
 */
export function sampleWithEffects(sample, point, t, effects, offsets = []) {
  const time = t * (effects?.slow ?? 1);
  const centre = sample(point, time);
  if (!centre || !offsets.length) return centre;
  let r = centre.rgb[0], g = centre.rgb[1], b = centre.rgb[2], level = centre.level;
  for (const { dx, dy } of offsets) {
    const tap = sample({ x: point.x + dx, y: point.y + dy }, time);
    if (!tap) continue;
    r += tap.rgb[0]; g += tap.rgb[1]; b += tap.rgb[2]; level += tap.level;
  }
  const n = offsets.length + 1;
  return { rgb: [r / n, g / n, b / n], level: level / n };
}

// The hue turn as a colour matrix (the same one CSS hue-rotate uses): cheap,
// and it keeps grey grey.
function hueMatrix(degrees) {
  const a = degrees * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
  ];
}

const byte = value => clamp(value, 0, 255);

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * The colour tones on `[r, g, b]` with its `level`, or null when none is set.
 * Black stays black through all of them. Brightness and Contrast scale the
 * three channels together, so they never move a colour towards white.
 */
export function toneCurve(effects) {
  const { bright, contrast, colour, warmth, lessWhite } = { ...OVERLAY_TONES_OFF, ...(effects || {}) };
  if (!bright && !contrast && !colour && !warmth && !lessWhite) return null;
  // Brightness 0..1 in, 0..1 out.
  const curve = p => {
    let out = clamp(p, 0, 1);
    if (contrast > 0) {
      const s = out * out * (3 - 2 * out);
      out += (s * s * (3 - 2 * s) - out) * contrast;
    } else if (contrast < 0) out += (out ** 0.45 - out) * -contrast;
    if (bright > 0) out = 1 - (1 - out) ** (1 + bright * 2);
    else if (bright < 0) out *= (1 + bright);
    return clamp(out, 0, 1);
  };
  return ({ rgb, level }) => {
    let [r, g, b] = rgb;
    if (lessWhite) {
      // The white in a colour is the part all three channels share. What is
      // left is lifted back up to twice, so gold stays bright while a true
      // white, with little left of its own, fades out.
      const peak = Math.max(r, g, b);
      const white = Math.min(r, g, b) * lessWhite;
      const lift = peak > white ? Math.min(2, peak / (peak - white)) : 0;
      r = (r - white) * lift; g = (g - white) * lift; b = (b - white) * lift;
    }
    if (colour) {
      const grey = luma(r, g, b);
      const k = 1 + colour;
      r = byte(grey + (r - grey) * k); g = byte(grey + (g - grey) * k); b = byte(grey + (b - grey) * k);
    }
    if (warmth > 0) { g *= 1 - 0.18 * warmth; b *= 1 - 0.75 * warmth; }
    else if (warmth < 0) { r *= 1 + 0.65 * warmth; g *= 1 + 0.15 * warmth; }
    const peak = Math.max(r, g, b) / 255;
    if (peak > 0 && (bright || contrast)) {
      const k = curve(peak) / peak;
      r *= k; g *= k; b *= k;
    }
    return { rgb: [byte(r), byte(g), byte(b)], level: bright || contrast ? curve(level) : level };
  };
}

/**
 * Hue, Tint and the colour tones for a sample, or null when none is set.
 * Tint maps the sample's level 0..1 from its first colour to its second and
 * multiplies by the level, so black stays black.
 */
export function colourEffects(effects) {
  const hue = effects?.hue || 0;
  const tint = Array.isArray(effects?.tint) ? effects.tint : null;
  const tones = toneCurve(effects);
  if (!hue && !tint) return tones ? sample => (sample ? tones(sample) : sample) : null;
  const m = hue ? hueMatrix(hue) : null;
  return sample => {
    if (!sample) return sample;
    let [r, g, b] = sample.rgb;
    if (m) {
      const nr = m[0] * r + m[1] * g + m[2] * b;
      const ng = m[3] * r + m[4] * g + m[5] * b;
      const nb = m[6] * r + m[7] * g + m[8] * b;
      r = byte(nr); g = byte(ng); b = byte(nb);
    }
    if (tint) {
      const k = clamp(sample.level, 0, 1);
      const [lo, hi] = tint;
      r = (lo[0] + (hi[0] - lo[0]) * k) * k;
      g = (lo[1] + (hi[1] - lo[1]) * k) * k;
      b = (lo[2] + (hi[2] - lo[2]) * k) * k;
    }
    const out = { rgb: [r, g, b], level: sample.level };
    return tones ? tones(out) : out;
  };
}

/**
 * The picture's time for a recording `loopSeconds` long, so the loop closes.
 * A picture moving `passesPerSecond` whole passes a second (its speed times
 * Slow) repeats every 1 / passesPerSecond seconds. When a whole number of
 * passes lands within 10% of the loop, its speed is nudged to fit exactly
 * (`{ scale }`, the time multiplier). When it does not (a very slow picture
 * whose one pass is longer than the loop), the last second is crossfaded into
 * the first (`{ crossfade: 1 }`). A picture that does not move needs neither.
 */
export function overlayLoopPlan(passesPerSecond, loopSeconds) {
  if (!(passesPerSecond > 0) || !(loopSeconds > 0)) return { scale: 1, crossfade: 0 };
  const passes = passesPerSecond * loopSeconds;
  const whole = Math.round(passes);
  if (whole >= 1 && Math.abs(whole - passes) / passes <= 0.1) return { scale: whole / passes, crossfade: 0 };
  return { scale: 1, crossfade: Math.min(1, loopSeconds / 2) };
}

// ---- trails

/** How much a trail keeps per step for `trails` seconds. */
export const trailDecay = (trails, dt = TRAIL_STEP_SECONDS) => (trails > 0 ? TRAIL_FLOOR ** (dt / trails) : 0);

/**
 * One overlay's trail memory. `advance(t, sampleAt)` brings it to time `t`
 * (seconds) and returns the trailed samples. `sampleAt(time)` gives the
 * processed samples (after hue and tint) of every LED at that time, as an
 * array of `{ rgb, level }` or null outside the frame.
 *
 * It steps on the grid k * dt from where it began: each step keeps, per LED
 * and channel, max(sample, last * decay). A time between grid points shows
 * the last step faded by the part step and maxed with the picture at `t`, so
 * the canvas stays smooth while every grid frame is exact. A time before the
 * last step (a clock that started again) starts it afresh. A jump longer than
 * the trail itself skips the steps that would have faded to nothing.
 */
export function createTrailStepper({ trails, dt = TRAIL_STEP_SECONDS } = {}) {
  const decay = trailDecay(trails, dt);
  const keep = Math.ceil((trails || 0) / dt) + 2;
  let state = null; // Float64Array, 4 per LED: r, g, b, level
  let lastK = null;
  let count = -1;
  let lastSamples = []; // the samples of the last step: which LEDs are inside the frame

  const fold = (samples, into, fade) => {
    for (let i = 0; i < count; i += 1) {
      const s = samples[i];
      const o = i * 4;
      const r = into[o] * fade, g = into[o + 1] * fade, b = into[o + 2] * fade, l = into[o + 3] * fade;
      into[o] = s && s.rgb[0] > r ? s.rgb[0] : r;
      into[o + 1] = s && s.rgb[1] > g ? s.rgb[1] : g;
      into[o + 2] = s && s.rgb[2] > b ? s.rgb[2] : b;
      into[o + 3] = s && s.level > l ? s.level : l;
    }
  };
  const read = (values, inside) => inside.map((s, i) => (s
    ? { rgb: [values[i * 4], values[i * 4 + 1], values[i * 4 + 2]], level: values[i * 4 + 3] }
    : null));

  return {
    reset() { state = null; lastK = null; count = -1; lastSamples = []; },
    advance(t, sampleAt) {
      const k = Math.floor(t / dt + 1e-6);
      if (state === null || k < lastK) {
        lastSamples = sampleAt(k * dt);
        count = lastSamples.length;
        state = new Float64Array(count * 4);
        fold(lastSamples, state, 0);
        lastK = k;
      }
      if (k - lastK > keep) {
        state.fill(0);
        lastK = k - keep;
      }
      while (lastK < k) {
        lastK += 1;
        lastSamples = sampleAt(lastK * dt);
        if (lastSamples.length !== count) { count = lastSamples.length; state = new Float64Array(count * 4); }
        fold(lastSamples, state, decay);
      }
      const between = t - k * dt;
      if (!(between > 1e-6)) return read(state, lastSamples);
      const now = sampleAt(t);
      if (now.length !== count) return now;
      const shown = Float64Array.from(state);
      fold(now, shown, decay ** (between / dt));
      return read(shown, now);
    },
  };
}

/**
 * The trail memory for a set of overlays: one stepper per overlay id, started
 * afresh whenever that overlay's picture, frame, targets, effects or LEDs
 * change (`key`). `forget(ids)` drops the ones no longer there.
 */
export function createOverlayTrails() {
  const steppers = new Map();
  return {
    stepper(id, key, trails) {
      const found = steppers.get(id);
      if (found && found.key === key) return found.stepper;
      const stepper = createTrailStepper({ trails });
      steppers.set(id, { key, stepper });
      return stepper;
    },
    keep(ids) {
      for (const id of [...steppers.keys()]) if (!ids.has(id)) steppers.delete(id);
    },
    get size() { return steppers.size; },
  };
}
