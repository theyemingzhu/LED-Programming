import test from 'node:test';
import assert from 'node:assert/strict';
import { carvedGeometry } from './carvedPiece.js';
import { createTilePieceSelector, createTileYield, fullMoment, tilePiece } from './carvedTile.js';

const ring = (count, radius, cx = 0, cy = 0) => Array.from({ length: count }, (_, i) => ({
  x: cx + radius * Math.cos((i / count) * Math.PI * 2),
  y: cy + radius * Math.sin((i / count) * Math.PI * 2),
}));
const row = (count, y = 0) => Array.from({ length: count }, (_, x) => ({ x, y }));

test('a ring is drawn closed, in a round panel', () => {
  const geometry = carvedGeometry([ring(40, 100)]);
  assert.equal(geometry.round, true);
  assert.equal(geometry.lines.length, 1);
  const [line] = geometry.lines;
  assert.deepEqual([line.at(-1).x, line.at(-1).y], [line[0].x, line[0].y]);
});

test('a line is cut where the wire jumps to another shape, and lights keep their number', () => {
  const geometry = carvedGeometry([[...row(20), ...row(20, 30)], row(5, 60)]);
  assert.equal(geometry.lines.length, 3);
  assert.equal(geometry.round, false);
  assert.deepEqual(geometry.lights.map(light => light.i), Array.from({ length: 45 }, (_, i) => i));
  assert.equal(geometry.lines[2][0].a, 40);
});

test('no line is drawn across the jump', () => {
  const geometry = carvedGeometry([[...row(20), ...row(20, 30)]]);
  for (const line of geometry.lines) {
    for (let k = 1; k < line.length; k += 1) assert.ok(Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y) < 0.1);
  }
});

test('a small picture thins the lights and still starts and ends where the line does', () => {
  const geometry = carvedGeometry([row(1000)], { most: 100 });
  assert.ok(geometry.lights.length <= 101);
  assert.equal(geometry.lights[0].i, 0);
  assert.equal(geometry.lights.at(-1).i, 999);
});

test('without places there is nothing to draw', () => {
  assert.equal(carvedGeometry([]), null);
  assert.equal(carvedGeometry([[{ x: 5, y: 5 }, { x: 5, y: 5 }]]), null);
  assert.equal(carvedGeometry([[{ x: NaN, y: 1 }, { x: 2, y: 3 }]]), null);
  assert.equal(tilePiece(null), null);
  assert.equal(tilePiece([{ x: null, y: null }, { x: null, y: null }]), null);
});

test('a tile leaves out the lights that are off', () => {
  assert.equal(tilePiece(row(20), { offIndexes: [0, 1, 2] }).points.length, 17);
});

test('pattern edits keep the same tile drawing until the actual lights, mask or twins change', () => {
  const read = createTilePieceSelector();
  const strip = { pts: row(20), offIndexes: [1], twins: [{ x: 1, y: 1, of: 2 }] };
  const first = read(strip);
  assert.equal(read({ ...structuredClone(strip), patternId: 'ocean' }), first);
  assert.notEqual(createTilePieceSelector()(strip), first);
  for (const change of [
    copy => { copy.pts[3].x += 0.00001; }, // finer than the rounded geometry hash
    copy => { copy.pts.reverse(); },
    copy => { copy.offIndexes[0] = 2; },
    copy => { copy.twins[0].of = 3; },
    copy => { copy.twins[0].x = 3; },
    copy => { copy.twins.length = 0; },
  ]) {
    const copy = structuredClone(strip);
    change(copy);
    const before = read(strip);
    const after = read(copy);
    assert.notEqual(after, before);
    assert.deepEqual(after, tilePiece(copy.pts, copy));
  }
  assert.equal(read({ pts: [], offIndexes: [], twins: [] }), null);
  assert.deepEqual(read(strip), first);
});

test('the tile selector tolerates a new drawing, missing options, and lights hidden then restored', () => {
  const read = createTilePieceSelector();
  assert.equal(read(), null);
  assert.equal(read(null), null);
  assert.equal(read({}), null);
  assert.equal(read({ pts: [] }), null);
  const first = read({ pts: row(3) });
  assert.equal(read({ pts: row(3) }), first);
  assert.equal(read({ pts: row(3), offIndexes: [0, 1, 2] }), null);
  assert.deepEqual(read({ pts: row(3), twins: null, offIndexes: null }), first);
});

test('an unplaced or sparse light does not mask its later placement, removal or twin change', () => {
  const read = createTilePieceSelector();
  const input = { pts: [null, ...row(3)], offIndexes: [], twins: [{ of: 1, x: 8, y: 9 }] };
  const first = read(input);
  assert.equal(read(structuredClone(input)), first);
  delete input.pts[0];
  assert.deepEqual(read(input), first);
  input.pts[0] = { x: -1, y: 3 };
  assert.deepEqual(read(input), tilePiece(input.pts, input));
  input.twins[0].of = 2;
  assert.deepEqual(read(input), tilePiece(input.pts, input));
  input.pts[0] = null;
  assert.deepEqual(read(input), tilePiece(input.pts, input));
});

test('a still is taken while the pattern is lit, and is the same every time', () => {
  const piece = tilePiece(ring(44, 10));
  const look = { patternId: 'lightning', palette: ['#ffffff', '#8899ff', '#223366'] };
  const moment = fullMoment(look, piece);
  assert.equal(typeof moment, 'number');
  assert.equal(fullMoment(look, piece), moment);
});

test('only already painted thumbnails yield while a new main picture is pending', () => {
  let press;
  const shouldWait = createTileYield(() => press);
  assert.equal(shouldWait(0, true), false);
  press = { awaitingFrame: true };
  assert.equal(shouldWait(1, false), false, 'a new or resized tile always gets a picture');
  assert.equal(shouldWait(2, true), true);
  assert.equal(shouldWait(35, true), true);
  press.awaitingFrame = false;
  assert.equal(shouldWait(36, true), false, 'resume on first tagged picture, before the card replies');
  press = { awaitingFrame: true };
  assert.equal(shouldWait(40, true), true);
  assert.equal(shouldWait(140, true), false, 'a blocked press cannot keep holding the animation');
  assert.equal(shouldWait(205, true), false);
  press = { awaitingFrame: true };
  assert.equal(shouldWait(206, true), true);
  press = null;
  assert.equal(shouldWait(207, true), false);
});
