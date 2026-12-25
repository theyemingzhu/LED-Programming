import test from 'node:test';
import assert from 'node:assert/strict';
import { motionStyleOf } from './soundReaction.js';
import { MOTION_STYLES } from './soundMotion.js';
import { setStageReact, stageReact, withStageReact } from './stageReact.js';

test('off by default: a look keeps its own setting', () => {
  setStageReact(null);
  assert.equal(stageReact(), null);
  const look = { react: [1, 2, 3] };
  assert.equal(withStageReact(look), look);
  assert.deepEqual(withStageReact(undefined), {});
});

test('on: every look answers with the chosen movement, and the look is not changed', () => {
  setStageReact('full');
  const look = { hueShift: 4 };
  const used = withStageReact(look);
  assert.equal(motionStyleOf(used.react), MOTION_STYLES.full);
  assert.equal(used.hueShift, 4);
  assert.equal(look.react, undefined);
  setStageReact('kick');
  assert.equal(motionStyleOf(withStageReact({}).react), MOTION_STYLES.kick);
  setStageReact('nonsense');
  assert.equal(stageReact(), null);
  setStageReact('off');
  assert.equal(stageReact(), null);
});
