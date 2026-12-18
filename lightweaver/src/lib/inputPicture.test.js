import test from 'node:test';
import assert from 'node:assert/strict';
import { PICTURE_GRID, createPictureLevels } from './inputPicture.js';

const N = PICTURE_GRID.width * PICTURE_GRID.height;
const frame = fill => {
  const data = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i += 1) { const v = fill(i); data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
  return data;
};

test('a bright still picture lights the low level only', () => {
  const levels = createPictureLevels();
  let out;
  for (let i = 0; i < 120; i += 1) out = levels.step(frame(() => 230), i / 30, 1 / 30);
  assert.ok(out.bass > 0.8, `light ${out.bass}`);
  assert.ok(out.mid < 0.05 && out.hi < 0.05, 'nothing moves');
});

test('movement and a sharp cut lift the middle and high levels', () => {
  const levels = createPictureLevels();
  let t = 0;
  for (let i = 0; i < 30; i += 1, t += 1 / 30) levels.step(frame(() => 40), t, 1 / 30);
  // A bar sweeping across.
  let moving;
  for (let i = 0; i < 20; i += 1, t += 1 / 30) moving = levels.step(frame(p => ((p % PICTURE_GRID.width) === i ? 200 : 40)), t, 1 / 30);
  assert.ok(moving.mid > 0.3, `movement ${moving.mid}`);
  // A cut to white.
  const cut = levels.step(frame(() => 250), t, 1 / 30);
  assert.ok(cut.hi > 0.1, `change ${cut.hi}`);
});
