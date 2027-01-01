import test from 'node:test';
import assert from 'node:assert/strict';

import {
  activeLedCoreAlpha,
  ledIntensity,
  previewTouchSegments,
  restingLedAlpha,
  restingLedColor,
  visiblePreviewStrips,
} from './previewVisuals.js';
import { fitPreviewViewBox } from './patternPiecePreview.js';
import { withTwinSegments } from './stripTwins.js';

test('unchanged visibility retains strip geometry, while explicit hide and replacement take effect', () => {
  const strips = [{ id: 'one' }, { id: 'two' }];
  assert.equal(visiblePreviewStrips(strips), strips);
  assert.equal(visiblePreviewStrips(strips, {}), strips);
  assert.equal(visiblePreviewStrips(strips, { two: false, other: true }), strips);
  assert.deepEqual(visiblePreviewStrips(strips, { two: true }), [strips[0]]);
  assert.deepEqual(visiblePreviewStrips(strips, { one: true, two: true }), []);
  const changed = [{ id: 'one', pts: [{ x: 1, y: 5 }] }, strips[1]];
  assert.equal(visiblePreviewStrips(changed), changed);
});

test('touch targets share the exact preview bounds across hidden, moved and mirrored lights', () => {
  const strip = { id: 'line', pixels: [{ x: 0, y: 2 }, { x: 1, y: 2 }] };
  const twin = { id: 'copy', twinOf: 'line', pixels: [{ x: 7, y: 9 }, { x: 8, y: 9 }] };
  const touch = previewTouchSegments([strip], [twin]);
  assert.equal(touch[0], strip);
  assert.equal(touch[1].pixels[0].stripId, 'line');
  assert.equal(fitPreviewViewBox(touch), fitPreviewViewBox(withTwinSegments([strip], [twin])));
  assert.notEqual(fitPreviewViewBox(touch), fitPreviewViewBox(previewTouchSegments([strip], [])));
  const moved = { ...twin, pixels: [{ x: 44, y: 9 }] };
  assert.notEqual(fitPreviewViewBox(touch), fitPreviewViewBox(previewTouchSegments([strip], [moved])));
  assert.deepEqual(previewTouchSegments([], [twin]), []);
});

test('unlit preview LEDs render as dim hardware instead of active white pixels', () => {
  const off = { r: 0, g: 0, b: 0 };
  const lit = { r: 255, g: 180, b: 90 };

  assert.equal(ledIntensity(off), 0);
  assert.equal(activeLedCoreAlpha(off), 0);
  assert.ok(restingLedAlpha(off) < 0.16);
  assert.match(restingLedColor(off), /^rgba\(70, 90, 118,/);

  assert.ok(ledIntensity(lit) > 0.9);
  assert.ok(activeLedCoreAlpha(lit) > 0.5);
  assert.ok(restingLedAlpha(lit) < activeLedCoreAlpha(lit));
});
