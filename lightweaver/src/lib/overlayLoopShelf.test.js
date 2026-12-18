import test from 'node:test';
import assert from 'node:assert/strict';
import { OVERLAY_LOOP_IDS, overlayLoopSample } from './overlayLoops.js';
import { loopPatch, loopShelf, leaveLoopPatch } from './overlayLoopShelf.js';
import { normalizePlacedLook } from './placedLook.js';
import { mixOverlays, normalizeOverlay, overlaySampler } from './overlays.js';

const frame = { x: 5, y: 0, halfWidth: 20, halfHeight: 10, turn: 0 };
const strips = [{ id: 'a', pixels: [0, 4, 8, 12, 16].map(x => ({ x, y: 0 })) }];
const overlayWith = (loop, extra = {}) => normalizeOverlay({ id: 'o1', picture: { mode: 'loop', loop, frame }, ...extra });

test('the shelf lists every loop and marks the one the picture plays', () => {
  const none = loopShelf(normalizePlacedLook({}));
  assert.equal(none.length, OVERLAY_LOOP_IDS.length);
  assert.ok(none.every(card => !card.selected && card.name && card.note));
  const cards = loopShelf(normalizePlacedLook({ mode: 'loop', loop: 'aurora' }));
  assert.deepEqual(cards.filter(card => card.selected).map(card => card.id), ['aurora']);
});

test('a loop picture keeps only its id; an unknown loop falls back to rings', () => {
  const picture = normalizePlacedLook({ mode: 'loop', loop: 'fire', media: { junk: true } });
  assert.equal(picture.mode, 'loop');
  assert.equal(picture.loop, 'fire');
  assert.equal('media' in picture, false);
  assert.equal(normalizePlacedLook({ mode: 'loop', loop: 'nope' }).mode, 'rings');
  assert.deepEqual(normalizePlacedLook(picture), picture, 'normalising twice changes nothing');
});

test('choosing a loop keeps frame, blend, amount and effects; the name follows unless the owner typed one', () => {
  const rings = normalizeOverlay({ id: 'o1', name: 'Tide rings', blend: 'add', amount: 0.6, effects: { slow: 0.5, trails: 1 }, picture: { mode: 'rings', frame } });
  const patch = loopPatch(rings, 'lava');
  assert.equal(patch.name, 'Lava');
  assert.equal(patch.picture.mode, 'loop');
  assert.deepEqual(patch.picture.frame, rings.picture.frame);
  const typed = normalizeOverlay({ id: 'o2', name: 'Over the door', picture: { mode: 'rings', frame } });
  assert.equal('name' in loopPatch(typed, 'lava'), false);
  assert.equal(loopPatch(rings, 'nope'), null);
  assert.equal(leaveLoopPatch(overlayWith('fire')).picture.mode, 'rings');
});

test('an overlay with a loop mixes the loop over the strip, and a 20 s recording closes on itself', () => {
  const overlay = overlayWith('ocean');
  const led = t => mixOverlays({ overlays: [overlay], strips, t, loopSeconds: 20 }).get('a').leds;
  const at = led(3).map(c => [c.r, c.g, c.b]);
  assert.ok(at.some(c => c[0] + c[1] + c[2] > 0), 'the loop lights the strip');
  assert.notDeepEqual(at, led(9).map(c => [c.r, c.g, c.b]), 'and it moves');
  const sampler = overlaySampler(overlay, strips, { loopSeconds: 20 });
  assert.deepEqual(sampler(20).map(s => s.rgb), sampler(0).map(s => s.rgb));
  assert.deepEqual(sampler(23.3).map(s => s.rgb), sampler(3.3).map(s => s.rgb));
});

test('Slow, Soften and Colour effects apply to a loop like any picture', () => {
  const plain = overlayWith('caustics');
  const slow = overlayWith('caustics', { effects: { slow: 0.5 } });
  const t = 8;
  const raw = overlaySampler(plain, strips)(t / 2).map(s => s.rgb);
  assert.deepEqual(overlaySampler(slow, strips)(t).map(s => s.rgb), raw, 'Slow stretches time');
  const hue = overlayWith('fire', { effects: { hue: 120 } });
  assert.notDeepEqual(overlaySampler(hue, strips)(4).map(s => s.rgb), overlaySampler(overlayWith('fire'), strips)(4).map(s => s.rgb));
  const soft = overlayWith('nebula', { effects: { soften: 0.8 } });
  assert.notDeepEqual(overlaySampler(soft, strips)(4).map(s => s.rgb), overlaySampler(overlayWith('nebula'), strips)(4).map(s => s.rgb));
});

test('outside the frame a loop draws nothing, and inside it matches the generator', () => {
  const overlay = overlayWith('smoke');
  const far = [{ id: 'far', pixels: [{ x: 500, y: 500 }] }];
  assert.equal(overlaySampler(overlay, far)(3)[0], null);
  // Led at x=5 is the frame's centre: u = v = 0.5.
  const centre = [{ id: 'c', pixels: [{ x: 5, y: 0 }] }];
  assert.deepEqual(overlaySampler(overlay, centre)(3)[0].rgb, overlayLoopSample('smoke', 0.5, 0.5, 3).rgb);
});
