// The light of a day: soft in the daytime, bright from dusk, a low ember late at
// night. The card works this out by itself from its own clock, with no phone near
// and nothing asked of the internet. This file is the same sum in Studio, so the
// picture on the screen is what the piece does. The card's copy is
// firmware/lightweaver-controller/src/LightweaverDayLight.h, held to this one by
// its test. Contract: docs/day-light.md.

export const DAY_MINUTES = 1440;
/** A change of light takes this long, from the time it is set for. */
export const DAY_FADE_MINUTES = 30;
/** Two parts of the day are never closer than this. */
export const DAY_GAP_MINUTES = 60;
export const DAY_PARTS = Object.freeze(['morning', 'evening', 'night']);
export const DAY_PART_NAMES = Object.freeze({ morning: 'Morning', evening: 'Evening', night: 'Night' });
/** How bright, of the brightness the owner has set, and how far the colors go to ember. */
export const DAY_LEVELS = Object.freeze({
  off: Object.freeze({ name: 'Off', level: 0, ember: 0 }),
  ember: Object.freeze({ name: 'Ember', level: 0.15, ember: 1 }),
  soft: Object.freeze({ name: 'Soft', level: 0.45, ember: 0 }),
  bright: Object.freeze({ name: 'Bright', level: 1, ember: 0 }),
});
export const DEFAULT_DAY = Object.freeze({
  on: true,
  morning: Object.freeze({ at: 7 * 60, level: 'soft' }),
  evening: Object.freeze({ at: 18 * 60, level: 'bright', sun: false }),
  night: Object.freeze({ at: 22 * 60 + 30, level: 'ember' }),
  place: null,
});

const wrap = minutes => ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
const isMinute = value => Number.isInteger(value) && value >= 0 && value < DAY_MINUTES;
/** Minutes from one time of day forward to another. */
export const minutesUntil = (from, to) => wrap(to - from);

/** The parts in the order they come, each at least an hour after the one before. */
export function dayFits(day) {
  const gaps = [
    minutesUntil(day.morning.at, day.evening.at), minutesUntil(day.evening.at, day.night.at), minutesUntil(day.night.at, day.morning.at),
  ];
  return gaps.every(gap => gap >= DAY_GAP_MINUTES) && gaps.reduce((sum, gap) => sum + gap, 0) === DAY_MINUTES;
}

/** A day the card would take, or null. */
export function cleanDay(value) {
  if (!value || typeof value !== 'object') return null;
  const part = name => {
    const { at, level } = value[name] || {};
    return isMinute(at) && Object.hasOwn(DAY_LEVELS, level) ? { at, level } : null;
  };
  const [morning, evening, night] = DAY_PARTS.map(part);
  if (!morning || !evening || !night) return null;
  const { lat, lon } = value.place || {};
  const place = Number.isInteger(lat) && Number.isInteger(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  const day = { on: value.on === true, morning, evening: { ...evening, sun: value.evening.sun === true && place !== null }, night, place };
  return dayFits(day) ? day : null;
}

/** Move one part. It stops an hour short of its neighbours instead of passing them. */
export function movePart(day, name, at) {
  const index = DAY_PARTS.indexOf(name);
  const before = day[DAY_PARTS[(index + 2) % 3]].at;
  const after = day[DAY_PARTS[(index + 1) % 3]].at;
  const room = minutesUntil(before, after);
  const wanted = minutesUntil(before, wrap(Math.round(at)));
  const inside = wanted < room;
  // Outside its own stretch of the day, it goes to whichever end is nearer.
  const past = inside ? wanted : wanted - room < DAY_MINUTES - wanted ? room : 0;
  const kept = Math.min(room - DAY_GAP_MINUTES, Math.max(DAY_GAP_MINUTES, past));
  return { ...day, [name]: { ...day[name], at: wrap(before + kept) } };
}

/** Minutes after UTC midnight that the sun sets, or null where it does not set that day. */
export function sunsetUtcMinutes(epochSeconds, { lat, lon }) {
  const rad = Math.PI / 180;
  const daysSince2000 = Math.floor(epochSeconds / 86400) - 10957;
  const turn = 2 * Math.PI * ((daysSince2000 % 365.2425) + 0.5) / 365.2425;
  const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(turn) - 0.032077 * Math.sin(turn)
    - 0.014615 * Math.cos(2 * turn) - 0.040849 * Math.sin(2 * turn));
  const tilt = 0.006918 - 0.399912 * Math.cos(turn) + 0.070257 * Math.sin(turn)
    - 0.006758 * Math.cos(2 * turn) + 0.000907 * Math.sin(2 * turn)
    - 0.002697 * Math.cos(3 * turn) + 0.00148 * Math.sin(3 * turn);
  const up = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(tilt)) - Math.tan(lat * rad) * Math.tan(tilt);
  if (!(up >= -1 && up <= 1)) return null;
  return 720 - 4 * (lon - Math.acos(up) / rad) - equation;
}

