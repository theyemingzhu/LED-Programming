// Perform and record: a take is a list of clicks (which comp, which cell, when)
// that becomes ordinary Moments and layer changes on the Timeline.
// Pure: every function takes plain playlist entries and returns new ones.
// Contract: docs/timeline.md ("Perform and record").
//
// Rules (all here, so Studio and the tests agree):
//  - Time boundaries round to whole seconds counted from the punch-in, so the
//    total never drifts. Layer-change times round to a tenth of a second.
//  - A comp click REPLACES what was on the Timeline from the first comp click
//    until Stop; the Moment cut at the start keeps its first part, the Moment
//    cut at Stop keeps its last part. Nothing after Stop moves.
//  - A take with only cell clicks adds changes into the Moments already there.
//  - Two comp clicks in the same second: the later one wins.
//  - At the card's limits the take stops writing new clicks and says so.

import { splitMoment } from './cardPlaylist.js';

export const TAKE_LIMITS = Object.freeze({
  moments: 32, changes: 96, momentChanges: 24, warnMoments: 28, warnChanges: 84,
});
export const TIDY_SECONDS = 5;
// The fade steps the chip walks through, in ms.
export const TAKE_FADE_STEPS = Object.freeze([0, 1000, 2000, 4000, 6000, 10000, 15000, 20000, 30000]);

const MAX_DWELL = 3600;
const secondsOf = entry => {
  const n = Math.round(Number(entry?.dwellSeconds));
  return Number.isFinite(n) ? Math.max(1, Math.min(MAX_DWELL, n)) : 1;
};
// A fade of nothing is a cut.
const joinOf = fade => { const ms = Math.max(0, Math.round(Number(fade?.ms) || 0)); return ms === 0 ? { ms: 0, kind: 'cut' } : { ms, kind: fade?.kind && fade.kind !== 'cut' ? fade.kind : 'blend' }; };
const enabled = entry => entry && entry.enabled !== false;

/** The next fade on the chip: the next step above `ms`, wrapping to the first. */
export function nextTakeFadeMs(ms) {
  const now = Number(ms) || 0;
  return TAKE_FADE_STEPS.find(step => step > now) ?? TAKE_FADE_STEPS[0];
}
/** "4 s", "1.5 s" or "Cut". */
export function takeFadeLabel(ms) {
  const n = Math.max(0, Math.round(Number(ms) || 0));
  return n === 0 ? 'Cut' : `${Number((n / 1000).toFixed(1))} s`;
}

/** What a playlist uses of the card's room: { moments, changes, momentChanges (the most in one Moment) }. */
export function takeCounts(playlist) {
  const list = (Array.isArray(playlist) ? playlist : []).filter(enabled);
  let changes = 0;
  let most = 0;
  for (const entry of list) {
    const n = Array.isArray(entry.changes) ? entry.changes.length : 0;
    changes += n;
    most = Math.max(most, n);
  }
  return { moments: list.length, changes, momentChanges: most };
}

/** '28/32' or '84/96' when a count is close to the card's limit, else ''. */
export function takeCountLabel(counts, limits = TAKE_LIMITS) {
  if (counts.moments >= limits.warnMoments) return `${counts.moments}/${limits.moments}`;
  if (counts.changes >= limits.warnChanges) return `${counts.changes}/${limits.changes}`;
  return '';
}

const LIMIT_SENTENCES = {
  moments: limits => `The take stopped writing at ${limits.moments} Moments, which is what this card holds.`,
  changes: limits => `The take stopped writing at ${limits.changes} layer changes, which is what this card holds.`,
  momentChanges: limits => `One Moment holds ${limits.momentChanges} layer changes, so the take stopped writing new clicks there.`,
};
const overLimit = (counts, limits) => {
  if (counts.moments > limits.moments) return 'moments';
  if (counts.changes > limits.changes) return 'changes';
  if (counts.momentChanges > limits.momentChanges) return 'momentChanges';
  return null;
};

