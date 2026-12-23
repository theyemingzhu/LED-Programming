import test from 'node:test';
import assert from 'node:assert/strict';
import { OVERLAY_COLOUR_LOOKS, colourLookEffects, hasColour, isColourLook, withoutColour } from './overlayColourLooks.js';

test('a colour look replaces the colour and leaves the motion alone', () => {
  const before = { trails: 1.5, slow: 0.4, hue: 30, bright: 0.2 };
  for (const look of OVERLAY_COLOUR_LOOKS) {
    const after = colourLookEffects(before, look);
    assert.equal(after.trails, 1.5);
    assert.equal(after.slow, 0.4);
    assert.equal(after.hue, undefined);
    assert.deepEqual(OVERLAY_COLOUR_LOOKS.filter(other => isColourLook(after, other)).map(other => other.id), [look.id]);
  }
  assert.deepEqual(withoutColour(before), { trails: 1.5, slow: 0.4 });
  assert.equal(hasColour(before), true);
  assert.equal(hasColour({ trails: 1 }), false);
});
