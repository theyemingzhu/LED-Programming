import test from 'node:test';
import assert from 'node:assert/strict';
import { playheadTarget, timelineEnd } from './timelineKeys.js';

const moments = [{ startMs: 0, lengthMs: 4000 }, { startMs: 4000, lengthMs: 6000 }, { startMs: 10000, lengthMs: 5000 }];

test('Home and End go to the ends, End just inside the last Moment', () => {
  assert.equal(timelineEnd(moments), 15000);
  assert.equal(playheadTarget(moments, 7000, 'Home'), 0);
  assert.equal(playheadTarget(moments, 7000, 'End'), 14999);
});

test('arrows step to the previous and next Moment start', () => {
  assert.equal(playheadTarget(moments, 5000, 'ArrowRight'), 10000);
  assert.equal(playheadTarget(moments, 5000, 'ArrowLeft'), 4000);
  assert.equal(playheadTarget(moments, 4000, 'ArrowLeft'), 0);
  assert.equal(playheadTarget(moments, 4010, 'ArrowRight'), 10000);
});

test('no move at the edges or with nothing to play', () => {
  assert.equal(playheadTarget(moments, 12000, 'ArrowRight'), null);
  assert.equal(playheadTarget(moments, 0, 'ArrowLeft'), null);
  assert.equal(playheadTarget([], 0, 'Home'), null);
});
