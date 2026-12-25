// From brainwaves to a state of mind: how much of Focus, Calm and Deep.
//
// lib/inputBrain.js gives, four times a second, the share of the wearer's
// brainwaves in each band. Heads and headbands differ far more from each other
// than one mind does from minute to minute, so nothing here uses the numbers as
// they come. The first seconds are the wearer's own ordinary state, and
// everything after is measured against that: more alpha than usual is Calm, more
// delta and theta than usual is Deep, and an ordinary waking mind is Focus.
//
// It is a mirror to play with, not a measurement of health.

export const MINDS = Object.freeze(['focus', 'calm', 'deep']);
export const MIND_NAMES = Object.freeze({ focus: 'Focus', calm: 'Calm', deep: 'Deep' });
export const LEARN_SECONDS = 12;     // how long the wearer's ordinary state is learned
const FOLLOW_S = 1.6;                // a reading is smoothed over about this long
const MEMORY_S = 600;                // the ordinary state drifts this slowly (a headband settles, skin warms)
const LEAST_SPREAD = 0.22;           // no wearer's bands are treated as steadier than this (in e-folds)
const WAKING = 0.9;                  // an ordinary mind reads as Focus by this much
const SHARPNESS = 2.2;               // how clearly one state wins

export const RESTING = Object.freeze({ focus: 1, calm: 0, deep: 0 });

function weigh(scores) {
  const powers = MINDS.map(key => Math.exp(SHARPNESS * scores[key]));
  const total = powers.reduce((sum, value) => sum + value, 0);
  return Object.fromEntries(MINDS.map((key, i) => [key, powers[i] / total]));
}

/**
 * `read(shares, t)` takes { deep, calm, focus } fractions at second `t` and
 * returns { learning: 0..1, weights }. Weights add up to 1. While it learns, the
 * weights rest on Focus.
 */
export function createMindReader({ learnSeconds = LEARN_SECONDS } = {}) {
  let startedAt = null;
  let last = null;
  let smooth = null;
  const usual = Object.fromEntries(MINDS.map(key => [key, { sum: 0, squares: 0, n: 0, mean: 0, spread: LEAST_SPREAD }]));
  let state = { learning: 0, weights: { ...RESTING } };
  return {
    read(shares, t) {
      const now = Object.fromEntries(MINDS.map(key => [key, Math.log(Math.max(0.002, Number(shares?.[key]) || 0))]));
      if (startedAt === null) startedAt = t;
      const dt = last === null ? 0 : Math.max(0, Math.min(2, t - last));
      last = t;
      if (t - startedAt < learnSeconds) {
        for (const key of MINDS) {
          const own = usual[key];
          own.sum += now[key]; own.squares += now[key] ** 2; own.n += 1;
          own.mean = own.sum / own.n;
          own.spread = Math.max(LEAST_SPREAD, Math.sqrt(Math.max(0, own.squares / own.n - own.mean ** 2)));
        }
        smooth = now;
        state = { learning: (t - startedAt) / learnSeconds, weights: { ...RESTING } };
        return state;
      }
      const follow = 1 - Math.exp(-dt / FOLLOW_S);
      const drift = 1 - Math.exp(-dt / MEMORY_S);
      const scores = {};
      for (const key of MINDS) {
        const own = usual[key];
        smooth[key] += (now[key] - smooth[key]) * follow;
        own.mean += (now[key] - own.mean) * drift;
        scores[key] = Math.max(-3, Math.min(3, (smooth[key] - own.mean) / own.spread)) + (key === 'focus' ? WAKING : 0);
      }
      state = { learning: 1, weights: weigh(scores) };
      return state;
    },
    get state() { return state; },
  };
}

/** The state to name on the screen. The name on show stays until another clearly leads. */
export function leadingMind(weights, shown = '') {
  const lead = MINDS.reduce((best, key) => (weights[key] > weights[best] ? key : best), 'focus');
  if (!shown || lead === shown) return lead;
  return weights[lead] > 0.55 ? lead : shown;
}

const smoothstep = x => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };

/** With no headband the colours take the same road by themselves: `share` is how far the session is, 0 to 1. */
export function journeyWeights(share) {
  const calm = smoothstep((share - 0.12) / 0.26);
  const deep = smoothstep((share - 0.58) / 0.26);
  return { focus: 1 - calm, calm: calm * (1 - deep), deep: calm * deep };
}