// The playlist cut at `sec` whole seconds: { before, after, split }.
function cutAt(list, sec) {
  const before = [];
  const after = [];
  let at = 0;
  let done = false;
  let split = false;
  for (const entry of list) {
    if (done) { after.push(entry); continue; }
    if (!enabled(entry)) { before.push(entry); continue; }
    const length = secondsOf(entry);
    if (at >= sec) { done = true; after.push(entry); continue; }
    if (at + length <= sec) { before.push(entry); at += length; continue; }
    const parts = splitMoment([entry], entry.id, sec - at);
    if (parts.length === 2) { before.push(parts[0]); after.push(parts[1]); split = true; } else before.push(entry);
    done = true;
  }
  return { before, after, split };
}

const totalSeconds = list => list.filter(enabled).reduce((sum, entry) => sum + secondsOf(entry), 0);

function uniqueIds(list) {
  const used = new Set();
  return list.map(entry => {
    let id = entry.id;
    let n = 2;
    while (used.has(id)) { id = `${entry.id}-${n}`; n += 1; }
    used.add(id);
    return id === entry.id ? entry : { ...entry, id };
  });
}

const tenthsIn = (entry, ms) => Math.max(0, Math.min(secondsOf(entry) * 10, Math.round(ms / 100)));
const pushChange = (entry, event, ms) => ({
  ...entry,
  changes: [...(Array.isArray(entry.changes) ? entry.changes : []), {
    at: tenthsIn(entry, ms), layerId: event.layerId, swatchId: event.swatchId, fadeMs: Math.max(0, Math.round(Number(event.fadeMs) || 0)), id: '',
  }],
});

// One build of the playlist from every event given. No limit checks here.
function build(base, events, stopMs, { punchMs, fade, takeIdBase }) {
  const sec = ms => Math.max(0, Math.round(punchMs / 1000) + Math.round((ms - punchMs) / 1000));
  const sorted = events.slice().sort((a, b) => a.t - b.t);
  const compEvents = sorted.filter(event => event.type === 'comp');
  const firstComp = compEvents[0] || null;
  const dropped = { sameSecond: 0, notAComp: 0, repeated: 0 };

  // Cell clicks that come before the first comp click add into what is already there.
  let work = base.slice();
  const lead = sorted.filter(event => event.type === 'cell' && (!firstComp || event.t < firstComp.t));
  const lastSwatch = new Map();
  for (const event of lead) {
    let at = 0;
    const index = work.findIndex(entry => {
      if (!enabled(entry)) return false;
      const end = at + secondsOf(entry) * 1000;
      const hit = event.t >= at && event.t < end;
      if (!hit) at = end;
      return hit;
    });
    const target = index >= 0 ? work[index] : null;
    if (!target || target.type !== 'comp') { dropped.notAComp += 1; continue; }
    const key = `${target.id}|${event.layerId}`;
    if (lastSwatch.get(key) === event.swatchId) { dropped.repeated += 1; continue; }
    lastSwatch.set(key, event.swatchId);
    work = work.map((entry, i) => (i === index ? pushChange(entry, event, event.t - at) : entry));
  }
  if (!firstComp) return { playlist: uniqueIds(work), takeIds: [], span: lead.length ? { startSec: sec(lead[0].t), endSec: sec(lead[lead.length - 1].t) } : null, dropped };

  // From the first comp click the take owns the Timeline until Stop.
  const boundaries = [];
  for (const event of compEvents) {
    const start = sec(event.t);
    if (boundaries.length && boundaries[boundaries.length - 1].start === start) { boundaries[boundaries.length - 1] = { event, start }; dropped.sameSecond += 1; } else boundaries.push({ event, start });
  }
  const replaceFrom = Math.min(boundaries[0].start, totalSeconds(base));
  const lastStart = boundaries[boundaries.length - 1].start;
  const stopSec = Math.max(sec(stopMs), lastStart + 1);
  const head = cutAt(work, replaceFrom).before;
  const tailCut = cutAt(work, stopSec);
  const tail = tailCut.after.map((entry, i) => (i === 0 && tailCut.split ? { ...entry, fade: joinOf(fade) } : entry));

  const taken = new Set([...head, ...tail].map(entry => entry.id));
  const take = boundaries.map(({ event, start }, i) => {
    const end = i + 1 < boundaries.length ? boundaries[i + 1].start : stopSec;
    let id = `${event.item.id}-take`;
    let n = 2;
    while (taken.has(id)) { id = `${event.item.id}-take-${n}`; n += 1; }
    taken.add(id);
    const { changes: _c, ...item } = event.item;
    return {
      entry: { ...item, id, enabled: true, dwellSeconds: Math.max(1, Math.min(MAX_DWELL, end - start)), fade: joinOf(event.fade) },
      start,
    };
  });
  const cellsInTake = sorted.filter(event => event.type === 'cell' && firstComp && event.t >= firstComp.t);
  const swatches = new Map();
  for (const event of cellsInTake) {
    let index = -1;
    boundaries.forEach(({ event: click }, i) => { if (click.t <= event.t) index = i; });
    if (index < 0) continue;
    const key = `${index}|${event.layerId}`;
    if (swatches.get(key) === event.swatchId) { dropped.repeated += 1; continue; }
    swatches.set(key, event.swatchId);
    take[index] = { ...take[index], entry: pushChange(take[index].entry, event, event.t - take[index].start * 1000) };
  }
  const playlist = uniqueIds([...head, ...take.map(item => item.entry), ...tail]);
  const takeIds = playlist.slice(head.length, head.length + take.length).map(entry => entry.id);
  return { playlist, takeIds, span: { startSec: replaceFrom, endSec: stopSec }, dropped };
}

