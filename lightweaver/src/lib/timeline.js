// The Timeline's evaluator: what plays at a given moment in time.
// Contract: docs/timeline.md, section 2. The card repeats every integer
// calculation here exactly, and timeline.golden.json holds the shared cases
// (the build script is lightweaver/scripts/timeline-golden.mjs; the test only
// READS the file, so a change to the arithmetic fails until both sides agree).
//
// Time is in milliseconds throughout. The playlist stores a Moment's changes
// and brightness points in tenths of a second; `timelineMoments` converts them.
// No clocks, no randomness: the same input is always the same answer, so
// scrubbing the preview is repeatable.
//
// Nothing here imports the playlist module (it imports this one for the
// brightness line); the few defaults below are the playlist's own numbers.

import { groupingLines, normalizeGroupings } from './groupings.js';
import { columnView } from './compColumns.js';

const DEFAULT_LENGTH_SECONDS = 30;
const DEFAULT_FADE_MS = 1500;
// "Going to a Moment" mixes with this fade whatever the Moment's own says.
export const GOTO_FADE_MS = 1000;
export const SHUFFLE_SEED = 1;

// The numbers the card's shuffle repeats. Kept together so the golden file can
// carry them and a host test can check the firmware against the same table.
export const SHUFFLE_CONSTANTS = Object.freeze({
  multiplier: 1664525,
  increment: 1013904223,
  passMultiplier: 2654435761,
  shift: 8,
});

// --- ease -------------------------------------------------------------------

// Smoothstep on 0..255: floor(p * p * (765 - 2p) / 65025). p = 255 gives 255.
export function easeStep(p) {
  const q = Math.max(0, Math.min(255, p | 0));
  return Math.floor((q * q * (765 - 2 * q)) / 65025);
}

// Progress 0..255 through a fade of `fadeMs`; 255 when there is no fade.
export function progress8(elapsedMs, fadeMs) {
  if (!(fadeMs > 0)) return 255;
  if (!(elapsedMs > 0)) return 0;
  return Math.min(255, Math.floor((elapsedMs * 255) / fadeMs));
}

// The eased amount, 0..255, `elapsedMs` into a fade of `fadeMs`.
export const ease8 = (elapsedMs, fadeMs) => easeStep(progress8(elapsedMs, fadeMs));

// --- brightness -------------------------------------------------------------

// The level (5..100) at `tMs` on a line of points [{ atMs, level }] sorted by
// atMs: the straight line between the points either side, `l0 + trunc((l1 -
// l0) * (t - t0) / (t1 - t0))`. Before the first point it is the first
// point's, after the last the last's, with no points 100. Math.trunc is the
// card's C integer division, which also truncates toward zero.
export function brightnessLevelAt(points, tMs) {
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return 100;
  if (tMs <= list[0].atMs) return list[0].level;
  const last = list[list.length - 1];
  if (tMs >= last.atMs) return last.level;
  let index = 0;
  while (index + 1 < list.length && list[index + 1].atMs <= tMs) index += 1;
  const a = list[index];
  const b = list[index + 1];
  if (b.atMs === a.atMs) return b.level;
  return a.level + Math.trunc(((b.level - a.level) * (tMs - a.atMs)) / (b.atMs - a.atMs));
}

// --- per-light amount (Wipe and Dissolve) ------------------------------------

export const TRANSITION_KINDS = Object.freeze(['blend', 'wipe', 'dissolve']);
export const WIPE_DIRS = Object.freeze(['forward', 'back', 'out', 'in']);
// How many 0..255 steps a wipe edge is soft over.
export const WIPE_SOFT = 64;

/**
 * How much of the incoming picture light `i` of a line of `n` lights shows,
 * 0..255, `e` (0..255, the eased amount of the whole transition) into a
 * transition of `kind` (blend | wipe | dissolve) and wipe direction `dir`
 * (forward | back | out | in). Blend is `e` for every light.
 *   front = floor(e * (255 + S) / 255), S = 64
 *   u = n > 1 ? floor(i * 255 / (n - 1)) : 0
 *   wipe k: forward u, back 255 - u, out abs(2u - 255), in 255 - abs(2u - 255)
 *   dissolve k = ((i + 1) * 2654435761 mod 2^32) >>> 24
 *   w = floor(clamp(front - k, 0, S) * 255 / S)
 */
