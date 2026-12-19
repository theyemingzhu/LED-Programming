// A take: light painted live with a finger or mouse on the Layout canvas and
// recorded as it was drawn. It plays back as an overlay picture that adds
// light over the patterns (lib/overlays.js, picture mode 'take').
//
//   take = { id, name, durationMs, brush: 'trail' | 'glow' | 'spark', colour: [r, g, b],
//            fold: 1 | 2 | 3 | 4 | 6 | 8, centre: { x, y } | null, diag: number | null,
//            events: [ { kind: 'stroke', points: [{ t, x, y }] },     // a drag: a comet with a tail
//                      { kind: 'tap', t, x, y },                       // a ripple growing from a point
//                      { kind: 'hold', t0, t1, x, y } ] }              // everything lights while held
//
//   picture = { mode: 'take', takeId, fold, every }   // every 0 = back to back, N = once every N seconds
//
// `t` is milliseconds from the start of the take. Coordinates are artwork
// units, the same space as a strip's `pixels`. `centre` is the point the fold
// turns about (the centre of all the LEDs when it was recorded); `diag` is the
// diagonal of the LEDs' bounds, which scales every size so a take looks the
// same on a small piece and a large one.
//
// FOLD. For each of the `fold` turns k * 360 / fold about the centre, the LED
// is turned and the plain take is read there; the brightest of the readings
// wins. So an LED and the same LED turned by a whole turn read alike.
//
// The take registry (registerTakes / takeById) lets a sampler that is given
// only a picture find the take. Every function here is pure except the
// registry and the recorder helpers, which change the recorder they are given.

export const TAKE_BRUSHES = Object.freeze(['trail', 'glow', 'spark']);
export const TAKE_FOLDS = Object.freeze([1, 2, 3, 4, 6, 8]);
export const TAKE_MAX_SECONDS = 120;
export const TAKE_MAX_POINTS = 4000;
export const TAKE_MAX_STORED = 24;
export const TAKE_MIN_STEP = 1.5; // units: points closer than this are dropped
export const TAKE_MIN_DT = 15; // ms: points sooner than this are dropped
export const TAKE_HOLD_MS = 400; // press and hold this long without moving = light it all
export const TAKE_COLOURS = Object.freeze([
  Object.freeze({ id: 'white', name: 'Bright white', rgb: Object.freeze([255, 255, 255]) }),
  Object.freeze({ id: 'amber', name: 'Warm amber', rgb: Object.freeze([255, 176, 64]) }),
  Object.freeze({ id: 'green', name: 'Soft green', rgb: Object.freeze([150, 224, 130]) }),
  Object.freeze({ id: 'rose', name: 'Rose', rgb: Object.freeze([255, 130, 150]) }),
]);

const BRUSH = Object.freeze({
  trail: Object.freeze({ tail: 600, radius: 0.04, twinkle: false }),
  glow: Object.freeze({ tail: 900, radius: 0.08, twinkle: false }),
  spark: Object.freeze({ tail: 260, radius: 0.03, twinkle: true }),
});
const RIPPLE_MS = 1500;
const RIPPLE_SPEED = 0.4; // of the diagonal per second
const RIPPLE_WIDTH = 0.035; // of the diagonal
const HOLD_FADE_MS = 800;
const DEFAULT_DIAG = 500;

const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : fallback);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const text = value => (typeof value === 'string' ? value.trim() : '');
const round1 = value => Math.round(value * 10) / 10;

export const isTakeFold = value => TAKE_FOLDS.includes(Number(value));
const cleanFold = (value, fallback = 4) => (isTakeFold(value) ? Number(value) : fallback);
const cleanColour = value => (Array.isArray(value) && value.length >= 3
  ? [0, 1, 2].map(i => clamp(Math.round(num(value[i], 255)), 0, 255)) : [...TAKE_COLOURS[0].rgb]);
const cleanEvery = value => clamp(Math.round(num(value, 0)), 0, 600);

// ---- registry

const takes = new Map();
let liveTake = null;

/** Remember the takes of a groupings `takes` map (id -> take). Later reads win. */
export function registerTakes(map) {
  if (!map || typeof map !== 'object') return;
  for (const raw of Object.values(map)) {
    const take = normalizeTake(raw);
    if (take) takes.set(take.id, take);
  }
}

