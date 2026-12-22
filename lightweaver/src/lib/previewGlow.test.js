import assert from 'node:assert/strict';
import test from 'node:test';
import { drawPreviewGlow, resizePreview, shouldPaintPreview } from './previewGlow.js';

test('desktop glow filters fewer pixels while retaining both halo widths and source alignment', () => {
  const draws = [];
  let allocations = 0;
  function makeCanvas(width, height) {
    const canvas = { width, height, ownerDocument: { createElement() {
      allocations++;
      return makeCanvas(0, 0);
    } } };
    const ctx = {
      canvas,
      save() {}, restore() {}, clearRect() {}, setTransform() {},
      beginPath() {}, arc() {}, fill() {},
      drawImage(source, x, y, w = source.width, h = source.height, dx, dy, dw, dh) {
        draws.push({ target: canvas, filter: this.filter, x, y, w, h, dx, dy, dw, dh });
      },
    };
    canvas.getContext = () => ctx;
    return canvas;
  }
  const stage = makeCanvas(1920, 1080);
  const render = () => drawPreviewGlow(stage.getContext('2d'), {
    glow: 1, dotPx: 6, wBlur: 18, tBlur: 6,
    stripData: [{ leds: [{ x: 480, y: 270, r: 200, g: 100, b: 0 }] }],
    toX: x => x, toY: y => y, stripDisplayAlpha: () => 1,
  });
  render();
  const passes = draws.filter(d => d.filter?.startsWith('blur'));
  assert.equal(passes.length, 2);
  for (const [i, pass] of passes.entries()) {
    assert.ok(pass.w * pass.h <= stage.width * stage.height / 4, 'blur still runs at stage resolution');
    assert.equal(parseFloat(pass.filter.slice(5)) * stage.width / pass.w, [18, 6][i]);
  }
  const output = draws.at(-1);
  assert.equal(output.target, stage);
  assert.ok(output.dw * output.dh < 1920 * 1080 / 10);
  assert.ok(output.dx <= 480 - 69 && output.dx + output.dw >= 480 + 69);
  assert.ok(output.dy <= 270 - 69 && output.dy + output.dh >= 270 + 69);
  assert.deepEqual([output.dx, output.dy, output.dw, output.dh],
    [output.x, output.y, output.w, output.h].map(n => n * 4));
  const created = allocations;
  render();
  assert.equal(allocations, created);
  stage.width = 811;
  stage.height = 603;
  render();
  const resized = draws.at(-1);
  assert.equal(resized.dx, resized.x * (811 / 203));
  assert.equal(resized.dy, resized.y * (603 / 151));

  stage.width = 160;
  stage.height = 90;
  draws.length = 0;
  render();
  assert.equal(draws.length, 2);
  for (const draw of draws) {
    assert.equal(draw.target, stage);
    assert.deepEqual([draw.w, draw.h], [160, 90]);
  }
});

test('large preview respects the pixel budget, DPR override and stable dimensions', () => {
  const stage = {};
  resizePreview(stage, 1000, 800, 2, 1);
  assert.deepEqual([stage.width, stage.height], [632, 506]);
  assert.equal(stage._previewScale, Math.sqrt(0.4));
  resizePreview(stage, 1000, 800, 2, 1, true);
  assert.deepEqual([stage.width, stage.height], [1000, 800]);
  resizePreview(stage, 3840, 2160, 2, 1);
  assert.deepEqual([stage.width, stage.height], [1920, 1080]);
  resizePreview(stage, 1250, 1000, 2, 1.5);
  assert.deepEqual([stage.width, stage.height], [1875, 1500]);
  resizePreview(stage, 600, 400, 2, 1);
  assert.deepEqual([stage.width, stage.height], [600, 400]);
  Object.freeze(stage);
  resizePreview(stage, 600, 400, 2, 1);
});

test('paused preview paints a changed pattern immediately, then idles', () => {
  const painted = () => {};
  const replacement = () => {};
  assert.equal(shouldPaintPreview(false, 10, 60, replacement, painted), true);
  assert.equal(shouldPaintPreview(false, 10, 60, painted, painted), false);
  assert.equal(shouldPaintPreview(true, 10, 60, replacement, painted), false);
});
