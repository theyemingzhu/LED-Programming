import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { transformSync } from 'esbuild';
import { createTileYield, tilePiece } from './carvedTile.js';
import { noteConnectedCardPatternBank } from './cardPatternBank.js';

const tile = new URL('../v3/PatternShapeTile.jsx', import.meta.url);
const jsx = registerHooks({
  load(url, context, next) {
    if (url !== tile.href) return next(url, context);
    return { format: 'module', shortCircuit: true,
      source: transformSync(readFileSync(tile, 'utf8'), { loader: 'jsx', jsx: 'automatic' }).code };
  },
});
const { default: PatternShapeTile } = await import(tile.href).finally(() => jsx.deregister());

test('an active tile can restore only its own intact static picture', async t => {
  const frames = new Set();
  const paints = [], copies = [];
  let tileCanvas, reduced = false;
  let resize, visible, press, now = 200;
  const piece = tilePiece([{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 3 }]);
  const wait = createTileYield(() => press);
  const waitForPicture = (_, painted) => wait(now, painted);
  const document = {
    nodeType: 9, addEventListener() {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '' }) },
    createElement() {
      const canvas = { nodeType: 1, tagName: 'CANVAS', width: 80, height: 50, style: {}, listeners: new Map(),
        ownerDocument: document, setAttribute() {}, getContext: () => brush,
        addEventListener(event, cb) { this.listeners.set(event, cb); },
        removeEventListener(event, cb) { if (this.listeners.get(event) === cb) this.listeners.delete(event); } };
      tileCanvas ??= canvas;
      const brush = { canvas, isContextLost: () => canvas.lost, fillRect() {},
        drawImage(source) {
          if (source.broken) throw new Error('missing backing store');
          if (source === tileCanvas || (canvas === tileCanvas && source.width === canvas.width)) copies.push([canvas, source]);
        },
        beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, save() {}, restore() {},
        set fillStyle(value) { if (canvas === tileCanvas && value === 'black') paints.push(canvas.width); } };
      return canvas;
    },
  };
  const globals = {
    document, window: { document, HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true,
    matchMedia: () => ({ matches: reduced }),
    ResizeObserver: class { constructor(cb) { resize = width => cb([{ contentRect: { width, height: 50 } }]); } observe() {} disconnect() {} },
    IntersectionObserver: class { constructor(cb) { visible = isIntersecting => cb([{ isIntersecting }]); } observe() {} disconnect() {} },
    requestAnimationFrame(cb) { frames.add(cb); return cb; },
    cancelAnimationFrame(cb) { frames.delete(cb); },
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document,
    addEventListener() {}, appendChild(node) { node.parentNode = this; }, removeChild(node) { node.parentNode = null; } });
  t.after(async () => {
    try { await act(async () => root.unmount()); } finally { Object.assign(globalThis, previous); }
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queue = () => t.mock.timers.tick(1);
  const tick = (ms = 17) => {
    now += ms;
    const pending = [...frames];
    frames.clear();
    pending.forEach(cb => cb(now));
    queue();
  };
  const render = async (live, changes) => {
    await act(async () => root.render(React.createElement(PatternShapeTile,
      { piece, live, patternId: 'fire', palette: ['#ff0000'], waitForPicture, ...changes })));
    visible(true);
    queue();
  };

  await render(false);
  assert.equal(paints.length, 1);
  assert.equal(copies.length, 0, 'no snapshot on a static page');
  press = { awaitingFrame: true };
  await render(true);
  tick();
  assert.equal(copies.length, 0, 'no copy while giving the main preview priority');
  press = null;
  tick(40);
  tick(40);
  assert.equal(paints.length, 3);
  await render(false);
  assert.equal(paints.length, 3, 'no second rendering of the same fullMoment');
  assert.deepEqual(copies.map(([to, from]) => [to === tileCanvas, from === tileCanvas]), [[false, true], [true, false]]);

  const animate = async changes => {
    await render(true, changes);
    tick();
    tick(40);
  };
  await animate();
  resize(120);
  await render(false);
  assert.equal(paints.at(-1), 120);
  const red = { palette: ['#aa0000'] };
  await animate();
  await render(false, red);
  await animate(red);
  await render(false, { ...red, patternId: 'ocean' });
  await animate({ ...red, patternId: 'ocean' });
  await render(false, { ...red, patternId: 'ocean', piece: { ...piece } });
  assert.equal(copies.filter(([to]) => to === tileCanvas).length, 1, 'never restore across changes');

  for (const damage of ['tile', 'backup', 'broken', 'resized']) {
    await animate();
    const [backup, from] = copies.at(-1);
    assert.equal(from, tileCanvas);
    if (damage === 'broken') backup.broken = true;
    else if (damage === 'resized') backup.width++;
    else {
      const canvas = damage === 'tile' ? tileCanvas : backup;
      canvas.lost = true;
      canvas.listeners.get('contextlost')();
      canvas.lost = false;
      canvas.listeners.get('contextrestored')?.();
    }
    const before = paints.length;
    await render(false);
    assert.equal(paints.length, before + 1, damage + ' must redraw');
    assert.equal(copies.filter(([to]) => to === tileCanvas).length, 1);
  }

  // The same name can denote different visuals on an older card.
  const jellyfish = { patternId: 'jellyfish' };
  // A status check can change the bank while the same unhovered tile stays
  // mounted. A rerender alone must update the picture without a live toggle.
  try {
    noteConnectedCardPatternBank({ patternBank: 1 });
    await render(false, jellyfish);
    const prior = paints.length;
    noteConnectedCardPatternBank({ patternBank: 2 });
    await render(false, jellyfish);
    assert.equal(paints.length, prior + 1, 'replace the fallback with native Jellyfish');
    const observer = visible;
    noteConnectedCardPatternBank({ patternBank: 3 });
    await render(false, jellyfish);
    assert.equal(visible, observer, 'an equivalent bank keeps the existing observers');
    assert.equal(paints.length, prior + 1);
    noteConnectedCardPatternBank({ patternBank: 1 });
    await render(false, jellyfish);
    assert.equal(paints.length, prior + 2, 'return to the older card’s fallback');
  } finally { noteConnectedCardPatternBank(null); }
  await render(false, jellyfish);
  await animate(jellyfish);
  const beforeSwitch = paints.length;
  try {
    noteConnectedCardPatternBank({ patternBank: 2 });
    await render(false, jellyfish);
    assert.equal(paints.length, beforeSwitch + 1, 'do not restore a fallback for a different bank');
  } finally { noteConnectedCardPatternBank(null); }

  const count = copies.length;
  reduced = true;
  await animate();
  await render(false);
  assert.equal(copies.length, count, 'no copy for reduced motion');
  reduced = false;
  await animate({ waitForPicture: undefined });
  await render(false, { waitForPicture: undefined });
  assert.equal(copies.length, count, 'other shelves keep their existing renderer');
  await act(async () => root.unmount());
  assert.equal(frames.size, 0);
  assert.equal(tileCanvas.listeners.size, 0);
});
