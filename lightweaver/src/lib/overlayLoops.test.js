import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OVERLAY_LOOPS, OVERLAY_LOOP_IDS, OVERLAY_LOOP_SECONDS, overlayLoopSample,
} from './overlayLoops.js';

const GRID = [];
for (let j = 0; j < 9; j += 1) for (let i = 0; i < 9; i += 1) GRID.push([i / 8, j / 8]);
const frame = (id, t) => GRID.map(([u, v]) => overlayLoopSample(id, u, v, t).rgb);
const meanDiff = (a, b) => a.reduce((sum, px, i) => sum + px.reduce((s, c, k) => s + Math.abs(c - b[i][k]), 0), 0) / (a.length * 3);

test('there are at least twelve loops with unique ids and names', () => {
  assert.ok(OVERLAY_LOOPS.length >= 12);
  assert.equal(new Set(OVERLAY_LOOP_IDS).size, OVERLAY_LOOPS.length);
  assert.equal(new Set(OVERLAY_LOOPS.map(loop => loop.name)).size, OVERLAY_LOOPS.length);
  for (const name of ['Fire', 'Embers', 'Water caustics', 'Ocean swell', 'Smoke', 'Nebula', 'Aurora', 'Lava', 'Rain on glass', 'Clouds', 'Starfield drift', 'Ink in water']) {
    assert.ok(OVERLAY_LOOPS.some(loop => loop.name === name), name);
  }
  for (const loop of OVERLAY_LOOPS) assert.ok(!/[\u2014\u2013]/.test(`${loop.name}${loop.note}`), 'no dashes in copy');
});

test('every loop closes: the frame at 20 s is the frame at 0 s, and at any later whole loop', () => {
  assert.equal(OVERLAY_LOOP_SECONDS, 20);
  for (const id of OVERLAY_LOOP_IDS) {
    for (const t of [0, 3.7, 11.2]) {
      assert.ok(meanDiff(frame(id, t), frame(id, t + OVERLAY_LOOP_SECONDS)) < 0.01, `${id} at ${t}`);
    }
    // Just before the seam is next to the first frame: the step across it is no bigger than any other step.
    const step = meanDiff(frame(id, 0), frame(id, 0.05));
    const seam = meanDiff(frame(id, 19.95), frame(id, 20));
    assert.ok(seam <= step * 2 + 0.5, `${id} seam ${seam} vs step ${step}`);
  }
});

test('loops are deterministic and their colour is always in range', () => {
  for (const id of OVERLAY_LOOP_IDS) {
    assert.deepEqual(frame(id, 6.5), frame(id, 6.5), id);
    for (const t of [0, 5, 10, 15]) {
      for (const [u, v] of GRID) {
        const { rgb, level } = overlayLoopSample(id, u, v, t);
        assert.ok(rgb.length === 3 && rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255), `${id} ${rgb}`);
        assert.ok(level >= 0 && level <= 1);
      }
    }
  }
  assert.equal(overlayLoopSample('nope', 0.5, 0.5, 0), null);
  assert.ok(overlayLoopSample('fire', NaN, 2, NaN));
});

test('loops are alive but gentle: they move, they are not blank, and no frame jumps', () => {
  for (const id of OVERLAY_LOOP_IDS) {
    const a = frame(id, 2), b = frame(id, 12);
    assert.ok(meanDiff(a, b) > 1, `${id} moves`);
    const lit = a.filter(px => px[0] + px[1] + px[2] > 30).length;
    assert.ok(lit > a.length * 0.1, `${id} is not dark everywhere`);
    // No strobing: the change between frames 1/24 s apart stays small.
    let worst = 0;
    for (let k = 0; k < 480; k += 7) worst = Math.max(worst, meanDiff(frame(id, k / 24), frame(id, (k + 1) / 24)));
    assert.ok(worst < 14, `${id} steps by ${worst.toFixed(1)}`);
  }
});