/** The take for an id, or null. `LIVE_TAKE_ID` is the one Paint live is drawing now. */
export function takeById(id) {
  if (id === LIVE_TAKE_ID) return liveTake;
  return takes.get(id) || null;
}

export const LIVE_TAKE_ID = '__live__';
/** The unfinished take on the canvas (not normalised, `live: true` makes it play once, not loop). */
export function setLiveTake(take) { liveTake = take ? { ...take, live: true } : null; }

// ---- normalising

function cleanPoints(raw, startMs = 0) {
  const sorted = (Array.isArray(raw) ? raw : [])
    .map(point => ({ t: Math.max(0, Math.round(num(point?.t, NaN))), x: round1(num(point?.x, NaN)), y: round1(num(point?.y, NaN)) }))
    .filter(point => Number.isFinite(point.t) && Number.isFinite(point.x) && Number.isFinite(point.y) && point.t >= startMs)
    .sort((a, b) => a.t - b.t);
  const out = [];
  for (const point of sorted) {
    const last = out[out.length - 1];
    if (last && (point.t - last.t < TAKE_MIN_DT || Math.hypot(point.x - last.x, point.y - last.y) < TAKE_MIN_STEP)) continue;
    out.push(point);
  }
  // The stroke's last moment always counts: it is when the head stops.
  const end = sorted[sorted.length - 1];
  if (end && out.length && out[out.length - 1].t !== end.t) {
    const last = out[out.length - 1];
    if (end.t - last.t >= TAKE_MIN_DT) out.push(end); else out[out.length - 1] = end;
  }
  return out;
}

function cleanEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'stroke') {
    const points = cleanPoints(raw.points);
    return points.length ? { kind: 'stroke', points } : null;
  }
  const x = round1(num(raw.x, NaN));
  const y = round1(num(raw.y, NaN));
  if (raw.kind === 'tap') {
    const t = Math.round(num(raw.t, NaN));
    return Number.isFinite(t) && Number.isFinite(x) && Number.isFinite(y) && t >= 0 ? { kind: 'tap', t, x, y } : null;
  }
  if (raw.kind === 'hold') {
    const t0 = Math.round(num(raw.t0, NaN));
    const t1 = Math.round(num(raw.t1, NaN));
    return Number.isFinite(t0) && Number.isFinite(t1) && t0 >= 0 && t1 > t0 ? { kind: 'hold', t0, t1, x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 } : null;
  }
  return null;
}

const eventStart = event => (event.kind === 'stroke' ? event.points[0].t : event.kind === 'tap' ? event.t : event.t0);
const eventEnd = event => (event.kind === 'stroke' ? event.points[event.points.length - 1].t : event.kind === 'tap' ? event.t : event.t1);
const eventPoints = event => (event.kind === 'stroke' ? event.points.length : 1);

// Over the cap, every stroke keeps an even share of its points (and its two ends).
function capPoints(events) {
  const total = events.reduce((sum, event) => sum + eventPoints(event), 0);
  if (total <= TAKE_MAX_POINTS) return events;
  const step = Math.ceil(total / TAKE_MAX_POINTS);
  return events.map(event => {
    if (event.kind !== 'stroke') return event;
    const last = event.points.length - 1;
    return { ...event, points: event.points.filter((_, index) => index === 0 || index === last || index % step === 0) };
  });
}

/** Clamp and fill in a take; null when it has no id or nothing in it. */
export function normalizeTake(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id);
  if (!id || id === LIVE_TAKE_ID) return null;
  const limitMs = TAKE_MAX_SECONDS * 1000;
  let events = (Array.isArray(raw.events) ? raw.events : []).map(cleanEvent).filter(Boolean)
    .filter(event => eventStart(event) <= limitMs)
    .sort((a, b) => eventStart(a) - eventStart(b));
  events = capPoints(events);
  if (!events.length) return null;
  // A take lasts until its last light has faded, so a loop does not cut it off.
  const brushTail = (BRUSH[raw.brush] || BRUSH.trail).tail;
  const faded = event => eventEnd(event) + (event.kind === 'stroke' ? brushTail : event.kind === 'tap' ? RIPPLE_MS : HOLD_FADE_MS);
  const last = events.reduce((most, event) => Math.max(most, faded(event)), 0);
  const centre = raw.centre && Number.isFinite(Number(raw.centre.x)) && Number.isFinite(Number(raw.centre.y))
    ? { x: round1(Number(raw.centre.x)), y: round1(Number(raw.centre.y)) } : null;
  const diag = num(raw.diag, 0) > 0 ? round1(Number(raw.diag)) : null;
  return {
    id,
    name: text(raw.name).slice(0, 60) || 'Take',
    durationMs: clamp(Math.round(Math.max(num(raw.durationMs, 0), last)), 1, limitMs),
    brush: TAKE_BRUSHES.includes(raw.brush) ? raw.brush : 'trail',
    colour: cleanColour(raw.colour),
    fold: cleanFold(raw.fold),
    centre,
    diag,
    events,
  };
}