/** The clock's distance from UTC at a moment. `offsets` is [[from, minutes], ...], oldest first. */
export function offsetAt(offsets, epochSeconds) {
  let minutes = offsets?.[0]?.[1] ?? 0;
  for (const [from, value] of offsets || []) if (epochSeconds >= from) minutes = value;
  return minutes;
}

/** When the evening starts that day: the time set, or sunset kept an hour inside its neighbours. */
export function eveningAt(day, epochSeconds, offsetMinutes) {
  if (!day.evening.sun || !day.place) return day.evening.at;
  // The sunset of the local day, looked up at its noon.
  const localMidnight = Math.floor((epochSeconds + offsetMinutes * 60) / 86400) * 86400 - offsetMinutes * 60;
  const utc = sunsetUtcMinutes(localMidnight + 43200, day.place);
  if (utc === null) return day.evening.at;
  return movePart(day, 'evening', wrap(Math.floor(utc + offsetMinutes + 0.5))).evening.at;
}

const ease = t => t * t * (3 - 2 * t);

/** The light at a time of day (minutes, may be a fraction). `evening` is that day's evening start. */
export function dayLightAt(day, minutes, evening = day.evening.at) {
  const starts = [day.morning.at, evening, day.night.at];
  let index = 0;
  let since = DAY_MINUTES;
  starts.forEach((at, i) => { const past = wrap(minutes - at); if (past < since) { since = past; index = i; } });
  const now = DAY_LEVELS[day[DAY_PARTS[index]].level];
  const before = DAY_LEVELS[day[DAY_PARTS[(index + 2) % 3]].level];
  const t = ease(Math.min(1, since / DAY_FADE_MINUTES));
  const mix = key => before[key] + (now[key] - before[key]) * t;
  return { part: DAY_PARTS[index], level: mix('level'), ember: mix('ember'), next: DAY_PARTS[(index + 1) % 3], nextAt: starts[(index + 1) % 3] };
}

/** One light turned toward ember. Its movement stays; it never draws more than it did. */
export function emberPixel([r, g, b], amount) {
  const w = Math.round(Math.min(1, Math.max(0, amount)) * 256);
  if (w === 0) return [r, g, b];
  // 255 + 92 + 20 = 367: the ember carries the light's own total, up to its own brightest.
  const v = Math.min(Math.max(r, g, b), Math.floor((r + g + b) * 255 / 367));
  const to = [v, Math.floor(v * 92 / 255), Math.floor(v * 20 / 255)];
  return [r, g, b].map((value, i) => (value * (256 - w) + to[i] * w) >> 8);
}

// ---- the time a phone or computer hands the piece ----

const offsetNow = ms => -new Date(ms).getTimezoneOffset();
const AHEAD_DAYS = 3 * 366;
const MAX_OFFSETS = 7;
export const CLOCK_FINE_SECONDS = 20;

/** Now, and every change of the clocks for the next three years, from this device. */
export function deviceTime(nowMs = Date.now(), offsetOf = offsetNow) {
  const offsets = [[0, offsetOf(nowMs)]];
  let from = nowMs;
  for (let d = 1; d <= AHEAD_DAYS && offsets.length < MAX_OFFSETS; d += 1) {
    const to = nowMs + d * 86400000;
    const before = offsets[offsets.length - 1][1];
    if (offsetOf(to) !== before) {
      let low = from; let high = to;
      while (high - low > 1000) { const mid = (low + high) / 2; if (offsetOf(mid) === before) low = mid; else high = mid; }
      offsets.push([Math.round(high / 60000) * 60, offsetOf(to)]);
    }
    from = to;
  }
  return { epoch: Math.round(nowMs / 1000), offsets };
}

/** True when a piece that follows the day should be handed the time. */
export function needsTime(clock, nowMs = Date.now(), offsetOf = offsetNow) {
  if (!clock || typeof clock !== 'object') return false;
  if (clock.known !== true) return true;
  return Math.abs(Number(clock.epoch) - nowMs / 1000) > CLOCK_FINE_SECONDS || Number(clock.offset) !== offsetOf(nowMs);
}

// ---- words ----

export function timeWords(minutes, locale) {
  const at = wrap(Math.round(minutes));
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(at * 60000));
}

const NOW_WORDS = { off: 'Resting', ember: 'A low ember', soft: 'Soft', bright: 'Bright' };

/** What a piece that follows the day is doing, for its status line. '' when it does not. */
export function dayStatusWords(report, locale) {
  if (!report?.on) return '';
  if (!report.known) return 'Lost the time';
  if (report.held) return `As you set it until ${timeWords(report.nextAt, locale)}`;
  return `${NOW_WORDS[report.light] || 'Following the day'} until ${timeWords(report.nextAt, locale)}`;
}
