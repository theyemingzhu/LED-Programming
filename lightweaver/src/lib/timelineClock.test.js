import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceTime, displayTime, previousMomentTime, nextMomentTime } from './timelineClock.js';

const moments = [{ startMs: 0, lengthMs: 10000 }, { startMs: 10000, lengthMs: 20000 }];

test('time runs on past the end for repeat and wraps for display', () => {
  const r = advanceTime(29900, 200, { totalMs: 30000 });
  assert.equal(r.tMs, 30100);
  assert.equal(displayTime(r.tMs, 30000), 100);
});

test('hold stops at the end', () => {
  assert.deepEqual(advanceTime(29900, 500, { totalMs: 30000, end: 'hold' }), { tMs: 30000, ended: true });
  assert.equal(displayTime(40000, 30000, 'hold'), 30000);
});

test('looping one Moment wraps inside it', () => {
  const loop = { startMs: 10000, endMs: 30000 };
  assert.equal(advanceTime(29900, 300, { totalMs: 30000, loop }).tMs, 10200);
  assert.equal(advanceTime(0, 100, { totalMs: 30000, loop }).tMs, 10100);
});

test('previous and next Moment', () => {
  assert.equal(previousMomentTime(moments, 15000), 10000);
  assert.equal(previousMomentTime(moments, 10500), 0);
  assert.equal(previousMomentTime(moments, 500), 0);
  assert.equal(nextMomentTime(moments, 500), 10000);
  assert.equal(nextMomentTime(moments, 15000), 0);
});
