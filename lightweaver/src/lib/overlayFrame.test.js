import test from 'node:test';
import assert from 'node:assert/strict';
import { resizeFrame, snapGuides, snapMove, snapPoint, turnFrame, wrapTurn } from './overlayFrame.js';

const start = { x: 100, y: 100, halfWidth: 50, halfHeight: 20, turn: 0 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const corner = (frame, i, j) => {
  const a = frame.turn * Math.PI / 180;
  const x = i * frame.halfWidth, y = j * frame.halfHeight;
  return { x: frame.x + x * Math.cos(a) - y * Math.sin(a), y: frame.y + x * Math.sin(a) + y * Math.cos(a) };
};

test('a corner is pulled and the opposite corner stays, turned or not', () => {
  for (const turn of [0, 30, -75]) {
    const from = { ...start, turn };
    const grab = corner(from, 1, 1);
    const next = resizeFrame(from, [1, 1], { x: grab.x + 13, y: grab.y + 9 });
    const fixed = corner(from, -1, -1), after = corner(next, -1, -1);
    near(after.x, fixed.x); near(after.y, fixed.y);
    near(corner(next, 1, 1).x, grab.x + 13); near(corner(next, 1, 1).y, grab.y + 9);
  }
});

test('a side changes one size only; Alt sizes from the middle; Shift keeps the shape', () => {
  const side = resizeFrame(start, [1, 0], { x: 170, y: 500 });
  assert.deepEqual(side, { ...start, x: 110, halfWidth: 60 });
  const centre = resizeFrame(start, [1, 0], { x: 170, y: 500 }, { fromCentre: true });
  assert.deepEqual(centre, { ...start, halfWidth: 70 });
  const shape = resizeFrame(start, [1, 1], { x: 250, y: 121 }, { keepShape: true });
  near(shape.halfWidth / shape.halfHeight, 50 / 20);
  near(shape.halfWidth, 100);
});

test('a frame never turns inside out', () => {
  const next = resizeFrame(start, [1, 1], { x: -400, y: -400 }, { least: 5 });
  assert.equal(next.halfWidth, 5);
  near(corner(next, -1, -1).x, 50);
});

test('turning follows the pointer, settles on level, and steps by 15 with Shift', () => {
  near(turnFrame(start, { x: 200, y: 100 }, { x: 100, y: 200 }).turn, 90);
  const slight = { x: 200, y: 103 };
  assert.equal(turnFrame(start, { x: 200, y: 100 }, slight).turn, 0);
  assert.notEqual(turnFrame(start, { x: 200, y: 100 }, slight, { free: true }).turn, 0);
  assert.equal(turnFrame(start, { x: 200, y: 100 }, { x: 200, y: 140 }, { steps: true }).turn, 15);
  assert.equal(wrapTurn(270), -90);
});

test('a moved frame and a pulled side snap to strips, and not from far away', () => {
  const guides = snapGuides([{ pixels: [{ x: 10, y: 40 }, { x: 210, y: 40 }] }], { x: 0, y: 0, w: 400, h: 300 }, 2);
  const moved = snapMove({ ...start, x: 113, y: 59 }, guides, 5);
  assert.equal(moved.frame.x, 110);
  assert.equal(moved.frame.y, 58); // its top on the strip's own padded line, 38
  assert.deepEqual(moved.lines, { x: 110, y: 38 });
  assert.deepEqual(snapMove({ ...start, x: 130, y: 100 }, guides, 5).lines, { x: null, y: null });
  assert.equal(snapPoint({ x: 209, y: 90 }, [1, 0], 0, guides, 5).point.x, 212);
  assert.deepEqual(snapPoint({ x: 209, y: 90 }, [1, 0], 20, guides, 5).lines, { x: null, y: null });
});
