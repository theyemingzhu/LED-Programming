// The Timeline bar's arithmetic: time <-> pixels, snapping, and what a drag
// means. Pure, so the interactions can be tested without a browser.
// Times are milliseconds unless a name says otherwise; the playlist stores a
// Moment's changes and brightness points in tenths of a second.

// The label column's width in the Timeline; timeline.css holds the same number (--tl-gutter).
export const GUTTER_PX = 120;
export const MIN_PX_PER_SECOND = 0.05;
export const MAX_PX_PER_SECOND = 400;
export const FADE_SNAP_MS = 500;
export const CHANGE_SNAP_TENTHS = 5;
export const MAX_FADE_MS = 60000;

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** m:ss for a time in ms (whole seconds, rounded down). */
export function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** A length in seconds as a short label: "3:00", or "0:45". */
export const formatSeconds = seconds => formatClock((Number(seconds) || 0) * 1000);

/** Seconds with at most one decimal, for fades: "4", "0.5", "12.5". */
export function formatFade(ms) {
  const seconds = Math.round((Number(ms) || 0) / 100) / 10;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

export const snapTo = (value, step) => (step > 0 ? Math.round(value / step) * step : value);

export const clampZoom = pxPerSecond => clamp(Number(pxPerSecond) || MIN_PX_PER_SECOND, MIN_PX_PER_SECOND, MAX_PX_PER_SECOND);

/** The zoom at which the whole timeline just fits `widthPx`. */
export function fitPxPerSecond(totalMs, widthPx) {
  if (!(totalMs > 0) || !(widthPx > 0)) return 10;
  return clampZoom((widthPx / totalMs) * 1000);
}

export const timeToX = (ms, pxPerSecond) => (ms / 1000) * pxPerSecond;
export const xToTime = (x, pxPerSecond) => (pxPerSecond > 0 ? (x / pxPerSecond) * 1000 : 0);

/** One rect per Moment: { index, id, x, w, startMs, lengthMs }. */
export function momentRects(moments, pxPerSecond) {
  return (moments || []).map((moment, index) => ({
    index, id: moment.id,
    x: timeToX(moment.startMs, pxPerSecond),
    w: timeToX(moment.lengthMs, pxPerSecond),
    startMs: moment.startMs, lengthMs: moment.lengthMs,
  }));
}

/** The Moment a time falls in (the last one for a time past the end), or -1. */
export function momentIndexAtTime(moments, ms) {
  if (!moments?.length) return -1;
  const index = moments.findIndex(moment => ms >= moment.startMs && ms < moment.startMs + moment.lengthMs);
  return index >= 0 ? index : (ms < 0 ? 0 : moments.length - 1);
}

/** Where a dropped or dragged Moment goes: the index among `count` Moments by x, using each block's middle. */
export function insertIndexAtX(moments, x, pxPerSecond) {
  const list = moments || [];
  for (let i = 0; i < list.length; i += 1) {
    const middle = timeToX(list[i].startMs + list[i].lengthMs / 2, pxPerSecond);
    if (x < middle) return i;
  }
  return list.length;
}

/** The x of the insertion line before index `index`. */
export function insertLineX(moments, index, pxPerSecond) {
  const list = moments || [];
  if (!list.length) return 0;
  if (index >= list.length) return timeToX(list[list.length - 1].startMs + list[list.length - 1].lengthMs, pxPerSecond);
  return timeToX(list[index].startMs, pxPerSecond);
}

/** Moving the item at `from` so it sits before original index `to` (0..count): the final index it lands on. */
export const reorderTarget = (from, to) => (to > from ? to - 1 : to);

/** A new length in whole seconds (at least 1) after dragging the right edge by dxPx from `startSeconds`. */
export function lengthFromDrag(startSeconds, dxPx, pxPerSecond) {
  const seconds = Math.round(startSeconds + dxPx / pxPerSecond);
  return clamp(seconds, 1, 3600);
}

/** A new fade in ms (0..60 s, snapped to half seconds) after dragging its join by dxPx. */
export function fadeFromDrag(startMs, dxPx, pxPerSecond, maxMs = MAX_FADE_MS) {
  return clamp(snapTo(startMs + xToTime(dxPx, pxPerSecond), FADE_SNAP_MS), 0, maxMs);
}

/** The time of a change from its x inside a Moment's block: tenths of a second, snapped to half seconds. */
export function changeTenthsFromX(x, pxPerSecond, lengthSeconds) {
  const tenths = snapTo(xToTime(x, pxPerSecond) / 100, CHANGE_SNAP_TENTHS);
  return clamp(tenths, 0, lengthSeconds * 10);
}

/** A brightness point from a pointer inside the row: { at (tenths), level (5..100) }. y = 0 is the top (100). */
/**
 * A line of points ([{ at, ... }]) with point `index` moved to `point`. The
 * moved point goes last, so when it lands on the time of another point it is
 * the one kept (the playlist keeps the later of two points at one time).
 */
export function movePoint(points, index, point) {
  const list = Array.isArray(points) ? points : [];
  return [...list.filter((_, i) => i !== index), point].sort((a, b) => a.at - b.at);
}

export function brightnessPointFromXY(x, y, heightPx, pxPerSecond, lengthSeconds) {
  const level = Math.round(100 - clamp(y / Math.max(1, heightPx), 0, 1) * 100);
  return { at: changeTenthsFromX(x, pxPerSecond, lengthSeconds), level: clamp(level, 5, 100) };
}

export const brightnessY = (level, heightPx, pad = 4) => pad + (1 - clamp(level, 0, 100) / 100) * Math.max(1, heightPx - pad * 2);

/** Ruler ticks: [{ ms, major }]. Spacing grows as the zoom falls so labels never collide. */
export function rulerTicks(totalMs, pxPerSecond) {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  const labelWidth = 44;
  const major = steps.find(step => step * pxPerSecond >= labelWidth) || 3600;
  const ticks = [];
  for (let s = 0; s * 1000 <= totalMs + 1; s += major) ticks.push({ ms: s * 1000, major: true });
  return ticks;
}

/** Zoom after a wheel or pinch around x, keeping the time under the pointer still. Returns { pxPerSecond, scrollLeft }. */
export function zoomAround({ pxPerSecond, scrollLeft, anchorX, factor }) {
  const next = clampZoom(pxPerSecond * factor);
  const anchorMs = xToTime(scrollLeft + anchorX, pxPerSecond);
  return { pxPerSecond: next, scrollLeft: Math.max(0, timeToX(anchorMs, next) - anchorX) };
}

/** The Moments with one length replaced (whole seconds) and every start worked out again: what the row shows while an edge is dragged. */
export function withLengthDraft(moments, id, seconds) {
  let start = 0;
  return (moments || []).map(moment => {
    const lengthMs = moment.id === id ? seconds * 1000 : moment.lengthMs;
    const next = {
      ...moment, startMs: start, lengthMs, seconds: lengthMs / 1000,
      fadeMs: Math.min(moment.fadeKind === 'cut' ? 0 : moment.fadeMs, lengthMs),
    };
    start += lengthMs;
    return next;
  });
}
