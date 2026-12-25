import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStageLight, clearStageLight, setStageDim, setStageLight, stageLightActive, stagePlaces } from './stageLight.js';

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
