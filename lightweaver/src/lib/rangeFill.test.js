import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeFillProps } from './rangeFill.js';

test('rangeFillProps places the value inside its range', () => {
  assert.equal(rangeFillProps(5, 0, 10).style['--fill'], '50%');
  assert.equal(rangeFillProps(0, -180, 180).style['--fill'], '50%');
  assert.equal(rangeFillProps(99, 0, 10).style['--fill'], '100%');
  assert.equal(rangeFillProps(-4, 0, 10).style['--fill'], '0%');
});

test('rangeFillProps draws nothing when the range or the value is unknown', () => {
  assert.deepEqual(rangeFillProps(5, 0, undefined), {});
  assert.deepEqual(rangeFillProps('', 0, 10), {});
  assert.deepEqual(rangeFillProps(3, 4, 4), {});
});
