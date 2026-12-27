import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAY, cleanDay, dayFits, dayLightAt, dayStatusWords, deviceTime, emberPixel, eveningAt, movePart, needsTime, offsetAt, sunsetUtcMinutes,
} from './dayLight.js';
import { keepTime } from './pieceDay.js';

const at = (h, m = 0) => h * 60 + m;
const austin = { lat: 30, lon: -98 };
const seconds = iso => Date.parse(iso) / 1000;

test('a usual day: soft, bright by dusk, ember late at night', () => {
  const light = minutes => { const now = dayLightAt(DEFAULT_DAY, minutes); return { ...now, level: Number(now.level.toFixed(6)) }; };
  assert.deepEqual([light(at(12)).part, light(at(12)).level, light(at(12)).ember], ['morning', 0.45, 0]);
  assert.equal(light(at(18)).level, 0.45);
  assert.equal(light(at(18, 30)).level, 1);
  assert.deepEqual([light(at(23)).level, light(at(23)).ember], [0.15, 1]);
  assert.deepEqual([light(at(3)).part, light(at(3)).level, light(at(3)).nextAt], ['night', 0.15, at(7)]);
});

test('the light never jumps, at any minute of any day', () => {
  for (const day of [DEFAULT_DAY, { ...DEFAULT_DAY, night: { at: at(1), level: 'off' }, evening: { at: at(23, 30), level: 'bright', sun: false } }]) {
    let last = dayLightAt(day, 1439);
    for (let m = 0; m < 1440; m += 1) {
      const now = dayLightAt(day, m);
      assert.ok(Math.abs(now.level - last.level) < 0.06 && Math.abs(now.ember - last.ember) < 0.06, `minute ${m}`);
      last = now;
    }
  }
});

test('sunset is close to the almanac, and the evening follows it through the year', () => {
  // Austin, 21 June and 25 December; London, 21 June.
  const near = (value, want) => assert.ok(Math.abs(value - want) <= 4, `${value} is not near ${want}`);
  near(sunsetUtcMinutes(seconds('2026-06-21T18:00Z'), austin) - 300, at(20, 36));
  near(sunsetUtcMinutes(seconds('2026-12-25T18:00Z'), austin) - 360, at(17, 38));
  near(sunsetUtcMinutes(seconds('2026-06-21T12:00Z'), { lat: 51, lon: 0 }) + 60, at(21, 20));
  assert.equal(sunsetUtcMinutes(seconds('2026-06-21T12:00Z'), { lat: 80, lon: 0 }), null);
  const day = { ...DEFAULT_DAY, place: austin, evening: { ...DEFAULT_DAY.evening, sun: true } };
  near(eveningAt(day, seconds('2026-06-21T18:00Z'), -300), at(20, 36));
  // All of one local day has one sunset, however late in UTC it is.
  assert.equal(eveningAt(day, seconds('2026-06-22T04:30Z'), -300), eveningAt(day, seconds('2026-06-21T06:00Z'), -300));
  // A far north evening stops an hour before the night, and falls back to the set time when the sun never sets.
  assert.equal(eveningAt({ ...day, place: { lat: 63, lon: 10 } }, seconds('2026-06-21T12:00Z'), 120), at(21, 30));
  assert.equal(eveningAt({ ...day, place: { lat: 80, lon: 10 } }, seconds('2026-06-21T12:00Z'), 120), at(18));
});

test('a part moves up to an hour from its neighbours, never past them', () => {
  assert.equal(movePart(DEFAULT_DAY, 'night', at(0, 30)).night.at, at(0, 30));
  assert.equal(movePart(DEFAULT_DAY, 'night', at(17)).night.at, at(19));
  assert.equal(movePart(DEFAULT_DAY, 'night', at(9)).night.at, at(6));
  assert.equal(movePart(DEFAULT_DAY, 'morning', at(17, 55)).morning.at, at(17));
  for (let m = 0; m < 1440; m += 7) for (const part of ['morning', 'evening', 'night']) assert.ok(dayFits(movePart(DEFAULT_DAY, part, m)));
});

