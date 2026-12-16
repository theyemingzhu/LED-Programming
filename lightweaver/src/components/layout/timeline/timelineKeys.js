// Where the playhead goes for Home, End, and the arrows. Pure, so it can be tested without a page.
// moments: [{ startMs, lengthMs }] in order. Returns a time in ms, or null for no move.
const HERE_MS = 50; // The playhead within this of a Moment's start counts as being at it.

export function timelineEnd(moments) {
  const last = moments[moments.length - 1];
  return last ? last.startMs + last.lengthMs : 0;
}

export function playheadTarget(moments, tMs, key) {
  if (!moments.length) return null;
  if (key === 'Home') return 0;
  // End rests just inside the last Moment, so a repeating Timeline does not wrap to the start.
  if (key === 'End') return Math.max(0, timelineEnd(moments) - 1);
  const starts = moments.map(moment => moment.startMs);
  if (key === 'ArrowRight') return starts.find(start => start > tMs + HERE_MS) ?? null;
  if (key === 'ArrowLeft') {
    const before = starts.filter(start => start < tMs - HERE_MS);
    return before.length ? before[before.length - 1] : (tMs > HERE_MS ? 0 : null);
  }
  return null;
}
