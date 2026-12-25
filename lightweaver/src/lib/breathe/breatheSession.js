// One session: a breath, a length, and what the colours follow. It holds the
// clock and the light; the screen and the piece both ask it for frames, so they
// always show the same moment.
import { breathAt, breathById, sessionSeconds } from './breath.js';
import { createBreatheLight } from './breatheLight.js';
import { createMindReader, journeyWeights, leadingMind } from './mind.js';

export const SESSION_MINUTES = Object.freeze([3, 5, 10]);
const FADE_IN_S = 2;
export const FADE_OUT_S = 5;
const QUIET_S = 6; // no clear reading for this long is said on the screen

/**
 * `follow` is 'breath' (the colours take their own road) or 'mind' (they follow
 * readings given to `read`). `guide` false keeps the light steady. Times are in
 * seconds from the start, always given by the caller.
 */
export function createBreatheSession({ breath: breathId, minutes = 5, follow = 'breath', guide = true } = {}) {
  const breath = breathById(breathId);
  const seconds = guide ? sessionSeconds(breath, minutes) : minutes * 60;
  const light = createBreatheLight();
  const reader = createMindReader();
  let mind = null;            // the newest { learning, weights }
  let heardAt = null;
  let name = '';
  let stoppingAt = null;

  const endsAt = () => stoppingAt ?? seconds;
  const weightsAt = t => (follow === 'mind' ? (mind?.weights || reader.state.weights) : journeyWeights(t / seconds));
  const levelAt = t => Math.max(0, Math.min(1, t / FADE_IN_S, 1 - (t - endsAt()) / FADE_OUT_S));

  return {
    seconds, follow, guide,
    /** One reading of the headband: { shares, channels }. No channels means it cannot hear. */
    read({ shares, channels }, t) {
      if (!channels || !shares) return;
      heardAt = t;
      mind = reader.read(shares, t);
    },
    /** End now, gently. */
    finish(t) { if (stoppingAt === null) stoppingAt = Math.min(seconds, t); },
    now(t) {
      const weights = weightsAt(t);
      name = leadingMind(weights, name);
      const learning = follow === 'mind' && (mind?.learning ?? 0) < 1;
      const at = breathAt(breath, t);
      return {
        word: guide && t < endsAt() ? at.word : '', count: guide && t < endsAt() ? at.left : 0, phase: guide ? at.phase : '', open: guide ? at.open : null,
        weights, mind: name, learning, learned: mind?.learning ?? 0,
        // Not heard at all yet, or heard and then lost.
        quiet: follow === 'mind' && t - (heardAt ?? 0) > QUIET_S,
        left: Math.max(0, endsAt() - t), share: Math.min(1, t / seconds), ending: t >= endsAt(), ended: t >= endsAt() + FADE_OUT_S,
      };
    },
    frame(t, points) {
      light.step(t, weightsAt(t));
      return light.frame(t, points, guide ? breathAt(breath, Math.min(t, endsAt())).open : null, levelAt(t));
    },
  };
}
