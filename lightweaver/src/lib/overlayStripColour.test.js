import test from 'node:test';
import assert from 'node:assert/strict';

import { overlayStripCurve, overlayStripGamma, throughStripCurve } from './overlayStripColour.js';
import { mixOverlays, normalizeOverlay } from './overlays.js';
import { layoutPhysicalFrame } from './layoutLiveFrame.js';
import { compOverlayLogicalFrame, hashCompOverlaySource } from './compOverlayRecording.js';

const strip = { id: 'a', pixels: [{ x: 10, y: 50 }, { x: 40, y: 50 }, { x: 500, y: 50 }] };
const strips = [strip];
const BROWN = [139, 90, 43];
const raw = { outputGammaEnabled: false, outputGammaValue: 2.2 };
const overlay = (patch = {}) => normalizeOverlay({
  id: 'o1', name: 'Brown',
  picture: { mode: 'sweep', speed: 0, width: 0.9, softness: 0, repeat: 1, glow: 0, colours: [BROWN, BROWN], frame: { x: 25, y: 50, halfWidth: 40, halfHeight: 10 } },
  ...patch,
});
const grey = { r: 120, g: 120, b: 120 };
const base = new Map([['a', { id: 'a', leds: [grey, grey, grey] }]]);

test('only a strip that plays raw values needs its overlays converted', () => {
  assert.equal(overlayStripCurve({ outputGammaEnabled: true }), null);
  assert.equal(overlayStripCurve(null), null);
  assert.equal(overlayStripGamma(raw), 2.2);
  assert.equal(overlayStripGamma({ outputGammaEnabled: false, outputGammaValue: 9 }), 2.2);
  const curve = overlayStripCurve(raw);
  assert.deepEqual([curve[0], curve[1], curve[255]], [0, 1, 255]);
});

test('brown keeps its colour on the strip instead of washing out to white', () => {
  const [r, g, b] = throughStripCurve(BROWN, overlayStripCurve(raw));
  assert.ok(b / r < 0.12, `blue is ${b / r} of red`); // as sent before: 0.31, near white on LEDs
  assert.ok(r > g && g > b && b >= 1);
});

test('the overlay is converted for the strip, the pattern under it and the screen are not', () => {
  const mixed = mixOverlays({ baseByStrip: base, overlays: [overlay()], strips, stripCurve: overlayStripCurve(raw) }).get('a');
  assert.deepEqual(mixed.leds[0], { r: 139, g: 90, b: 43 });
  assert.ok(mixed.stripLeds[0].r < 139 && mixed.stripLeds[0].b < 10);
  assert.deepEqual(mixed.stripLeds[2], grey); // outside the frame
  const without = mixOverlays({ baseByStrip: base, overlays: [overlay()], strips }).get('a');
  assert.equal('stripLeds' in without, false);
  assert.deepEqual(without.leds, mixed.leds);
});

test('the live lights and the recording both use the converted colours', () => {
  const curve = overlayStripCurve(raw);
  const frame = mixOverlays({ baseByStrip: base, overlays: [overlay()], strips, stripCurve: curve });
  const wiring = { ok: true, runs: [{ start: 0, count: 3 }], pixels: strip.pixels.map((_, sourceLed) => ({ stripId: 'a', sourceLed })) };
  const { r, g, b } = frame.get('a').stripLeds[0];
  const hex = [r, g, b].map(value => Math.round(value).toString(16).padStart(2, '0')).join('');
  assert.equal(layoutPhysicalFrame(frame, strips, wiring)[0], hex);
  const grouping = { id: 'g1', name: 'One', layers: [], overlays: [overlay()] };
  const plain = compOverlayLogicalFrame(base, { grouping, strips });
  const converted = compOverlayLogicalFrame(base, { grouping, strips, stripCurve: curve });
  assert.notDeepEqual(converted, plain);
});

test('only a raw strip changes the recording hash, so other recordings stay current', async () => {
  const grouping = { id: 'g1', name: 'One', layers: [], overlays: [overlay()] };
  const hash = led => hashCompOverlaySource({ grouping, strips, led });
  const before = await hashCompOverlaySource({ grouping, strips });
  assert.equal(await hash({ outputGammaEnabled: true }), before);
  assert.notEqual(await hash(raw), before);
});
