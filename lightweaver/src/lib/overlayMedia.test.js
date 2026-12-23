import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OVERLAY_MEDIA_MAX_BYTES, OVERLAY_MEDIA_MAX_FRAMES, buildOverlayMedia, mediaDurationSeconds, mediaFrameIndexAt, normalizeOverlayMedia,
  overlayMediaGrid, overlayMediaMaxFrames, overlayMediaSample, overlayMediaTrimmedSentence, planMediaFrames, planVideoTimes,
} from './overlayMedia.js';
import { gifFrameDelays } from './overlayMediaLoad.js';
import { normalizePlacedLook } from './placedLook.js';
import { mixOverlays, normalizeOverlay, overlaySampler } from './overlays.js';

const solid = (w, h, rgb) => Uint8Array.from({ length: w * h * 3 }, (_, i) => rgb[i % 3]);
const clip = (delays, colours, w = 2, h = 2) => buildOverlayMedia({ name: 'c.gif', width: w, height: h, delays, frames: colours.map(c => solid(w, h, c)) });

test('the frame showing at a time is found by adding up the delays, and it loops', () => {
  const delays = [100, 300, 200];
  const at = ms => mediaFrameIndexAt(delays, ms / 1000);
  assert.deepEqual([0, 99, 100, 399, 400, 599, 600, 700, 1000, -1].map(at), [0, 0, 1, 1, 2, 2, 0, 1, 2, 2]);
  assert.equal(mediaFrameIndexAt([500], 12), 0);
  assert.equal(mediaFrameIndexAt([], 1), 0);
  assert.equal(mediaFrameIndexAt(delays, 3.0), mediaFrameIndexAt(delays, 0)); // 5 loops of 600 ms
});

test('a short GIF keeps every frame; a long one is sampled on an even grid', () => {
  assert.deepEqual(planMediaFrames([100, 0, 50]), [{ source: 0, delay: 100 }, { source: 1, delay: 100 }, { source: 2, delay: 50 }]);
  const long = Array.from({ length: 300 }, () => 100); // 30 frames a second is not kept: 300 frames, 30 s
  const plan = planMediaFrames(long, 40);
  assert.equal(plan.length, 40);
  assert.ok(plan.every((item, k) => item.source >= 0 && item.source < 300 && (k === 0 || item.source >= plan[k - 1].source)));
  const total = plan.reduce((sum, item) => sum + item.delay, 0);
  assert.ok(Math.abs(total - 30000) <= 40, `the clip keeps its length (${total})`);
  assert.deepEqual(planMediaFrames(long, 40), plan, 'the same every time');
});

test('a video is read at an even grid of times, at most ten a second', () => {
  const plan = planVideoTimes(2, 96);
  assert.equal(plan.times.length, 20);
  assert.equal(plan.delay, 100);
  assert.ok(Math.abs(plan.times[0] - 0.05) < 1e-9 && Math.abs(plan.times[19] - 1.95) < 1e-9);
  assert.equal(planVideoTimes(20, 96).times.length, 96);
  assert.deepEqual(planVideoTimes(0).times, [0]);
});

test('the grid keeps the aspect with a longer side of 24 and the frame budget bounds the strip', () => {
  assert.deepEqual(overlayMediaGrid(1920, 1080), { width: 24, height: 14 });
  assert.deepEqual(overlayMediaGrid(100, 400), { width: 6, height: 24 });
  assert.equal(overlayMediaMaxFrames(24, 24), 94); // the byte budget, not the frame cap
  assert.ok(overlayMediaMaxFrames(24, 24) * 24 * 24 * 3 <= OVERLAY_MEDIA_MAX_BYTES);
  assert.match(overlayMediaTrimmedSentence(34.2), /34 seconds long\. Its first 20 seconds/);
});

test('a stored clip is whole or it is nothing', () => {
  const media = clip([200, 200], [[255, 0, 0], [0, 0, 255]]);
  assert.equal(mediaDurationSeconds(media), 0.4);
  assert.deepEqual(normalizeOverlayMedia(JSON.parse(JSON.stringify(media))), media);
  assert.equal(normalizeOverlayMedia({ ...media, delays: [200] }), null);
  assert.equal(normalizeOverlayMedia({ ...media, width: 99 }), null);
  assert.equal(normalizeOverlayMedia({ ...media, data: media.data.slice(4) }), null);
  // Without a whole clip a media picture falls back to rings.
  assert.equal(normalizePlacedLook({ mode: 'media', media: { ...media, data: 'x' } }).mode, 'rings');
  assert.equal(normalizePlacedLook({ mode: 'media', media }).mode, 'media');
});

test('a clip sample takes the clip colour and its luma, and is the same on every call', () => {
  const media = clip([200, 200], [[255, 0, 0], [0, 0, 255]]);
  const red = overlayMediaSample(media, 0.5, 0.5, 0.1);
  const blue = overlayMediaSample(media, 0.5, 0.5, 0.25);
  assert.deepEqual(red.rgb, [255, 0, 0]);
  assert.deepEqual(blue.rgb, [0, 0, 255]);
  assert.ok(red.level > blue.level);
  assert.deepEqual(overlayMediaSample(media, 0.5, 0.5, 0.1 + 0.4 * 7), red);
});

test('an overlay with a clip mixes its frames over time, and a recording loop closes on the clip length', () => {
  const media = clip([500, 500], [[255, 0, 0], [0, 0, 255]]);
  const strips = [{ id: 'a', pixels: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }];
  const overlay = normalizeOverlay({ id: 'o1', picture: { mode: 'media', media, frame: { x: 5, y: 0, halfWidth: 20, halfHeight: 10, turn: 0 } } });
  const led = t => mixOverlays({ overlays: [overlay], strips, t, loopSeconds: 20 }).get('a').leds[0];
  assert.deepEqual([led(0.2), led(0.7)].map(c => [c.r, c.g, c.b]), [[255, 0, 0], [0, 0, 255]]);
  // The 1 s clip fits the 20 s loop exactly, so the recording's last frame leads back into its first.
  assert.deepEqual(overlaySampler(overlay, strips, { loopSeconds: 20 })(20.2)[0].rgb, overlaySampler(overlay, strips, { loopSeconds: 20 })(0.2)[0].rgb);
  // A clip that does not divide the loop evenly is nudged to whole passes or crossfaded; never a hard jump.
  const odd = normalizeOverlay({ id: 'o2', picture: { mode: 'media', media: clip([1700], [[255, 0, 0]]), frame: overlay.picture.frame } });
  assert.deepEqual(overlaySampler(odd, strips, { loopSeconds: 20 })(19.99)[0].rgb, overlaySampler(odd, strips, { loopSeconds: 20 })(0)[0].rgb);
});

test('gif delays are read from the file bytes', () => {
  const gif = Uint8Array.from([
    ...Buffer.from('GIF89a'), 2, 0, 2, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
    0x21, 0xf9, 4, 0, 30, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 2, 0x44, 0x01, 0,
    0x21, 0xf9, 4, 0, 5, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b,
  ]);
  assert.deepEqual(gifFrameDelays(gif), [300, 50]);
  assert.deepEqual(gifFrameDelays(Uint8Array.from([1, 2, 3])), []);
});