export function lightAmount({ kind = 'blend', dir = 'forward', e, i, n }) {
  const eased = Math.max(0, Math.min(255, Math.floor(e)));
  if (kind !== 'wipe' && kind !== 'dissolve') return eased;
  const front = Math.floor((eased * (255 + WIPE_SOFT)) / 255);
  let k;
  if (kind === 'dissolve') {
    k = Math.imul(i + 1, 2654435761) >>> 24;
  } else {
    const u = n > 1 ? Math.floor((i * 255) / (n - 1)) : 0;
    if (dir === 'back') k = 255 - u;
    else if (dir === 'out') k = Math.abs(2 * u - 255);
    else if (dir === 'in') k = 255 - Math.abs(2 * u - 255);
    else k = u;
  }
  return Math.floor((Math.max(0, Math.min(WIPE_SOFT, front - k)) * 255) / WIPE_SOFT);
}

// --- speed line ------------------------------------------------------------

export const SPEED_MIN = 25;
export const SPEED_MAX = 400;

// The rate (percent) `tMs` into a Moment on a line of points [{ atMs, rate }]
// sorted by atMs: the straight line between the points either side,
// `r0 + trunc((r1 - r0) * (t - t0) / (t1 - t0))`; before the first point the
// first rate, after the last the last, with no points 100.
export function speedRateAt(points, tMs) {
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return 100;
  if (tMs <= list[0].atMs) return list[0].rate;
  const last = list[list.length - 1];
  if (tMs >= last.atMs) return last.rate;
  let index = 0;
  while (index + 1 < list.length && list[index + 1].atMs <= tMs) index += 1;
  const a = list[index];
  const b = list[index + 1];
  if (b.atMs === a.atMs) return b.rate;
  return a.rate + Math.trunc(((b.rate - a.rate) * (tMs - a.atMs)) / (b.atMs - a.atMs));
}

/**
 * The pattern time (ms) a Moment has advanced after `tMs` of wall time, on a
 * line of points [{ atMs, rate }] sorted by atMs, with no two at one atMs:
 *   - a flat stretch of d ms at rate r (before the first point, after the
 *     last) adds floor(d * r / 100);
 *   - a completed piece (t0, r0) -> (t1, r1) adds floor((t1 - t0) * (r0 + r1) / 200);
 *   - the partial piece from t0 to t, with x = t - t0 and L = t1 - t0, adds
 *     floor(x * (2 * r0 * L + (r1 - r0) * x) / (200 * L)), the exact integral
 *     of the straight line, floored. At x = L it equals the completed piece,
 *     so pattern time never goes backwards.
 * With no points it is `tMs`. The partial piece needs 64 bits (x * 2 * r0 * L
 * reaches about 1e16 on an hour-long Moment), past 2^53, so it uses BigInt.
 */
export function warpedMs(points, tMs) {
  const t = Math.max(0, Math.floor(tMs));
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return t;
  const first = list[0];
  if (t <= first.atMs) return Math.floor((t * first.rate) / 100);
  let total = Math.floor((first.atMs * first.rate) / 100);
  for (let index = 0; index + 1 < list.length; index += 1) {
    const a = list[index];
    const b = list[index + 1];
    const L = b.atMs - a.atMs;
    if (L <= 0) continue;
    if (t >= b.atMs) {
      total += Math.floor((L * (a.rate + b.rate)) / 200);
      continue;
    }
    const x = BigInt(t - a.atMs);
    const big = BigInt(L);
    const r0 = BigInt(a.rate);
    // Never negative (rates are positive and x <= L), so BigInt's truncating
    // division is the floor.
    return total + Number((x * (2n * r0 * big + (BigInt(b.rate) - r0) * x)) / (200n * big));
  }
  const last = list[list.length - 1];
  return total + Math.floor(((t - last.atMs) * last.rate) / 100);
}

// --- shuffle ----------------------------------------------------------------

