import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStageLight, applyStageLightToFrame, clearStageLight, setStageDim, setStageLight, stageLightActive, stagePlaces } from './stageLight.js';

const px = () => [[10, 20, 30], [200, 200, 200]];

test('with no source the same frame comes back', () => {
  clearStageLight();
  const frame = px();
  assert.equal(applyStageLight(frame, [], 0), frame);
  assert.equal(stageLightActive(), false);
});

test('an added light is added and clamped, and the given frame is not changed', () => {
  clearStageLight();
  setStageLight('music', () => [[5, 5, 5], [100, 0, 0]]);
  const frame = px();
  assert.deepEqual(applyStageLight(frame, [], 0), [[15, 25, 35], [255, 200, 200]]);
  assert.deepEqual(frame, px());
});

test('a replacing light takes the place of the comp, and null means nothing now', () => {
  clearStageLight();
  setStageLight('breath', () => [[1, 2, 3], null], { mode: 'replace' });
  assert.deepEqual(applyStageLight(px(), [], 0), [[1, 2, 3], [200, 200, 200]]);
  setStageLight('breath', () => null, { mode: 'replace' });
  const frame = px();
  assert.equal(applyStageLight(frame, [], 0), frame);
});

test('a dim source is a share of the brightness; a broken source is passed over', () => {
  clearStageLight();
  setStageLight('bad', () => { throw new Error('no'); });
  setStageDim('room', () => 0.5);
  assert.deepEqual(applyStageLight(px(), [], 0), [[5, 10, 15], [100, 100, 100]]);
  setStageDim('room', null); setStageLight('bad', null);
  assert.equal(stageLightActive(), false);
});

test('places are measured from the middle of the piece', () => {
  const places = stagePlaces([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }]);
  assert.equal(places[2].r, 0);
  assert.equal(places[0].r, 1);
  assert.equal(places[1].x, 1);
  assert.deepEqual(stagePlaces([]), []);
});

test('the canvas frame takes one asking of each source, on screen and on the strip alike', () => {
  clearStageLight();
  const strips = [{ id: 'a', pixels: [{ x: 0, y: 0 }] }, { id: 'b', pixels: [{ x: 1, y: 0 }] }];
  const byStrip = new Map([['a', { leds: [{ r: 10, g: 0, b: 0 }], stripLeds: [{ r: 4, g: 0, b: 0 }] }]]);
  assert.equal(applyStageLightToFrame(byStrip, strips, [], 0), byStrip);
  let asked = 0;
  setStageLight('music', () => { asked += 1; return [[5, 0, 0], [0, 7, 0]]; });
  const out = applyStageLightToFrame(byStrip, strips, [], 0);
  assert.equal(asked, 1);
  assert.equal(out.get('a').leds[0].r, 15);
  assert.equal(out.get('a').stripLeds[0].r, 9);
  assert.equal(out.get('b').leds[0].g, 7);
  assert.equal(byStrip.get('a').leds[0].r, 10);
  clearStageLight();
});
