// The breathing guide: how open the breath is at any moment, and the word for it.
// Pure: the same second always gives the same breath.

export const BREATHS = Object.freeze([
  Object.freeze({ id: 'calm', name: 'Calm', line: '4 in, 6 out', in: 4, hold: 0, out: 6, rest: 0 }),
  Object.freeze({ id: 'steady', name: 'Steady', line: '4 in, 4 hold, 4 out, 4 rest', in: 4, hold: 4, out: 4, rest: 4 }),
  Object.freeze({ id: 'sleep', name: 'Sleep', line: '4 in, 7 hold, 8 out', in: 4, hold: 7, out: 8, rest: 0 }),
]);
export const DEFAULT_BREATH = 'calm';
export const breathById = id => BREATHS.find(breath => breath.id === id) || BREATHS[0];
export const breathSeconds = breath => breath.in + breath.hold + breath.out + breath.rest;

const WORDS = { in: 'Breathe in', hold: 'Hold', out: 'Breathe out', rest: 'Rest' };
const ease = x => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));

/** { phase, word, left, open }: `open` is 0 with empty lungs and 1 with full ones. */
export function breathAt(breath, seconds) {
  let at = Math.max(0, seconds) % breathSeconds(breath);
  for (const phase of ['in', 'hold', 'out', 'rest']) {
    const long = breath[phase];
    if (at < long) {
      const open = phase === 'in' ? ease(at / long) : phase === 'hold' ? 1 : phase === 'out' ? 1 - ease(at / long) : 0;
      return { phase, word: WORDS[phase], left: Math.ceil(long - at), open };
    }
    at -= long;
  }
  return { phase: 'in', word: WORDS.in, left: breath.in, open: 0 };
}

/** The whole breaths that fit a session best, in seconds, so it always ends breathed out. */
export function sessionSeconds(breath, minutes) {
  const long = breathSeconds(breath);
  return Math.max(1, Math.round((minutes * 60) / long)) * long;
}
