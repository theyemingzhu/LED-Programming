import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMatrix, flipMatrix, movableSelection, rotateMatrix, rotatePoint, selectionMatrix,
  snapAngleDeg, stripsBounds, transformPathData, transformStrip, transformStrips,
} from './stripTransform.js';
import { createLayoutState, makeLayoutSnapshot, undoLayout } from '../state/layoutReducer.js';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const nearPt = (p, q) => { near(p.x, q.x); near(p.y, q.y); };

const strip = (id, extra = {}) => ({
  id, name: id, pathData: 'M 0 0 L 20 0', pixelCount: 3, x: 10, y: 5,
  pixels: [{ x: 10, y: 5 }, { x: 20, y: 5 }, { x: 30, y: 5 }], ...extra,
});

test('rotatePoint turns a quarter about a centre', () => {
  nearPt(rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, Math.PI / 2), { x: 0, y: 10 });
  nearPt(rotatePoint({ x: 5, y: 0 }, { x: 5, y: 0 }, 1), { x: 5, y: 0 });
});

test('snapAngleDeg snaps to 15 degrees', () => {
  assert.equal(snapAngleDeg(7), 0);
  assert.equal(snapAngleDeg(8), 15);
  assert.equal(snapAngleDeg(-44), -45);
});

test('stripsBounds is the union of pixels', () => {
  const b = stripsBounds([strip('a'), strip('b', { pixels: [{ x: 0, y: 40 }, { x: 4, y: 50 }] })]);
  assert.deepEqual([b.x, b.y, b.w, b.h, b.cx, b.cy], [0, 5, 30, 45, 15, 27.5]);
  assert.equal(stripsBounds([]), null);
});

test('movableSelection leaves out hidden and locked strips', () => {
  const list = [strip('a'), strip('b'), strip('c'), strip('d')];
  const got = movableSelection(list, ['a', 'b', 'c'], { hidden: { b: true }, locked: new Set(['c']) });
  assert.deepEqual(got.map(s => s.id), ['a']);
});

test('path and pixels rotate together, other fields stay', () => {
  const s = strip('a', { reversed: true, pixels: [{ x: 30, y: 5 }, { x: 20, y: 5 }, { x: 10, y: 5 }], color: 'x' });
  const m = rotateMatrix(Math.PI / 2, { x: 20, y: 5 });
  const r = transformStrip(s, m);
  assert.equal(r.reversed, true);
  assert.equal(r.pixelCount, 3);
  assert.equal(r.color, 'x');
  assert.equal(r.x, 10);
  assert.equal(r.y, 5);
  nearPt(r.pixels[0], { x: 20, y: 15 });
  nearPt(r.pixels[2], { x: 20, y: -5 });
  // The path, drawn at the offset, runs through the same screen points.
  assert.equal(r.pathData, 'M 10 -10 L 10 10');
});

test('relative, H, V, curves and arcs convert to absolute under a flip', () => {
  const m = flipMatrix('horizontal', { x: 0, y: 0 });
  assert.equal(transformPathData('M 1 2 h 3 v 4 l 1 1 z', m), 'M -1 2 L -4 2 L -4 6 L -5 7 Z');
  assert.equal(transformPathData('M 0 0 C 1 1 2 2 3 3', m), 'M 0 0 C -1 1 -2 2 -3 3');
  assert.equal(transformPathData('M 0 0 A 5 5 0 0 1 10 0', m), 'M 0 0 A 5 5 0 0 0 -10 0');
});

test('four quarter turns bring a strip home', () => {
  const s = strip('a');
  let cur = s;
  for (let i = 0; i < 4; i += 1) cur = transformStrip(cur, rotateMatrix(Math.PI / 2, { x: 17, y: 3 }));
  cur.pixels.forEach((px, i) => nearPt(px, s.pixels[i]));
});

test('flip keeps LED order: LED 1 stays first', () => {
  const s = strip('a');
  const r = transformStrip(s, selectionMatrix('flip-horizontal', stripsBounds([s])));
  nearPt(r.pixels[0], { x: 30, y: 5 });
  nearPt(r.pixels[2], { x: 10, y: 5 });
});

test('menu kinds make the matrices they say', () => {
  const b = { cx: 0, cy: 0 };
  nearPt(applyMatrix(selectionMatrix('rotate-right', b), { x: 1, y: 0 }), { x: 0, y: 1 });
  nearPt(applyMatrix(selectionMatrix('rotate-left', b), { x: 1, y: 0 }), { x: 0, y: -1 });
  nearPt(applyMatrix(selectionMatrix('flip-vertical', b), { x: 1, y: 2 }), { x: 1, y: -2 });
  assert.equal(selectionMatrix('nope', b), null);
});

test('one history step: undo restores exact coordinates', () => {
  const awkward = strip('b', { y: 40, pixels: [{ x: 10.123456789, y: 40.987654321 }, { x: 3.3, y: 7.7 }, { x: 1, y: 2 }] });
  const before = createLayoutState({ strips: [strip('a'), awkward] });
  const rotated = transformStrips(before.strips, ['a', 'b'], rotateMatrix(0.7, { x: 20, y: 20 }));
  // The gesture pushes one snapshot, then changes the strips as often as it likes.
  const history = { past: [makeLayoutSnapshot(before)], future: [] };
  const after = { ...before, strips: rotated };
  assert.notDeepEqual(after.strips, before.strips);
  const back = undoLayout(history, after, s => s);
  assert.deepEqual(back.state.strips, before.strips);
  assert.equal(back.history.past.length, 0);
});
