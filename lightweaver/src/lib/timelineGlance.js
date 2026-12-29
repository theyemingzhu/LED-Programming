// The whole show in about 20 seconds: the playhead runs fast, the patterns do not.
//
// Only the show's own time is sped up. A pattern keeps its real pace, or 20 seconds of an
// evening would be a flicker. Moments are never met faster than about two and a half a
// second, so a very full show takes a little longer, and each picture eases into the next.

export const GLANCE_MS = 20_000;
const MOST_MOMENTS_A_SECOND = 2.5;
const EASE_MS = 220;

/** How long the glance takes, for a show this long with this many Moments. */
export function glanceLength(totalMs, count) {
  if (!(totalMs > 0)) return 0;
  return Math.min(totalMs, Math.max(GLANCE_MS, (Math.max(0, count) / MOST_MOMENTS_A_SECOND) * 1000));
}
export const glanceRate = (totalMs, count) => { const length = glanceLength(totalMs, count); return length > 0 ? totalMs / length : 1; };

/** The preview plan with its patterns at their real pace: `seconds` since the glance began. */
export const atRealPace = (plan, seconds) => (plan ? { ...plan, tA: seconds, tB: seconds } : plan);

/** The next picture, eased from the one on screen `dtMs` ago. */
export function easeFrame(shown, next, dtMs) {
  if (!shown || !next || !(dtMs >= 0)) return next;
  const k = 1 - Math.exp(-dtMs / EASE_MS);
  const out = new Map();
  for (const [id, strip] of next) {
    const from = shown.get(id)?.leds;
    out.set(id, !from ? strip : { ...strip, leds: (strip.leds || []).map((led, i) => {
      const a = from[i];
      if (!a || !led) return led;
      return { ...led, r: a.r + (led.r - a.r) * k, g: a.g + (led.g - a.g) * k, b: a.b + (led.b - a.b) * k };
    }) });
  }
  return out;
}