test('a day that does not fit is refused, and sunset needs a place', () => {
  assert.deepEqual(cleanDay(DEFAULT_DAY), DEFAULT_DAY);
  assert.equal(cleanDay({ ...DEFAULT_DAY, night: { at: at(18, 20), level: 'ember' } }), null);
  assert.equal(cleanDay({ ...DEFAULT_DAY, night: { at: at(12), level: 'ember' } }), null);
  assert.equal(cleanDay({ ...DEFAULT_DAY, night: { at: at(22), level: 'loud' } }), null);
  assert.equal(cleanDay({ ...DEFAULT_DAY, evening: { ...DEFAULT_DAY.evening, sun: true } }).evening.sun, false);
  assert.equal(cleanDay(null), null);
});

test('ember keeps the movement and never draws more', () => {
  assert.deepEqual(emberPixel([10, 20, 30], 0), [10, 20, 30]);
  for (const color of [[255, 255, 255], [0, 0, 255], [255, 80, 0], [3, 0, 0], [0, 0, 0], [90, 200, 10]]) {
    for (const amount of [0.3, 0.7, 1]) {
      const out = emberPixel(color, amount);
      assert.ok(out[0] + out[1] + out[2] <= color[0] + color[1] + color[2]);
    }
    const [r, g, b] = emberPixel(color, 1);
    assert.ok(r >= g && g >= b);
  }
});

test('the time carries the next clock changes, to the minute', () => {
  const springs = seconds('2027-03-14T08:00:00Z');
  const autumn = seconds('2027-11-07T07:00:00Z');
  const chicago = ms => (ms / 1000 >= springs && ms / 1000 < autumn ? -300 : -360);
  const time = deviceTime(Date.parse('2026-12-25T07:00:00Z'), chicago);
  assert.deepEqual(time.offsets, [[0, -360], [springs, -300], [autumn, -360]]);
  assert.equal(offsetAt(time.offsets, springs - 1), -360);
  assert.equal(offsetAt(time.offsets, springs), -300);
});

test('a piece is handed the time only when it needs it', async () => {
  const now = Date.parse('2026-12-25T07:00:00Z');
  const utc = () => 0;
  assert.equal(needsTime(null, now, utc), false);
  assert.equal(needsTime({ known: false }, now, utc), true);
  assert.equal(needsTime({ known: true, epoch: now / 1000 + 5, offset: 0 }, now, utc), false);
  assert.equal(needsTime({ known: true, epoch: now / 1000 + 90, offset: 0 }, now, utc), true);
  assert.equal(needsTime({ known: true, epoch: now / 1000, offset: 60 }, now, utc), true);
  const wrote = [];
  const connect = async () => ({ keepTime: async (target, options) => { wrote.push([target, options.deliberate]); return { on: true, known: true }; } });
  const piece = { host: 'a.local', cardId: 'lw-1', capabilities: { dayLight: 1 }, day: { on: true, known: false } };
  assert.equal(await keepTime({ piece, connect }), null);
  assert.deepEqual(await keepTime({ piece, connect, deliberate: true }), { on: true, known: true });
  assert.deepEqual(wrote[0], [piece, true]);
  await assert.rejects(keepTime({ piece, connect, deliberate: true, current: () => false }));
  await assert.rejects(keepTime({ piece, connect, deliberate: true, signal: AbortSignal.abort() }));
  assert.equal(await keepTime({ piece: { ...piece, day: { on: false, known: false } }, connect }), null);
  assert.equal(await keepTime({ piece: { ...piece, capabilities: {} }, connect }), null);
  assert.equal(wrote.length, 1);
  assert.equal(await keepTime({ piece, connect: async () => { throw new Error('gone'); } }), null);
});

test('the status line says what the piece is doing and until when', () => {
  const report = { on: true, known: true, light: 'ember', nextAt: at(7) };
  assert.match(dayStatusWords(report, 'en-US'), /^A low ember until 7:00\sAM$/);
  assert.match(dayStatusWords({ ...report, held: true }, 'en-US'), /^As you set it until 7:00\sAM$/);
  assert.equal(dayStatusWords({ on: true, known: false }), 'Lost the time');
  assert.equal(dayStatusWords({ on: false }), '');
});