// The order Moments play in for one pass of a shuffled timeline.
//   state  = (seed XOR imul(passIndex + 1, passMultiplier)) as uint32
//   next() = state = (imul(state, multiplier) + increment) as uint32; return state >> shift
//   Fisher-Yates from the end: for i = count-1 down to 1: j = next() % (i + 1); swap(i, j)
//   If the first Moment equals `lastOfPreviousPass` (and there is more than
//   one), swap the first two, so a Moment never plays twice running.
// `lastOfPreviousPass` is -1 (or omitted) on the first pass.
export function shuffleOrder(count, passIndex = 0, seed = SHUFFLE_SEED, lastOfPreviousPass = -1) {
  const n = Math.max(0, count | 0);
  const order = Array.from({ length: n }, (_, index) => index);
  let state = ((seed >>> 0) ^ Math.imul(passIndex + 1, SHUFFLE_CONSTANTS.passMultiplier)) >>> 0;
  const next = () => {
    state = (Math.imul(state, SHUFFLE_CONSTANTS.multiplier) + SHUFFLE_CONSTANTS.increment) >>> 0;
    return state >>> SHUFFLE_CONSTANTS.shift;
  };
  for (let i = n - 1; i >= 1; i -= 1) {
    const j = next() % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (n > 1 && order[0] === lastOfPreviousPass) [order[0], order[1]] = [order[1], order[0]];
  return order;
}

// The play order for pass `passIndex` (0 is the first), by walking the passes,
// since each pass depends on how the one before it ended.
export function passOrder(count, passIndex, { end = 'repeat', seed = SHUFFLE_SEED } = {}) {
  if (end !== 'shuffle') return Array.from({ length: Math.max(0, count | 0) }, (_, index) => index);
  let order = shuffleOrder(count, 0, seed, -1);
  for (let pass = 1; pass <= passIndex; pass += 1) order = shuffleOrder(count, pass, seed, order[order.length - 1]);
  return order;
}

// --- Moments ----------------------------------------------------------------

const wholeSeconds = value => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : DEFAULT_LENGTH_SECONDS;
};

// The player layers of a comp's arrangement, with the swatch each plays on its
// own: [{ layerId, swatchId }] (swatchId null for a layer with no look of its
// own). These are the lines a layer change can name.
export function compPlayerLayers(groupings, groupingId, columnId = null) {
  if (!groupings || typeof groupings !== 'object') return [];
  const state = normalizeGroupings(groupings);
  const found = state.groupings?.find(item => item.id === groupingId) || state.groupings?.[0];
  // The entry's comp (column): its own pattern on each layer.
  const grouping = found ? columnView(state, found.id, columnId) : null;
  if (!grouping) return [];
  return groupingLines(grouping).players.map(({ layer }) => ({
    layerId: layer.id,
    swatchId: layer.lookOn !== false && layer.look?.swatchId ? layer.look.swatchId : null,
  }));
}

/**
 * The enabled entries of a playlist as Moments the evaluator reads, in play
 * order, with times in milliseconds. `timing` is the playlist-wide
 * { fadeMs, end }; `groupings` (layout.groupings) tells a comp Moment which
 * layers it has. Returns { moments, lengthMs, end }.
 *
 * `fadeMs` is the fade as played: the Moment's own (or the playlist's) clamped
 * to the Moment's length, and 0 for a cut. A Moment with no fade of its own
 * uses { ms: timing.fadeMs, kind: 'blend' }.
 */
