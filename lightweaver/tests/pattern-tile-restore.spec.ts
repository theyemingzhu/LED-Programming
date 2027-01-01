import { test, expect } from '@playwright/test';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';

// A real 2D canvas in a blank, isolated page. Count path rasterization separately
// from a blit, which should be the only work on a return to the original still.
test('the animated tile restores its exact still without drawing the lines again', async ({ page }) => {
  await page.route('**/*', route => route.abort());
  await page.setContent('<style>canvas {width:174px;height:98px}</style><div id="tile"></div>');
  const { outputFiles } = buildSync({
    stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { flushSync } from 'react-dom';
      import PatternShapeTile from './src/v3/PatternShapeTile.jsx';
      import { tilePiece, createTileYield, queueStill } from './src/lib/carvedTile.js';
      const root = createRoot(document.getElementById('tile'));
      let piece = tilePiece(Array.from({length:553}, (_, i) => ({
        x: Math.cos(i / 88), y: Math.sin(i / 88),
      })));
      const waitForPicture = createTileYield(() => null);
      const palette = ['#ff5500', '#22ffaa', '#0022aa'];
      let strokes = 0, reference, saved = 0, restored = 0;
      const prototype = CanvasRenderingContext2D.prototype;
      const backups = new WeakSet();
      const draw = prototype.drawImage;
      prototype.drawImage = function(source, ...args) {
        if (source.isConnected) { saved++; backups.add(this.canvas); }
        if (this.canvas.isConnected && backups.has(source)) restored++;
        return draw.call(this, source, ...args);
      };
      const stroke = prototype.stroke;
      prototype.stroke = function(...args) {
        if (this.canvas.isConnected) strokes++;
        return stroke.apply(this, args);
      };
      const pixels = () => {
        const canvas = document.querySelector('canvas');
        return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      };
      window.tile = {
        show(live, replace = false) {
          if (replace) piece = tilePiece(piece.points.map(({x, y}) => ({ x, y: y * 0.4 })));
          flushSync(() => root.render(React.createElement(PatternShapeTile,
            { patternId: 'plasma', palette, piece, live, waitForPicture })));
        },
        strokes: () => strokes,
        copies: () => [saved, restored],
        capture() { reference = pixels(); return reference.length; },
        same() { const p = pixels(); return p.length === reference.length && reference.every((v,i) => p[i] === v); },
        drain: () => new Promise(resolve => requestAnimationFrame(() => queueStill(() => resolve(strokes)))),
      };
      window.tile.show(false);
    ` },
    bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.hot': 'false' },
  });
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.waitForFunction(() => (window as any).tile.strokes() > 0);
  const bytes = await page.evaluate(() => (window as any).tile.capture());
  expect(bytes).toBe(174 * 98 * 4);
  const copies = () => page.evaluate(() => (window as any).tile.copies());
  expect(await copies()).toEqual([0, 0]);
  for (let visit = 0; visit < 2; visit++) {
    await page.evaluate(() => (window as any).tile.show(true));
    await page.waitForFunction(() => !(window as any).tile.same());
    const before = await page.evaluate(() => {
      const tile = (window as any).tile;
      const strokes = tile.strokes();
      tile.show(false);
      return strokes;
    });
    await page.waitForFunction(() => (window as any).tile.same());
    expect(await page.evaluate(() => (window as any).tile.drain())).toBe(before);
    expect(await copies()).toEqual([visit + 1, visit + 1]);
  }

  // A different layout with the same number of lights needs a new still.
  await page.evaluate(() => (window as any).tile.show(true));
  await page.waitForFunction(() => !(window as any).tile.same());
  const prior = await page.evaluate(() => {
    const tile = (window as any).tile;
    const strokes = tile.strokes();
    tile.show(false, true);
    return strokes;
  });
  await page.waitForFunction(count => (window as any).tile.strokes() > count, prior);
  expect(await page.evaluate(() => (window as any).tile.same())).toBe(false);
  expect(await copies()).toEqual([3, 2]);
});