/** A groupings `takes` map as stored: at most TAKE_MAX_STORED, keyed by id. */
export function normalizeTakes(raw) {
  const out = {};
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw) : [];
  for (const item of list) {
    if (Object.keys(out).length >= TAKE_MAX_STORED) break;
    const take = normalizeTake(item);
    if (take && !out[take.id]) out[take.id] = take;
  }
  return out;
}

/** `{ takes }` when there are any, `{}` otherwise, so a project without takes saves as it did. */
export const takesField = map => (map && Object.keys(map).length ? { takes: map } : {});

export const takeList = state => Object.values(state?.takes || {});

/** The next free take id ("take1", "take2"...) and name ("Take 1"). */
export function nextTakeIdentity(state) {
  const ids = new Set(Object.keys(state?.takes || {}));
  const names = new Set(takeList(state).map(take => take.name));
  let n = 1;
  while (ids.has(`take${n}`) || names.has(`Take ${n}`)) n += 1;
  return { id: `take${n}`, name: `Take ${n}` };
}

/** Add a finished take to a groupings record. Returns { state, takeId } (null id when the take is empty or the shelf is full). */
export function addTake(state, take) {
  const made = normalizeTake(take);
  const have = state?.takes || {};
  if (!made || (Object.keys(have).length >= TAKE_MAX_STORED && !have[made.id])) return { state, takeId: null };
  takes.set(made.id, made);
  return { state: { ...state, takes: { ...have, [made.id]: made } }, takeId: made.id };
}

export function removeTake(state, takeId) {
  if (!state?.takes?.[takeId]) return state;
  const { [takeId]: _gone, ...rest } = state.takes;
  const { takes: _old, ...others } = state;
  return { ...others, ...takesField(rest) };
}

/** A picture as a take overlay stores it (the rest of the placed look is filled in by normalizePlacedLook). */
export const takePicture = (takeId, fold = 4, every = 0) => ({ mode: 'take', takeId, fold: cleanFold(fold), every: cleanEvery(every) });
export const cleanTakePicture = raw => ({ takeId: text(raw?.takeId), fold: cleanFold(raw?.fold), every: cleanEvery(raw?.every) });

// ---- geometry of the LEDs

/** `{ centre, diag }` of every LED point of `strips` (the default centre and size of a take). */
export function ledBounds(strips = []) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const strip of strips || []) {
    for (const point of strip?.pixels || []) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
  }
  if (!Number.isFinite(minX)) return { centre: { x: 0, y: 0 }, diag: DEFAULT_DIAG };
  return { centre: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, diag: Math.max(1, Math.hypot(maxX - minX, maxY - minY)) };
}

// ---- recorder (these change the recorder they are given and return it)

/** Start a take. `now` is the clock (ms) that `t` counts from. */
export function startTake({ id = 'take', name = 'Take', brush = 'trail', colour = TAKE_COLOURS[0].rgb, fold = 4, centre = null, diag = null } = {}, now = 0) {
  return { t0: now, open: null, take: { id, name, brush, colour: [...colour], fold, centre, diag, durationMs: 0, events: [] } };
}

/** A stroke is under the finger: add where it is now. The first point opens the stroke. */
export function addPoint(rec, x, y, now) {
  const t = Math.max(0, Math.round(now - rec.t0));
  if (!rec.open) { rec.open = { kind: 'stroke', points: [] }; rec.take.events.push(rec.open); }
  rec.open.points.push({ t, x, y });
  rec.take.durationMs = Math.max(rec.take.durationMs, t);
  return rec;
}

