import test from 'node:test';
import assert from 'node:assert/strict';
import { FLASH_DELTA, FLASH_GAP_MS, createFlashGuard, createLevelsGuard } from './flashGuard.js';

const risesIn = values => {
  const at = [];
  let low = values[0].v;
  let peak = low;
  let up = false;
  for (const { v, ms } of values) {
    if (up) { if (v > peak) peak = v; else if (v < peak - 0.1) { up = false; low = v; } }
    else if (v < low) low = v;
    else if (v > low + 0.1) { up = true; peak = v; at.push(ms); }
  }
  return at;
};

test('a level never rises clearly more than three times in a second', () => {
  for (const hz of [4, 5, 8, 12]) {
    const guard = createFlashGuard();
    const out = [];
    for (let ms = 0; ms < 6000; ms += 16) out.push({ ms, v: guard.step(Math.sin(ms / 1000 * hz * 2 * Math.PI) > 0 ? 1 : 0, ms) });
    const rises = risesIn(out);
    assert.ok(rises.length > 5, `${hz} Hz still shows`);
    for (let i = 3; i < rises.length; i += 1) assert.ok(rises[i] - rises[i - 3] >= 1000, `${hz} Hz: four rises in ${rises[i] - rises[i - 3]} ms`);
  }
});

test('a first hit and every fall pass at once, and small movement is left alone', () => {
  const guard = createFlashGuard();
  assert.equal(guard.step(1, 1000), 1);
  assert.equal(guard.step(0, 1016), 0);
  assert.equal(guard.step(0.05, 1032), 0.05);
  assert.equal(guard.step(1, 1100), FLASH_DELTA, 'held just above its low');
  assert.equal(guard.step(1, 1000 + FLASH_GAP_MS), 1);
});

test('three levels are guarded each on its own', () => {
  const guard = createLevelsGuard();
  assert.deepEqual(guard({ bass: 1, mid: 0, hi: 0 }, 0), { bass: 1, mid: 0, hi: 0 });
  guard({ bass: 0 }, 50);
  assert.deepEqual(guard({ bass: 1, mid: 1 }, 100), { bass: FLASH_DELTA, mid: 1, hi: 0 });
});
