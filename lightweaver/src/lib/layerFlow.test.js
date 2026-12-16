import test from 'node:test';
import assert from 'node:assert/strict';
import {
  automaticCentre, flowCoordinates, flowIndexes, flowPhase, flowSampleCount, flowSampleIndex, flowSamplePositions,
} from './layerFlow.js';
import { cleanFlow, MAX_FLOW_PATH_POINTS } from './groupings.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const grid = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }];

test('straight: left to right runs 0..1 across the lights; same x shares a coordinate', () => {
  const c = flowCoordinates({ kind: 'straight' }, grid);
  assert.deepEqual(c, [0, 1, 0, 1]);
});

test('straight: 90 is top to bottom, 180 right to left, 270 bottom to top', () => {
  assert.deepEqual(flowCoordinates({ kind: 'straight', angle: 90 }, grid).map(v => Math.round(v)), [0, 0, 1, 1]);
  assert.deepEqual(flowCoordinates({ kind: 'straight', angle: 180 }, grid).map(v => Math.round(v)), [1, 0, 1, 0]);
  assert.deepEqual(flowCoordinates({ kind: 'straight', angle: 270 }, grid).map(v => Math.round(v)), [1, 1, 0, 0]);
});

test('straight: a diagonal puts the corners at the ends', () => {
  const c = flowCoordinates({ kind: 'straight', angle: 45 }, grid);
  close(c[0], 0); close(c[3], 1); close(c[1], 0.5); close(c[2], 0.5);
});

test('straight: lights with no spread along the flow all read 0', () => {
  assert.deepEqual(flowCoordinates({ kind: 'straight' }, [{ x: 3, y: 0 }, { x: 3, y: 9 }]), [0, 0]);
});

test('centre: distance over the farthest, from the middle of the bounding box by default', () => {
  assert.deepEqual(automaticCentre(grid), { x: 5, y: 5 });
  const c = flowCoordinates({ kind: 'centre' }, [...grid, { x: 5, y: 5 }]);
  assert.deepEqual(c.slice(0, 4), [1, 1, 1, 1]);
  assert.equal(c[4], 0);
});

test('centre: an explicit centre is used', () => {
  const c = flowCoordinates({ kind: 'centre', centre: { x: 0, y: 0 } }, grid);
  assert.equal(c[0], 0);
  assert.equal(c[3], 1);
  close(c[1], 10 / Math.hypot(10, 10));
});

test('around: starts at the top and runs clockwise', () => {
  const ring = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
  const c = flowCoordinates({ kind: 'around', centre: { x: 0, y: 0 } }, ring);
  close(c[0], 0); close(c[1], 0.25); close(c[2], 0.5); close(c[3], 0.75);
});

test('around: the centre point itself reads 0 and every value stays below 1', () => {
  const c = flowCoordinates({ kind: 'around', centre: { x: 0, y: 0 } }, [{ x: 0, y: 0 }, { x: -1e-12, y: -1 }, { x: -0.001, y: -1 }]);
  assert.equal(c[0], 0);
  assert.ok(c.every(v => v >= 0 && v < 1));
});

test('phase: repeats saw-tooth, the far end stays the end, reverse flips', () => {
  assert.equal(flowPhase(0, {}), 0);
  assert.equal(flowPhase(1, {}), 1);
  close(flowPhase(0.25, { repeats: 2 }), 0.5);
  close(flowPhase(0.75, { repeats: 2 }), 0.5);
  assert.equal(flowPhase(1, { repeats: 3 }), 1);
  assert.equal(flowPhase(0.5, { reverse: true }), 0.5);
  assert.equal(flowPhase(0, { reverse: true }), 1);
  assert.equal(flowPhase(0.3, { repeats: 99 }), flowPhase(0.3, { repeats: 8 }));
});