/**
 * The playlist a take makes.
 *   playlist: the entries before the take.
 *   take: { punchMs, events, stopMs }; an event is
 *     { type: 'comp', t, item (makeCompPlaylistItem), fade: { ms, kind } } or
 *     { type: 'cell', t, layerId, swatchId, fadeMs }.
 *   options: { limits, fade (the join a cut Moment keeps at Stop) }.
 * Returns { playlist, takeIds, span, counts, limit, sentence, dropped, accepted }.
 * Events are taken in time order; the first one that would pass the card's room
 * and every later one is dropped (`limit` names which room, `sentence` says it).
 */
export function applyTake(playlist, take, options = {}) {
  const limits = { ...TAKE_LIMITS, ...(options.limits || {}) };
  const fade = options.fade || { ms: 6000, kind: 'blend' };
  const base = Array.isArray(playlist) ? playlist : [];
  const events = (take?.events || []).slice().sort((a, b) => a.t - b.t);
  const punchMs = Number.isFinite(take?.punchMs) ? take.punchMs : (events[0]?.t ?? 0);
  const stopMs = Number.isFinite(take?.stopMs) ? take.stopMs : (events.length ? events[events.length - 1].t : punchMs);
  const run = list => build(base, list, stopMs, { punchMs, fade });
  let accepted = [];
  let limit = null;
  let result = run([]);
  for (const event of events) {
    const next = run([...accepted, event]);
    const over = overLimit(takeCounts(next.playlist), limits);
    if (over) { limit = over; break; }
    accepted = [...accepted, event];
    result = next;
  }
  return {
    ...result, accepted, limit, counts: takeCounts(result.playlist),
    sentence: limit ? LIMIT_SENTENCES[limit](limits) : '',
  };
}

/**
 * Snap the starts of the take's Moments to `grid` seconds (5). A Moment's start
 * moves by changing the length of the Moment before it and its own, so nothing
 * after them moves. A snap that would leave either under a second is skipped.
 * Fades are left alone.
 */
export function tidyTake(playlist, takeIds, grid = TIDY_SECONDS) {
  const ids = new Set(takeIds || []);
  const list = (Array.isArray(playlist) ? playlist : []).map(entry => ({ ...entry }));
  let at = 0;
  let previous = null;
  let changed = false;
  for (const entry of list) {
    if (!enabled(entry)) continue;
    const length = secondsOf(entry);
    if (previous && ids.has(entry.id)) {
      const snapped = Math.round(at / grid) * grid;
      const d = snapped - at;
      if (d !== 0 && secondsOf(previous) + d >= 1 && length - d >= 1) {
        previous.dwellSeconds = secondsOf(previous) + d;
        entry.dwellSeconds = length - d;
        at = snapped;
        changed = true;
      }
    }
    at += secondsOf(entry);
    previous = entry;
  }
  return changed ? list : playlist;
}
