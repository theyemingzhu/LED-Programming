import test from 'node:test';
import assert from 'node:assert/strict';
import { artboardLabel, fittedViewBox, lookForStrip, resizedViewBox, rulerStep } from './canvasChrome.js';

test('ruler steps keep labels apart at every zoom', () => {
  assert.equal(rulerStep(10), 10);
  assert.equal(rulerStep(1), 100);
  assert.equal(rulerStep(0.3), 500);
  assert.equal(rulerStep(100), 1);
});

test('the artboard is named in millimetres', () => {
  assert.equal(artboardLabel('0 0 640 400', 3.7795), '169 × 106 mm');
  assert.equal(artboardLabel('0 0 640 400', 0), '');
  assert.equal(artboardLabel('', 3.7795), '');
});

test('a strip plays its own look, else the nearest layer look', () => {
  const grouping = {
    stripLooks: { s3: { swatchId: 'own' } },
    layers: [{ id: 'a', look: { swatchId: 'outer' }, children: [{ stripId: 's1' }, { id: 'b', look: null, children: [{ stripId: 's2' }] }, { stripId: 's3' }] }],
  };
  assert.equal(lookForStrip(grouping, 's1').swatchId, 'outer');
  assert.equal(lookForStrip(grouping, 's2').swatchId, 'outer');
  assert.equal(lookForStrip(grouping, 's3').swatchId, 'own');
  assert.equal(lookForStrip(grouping, 'nope'), null);
});

test('the artboard is resized in millimetres and fitted around the LEDs', () => {
  assert.equal(resizedViewBox('10 20 640 400', 2, 500, 300), '10 20 1000 600');
  assert.equal(resizedViewBox('0 0 640 400', 2, 5, 300), null);
  assert.equal(fittedViewBox([{ pixels: [{ x: 100, y: 50 }, { x: 300, y: 250 }] }], 2, 10), '80 30 240 240');
  assert.equal(fittedViewBox([], 2), null);
});
