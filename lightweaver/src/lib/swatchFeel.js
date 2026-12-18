// A "feel" is a ready-made slow movement laid over a swatch's pattern, chosen
// with one click. It is stored as one id on the swatch and plays on the card as
// the zone fields below, so it needs no recording and no card update.

export const FEELS = Object.freeze([
  Object.freeze({ id: 'still', name: 'Still', description: 'Nothing added.' }),
  Object.freeze({ id: 'breathe', name: 'Breathe', description: 'Brightness rises and falls gently.' }),
  Object.freeze({ id: 'deep-breathe', name: 'Deep breathe', description: 'Slower and deeper.' }),
  Object.freeze({ id: 'wander', name: 'Wander', description: 'Colours drift slowly round the wheel.' }),
  Object.freeze({ id: 'breathe-wander', name: 'Breathe and wander', description: 'Gentle breath with drifting colours.' }),
  Object.freeze({ id: 'evolve', name: 'Evolve', description: 'The pace and colours slowly change, so it never repeats.' }),
]);

export const DEFAULT_FEEL = 'still';
const IDS = new Set(FEELS.map(feel => feel.id));

export const isFeelId = id => typeof id === 'string' && IDS.has(id);

// The card zone fields for a feel. Still gives the explicit off values.
const GENTLE = { breatheLowerPct: 70, breatheUpperPct: 100, breatheCycleSeconds: 9 };
const DEEP = { breatheLowerPct: 45, breatheUpperPct: 100, breatheCycleSeconds: 14 };
const OFF = { customBreathe: false, breatheLowerPct: 85, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false };

export function feelFields(id) {
  switch (id) {
    case 'breathe': return { customBreathe: true, ...GENTLE, customDrift: false };
    case 'deep-breathe': return { customBreathe: true, ...DEEP, customDrift: false };
    case 'wander': return { ...OFF, customDrift: true };
    case 'breathe-wander': return { customBreathe: true, ...GENTLE, customDrift: true };
    // Plays on cards with the Evolve update; others play the pattern as it is.
    case 'evolve': return { ...OFF, evolve: true };
    default: return { ...OFF };
  }
}

// The feel whose fields these are, or 'still' when none matches.
export function feelOf(fields) {
  const breathe = Boolean(fields?.customBreathe);
  const drift = Boolean(fields?.customDrift);
  if (fields?.evolve === true && !breathe && !drift) return 'evolve';
  if (!breathe) return drift ? 'wander' : 'still';
  const lower = Number(fields?.breatheLowerPct);
  const upper = Number(fields?.breatheUpperPct);
  const cycle = Number(fields?.breatheCycleSeconds);
  const match = shape => lower === shape.breatheLowerPct && upper === shape.breatheUpperPct && cycle === shape.breatheCycleSeconds;
  if (match(GENTLE)) return drift ? 'breathe-wander' : 'breathe';
  if (match(DEEP) && !drift) return 'deep-breathe';
  return 'still';
}
