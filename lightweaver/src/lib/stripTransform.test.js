import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMatrix, flipMatrix, formatBoxSize, scaleFromHandle, scaleMatrix, movableSelection, rotateMatrix, rotatePoint, selectionMatrix,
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

import { endDragDelta, formatStripLength, minTrimLength, moveStripEnd, openPathPieces, piecesLength, stripEnds } from './stripTransform.js';

test('stripEnds: a line reports both ends and outward directions', () => {
  const ends = stripEnds('M 10 20 L 10 120');
  assert.deepEqual(ends.start, { x: 10, y: 20 });
  assert.deepEqual(ends.end, { x: 10, y: 120 });
  near(ends.endOut.y, 1); near(ends.startOut.y, -1); near(ends.length, 100);
  assert.equal(stripEnds('M 0 0 L 10 0 L 10 10 Z'), null);
  assert.equal(stripEnds('M 0 0 A 5 5 0 0 1 10 0'), null);
  assert.equal(stripEnds('M 0 0 L 5 5 M 9 9 L 12 12'), null);
});

test('moveStripEnd: trimming a line keeps its direction and the other end', () => {
  const trimmed = moveStripEnd('M 10 20 L 10 120', 'end', -30);
  assert.equal(trimmed.pathData, 'M 10 20 L 10 90');
  near(trimmed.length, 70);
  const fromStart = moveStripEnd('M 10 20 L 10 120', 'start', -30);
  assert.equal(fromStart.pathData, 'M 10 50 L 10 120');
});

test('moveStripEnd: extending a line runs along its direction', () => {
  assert.equal(moveStripEnd('M 0 0 L 30 40', 'end', 50).pathData, 'M 0 0 L 60 80');
  assert.equal(moveStripEnd('M 0 0 L 30 40', 'start', 50).pathData, 'M -30 -40 L 30 40');
});

test('moveStripEnd: a polyline trims across a corner and stops at the minimum', () => {
  const path = 'M 0 0 L 100 0 L 100 100';
  assert.equal(moveStripEnd(path, 'end', -150).pathData, 'M 0 0 L 50 0');
  const held = moveStripEnd(path, 'end', -500, 40);
  near(held.length, 40);
});

test('moveStripEnd: a curve trims along the path and extends on the tangent', () => {
  const curve = 'M 0 0 C 0 50 50 100 100 100';
  const before = piecesLength(openPathPieces(curve));
  const trimmed = moveStripEnd(curve, 'end', -40);
  near(trimmed.length, before - 40, 0.05);
  assert.ok(trimmed.pathData.startsWith('M 0 0 C'));
  const longer = moveStripEnd(curve, 'end', 25);
  near(longer.length, before + 25, 0.05);
  assert.match(longer.pathData, /L 125 100$/);
  // Start of the curve is untouched when the end moves, and the other way round.
  const startTrim = moveStripEnd(curve, 'start', -40);
  assert.ok(startTrim.pathData.endsWith('100 100'));
  near(startTrim.length, before - 40, 0.05);
});

test('endDragDelta: ahead of the end extends, behind it trims to the nearest point', () => {
  near(endDragDelta('M 0 0 L 0 100', 'end', { x: 7, y: 130 }), 30);
  near(endDragDelta('M 0 0 L 0 100', 'end', { x: 7, y: 60 }), -40, 0.6);
  near(endDragDelta('M 0 0 L 0 100', 'start', { x: 3, y: -20 }), 20);
});

test('minTrimLength and formatStripLength', () => {
  near(minTrimLength(11, 4), 10 * 3 * 4);
  assert.equal(minTrimLength(1, 4, 60), 20);
  assert.equal(formatStripLength(3779.5, 3.7795), '1.00 m');
});

// ── Scale ────────────────────────────────────────────────────────────────────
const box = { x: 100, y: 50, w: 200, h: 100 };

test('scaleMatrix holds the anchor still', () => {
  const m = scaleMatrix(2, 3, { x: 10, y: 20 });
  nearPt(applyMatrix(m, { x: 10, y: 20 }), { x: 10, y: 20 });
  nearPt(applyMatrix(m, { x: 20, y: 30 }), { x: 30, y: 50 });
});