export function timelineMoments(playlist, timing = {}, { groupings = null } = {}) {
  const entries = (Array.isArray(playlist) ? playlist : []).filter(entry => entry && entry.enabled !== false);
  const playlistFade = Number.isFinite(Number(timing?.fadeMs)) ? Math.max(0, Math.round(Number(timing.fadeMs))) : DEFAULT_FADE_MS;
  let startMs = 0;
  const moments = entries.map(entry => {
    const seconds = wholeSeconds(entry.dwellSeconds);
    const lengthMs = seconds * 1000;
    const kind = ['dark', 'cut', 'wipe', 'dissolve'].includes(entry.fade?.kind) ? entry.fade.kind : 'blend';
    const fadeDir = kind === 'wipe' && WIPE_DIRS.includes(entry.fade?.dir) ? entry.fade.dir : 'forward';
    const wanted = entry.fade ? Math.max(0, Math.round(Number(entry.fade.ms) || 0)) : playlistFade;
    const isComp = entry.type === 'comp';
    const moment = {
      id: entry.id,
      label: entry.label,
      type: entry.type,
      ...(isComp ? { groupingId: entry.groupingId, ...(entry.columnId ? { columnId: entry.columnId } : {}) } : {}),
      seconds,
      startSeconds: startMs / 1000,
      startMs,
      lengthMs,
      fadeMs: kind === 'cut' ? 0 : Math.min(wanted, lengthMs),
      fadeKind: kind,
      fadeDir,
      layers: isComp ? compPlayerLayers(groupings, entry.groupingId, entry.columnId || null) : [],
      changes: isComp
        ? (Array.isArray(entry.changes) ? entry.changes : []).map(change => ({
          id: change.id, atMs: change.at * 100, layerId: change.layerId, swatchId: change.swatchId, fadeMs: change.fadeMs,
          kind: change.kind === 'wipe' || change.kind === 'dissolve' ? change.kind : 'blend',
          dir: change.kind === 'wipe' && WIPE_DIRS.includes(change.dir) ? change.dir : 'forward',
        }))
        : [],
      brightness: (Array.isArray(entry.brightness) ? entry.brightness : []).map(point => ({ atMs: point.at * 100, level: point.level })),
      speed: (Array.isArray(entry.speed) ? entry.speed : []).map(point => ({ atMs: point.at * 100, rate: point.rate })),
      entry,
    };
    startMs += lengthMs;
    return moment;
  });
  return {
    moments,
    lengthMs: startMs,
    lengthSeconds: startMs / 1000,
    end: timing?.end === 'shuffle' || timing?.end === 'hold' ? timing.end : 'repeat',
  };
}

const sameComp = (a, b) => Boolean(a && b && a.type === 'comp' && b.type === 'comp' && a.groupingId === b.groupingId && (a.columnId || null) === (b.columnId || null));

/**
 * One layer's transitions in time order, for a Moment that follows `outgoing`
 * ({ moment, localMs } or null). Each is { atMs, fadeMs, kind, dir, from, target }.
 *   1. The start: target is the layer's own swatch in the comp; fadeMs, kind
 *      and dir are the Moment's fade as played; from is the layer's swatch in
 *      the outgoing Moment at its `localMs` when `useFrom` and both are the
 *      same comp, else null.
 *   2. Each change for the layer: its own fade; from is the target before it.
 * A change at 0 replaces the target of the first transition instead of adding
 * a second one.
 */
export function momentLayerTimeline(moment, outgoing = null, { fadeMs = moment.fadeMs, useFrom = true, kind = 'blend', dir = 'forward' } = {}) {
  const out = {};
  for (const { layerId, swatchId } of moment.layers) {
    const first = {
      atMs: 0,
      fadeMs,
      kind,
      dir,
      from: useFrom && outgoing && sameComp(outgoing.moment, moment) ? layerTargetAt(outgoing.moment, layerId, outgoing.localMs) : null,
      target: swatchId,
    };
    const list = [first];
    moment.changes.filter(change => change.layerId === layerId).forEach(change => {
      if (change.atMs <= 0) { first.target = change.swatchId; return; }
      list.push({ atMs: change.atMs, fadeMs: change.fadeMs, kind: change.kind || 'blend', dir: change.dir || 'forward', from: list[list.length - 1].target, target: change.swatchId });
    });
    out[layerId] = list;
  }
  return out;
}

// The swatch a layer is heading for (or at) `localMs` in a Moment: the target
// of its latest transition, ignoring how far through the mix it is.
export function layerTargetAt(moment, layerId, localMs) {
  const layer = moment.layers.find(item => item.layerId === layerId);
  let target = layer ? layer.swatchId : null;
  let latest = -1;
  moment.changes.forEach(change => {
    if (change.layerId !== layerId || change.atMs > localMs) return;
    if (change.atMs >= latest) { latest = change.atMs; target = change.swatchId; }
  });
  return target;
}

