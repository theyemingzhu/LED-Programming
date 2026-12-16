import test from 'node:test';
import assert from 'node:assert/strict';
import { decimalsOf, stepValue, scrubValue } from './fieldFeel.js';

test('decimalsOf counts the places a step has', () => {
  assert.equal(decimalsOf(1), 0);
  assert.equal(decimalsOf(0.5), 1);
  assert.equal(decimalsOf(0.001), 3);
});

test('stepValue goes by the field step, ten steps with Shift, clamped', () => {
  assert.equal(stepValue({ value: 5, step: '1', min: 1, max: 100, direction: 1 }), 6);
  assert.equal(stepValue({ value: 5, step: '1', min: 1, max: 100, direction: 1, shift: true }), 15);
  assert.equal(stepValue({ value: 5, step: '1', min: 1, max: 100, direction: -1, shift: true }), 1);
  assert.equal(stepValue({ value: 95, step: '1', min: 1, max: 100, direction: 1, shift: true }), 100);
});

test('stepValue uses a tenth of a step for Alt, only with decimals', () => {
  assert.equal(stepValue({ value: 1, step: '0.5', min: 0, max: 10, direction: 1, alt: true }), 1.05);
  assert.equal(stepValue({ value: 5, step: '1', min: 0, max: 10, direction: 1, alt: true }), 6);
});

test('stepValue has no rounding noise and no limits means free', () => {
  assert.equal(stepValue({ value: 0.1, step: '0.1', min: NaN, max: NaN, direction: 1 }), 0.2);
  assert.equal(stepValue({ value: -3, step: null, min: NaN, max: NaN, direction: -1 }), -4);
});

test('scrubValue moves a step per four pixels and Shift is ten times that', () => {
  assert.equal(scrubValue({ start: 10, dx: 8, step: 1, min: 1, max: 100 }), 12);
  assert.equal(scrubValue({ start: 10, dx: 8, step: 1, min: 1, max: 100, fast: true }), 30);
  assert.equal(scrubValue({ start: 10, dx: -400, step: 1, min: 1, max: 100 }), 1);
  assert.equal(scrubValue({ start: 1, dx: 8, step: 0.5, min: 0, max: 10 }), 2);
});
