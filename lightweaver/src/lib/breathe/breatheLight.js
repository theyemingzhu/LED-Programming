// The light of a breathing session, for every light of a piece at any moment.
//
// Colour is the state of mind. Focus burns gold and ember, Calm is green water,
// Deep is violet. A change starts in the middle of the piece and travels to its
// edge over about TRAVEL_S seconds, so a shift of mind is seen passing through.
//
// Brightness is the breath: light opens from the middle as you breathe in and
// draws back as you breathe out. Nothing else changes the brightness, so a
// brainwave can never make the light flicker (docs/breathe.md, "Never a flash").
import { MINDS, RESTING } from './mind.js';

export const TRAVEL_S = 5;
const FLOOR = 0.13;          // breathed out, the piece still glows
const EDGE = 0.42;           // how soft the edge of the opening light is
const WEIGHT_FOLLOW_S = 1.4; // how fast the colours may follow a mind
const NOTE_S = 0.1;          // how often the middle's colours are written down
const REST_LEVEL = 0.82;     // the steady light when no breath is guided

// What each state looks like, dark to light. These are light, not interface.
export const MIND_COLOURS = Object.freeze({
  focus: ['#ff3d0a', '#ff7a12', '#ffb52e'],
  calm: ['#00a878', '#0fe0b0', '#6dffb8'],
  deep: ['#4a1dff', '#9326ff', '#f03cff'],
});

// ---- colour mixing in OKLab, so a mix stays as bright and rich as its parts ----
const toLinear = value => { const x = value / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const toByte = x => { const y = Math.max(0, Math.min(1, x)); return 255 * (y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055); };
function labOf(hex) {
  const [r, g, b] = [1, 3, 5].map(at => toLinear(parseInt(hex.slice(at, at + 2), 16)));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function writeRgb(out, L, a, b, level) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = Math.round(toByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) * level);
  out[1] = Math.round(toByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) * level);
  out[2] = Math.round(toByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s) * level);
}
const RAMPS = Object.fromEntries(MINDS.map(key => [key, MIND_COLOURS[key].map(labOf)]));

const clamp01 = x => Math.max(0, Math.min(1, x));
const smoothstep = x => { const k = clamp01(x); return k * k * (3 - 2 * k); };

/** Points in any units, measured from the middle of the piece: r is 0 there and 1 at the furthest light. Null stays null. */
export function breathePoints(points, frame = points) {
  const real = frame.filter(Boolean);
  if (!real.length) return points.map(() => null);
  const xs = real.map(p => p.x); const ys = real.map(p => p.y);
  const mid = list => (list.reduce((a, b) => Math.min(a, b), Infinity) + list.reduce((a, b) => Math.max(a, b), -Infinity)) / 2;
  const cx = mid(xs); const cy = mid(ys);
  const far = real.reduce((most, p) => Math.max(most, Math.hypot(p.x - cx, p.y - cy)), 0) || 1;
  return points.map(p => (p ? { x: (p.x - cx) / far, y: (p.y - cy) / far, r: Math.hypot(p.x - cx, p.y - cy) / far } : null));
}

/**
 * The colours, remembered on their way out. `step(t, weights)` tells it the
 * state of mind now; `frame(t, points, open)` gives [r, g, b] for each light.
 * `open` is the breath (0 to 1), or null for a steady light. `level` dims it all.
 */
export function createBreatheLight() {
  const notes = [];           // the middle's weights, NOTE_S apart, newest last
  let current = { ...RESTING };
  let noted = -Infinity;
  let last = null;
  const at = t => {           // the middle's weights at an earlier moment
    if (!notes.length) return MINDS.map(key => current[key]);
    const from = Math.max(0, Math.min(notes.length - 1, (t - notes[0].t) / NOTE_S));
    const i = Math.min(notes.length - 1, Math.floor(from)); const j = Math.min(notes.length - 1, i + 1);
    const k = from - i;
    return notes[i].w.map((value, key) => value * (1 - k) + notes[j].w[key] * k);
  };
  return {
    step(t, weights) {
      const dt = last === null ? 0 : Math.max(0, Math.min(1, t - last));
      if (last === null) current = { ...weights };
      last = t;
      const follow = 1 - Math.exp(-dt / WEIGHT_FOLLOW_S);
      for (const key of MINDS) current[key] += (weights[key] - current[key]) * follow;
      // A tab that slept writes down one gap as many equal notes would.
      if (noted === -Infinity || t - noted > TRAVEL_S * 2) { notes.length = 0; noted = t - NOTE_S; }
      while (t - noted >= NOTE_S - 1e-9) { noted += NOTE_S; notes.push({ t: noted, w: MINDS.map(key => current[key]) }); }
      const keep = Math.ceil((TRAVEL_S + 1) / NOTE_S);
      if (notes.length > keep) notes.splice(0, notes.length - keep);
    },
    frame(t, points, open = null, level = 1) {
      const reach = open === null ? null : open * (1 + EDGE);
      return points.map(point => {
        const out = [0, 0, 0];
        if (!point) return out;
        const w = at(t - Math.min(1, point.r) * TRAVEL_S);
        // A slow wander along each state's own colours, so the light is never flat.
        const tone = 1 + 0.5 * (Math.sin(point.x * 2.6 + t * 0.21) + Math.sin(point.y * 3.1 - t * 0.17 + 1.3)) * 0.98;
        const step = tone >= 1 ? 1 : 0; const k = clamp01(tone - step);
        let L = 0; let a = 0; let b = 0; let rich = 0;
        MINDS.forEach((key, i) => {
          if (w[i] < 0.004) return;
          const one = RAMPS[key][step]; const two = RAMPS[key][step + 1];
          const A = one[1] + (two[1] - one[1]) * k; const B = one[2] + (two[2] - one[2]) * k;
          L += w[i] * (one[0] + (two[0] - one[0]) * k); a += w[i] * A; b += w[i] * B; rich += w[i] * Math.hypot(A, B);
        });
        // Halfway between two far colours a plain mix goes grey: give some of the richness back.
        const lift = Math.min(1.5, rich / Math.max(0.02, Math.hypot(a, b)));
        const light = reach === null
          ? REST_LEVEL + 0.1 * Math.sin(point.x * 1.7 + point.y * 1.3 + t * 0.35)
          : FLOOR + (1 - FLOOR) * smoothstep((reach - point.r) / EDGE);
        writeRgb(out, L, a * lift, b * lift, light * level);
        return out;
      });
    },
  };
}
