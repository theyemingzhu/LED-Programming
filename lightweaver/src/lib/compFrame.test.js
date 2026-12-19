import test from 'node:test';
import assert from 'node:assert/strict';
import { compFrame, mixFrames } from './compFrame.js';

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
