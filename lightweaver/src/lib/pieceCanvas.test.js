import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { transformSync } from 'esbuild';

const module = new URL('../components/layout/comps/PieceCanvas.jsx', import.meta.url);
const jsx = registerHooks({
  load(url, context, next) {
    if (url !== module.href) return next(url, context);
    return { format: 'module', shortCircuit: true,
      source: transformSync(readFileSync(module, 'utf8'), { loader: 'jsx', jsx: 'automatic' }).code };
  },
});
const { PieceCanvas } = await import(module.href).finally(() => jsx.deregister());

test('piece thumbnails draw the latest colours on the first observed size without forcing layout on mount', async t => {
  let observer, reads = 0;
  const dots = [], sizes = [];
  const brush = {
    beginPath() {}, arc() {}, rect() {}, ellipse() {}, setTransform() {}, stroke() {},
    clearRect(x, y, w, h) { sizes.push([w, h]); },
    fill() { dots.push(this.fillStyle); },
  };
  const canvas = {
    nodeType: 1, tagName: 'CANVAS', style: {}, setAttribute() {}, getContext: () => brush,
    get clientWidth() { reads++; return 71; }, get clientHeight() { reads++; return 56; },
  };
  const document = { nodeType: 9, addEventListener() {}, createElement: () => canvas };
  const globals = {
    document, window: { document, HTMLIFrameElement: class {}, devicePixelRatio: 2 },
    getComputedStyle: () => ({ getPropertyValue: name => name === '--artboard' ? 'black' : 'blue' }),
    ResizeObserver: class {
      constructor(report) { observer = this; this.report = report; }
      observe(node) { assert.equal(node, canvas); }
      disconnect() { this.stopped = true; }
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document,
    addEventListener() {}, appendChild(node) { node.parentNode = this; }, removeChild(node) { node.parentNode = null; } });
  t.after(async () => {
    try { await act(async () => root.unmount()); } finally { Object.assign(globalThis, previous); }
  });
  const render = (r, tight = true, shape = {}) => act(async () => root.render(React.createElement(PieceCanvas, {
    strips: [{ id: 'strip', pixels: [{ x: 1, y: 2 }] }], tight, ...shape,
    frame: new Map([['strip', { leds: [{ r, g: 0, b: 0 }] }]]),
  })));
  const resize = (width, height, padding = 0) => observer.report([{ target: canvas, contentRect: { width, height },
    borderBoxSize: [{ inlineSize: width + padding, blockSize: height + padding }] }]);
  await render(40);
  assert.equal(reads, 0, 'mount should not synchronously ask for layout');
  resize(0, 0);
  await render(60);
  assert.deepEqual(sizes, []);
  resize(59.6, 32.2);
  assert.deepEqual(sizes, [[60, 32]], 'draw before the observer returns');
  assert.equal(dots.at(-1), 'rgb(60,0,0)');
  assert.deepEqual([canvas.width, canvas.height], [120, 64]);
  assert.equal(reads, 0);
  await render(80, false);
  assert.equal(dots.at(-1), 'rgb(80,0,0)');
  assert.ok(dots.includes('black'), 'the full board retains its backing');
  resize(61, 46, 10);
  assert.deepEqual(sizes.at(-1), [71, 56], 'client dimensions include the padding');
  window.devicePixelRatio = 4;
  await render(90, false, { round: true, ring: true });
  observer.report([{ target: canvas, contentRect: { width: 61, height: 46 } }]);
  assert.equal(brush.lineWidth, 2.5, 'the round board retains its ring');
  assert.deepEqual([canvas.width, canvas.height], [213, 168], 'legacy observers use client dimensions and the 3× pixel ratio limit');
  resize(0, 0);
  await render(100, true, { round: true });
  resize(31, 31);
  assert.equal(dots.at(-1), 'rgb(100,0,0)');
  assert.deepEqual([canvas.width, canvas.height], [93, 93]);
  const count = sizes.length;
  await act(async () => root.unmount());
  assert.equal(observer.stopped, true);
  resize(42, 42);
  assert.equal(sizes.length, count);
});
