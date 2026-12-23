import test from 'node:test';
import assert from 'node:assert/strict';

import { ledLight } from './previewVisuals.js';

test('a fading LED keeps its colour and only loses strength, down to nothing', () => {
  assert.deepEqual(ledLight({ r: 200, g: 100, b: 0 }), { color: 'rgb(255 128 0)', level: 200 / 255 });
  let last = Infinity;
  for (let peak = 255; peak >= 0; peak -= 1) {
    const { level } = ledLight({ r: peak, g: 0, b: 0 });
    assert.ok(level < last && last - level < 0.01 || last === Infinity, `no step at ${peak}`);
    last = level;
  }
  assert.equal(last, 0);
});

test('an LED the frame does not hold has no light, unlike a dark one', () => {
  assert.equal(ledLight(undefined), null);
  assert.equal(ledLight({ r: 0, g: 0, b: 0 }).level, 0);
});
