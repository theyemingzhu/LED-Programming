// The Timeline's clock: pure steps for the playhead. `tMs` runs on without
// wrapping so the evaluator can tell the passes apart; the bar shows it
// wrapped (see displayTime). A Moment can be looped on its own.

/**
 * The next time, `dtMs` later. `loop` is { startMs, endMs } to stay inside one
 * Moment. With end 'hold' the time stops at the end of the last Moment.
 * Returns { tMs, ended }.
 */
export function advanceTime(tMs, dtMs, { totalMs = 0, end = 'repeat', loop = null } = {}) {
  const dt = Math.max(0, Number(dtMs) || 0);
  if (loop && loop.endMs > loop.startMs) {
    const span = loop.endMs - loop.startMs;
    const from = Math.max(loop.startMs, Math.min(tMs, loop.endMs - 1));
    return { tMs: loop.startMs + ((from - loop.startMs + dt) % span), ended: false };
  }
  const next = tMs + dt;
  if (end === 'hold' && totalMs > 0 && next >= totalMs) return { tMs: totalMs, ended: true };
  return { tMs: next, ended: false };
}

/** The time as the bar shows it: inside one pass of the timeline. */
export function displayTime(tMs, totalMs, end = 'repeat') {
  if (!(totalMs > 0)) return 0;
  if (end === 'hold' && tMs >= totalMs) return totalMs;
  return tMs % totalMs;
}

/** The time to jump to for "previous": the start of this Moment, or of the one before when already near its start. */
export function previousMomentTime(moments, tMs, nearMs = 1500) {
  if (!moments?.length) return 0;
  let index = moments.findIndex(moment => tMs >= moment.startMs && tMs < moment.startMs + moment.lengthMs);
  if (index < 0) index = moments.length - 1;
  if (tMs - moments[index].startMs > nearMs || index === 0) return moments[index].startMs;
  return moments[index - 1].startMs;
}

/** The start of the next Moment (wrapping to the first). */
export function nextMomentTime(moments, tMs) {
  if (!moments?.length) return 0;
  const index = moments.findIndex(moment => tMs >= moment.startMs && tMs < moment.startMs + moment.lengthMs);
  const next = index < 0 ? 0 : (index + 1) % moments.length;
  return moments[next].startMs;
}
