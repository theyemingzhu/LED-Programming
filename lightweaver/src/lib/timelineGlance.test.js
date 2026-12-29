import test from 'node:test';
import assert from 'node:assert/strict';
import { atRealPace, easeFrame, glanceLength, glanceRate } from './timelineGlance.js';

const minute = 60_000;

test('an evening takes 20 seconds, and a short show is not slowed down', () => {
  assert.equal(glanceLength(180 * minute, 24), 20_000);
  assert.equal(glanceRate(180 * minute, 24), 540);
  assert.equal(glanceLength(8_000, 3), 8_000);
  assert.equal(glanceRate(8_000, 3), 1);
  assert.equal(glanceLength(0, 0), 0);
});

test('a very full show takes longer rather than flash past', () => {
  assert.equal(glanceLength(180 * minute, 100), 40_000);
});

test('patterns keep their own pace', () => {
  assert.deepEqual(atRealPace({ a: null, b: 1, tA: 900, tB: 900 }, 3), { a: null, b: 1, tA: 3, tB: 3 });
  assert.equal(atRealPace(null, 3), null);
});

test('one picture eases into the next, so nothing flashes', () => {
  const dark = new Map([['s', { leds: [{ r: 0, g: 0, b: 0 }] }]]);
  const bright = new Map([['s', { leds: [{ r: 200, g: 100, b: 0 }] }]]);
  const { r } = easeFrame(dark, bright, 33).get('s').leds[0];
  assert.ok(r > 0 && r < 40, String(r));
  assert.ok(easeFrame(dark, bright, 2000).get('s').leds[0].r > 199);
  assert.equal(easeFrame(null, bright, 33), bright);
});
