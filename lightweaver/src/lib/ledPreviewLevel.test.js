import test from 'node:test';
import assert from 'node:assert/strict';
import { LED_PREVIEW_LEVELS, ledPreviewLevel } from './ledPreviewLevel.js';

test('four preview levels, Normal by default and for anything unknown', () => {
  assert.deepEqual(LED_PREVIEW_LEVELS.map(level => level.id), ['low', 'medium', 'normal', 'high']);
  assert.equal(ledPreviewLevel('nope').id, 'normal');
  assert.equal(ledPreviewLevel(null).id, 'normal');
  assert.ok(ledPreviewLevel('low').glow < ledPreviewLevel('high').glow);
});