// When the active transition of a layer began, in ms into the Moment: the
// start (0) or its latest change at or before `localMs` (a change at 0 is part
// of the start). The card holds the outgoing picture of that layer from then.
export function layerTransitionStartMs(moment, layerId, localMs) {
  let start = 0;
  for (const change of moment.changes) {
    if (change.layerId === layerId && change.atMs > 0 && change.atMs <= localMs && change.atMs >= start) start = change.atMs;
  }
  return start;
}

function layerStates(moment, outgoing, { fadeMs, useFrom, kind, dir }, localMs) {
  const timelines = momentLayerTimeline(moment, outgoing, { fadeMs, useFrom, kind, dir });
  const layers = {};
  for (const [layerId, list] of Object.entries(timelines)) {
    let active = list[0];
    for (const transition of list) if (transition.atMs <= localMs) active = transition;
    const amount = ease8(localMs - active.atMs, active.fadeMs);
    const mixing = active.from !== null && active.from !== undefined && active.from !== active.target && amount < 255;
    layers[layerId] = { swatchId: active.target, fromSwatchId: mixing ? active.from : null, amount: mixing ? amount : 255, kind: active.kind, dir: active.dir };
  }
  return layers;
}

// The level a Moment is at, including its own fade from the outgoing level.
function levelFor(moment, outgoing, localMs, fade, dark) {
  const own = brightnessLevelAt(moment.brightness, localMs);
  if (!outgoing) return own;
  const out = Number.isInteger(outgoing.level) ? outgoing.level : brightnessLevelAt(outgoing.moment.brightness, outgoing.localMs);
  if (fade.kind === 'cut' || localMs >= fade.ms) return own;
  if (fade.kind === 'dark') return dark.half === 'out' ? out : own;
  const e = ease8(localMs, fade.ms);
  return out + Math.trunc(((own - out) * e) / 255);
}

/**
 * The state of Moment `index` at `localMs` into it, entered from `outgoing`
 * ({ index, localMs }: the Moment that was playing and how far into it, at the
 * instant this one began; optional `level`, the brightness level the lights
 * were at then, when it differs from the outgoing Moment's own line because a
 * skip came during a fade) or from nothing. `fade` is { ms, kind } as played;
 * left out it is the Moment's own. Returns
 *   index, localMs, moment (id), outgoingIndex (-1 for none), outgoingLocalMs
 *     (how far into the outgoing Moment the picture to mix is: its end when it
 *     is held still, further on when it keeps playing under a dark fade),
 *   mode:   'steady' nothing is mixing (also the whole of a Cut)
 *           'layers' same comp: each layer mixes on its own
 *           'held'   a held picture of the outgoing Moment is mixed under this one
 *           'dark'   through dark
 *   showing 'out' (dark, first half: the outgoing look plays) or 'in'
 *   pictureAmount  0..255, how much of the incoming picture ('held' mode)
 *   darkScale      0..255, how much of the showing look is let through
 *   kind, dir      the fade as played (blend | wipe | dissolve | dark | cut;
 *                  forward | back | out | in). The mix amount of light i of n
 *                  is lightAmount({ kind, dir, e: pictureAmount, i, n }).
 *   layers         { [layerId]: { swatchId, fromSwatchId|null, amount, kind, dir } }
 *                  (amount is e; kind and dir are the active transition's)
 *   rate           the Moment's speed line at localMs (percent)
 *   clockMs        pattern time this Moment has advanced (warpedMs)
 *   outgoingClockMs the outgoing Moment's pattern time
 *   brightnessLevel integer 5..100
 *   sameComp
 */
