import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('Build groups start open with separate controls and keep the film action independent', () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('../build/BuildPanel.jsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  const mod = {};
  new Function('module', 'require', bundle.outputFiles[0].text)(mod, createRequire(import.meta.url));
  const markup = renderToStaticMarkup(createElement(mod.exports.BuildPanel, {
    state: { layers: [], hidden: {} }, stack: [{ id: 'face', name: 'Face', kind: 'wood' }], onMakeFilm() {},
  }));
  const regions = [...markup.matchAll(/aria-expanded="true" aria-controls="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(regions).size, 3);
  for (const region of regions) assert.ok(markup.includes('id="' + region + '"'));
  assert.match(markup, /From the side<\/span><\/button>.*data-testid="build-make-film"/);
});

test('Wiring scrolls the selection and both advanced editors with the rows, leaving messages and tools outside', () => {
  const source = readFileSync(new URL('./WiringPanel.jsx', import.meta.url), 'utf8');
  const list = source.indexOf('className="lyr-scroll lyr-wire-stack"');
  assert.ok(list > source.indexOf('data-testid="wire-testbar"'));
  const feedback = source.indexOf('className="lyr-wire-feedback"');
  const contents = source.slice(list, feedback);
  for (const fragment of ['<SelectionSection', 'groups.map(pinGroup)', '<PinAdvanced', '{stripAdvanced}']) {
    assert.ok(contents.includes(fragment), fragment);
  }
  assert.ok(source.indexOf('data-testid="wire-totals"') > feedback);
});
