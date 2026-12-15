import test from 'node:test';
import assert from 'node:assert/strict';

import { buildKaleidoscopeCalibrationFrame } from './kaleidoscopeCalibration.js';

test('builds physical-order red frames across reverse, splits and inactive gaps', () => {
  const compiledWiring = {
    pixels: [
      { stripId: 'outer', sourceLed: 3 },
      { stripId: 'outer', sourceLed: 2 },
      { inactive: true, stripId: null, sourceLed: null },
      { stripId: 'inner', sourceLed: 0 },
      { stripId: 'outer', sourceLed: 0 },
      { stripId: 'outer', sourceLed: 1 },
    ],
  };
  assert.deepEqual(buildKaleidoscopeCalibrationFrame({
    compiledWiring,
    stripId: 'outer',
    pointIndices: [0, 2],
    selectedPointIndex: 1,
    pulse: 1,
  }), ['000000', 'ff0000', '000000', '000000', '800000', '000000']);
});

test('the selected point pulses between half and full red', () => {
  const compiledWiring = { pixels: [{ stripId: 'a', sourceLed: 0 }, { stripId: 'a', sourceLed: 1 }] };
  const at = pulse => buildKaleidoscopeCalibrationFrame({ compiledWiring, stripId: 'a', pointIndices: [0, 1], selectedPointIndex: 0, pulse });
  assert.deepEqual(at(0), ['800000', '800000']);
  assert.deepEqual(at(1), ['ff0000', '800000']);
});

test('the calibration frame is not tied to a preview session any more', async () => {
  const module = await import('./kaleidoscopeCalibration.js');
  assert.equal(module.createKaleidoscopeCalibrationSession, undefined);
});
