import test from 'node:test';
import assert from 'node:assert/strict';
import { LIGHT_INPUTS, MAX_FLASHES_PER_SECOND, createAutoGain, createLevelFollower, inputBandNames, isLightInput } from './lightInputs.js';

test('every input names its three levels', () => {
  for (const input of LIGHT_INPUTS) assert.equal(input.bands.length, 3, input.id);
  assert.deepEqual(inputBandNames('brain'), ['Deep', 'Calm', 'Focus']);
  assert.deepEqual(inputBandNames('nope'), ['Bass', 'Mids', 'Highs']);
  assert.equal(isLightInput('camera'), true);
  assert.equal(isLightInput('test'), false);
});

test('the follower never rises more than 3 times a second, whatever the input does', () => {
  const follower = createLevelFollower({ riseS: 0.01, fallS: 0.01 });
  // A 10 Hz on/off input, the speed of an alpha wave, stepped at 120 Hz for 3 s.
  let rises = 0;
  let wasRising = false;
  let previous = 0;
  for (let i = 0; i < 360; i += 1) {
    const t = i / 120;
    const value = follower.step(Math.floor(t * 20) % 2 === 0 ? 1 : 0, t, 1 / 120);
    const rising = value > previous + 1e-9;
    if (rising && !wasRising) rises += 1;
    wasRising = rising;
    previous = value;
  }
  assert.ok(rises <= 3 * MAX_FLASHES_PER_SECOND + 1, `rose ${rises} times in 3 s`);
  assert.ok(rises >= 3, 'still follows the input');
});

test('auto gain scales to the recent peak and forgets it slowly', () => {
  const gain = createAutoGain({ memoryS: 10, floor: 0.01 });
  assert.equal(gain.step(0.5, 0.1), 1);
  assert.ok(Math.abs(gain.step(0.25, 0.1) - 0.5) < 0.01);
  for (let i = 0; i < 300; i += 1) gain.step(0.1, 0.1);
  assert.ok(gain.step(0.1, 0.1) > 0.9, 'a quiet minute becomes the new full range');
});
