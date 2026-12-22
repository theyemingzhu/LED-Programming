import test from 'node:test';
import assert from 'node:assert/strict';
import { PACE_STEPS, createLatestSender, paceFromSlider, sliderFromPace } from './clientPace.js';

test('the slider runs from a quarter to double with 1x in the middle', () => {
  assert.equal(paceFromSlider(-PACE_STEPS), 0.25);
  assert.equal(paceFromSlider(0), 1);
  assert.equal(paceFromSlider(PACE_STEPS), 2);
  assert.equal(sliderFromPace(0.25), -PACE_STEPS);
  assert.equal(sliderFromPace(1), 0);
  assert.equal(sliderFromPace(2), PACE_STEPS);
  assert.equal(paceFromSlider(sliderFromPace(0.5)), 0.5);
});

test('speeds outside the slider pin to its ends and the card limits are kept', () => {
  assert.equal(sliderFromPace(0.05), -PACE_STEPS);
  assert.equal(sliderFromPace(3), PACE_STEPS);
  assert.equal(paceFromSlider(-PACE_STEPS, 0.5, 1.5), 0.5);
  assert.equal(paceFromSlider(PACE_STEPS, 0.5, 1.5), 1.5);
});

test('a drag sends one at a time and always ends on the last value', async () => {
  const timers = [];
  const sent = [];
  let release;
  const sender = createLatestSender(value => { sent.push(value); return new Promise(resolve => { release = resolve; }); },
    { setTimer: run => { timers.push(run); return timers.length; }, clearTimer: () => {} });
  sender.push(0.9);
  sender.push(0.8);
  assert.equal(timers.length, 1);
  const first = timers.shift()();
  sender.push(0.7);
  sender.push(0.6);
  assert.equal(timers.length, 0, 'nothing is armed while one is in flight');
  release();
  await first;
  const second = timers.shift()();
  release(false); // busy elsewhere: the value is asked again
  await second;
  const third = timers.shift()();
  release();
  await third;
  assert.deepEqual(sent, [0.8, 0.6, 0.6]);
  assert.equal(sender.busy(), false);
});