test('a corner drag scales from the opposite corner', () => {
  const r = scaleFromHandle(box, 'se', { x: 300, y: 150 }, { x: 400, y: 200 });
  near(r.sx, 1.5); near(r.sy, 1.5);
  nearPt(r.anchor, { x: 100, y: 50 });
  near(r.width, 300); near(r.height, 150);
  nearPt(applyMatrix(r.matrix, { x: 100, y: 50 }), { x: 100, y: 50 });
  nearPt(applyMatrix(r.matrix, { x: 300, y: 150 }), { x: 400, y: 200 });
});

test('Shift keeps the proportions on a corner drag', () => {
  const r = scaleFromHandle(box, 'se', { x: 300, y: 150 }, { x: 500, y: 160 }, { shift: true });
  near(r.sx, r.sy);
  near(r.width / r.height, box.w / box.h);
  near(r.sx, 2);
});

test('Alt scales from the centre', () => {
  const r = scaleFromHandle(box, 'se', { x: 300, y: 150 }, { x: 350, y: 175 }, { alt: true });
  nearPt(r.anchor, { x: 200, y: 100 });
  near(r.sx, 1.5); near(r.sy, 1.5);
  nearPt(applyMatrix(r.matrix, { x: 200, y: 100 }), { x: 200, y: 100 });
  nearPt(applyMatrix(r.matrix, { x: 300, y: 150 }), { x: 350, y: 175 });
});

test('a side handle moves one axis, and Shift lets the other follow', () => {
  const side = scaleFromHandle(box, 'e', { x: 300, y: 100 }, { x: 400, y: 160 });
  near(side.sx, 1.5); near(side.sy, 1);
  const kept = scaleFromHandle(box, 'e', { x: 300, y: 100 }, { x: 400, y: 160 }, { shift: true });
  near(kept.sx, 1.5); near(kept.sy, 1.5);
  nearPt(kept.anchor, { x: 100, y: 100 });
});

test('dragging through the opposite side flips, and never reaches zero', () => {
  const flipped = scaleFromHandle(box, 'e', { x: 300, y: 100 }, { x: 0, y: 100 });
  assert.ok(flipped.sx < 0);
  const tiny = scaleFromHandle(box, 'e', { x: 300, y: 100 }, { x: 100, y: 100 });
  assert.ok(Math.abs(tiny.sx) >= 0.01);
});

test('a flat selection scales along its length only', () => {
  const line = { x: 0, y: 40, w: 100, h: 0 };
  const r = scaleFromHandle(line, 'se', { x: 100, y: 40 }, { x: 150, y: 90 });
  near(r.sx, 1.5); near(r.sy, 1);
});

test('scaling moves path and pixels, leaves count, order and reversed alone', () => {
  const s = strip('a', { reversed: true, svgLength: 20, pixels: [{ x: 30, y: 5 }, { x: 20, y: 5 }, { x: 10, y: 5 }] });
  const r = transformStrip(s, scaleMatrix(2, 1, { x: 10, y: 5 }));
  assert.equal(r.reversed, true);
  assert.equal(r.pixelCount, 3);
  nearPt(r.pixels[0], { x: 50, y: 5 });
  nearPt(r.pixels[2], { x: 10, y: 5 });
  assert.equal(r.pathData, 'M 0 0 L 40 0');
  near(r.svgLength, 40);
  assert.deepEqual(transformStrip(r, scaleMatrix(0.5, 1, { x: 10, y: 5 })).pathData, 'M 0 0 L 20 0');
});

test('arcs keep their shape under an even scale', () => {
  const d = transformPathData('M 0 0 A 10 10 0 0 1 20 0', scaleMatrix(2, 2));
  assert.equal(d, 'M 0 0 A 20 20 0 0 1 40 0');
  const squashed = transformPathData('M 0 0 A 10 10 0 0 1 20 0', scaleMatrix(2, 0.5));
  assert.equal(squashed, 'M 0 0 A 20 5 0 0 1 40 0');
});

test('box size prints in metres like a strip length', () => {
  assert.equal(formatBoxSize(3779.5, 1889.75, 3.7795), '1.00 × 0.50 m');
  assert.equal(formatBoxSize(37795, 3779.5, 3.7795), '10.0 × 1.00 m');
});
