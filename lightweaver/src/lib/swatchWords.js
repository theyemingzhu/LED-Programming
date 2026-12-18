// A swatch's motion in one short plain line, from the fields it already carries:
// its speed, its feel and its sound reaction. The same names the Motion panel shows.

import { FEELS, feelOf } from './swatchFeel.js';
import { REACTIONS, normalizeReact } from './soundReaction.js';
import { paceOf } from './patternPace.js';

const FEEL_WORDS = {
  breathe: 'breathes gently',
  'deep-breathe': 'breathes deeply',
  wander: 'colours drift round the wheel',
  'breathe-wander': 'breathes as the colours drift',
  evolve: 'slowly changes and never repeats',
};

export function speedWord(speed) {
  const value = Number(speed);
  if (!Number.isFinite(value) || value <= 0) return 'Moves steadily';
  if (value <= 0.5) return 'Drifts slowly';
  if (value < 0.85) return 'Moves gently';
  if (value <= 1.3) return 'Moves steadily';
  if (value <= 2) return 'Moves briskly';
  return 'Moves quickly';
}

export function soundWord(react) {
  const value = normalizeReact(react);
  if (value === null) return '';
  const id = typeof react === 'string' ? react : null;
  const name = REACTIONS.find(item => item.id === id)?.name;
  return name ? `answers sound (${name.toLowerCase()})` : 'answers sound';
}

// "Drifts slowly, breathes gently, answers sound (pulse)."
export function swatchMotionLine(swatch) {
  const feel = swatch?.feel && FEELS.some(item => item.id === swatch.feel) ? swatch.feel : feelOf(swatch);
  // A pattern whose pace Studio knows says it in seconds ("One wave every 24 s, calm").
  const pace = swatch?.patternId ? paceOf(swatch.patternId, swatch.speed ?? 1) : null;
  const first = pace ? `${pace.sentence.replace(/\.$/, '')}, ${pace.feel}` : speedWord(swatch?.speed);
  const parts = [first, FEEL_WORDS[feel], soundWord(swatch?.react)].filter(Boolean);
  return `${parts.join(', ')}.`;
}
