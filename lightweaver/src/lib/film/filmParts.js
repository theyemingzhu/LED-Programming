const MIN_PART = 4;     // seconds: a Moment shown for less is over before it is seen
export const PART_FADE = 0.8;  // one Moment fades into the next

/**
 * Which parts of the Timeline a film of `seconds` shows. The whole Timeline when it fits;
 * otherwise a piece of each Moment in turn, taken once its own fade is over, and when even
 * that is too many, Moments spread evenly over it: [{ from, to, start }], `start` in the
 * Timeline's own milliseconds.
 */
export function timelineParts(moments, seconds) {
  const total = moments.reduce((sum, moment) => sum + moment.lengthMs, 0);
  if (!moments.length) return [];
  if (total <= seconds * 1000 + 50) return [{ from: 0, to: seconds, start: 0 }];
  const count = Math.max(1, Math.min(moments.length, Math.floor(seconds / MIN_PART)));
  const chosen = Array.from({ length: count }, (_, i) => moments[count === 1 ? 0 : Math.round(i * (moments.length - 1) / (count - 1))]);
  const share = seconds / count;
  return chosen.map((moment, i) => {
    const run = (share + PART_FADE) * 1000;
    const settled = Math.min(moment.fadeMs || 0, Math.max(0, moment.lengthMs - run));
    return { from: i * share, to: (i + 1) * share, start: moment.startMs + settled };
  });
}
