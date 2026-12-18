import test from 'node:test';
import assert from 'node:assert/strict';
import { clearSwatchTrial, getSwatchTrial, setSwatchTrial, subscribeSwatchTrial, withSwatchTrial } from './swatchTrial.js';
import { speedWord, swatchMotionLine } from './swatchWords.js';

const state = () => ({
  version: 3, activeId: 'g1', swatches: {},
  groupings: [{ id: 'g1', name: 'A', stripLooks: {}, layers: [{ id: 'l1', name: 'L', mirrorOf: null, look: { swatchId: 'plasma' }, children: [{ stripId: 's1' }] }] }],
});

test('the store notifies on change only and clears', () => {
  let calls = 0;
  const off = subscribeSwatchTrial(() => { calls += 1; });
  const tried = { groupingId: 'g1', kind: 'layer', targetId: 'l1', swatchId: 'rainbow' };
  setSwatchTrial(tried);
  setSwatchTrial({ ...tried });
  assert.equal(calls, 1);
  assert.equal(getSwatchTrial().swatchId, 'rainbow');
  clearSwatchTrial();
  clearSwatchTrial();
  assert.equal(calls, 2);
  assert.equal(getSwatchTrial(), null);
  setSwatchTrial({ kind: 'bogus', targetId: 'x', swatchId: 'y' });
  assert.equal(getSwatchTrial(), null);
  off();
});

test('a tried swatch stands in for the look without touching the real state', () => {
  const real = state();
  const before = JSON.stringify(real);
  const shown = withSwatchTrial(real, { groupingId: 'g1', kind: 'layer', targetId: 'l1', swatchId: 'rainbow' });
  assert.equal(shown.groupings[0].layers[0].look.swatchId, 'rainbow');
  assert.equal(JSON.stringify(real), before);
  const strip = withSwatchTrial(real, { groupingId: 'g1', kind: 'strip', targetId: 's1', swatchId: 'rainbow' });
  assert.equal(strip.groupings[0].stripLooks.s1.swatchId, 'rainbow');
  assert.equal(withSwatchTrial(real, null), real);
});

test('a motion line is built from speed, feel and sound', () => {
  assert.equal(speedWord(0.3), 'Drifts slowly');
  assert.equal(speedWord(3), 'Moves quickly');
  assert.equal(swatchMotionLine({ speed: 1 }), 'Moves steadily.');
  assert.equal(swatchMotionLine({ speed: 0.4, feel: 'breathe', react: 'pulse' }), 'Drifts slowly, breathes gently, answers sound (pulse).');
  assert.equal(swatchMotionLine({ patternId: 'aurora', speed: 1 }), 'One wave every 4.6 s, restless.');
  assert.equal(swatchMotionLine({ patternId: 'aurora', speed: 0.19, feel: 'breathe' }), 'One wave every 24 s, calm, breathes gently.');
});
