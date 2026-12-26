import test from 'node:test';
import assert from 'node:assert/strict';
import { middleLine, otherSideOf, otherSideReason, withOtherSide } from './otherSide.js';

const strip = (id, points) => ({
  id, name: id, pixelCount: points.length, pixels: points.map(([x, y]) => ({ x, y })),
  pathData: points.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' '), svgLength: 100,
});
const line = (x1, y1, x2, y2, n = 30) => Array.from({ length: n }, (_, i) => [x1 + (x2 - x1) * i / (n - 1), y1 + (y2 - y1) * i / (n - 1)]);
const flip = (points, at) => points.map(([x, y]) => [2 * at - x, y]);

// Like the tree: branches on both sides, a trunk on the middle line at 840, and an outline on the right
// only. The artboard's own middle is elsewhere on purpose.
const branch = line(930, 500, 1200, 300);
const low = line(920, 700, 1300, 560);
const outline = strip('outline', [...line(900, 100, 1550, 400, 60), ...line(1550, 400, 850, 1150, 95)]);
const tree = [outline, strip('r1', branch), strip('r2', low), strip('trunk', line(840, 80, 840, 1150, 145)), strip('l1', flip(branch, 840)), strip('l2', flip(low, 840))];
const artboard = { x: 0, y: 0, w: 1600, h: 1250 };

test('the middle line comes from the strips that already mirror each other, not from the artboard', () => {
  const found = middleLine(tree, 'outline', 'across', artboard);
  assert.equal(found.matched, true);
  assert.ok(Math.abs(found.at - 840) < 0.01, `got ${found.at}`);
});

test('a strip alone, or a drawing with no mirror in it, uses the middle of the artboard', () => {
  assert.deepEqual(middleLine([outline], 'outline', 'across', artboard), { at: 800, matched: false });
  const uneven = [outline, strip('a', line(100, 100, 700, 200)), strip('b', line(200, 900, 260, 300, 12))];
  assert.deepEqual(middleLine(uneven, 'outline', 'across', artboard), { at: 800, matched: false });
});

test('the other side is a twin: LED for LED, right after its strip, and off takes it away', () => {
  const made = withOtherSide(tree, 'outline', 'across', { artboard, newId: 'strip-9' });
  const twin = made.strips[1];
  assert.equal(twin.id, 'strip-9');
  assert.equal(twin.twinOf, 'outline');
  assert.equal(twin.pixels.length, 155);
  twin.pixels.forEach((pixel, i) => {
    assert.ok(Math.abs(pixel.x - (1680 - outline.pixels[i].x)) < 0.01);
    assert.ok(Math.abs(pixel.y - outline.pixels[i].y) < 0.01);
  });
  assert.equal(otherSideOf(made.strips, 'outline'), 'across');
  assert.deepEqual(withOtherSide(made.strips, 'outline', 'off', { artboard }).strips, tree);
});

test('changing the side moves the same twin; one moved by hand reads as placed', () => {
  const across = withOtherSide(tree, 'outline', 'across', { artboard, newId: 'strip-9' }).strips;
  const down = withOtherSide(across, 'outline', 'down', { artboard, newId: 'strip-10' }).strips;
  assert.equal(down.length, across.length);
  assert.equal(down[1].id, 'strip-9');
  assert.equal(otherSideOf(down, 'outline'), 'down');
  const turned = across.map(item => (item.id === 'strip-9' ? { ...item, pixels: item.pixels.map(({ x, y }) => ({ x: y, y: x })) } : item));
  assert.equal(otherSideOf(turned, 'outline'), 'placed');
  assert.equal(otherSideOf(tree, 'outline'), 'off');
});

test('a strip on the middle line has no other side, and says why', () => {
  assert.match(otherSideReason(tree[3], 840, 'across'), /middle line/);
  assert.match(withOtherSide(tree, 'trunk', 'across', { artboard, newId: 'x' }).error, /middle line/);
  assert.equal(otherSideReason(outline, 840, 'across'), '');
});