test('sample index maps into 0..K-1', () => {
  assert.equal(flowSampleIndex(0, 10), 0);
  assert.equal(flowSampleIndex(1, 10), 9);
  assert.equal(flowSampleIndex(0.5, 11), 5);
  assert.equal(flowSampleCount(1), 2);
  assert.equal(flowSampleCount(40), 40);
  assert.equal(flowSampleCount(5000), 256);
});

test('lights at the same place along the flow share a sample', () => {
  const idx = flowIndexes({ kind: 'straight' }, grid, 8);
  assert.equal(idx[0], idx[2]);
  assert.equal(idx[1], idx[3]);
  assert.deepEqual([idx[0], idx[1]], [0, 7]);
  const back = flowIndexes({ kind: 'straight', reverse: true }, grid, 8);
  assert.deepEqual([back[0], back[1]], [7, 0]);
});

test('sample positions: straight spans the lights along the direction', () => {
  const p = flowSamplePositions({ kind: 'straight' }, grid, 3);
  assert.deepEqual(p, [{ x: 0, y: 5 }, { x: 5, y: 5 }, { x: 10, y: 5 }]);
});

test('sample positions: centre runs outwards, around circles the centre from the top', () => {
  const c = flowSamplePositions({ kind: 'centre' }, grid, 2);
  assert.deepEqual(c[0], { x: 5, y: 5 });
  close(c[1].x, 5 + Math.hypot(5, 5));
  const a = flowSamplePositions({ kind: 'around' }, grid, 5);
  close(a[0].x, 5); assert.ok(a[0].y < 5);
  close(a[1].y, 5); assert.ok(a[1].x > 5);
});

test('no pixels, no flow: nothing breaks', () => {
  assert.deepEqual(flowCoordinates({ kind: 'straight' }, []), []);
  assert.deepEqual(flowCoordinates(null, grid), [0, 0, 0, 0]);
});

test('drawn path: lights take the share of the line nearest them, in drawing order', () => {
  // An L: right along the top, then down the right side. Total length 20.
  const flow = { kind: 'path', path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] };
  const lights = [{ x: 0, y: 1 }, { x: 5, y: -1 }, { x: 11, y: 5 }, { x: 10, y: 12 }];
  const c = flowCoordinates(flow, lights);
  close(c[0], 0); close(c[1], 0.25); close(c[2], 0.75); close(c[3], 1);
  const reversed = flowIndexes({ ...flow, reverse: true }, lights, 5);
  assert.deepEqual(reversed, [4, 3, 1, 0]);
});

test('drawn path: before a line is drawn the lights keep their wire order', () => {
  const c = flowCoordinates({ kind: 'path' }, grid);
  assert.deepEqual(c, [0, 1 / 3, 2 / 3, 1]);
});

test('drawn path: samples sit along the drawn line, evenly by length', () => {
  const flow = { kind: 'path', path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] };
  const positions = flowSamplePositions(flow, grid, 5);
  assert.deepEqual(positions.map(p => [Math.round(p.x), Math.round(p.y)]), [[0, 0], [5, 0], [10, 0], [10, 5], [10, 10]]);
});

test('drawn path: stored points are rounded, deduplicated and capped', () => {
  assert.deepEqual(cleanFlow({ kind: 'path' }), { kind: 'path' });
  assert.deepEqual(
    cleanFlow({ kind: 'path', path: [{ x: 1.234, y: 2 }, { x: 1.234, y: 2 }, { x: 3, y: Number.NaN }, { x: 4, y: 5 }], reverse: true }),
    { kind: 'path', path: [{ x: 1.23, y: 2 }, { x: 4, y: 5 }], reverse: true },
  );
  const out = cleanFlow({ kind: 'path', path: Array.from({ length: 300 }, (_, index) => ({ x: index, y: 0 })) }).path;
  assert.equal(out.length, MAX_FLOW_PATH_POINTS);
  assert.deepEqual(out.at(-1), { x: 299, y: 0 });
});
