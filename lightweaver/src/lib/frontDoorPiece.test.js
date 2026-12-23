import assert from 'node:assert/strict';
import test from 'node:test';

import { LIGHT_COUNT, pieceStateAt } from '../components/front/litPiece.js';
import { HOLES } from '../components/front/litPieceLines.js';

const VIEW = 1000;
const SECTIONS = [
  { stage: 'hero', top: 0, height: 1000, free: 400 },
  { stage: 'draw', top: 1000, height: 2100, free: 600 },
  { stage: 'place', top: 3100, height: 2100, free: 500 },
  { stage: 'color', top: 5200, height: 1000, free: 300 },
  { stage: 'wall', top: 6200, height: 1000, free: 450 },
];
const at = scroll => pieceStateAt(scroll, VIEW, SECTIONS);

test('the piece starts lit and is lit again for its colours and on the wall', () => {
  for (const scroll of [0, 5200, 6200]) assert.deepEqual([at(scroll).wood, at(scroll).lit, at(scroll).line, at(scroll).dots], [1, 1, 0, 0]);
  assert.equal(at(5200).wall, 0);
  assert.equal(at(6200).wall, 1);
});

test('the drawing is cut while its part is held in view, and is whole before the lights go in', () => {
  const steps = [1000, 1300, 1600, 2100].map(scroll => at(scroll).cut);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] > steps[i - 1]);
  assert.equal(steps.at(-1), 1);
  assert.equal(at(3100).cut, 1);
  assert.equal(at(2100).placed, 0);
});

test('every light is placed before the colours', () => {
  assert.ok(at(3300).placed < at(3700).placed);
  assert.equal(at(4200).placed, 1);
});

test('the state never jumps between neighbouring scroll positions', () => {
  let before = at(0);
  for (let scroll = 5; scroll <= 7200; scroll += 5) {
    const now = at(scroll);
    for (const key of ['wood', 'lit', 'line', 'dots', 'wall', 'x', 'y', 's']) {
      assert.ok(Math.abs(now[key] - before[key]) < 0.03, `${key} jumps at ${scroll}`);
    }
    before = now;
  }
});

test('the laser reaches every hole once, tier by tier from the middle', () => {
  assert.equal(HOLES.length, LIGHT_COUNT + 48); // the outermost row is small and holds no lights
  assert.equal(HOLES.filter(hole => !hole.small).length, LIGHT_COUNT);
  for (let i = 1; i < HOLES.length; i++) assert.ok(HOLES[i].order >= HOLES[i - 1].order);
  for (const { spot: [x, y], at } of HOLES) {
    assert.ok(Math.abs(Math.max(Math.abs(x), Math.abs(x) * 0.5 + Math.abs(y) * 0.8660254) - at) < 1e-9);
  }
});
