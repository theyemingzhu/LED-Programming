import test from 'node:test';
import assert from 'node:assert/strict';
import { compFrame, compStageFrames, mixFrames } from './compFrame.js';
import { layoutPhysicalFrame } from './layoutLiveFrame.js';

const strips = [{ id: 'a', pixels: Array.from({ length: 10 }, (_, i) => ({ x: i, y: 0 })) }];
const view = { layers: [{ id: 'L', children: [{ stripId: 'a' }], look: { swatchId: 's1' } }], stripLooks: {}, overlays: [] };
const colours = id => (id === 's1' ? ['#ff0000', '#0000ff'] : []);

test('a strip is painted along its look palette', () => {
  const frame = compFrame({ view, strips, colours, t: 0 });
  const leds = frame.get('a').leds;
  assert.equal(leds.length, 10);
  assert.ok(leds[0].r > leds[0].b);
});
test('a layer switched off, or no look, is dark', () => {
  const off = compFrame({ view: { ...view, layers: [{ ...view.layers[0], lookOn: false }] }, strips, colours });
  assert.ok(off.get('a').leds.every(led => led.r < 20 && led.b < 20));
  const none = compFrame({ view: { layers: [], overlays: [] }, strips, colours });
  assert.ok(none.get('a').leds.every(led => led.r < 20));
});
test('mixFrames moves from one frame to the other', () => {
  const a = new Map([['a', { leds: [{ r: 0, g: 0, b: 0 }] }]]);
  const b = new Map([['a', { leds: [{ r: 200, g: 100, b: 0 }] }]]);
  assert.equal(mixFrames(a, b, 0.5).get('a').leds[0].r, 100);
  assert.equal(mixFrames(a, b, 0), a);
  assert.equal(mixFrames(a, b, 1), b);
});

test('hovering a different comp only paints the canvas and never replaces the selected live frame', () => {
  const pixels = [{ id: 'a', pixels: [{}] }];
  const wiring = { ok: true, runs: [{ start: 0, count: 1 }], pixels: [{ stripId: 'a', sourceLed: 0 }] };
  const read = frame => layoutPhysicalFrame(frame, pixels, wiring);
  const red = compFrame({ view, strips: pixels, colours: () => ['#ff0000'] });
  const blue = compFrame({ view, strips: pixels, colours: () => ['#0000ff'] });
  const calls = [];
  const render = id => { calls.push(id); return id === 'c1' ? red : blue; };
  const preview = compStageFrames(red, 'c2', null, render);
  assert.deepEqual(read(preview.hover), ['0000e6']);
  assert.deepEqual(read(preview.playing), ['e60000']);
  assert.equal(preview.playing, red);
  assert.equal(compStageFrames(red, null, null, render), null);
  assert.deepEqual(calls, ['c2'], 'no extra frame on a normal tick or pointer leave');

  // A click starts the real transition. Moving the pointer cannot interrupt it.
  const fade = { from: 'c1', to: 'c2', at: 1000, ms: 1000 };
  const transition = compStageFrames(blue, null, fade, render, 1500);
  const over = compStageFrames(blue, 'c1', fade, render, 1500);
  assert.deepEqual(read(transition.playing), ['730073']);
  assert.deepEqual(read(over.playing), read(transition.playing));
  assert.equal(over.hover, red);
  assert.equal(compStageFrames(blue, 'c1', fade, render, 2000).playing, blue);
  assert.equal(compStageFrames(blue, null, fade, render, 2000), null);
});
