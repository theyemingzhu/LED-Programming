import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function load(path) {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  const mod = {};
  new Function('module', 'require', bundle.outputFiles[0].text)(mod, createRequire(import.meta.url));
  return mod.exports;
}

test('Build only offers a material shortcut for an artwork layer with a closed outline', () => {
  const { BuildPanel } = load('./BuildPanel.jsx');
  const render = (layers, wiringLocked = false) => renderToStaticMarkup(createElement(BuildPanel, {
    state: { layers, hidden: {} }, wiringLocked,
    stack: [{ id: 'face', name: 'Face', stripIds: ['a'], kind: 'light', aim: 'back', leds: 44 }],
  }));
  const closed = [{ layerId: 'face', pathData: 'M0 0 L0 5 L5 5 Z' }];
  const panel = render(closed);
  assert.match(panel, /Select a layer/);
  assert.match(panel, /data-testid="build-choose-wood"/);
  assert.match(panel, /data-testid="build-side-key"/);
  assert.doesNotMatch(render([]), /build-choose-wood/);
  assert.doesNotMatch(render(closed, true), /build-choose-wood/);
  assert.doesNotMatch(render([{ layerId: 'face', pathData: 'M0 0 L42 0' }]), /build-choose-wood/);
});

test('Facing diagrams distinguish omnidirectional light from directed zero and signed angles', () => {
  const { FacingDiagram } = load('../layers/StripAdvanced.jsx');
  const render = strip => renderToStaticMarkup(createElement(FacingDiagram, { strip }));
  assert.doesNotMatch(render({ angle: 0 }), /rotate/);
  assert.doesNotMatch(render({ emit: 'omni', angle: 90 }), /rotate/);
  for (const angle of [0, 90, -45]) {
    assert.ok(render({ angle, facingSet: true }).includes('rotate(' + angle + ' 16 16)'));
  }
});
