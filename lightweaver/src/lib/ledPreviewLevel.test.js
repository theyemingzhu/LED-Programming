import test from 'node:test';
import assert from 'node:assert/strict';
import { LED_PREVIEW_LEVELS, ledPreviewLevel, ledPreviewStep, nextLightStep } from './ledPreviewLevel.js';

test('three preview steps, 2 by default and for anything unknown', () => {
  assert.deepEqual(LED_PREVIEW_LEVELS.map(level => level.id), ['low', 'normal', 'high']);
  assert.equal(ledPreviewLevel('nope').id, 'normal');
  assert.equal(ledPreviewLevel(null).id, 'normal');
  assert.equal(ledPreviewLevel('medium').id, 'low');
  assert.ok(ledPreviewLevel('low').glow < ledPreviewLevel('high').glow);
  assert.equal(ledPreviewStep('high'), 3);
});

test('Light steps off, 1, 2, 3 and back to off', () => {
  let state = { shown: false, level: 'high' };
  const seen = [];
  for (let i = 0; i < 4; i += 1) { state = nextLightStep(state); seen.push(state.shown ? ledPreviewStep(state.level) : 0); }
  assert.deepEqual(seen, [1, 2, 3, 0]);
});