export function endStroke(rec) { rec.open = null; return rec; }

export function tap(rec, x, y, now) {
  const t = Math.max(0, Math.round(now - rec.t0));
  rec.take.events.push({ kind: 'tap', t, x, y });
  rec.take.durationMs = Math.max(rec.take.durationMs, t);
  return rec;
}

/** A hold from `from` to `to` (clock ms). */
export function hold(rec, x, y, from, to) {
  const t0 = Math.max(0, Math.round(from - rec.t0));
  const t1 = Math.max(t0 + 1, Math.round(to - rec.t0));
  rec.take.events.push({ kind: 'hold', t0, t1, x, y });
  rec.take.durationMs = Math.max(rec.take.durationMs, t1);
  return rec;
}

/** The take as recorded, `now` being the moment Stop was pressed (so a quiet end is kept). Null when nothing was drawn. */
export function finishTake(rec, now = null) {
  const stop = now === null ? 0 : Math.max(0, Math.round(now - rec.t0));
  // normalizeTake leaves room for the last light to fade; Stop's own moment counts too.
  return normalizeTake({ ...rec.take, durationMs: Math.max(rec.take.durationMs, stop) });
}

// ---- playing a take

/** How long one pass of the picture takes, in seconds: the take's length, or `every` when that is longer. */
export function takePeriodSeconds(picture, take = takeById(picture?.takeId)) {
  const length = take ? take.durationMs / 1000 : 1;
  const every = Number(picture?.every) > 0 ? Number(picture.every) : 0;
  return Math.max(length, every || 0.001);
}

