import test from 'node:test';
import assert from 'node:assert/strict';
import { sliderValue, sliderShare } from './fieldSlider.js';

test('sliderValue maps a drag along the slider to the field range and step', () => {
  assert.equal(sliderValue({ x: 0, width: 100, min: 0, max: 255, step: '1' }), 0);
  assert.equal(sliderValue({ x: 100, width: 100, min: 0, max: 255, step: '1' }), 255);
  assert.equal(sliderValue({ x: 50, width: 100, min: 0, max: 10, step: '0.5' }), 5);
  assert.equal(sliderValue({ x: 33, width: 100, min: 0, max: 1, step: '0.1' }), 0.3);
  assert.equal(sliderValue({ x: -20, width: 100, min: 10, max: 20, step: '1' }), 10);
  assert.equal(sliderValue({ x: 500, width: 100, min: 10, max: 20, step: '1' }), 20);
});

test('sliderShare places the thumb', () => {
  assert.equal(sliderShare(5, 0, 10), 0.5);
  assert.equal(sliderShare(-1, 0, 10), 0);
  assert.equal(sliderShare(NaN, 0, 10), 0);
});