export function momentState(moments, index, localMs, outgoing = null, fade = null) {
  const moment = moments[index];
  const out = outgoing && moments[outgoing.index] ? { moment: moments[outgoing.index], localMs: outgoing.localMs, index: outgoing.index, level: outgoing.level } : null;
  const played = fade
    ? { ms: fade.kind === 'cut' ? 0 : Math.min(fade.ms, moment.lengthMs), kind: fade.kind, dir: fade.dir || 'forward' }
    : { ms: moment.fadeMs, kind: moment.fadeKind, dir: moment.fadeDir || 'forward' };
  const mixKind = played.kind === 'wipe' || played.kind === 'dissolve' ? played.kind : 'blend';
  const same = Boolean(out && sameComp(out.moment, moment));
  const fading = Boolean(out) && played.ms > 0 && localMs < played.ms && played.kind !== 'cut';
  const state = {
    index, localMs, moment: moment.id,
    outgoingIndex: out ? out.index : -1,
    outgoingLocalMs: out ? out.localMs : 0,
    mode: 'steady', showing: 'in', pictureAmount: 255, darkScale: 255,
    sameComp: same,
    kind: played.kind, dir: played.dir,
  };
  let dark = { half: 'in' };
  let useFrom = false;
  if (fading && mixKind === played.kind) {
    if (same) { state.mode = 'layers'; useFrom = true; } else { state.mode = 'held'; state.pictureAmount = ease8(localMs, played.ms); }
  } else if (fading && played.kind === 'dark') {
    state.mode = 'dark';
    if (2 * localMs < played.ms) {
      dark = { half: 'out' };
      state.showing = 'out';
      state.outgoingLocalMs = out.localMs + localMs;
      state.darkScale = 255 - easeStep(Math.min(255, Math.floor((localMs * 510) / played.ms)));
    } else {
      state.darkScale = easeStep(Math.min(255, Math.floor(((2 * localMs - played.ms) * 255) / played.ms)));
    }
  }
  // A same-comp blend carries each layer's own mix; the fade itself is the
  // first transition of every layer, so `fadeMs` there is the fade as played.
  state.layers = moment.layers.length ? layerStates(moment, out, { fadeMs: played.ms, useFrom, kind: mixKind, dir: played.dir }, localMs) : {};
  state.brightnessLevel = levelFor(moment, out, localMs, played, dark);
  state.rate = speedRateAt(moment.speed, localMs);
  state.clockMs = warpedMs(moment.speed, localMs);
  // The outgoing Moment's pattern time: it stopped at its end, and in the
  // first half of a dark fade it keeps playing at the rate it ended on.
  state.outgoingClockMs = out ? warpedMs(out.moment.speed, out.localMs) + (state.showing === 'out' && state.mode === 'dark'
    ? Math.floor((localMs * speedRateAt(out.moment.speed, out.localMs)) / 100) : 0) : 0;
  return state;
}

/**
 * The state of a timeline `tMs` after it started.
 *   end 'repeat'  after the last Moment comes the first, with the first's fade
 *   end 'shuffle' each pass plays every Moment once in a new order (passOrder)
 *   end 'hold'    the last Moment stays, its timer stopped at its end
 * The first Moment ever has nothing to fade from. `seed` only matters to shuffle.
 * Adds `pass` and `position` (where in the pass) to the momentState fields.
 * Returns null for an empty timeline.
 */
export function timelineStateAt(moments, tMs, { end = 'repeat', seed = SHUFFLE_SEED } = {}) {
  const count = moments.length;
  if (!count) return null;
  const total = moments.reduce((sum, moment) => sum + moment.lengthMs, 0);
  const t = Math.max(0, Math.floor(tMs));
  let pass = Math.floor(t / total);
  let within = t % total;
  if (end === 'hold' && t >= total) {
    pass = 0;
    within = total;
  }
  const order = passOrder(count, pass, { end, seed });
  let position = 0;
  let start = 0;
  while (position < count - 1 && within >= start + moments[order[position]].lengthMs) {
    start += moments[order[position]].lengthMs;
    position += 1;
  }
  const index = order[position];
  const localMs = within - start;
  let outgoing = null;
  if (position > 0) {
    const before = order[position - 1];
    outgoing = { index: before, localMs: moments[before].lengthMs };
  } else if (pass > 0) {
    const previous = passOrder(count, pass - 1, { end, seed });
    const before = previous[previous.length - 1];
    outgoing = { index: before, localMs: moments[before].lengthMs };
  }
  return { ...momentState(moments, index, localMs, outgoing), pass, position };
}

/**
 * "Going to a Moment": Moment `to` from its beginning, `elapsedMs` after the
 * press, mixing from whatever was playing (`from`: { index, localMs }) with a
 * fade of GOTO_FADE_MS, kind blend, instead of its own.
 */
export function gotoStateAt(moments, to, from, elapsedMs) {
  return momentState(moments, to, Math.max(0, Math.floor(elapsedMs)), from, { ms: GOTO_FADE_MS, kind: 'blend' });
}