function hash01(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// First index whose `t` is >= ms.
function firstAtOrAfter(points, ms) {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < ms) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// The light of a stroke at point (x, y) at time `ms`: the head is where the
// finger was at `ms`, the tail is the places it was in the `tail` ms before,
// fading with age; the sides fall off with distance.
function strokeLevel(points, x, y, ms, brush, radius) {
  const { tail, twinkle } = brush;
  if (points[0].t > ms) return 0;
  let best = 0;
  const first = Math.max(0, firstAtOrAfter(points, ms - tail) - 1);
  const r2 = radius * radius;
  if (points.length === 1) {
    const age = ms - points[0].t;
    if (age > tail) return 0;
    const d2 = (x - points[0].x) ** 2 + (y - points[0].y) ** 2;
    return Math.exp(-d2 / r2) * (1 - age / tail) ** 1.5;
  }
  for (let i = first; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (a.t > ms) break;
    // Where along the segment the finger was by `ms`.
    const span = Math.max(1, b.t - a.t);
    const reach = Math.min(1, (ms - a.t) / span);
    const dx = (b.x - a.x) * reach;
    const dy = (b.y - a.y) * reach;
    const len2 = dx * dx + dy * dy;
    const px = x - a.x;
    const py = y - a.y;
    const s = len2 > 0 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
    const d2 = (px - dx * s) ** 2 + (py - dy * s) ** 2;
    if (d2 > r2 * 9) continue;
    // The time the finger passed the nearest place on this segment.
    const passed = a.t + span * reach * s;
    const age = ms - passed;
    if (age < 0 || age > tail) continue;
    let level = Math.exp(-d2 / r2) * (1 - age / tail) ** 1.5;
    if (twinkle) level *= 0.35 + 0.65 * hash01(Math.round(x * 3), Math.round(y * 3), Math.floor(ms / 70));
    if (level > best) best = level;
  }
  return best;
}

function plainLevel(take, x, y, ms, scale) {
  const brush = BRUSH[take.brush] || BRUSH.trail;
  const radius = brush.radius * scale;
  let best = 0;
  for (const event of take.events) {
    let level = 0;
    if (event.kind === 'stroke') {
      const points = event.points;
      if (ms < points[0].t || ms > points[points.length - 1].t + brush.tail) continue;
      level = strokeLevel(points, x, y, ms, brush, radius);
    } else if (event.kind === 'tap') {
      const age = ms - event.t;
      if (age < 0 || age > RIPPLE_MS) continue;
      const ring = RIPPLE_SPEED * scale * age / 1000;
      const d = Math.hypot(x - event.x, y - event.y);
      const w = RIPPLE_WIDTH * scale * (take.brush === 'glow' ? 1.8 : 1);
      level = Math.exp(-(((d - ring) / w) ** 2)) * (1 - age / RIPPLE_MS);
    } else if (event.kind === 'hold') {
      if (ms < event.t0) continue;
      level = ms <= event.t1 ? 1 : ms - event.t1 < HOLD_FADE_MS ? 1 - (ms - event.t1) / HOLD_FADE_MS : 0;
    }
    if (level > best) best = level;
  }
  return best;
}

/**
 * The light of a take under one artwork point at `tMs`: `{ rgb, level }`.
 * `fold` and `centre` override the take's own (a picture names its fold);
 * `diag` the size everything scales with. `level` is 0 where nothing is lit.
 */
export function takeSample(take, point, tMs, { fold = null, centre = null, diag = null } = {}) {
  const dark = { rgb: [0, 0, 0], level: 0 };
  if (!take || !Number.isFinite(point?.x) || !Number.isFinite(point?.y) || !Number.isFinite(tMs) || tMs < 0) return dark;
  const turns = cleanFold(fold ?? take.fold);
  const c = centre || take.centre || { x: 0, y: 0 };
  const scale = diag || take.diag || DEFAULT_DIAG;
  let best = 0;
  for (let k = 0; k < turns; k += 1) {
    const angle = (2 * Math.PI * k) / turns;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = point.x - c.x;
    const dy = point.y - c.y;
    const level = plainLevel(take, c.x + dx * cos - dy * sin, c.y + dx * sin + dy * cos, tMs, scale);
    if (level > best) best = level;
    if (best >= 1) break;
  }
  if (best <= 0.002) return dark;
  const [r, g, b] = take.colour;
  return { rgb: [Math.round(r * best), Math.round(g * best), Math.round(b * best)], level: best };
}

/**
 * What a take overlay's picture shows under one artwork point at `seconds`:
 * `{ rgb, level }` (never null; black where it is dark). A take plays on its
 * own length, over and over (`every` 0) or once every `every` seconds.
 */
export function takePictureSample(picture, point, seconds = 0) {
  const take = takeById(picture?.takeId);
  if (!take) return { rgb: [0, 0, 0], level: 0 };
  const options = { fold: picture.fold, centre: picture.centre || null };
  if (take.live) return takeSample(take, point, seconds * 1000, options);
  const period = takePeriodSeconds(picture, take);
  const local = (((seconds % period) + period) % period) * 1000;
  return takeSample(take, point, local, options);
}

const WHITE_LIGHT = [255, 255, 255];

/** A small SVG of a take's strokes, as a CSS background (a thumbnail for its tile). */
export function takeThumbnail(take) {
  const [r, g, b] = take?.colour || TAKE_COLOURS[0].rgb;
  const ink = `rgb(${r},${g},${b})`;
  const white = (alpha) => `rgba(${WHITE_LIGHT.join(',')},${alpha})`; // LED light, not UI colour
  const glow = `radial-gradient(circle closest-side, ${white(0.55)}, ${white(0)} 80%)`;
  if (!take) return glow;
  const xs = [], ys = [];
  for (const event of take.events) {
    for (const p of event.kind === 'stroke' ? event.points : [event]) { if (Number.isFinite(p.x)) { xs.push(p.x); ys.push(p.y); } }
  }
  if (!xs.length) return glow;
  const min = { x: Math.min(...xs), y: Math.min(...ys) };
  const span = Math.max(1, Math.max(...xs) - min.x, Math.max(...ys) - min.y);
  const at = (x, y) => `${(6 + ((x - min.x) / span) * 48).toFixed(1)},${(6 + ((y - min.y) / span) * 48).toFixed(1)}`;
  const strokes = take.events.map(event => {
    if (event.kind === 'stroke') return `<polyline points='${event.points.map(p => at(p.x, p.y)).join(' ')}' fill='none' stroke='${ink}' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/>`;
    if (event.kind === 'tap') return `<circle cx='${at(event.x, event.y).split(',')[0]}' cy='${at(event.x, event.y).split(',')[1]}' r='7' fill='none' stroke='${ink}' stroke-width='1.5'/>`;
    return '';
  }).join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 60 60'>${strokes}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / contain no-repeat, ${glow}`;
}
