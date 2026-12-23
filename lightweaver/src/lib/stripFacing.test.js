import assert from 'node:assert/strict';
import test from 'node:test';
import { stripFacingAngle } from './stripFacing.js';

test('a strip nobody aimed shines all around', () => {
  assert.equal(stripFacingAngle({ emit: 'dir', angle: 0 }), null);
  assert.equal(stripFacingAngle({ emit: 'dir' }), null);
  assert.equal(stripFacingAngle({ emit: 'omni', angle: 90, facingSet: true }), null);
  assert.equal(stripFacingAngle(null), null);
});

test('an aimed strip keeps its direction, straight up included', () => {
  assert.equal(stripFacingAngle({ emit: 'dir', angle: 0, facingSet: true }), 0);
  assert.equal(stripFacingAngle({ emit: 'dir', angle: -90, facingSet: true }), -90);
  assert.equal(stripFacingAngle({ emit: 'dir', angle: 45 }), 45, 'aimed before facingSet existed');
});
