import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function render(path, name, props) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    define: { __LIGHTWEAVER_BUILD_TARGET__: '"public-https"' }, loader: { '.css': 'empty' },
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return renderToStaticMarkup(createElement(mod.exports[name], props));
}

test('Strip dimensions keep the linked controls together and the project chipset separate', () => {
  const html = render('../modes/PrimitiveStarter.jsx', 'PrimitiveStarter', {
    currentPixelCount: 90, defaultDensity: 60, ledType: 'WS2815', onLedTypeChange() {},
  });
  const group = html.match(/<div class="la-primitive-physical" role="group" aria-label="Strip dimensions">([\s\S]*?)<\/div>\s*<div class="la-led-chipset"/);
  assert.ok(group, 'density belongs to the strip, chipset applies to the project');
  assert.match(group[1], /la-dimensions-title[^>]*>Line .*dimensions/);
  assert.match(group[1], /Starting strip LEDs.*value="90".*Starting strip size in metres.*value="1.50".*60 LEDs\/m" aria-pressed="true"/);
  assert.match(group[1], /Use the actual LED count for accurate spacing\./);
  assert.doesNotMatch(html, /Import an SVG or choose a shape/);
  const drawer = render('../modes/PrimitiveStarter.jsx', 'PrimitiveStarter', { compact: true, currentPixelCount: 90, defaultDensity: 60 });
  assert.doesNotMatch(drawer, /la-primitive-intro/);
  assert.match(html, /90 LEDs · 60\/m/);
});

test('Preview names move to the caption only when it repeats the same selection', () => {
  const preview = props => render('../../../v3/PieceCaption.jsx', 'PreviewMeta', {
    target: 'Whole piece', selection: 'Lava Lamp', ...props,
  });
  const duplicate = preview({ caption: 'Lava Lamp' });
  assert.match(duplicate, /class="sr-only">Lava Lamp/);
  assert.match(duplicate, /Studio preview/);
  assert.match(preview({ caption: 'Another look' }), /class="m">Lava Lamp/);
  assert.match(preview({}), /class="m">Lava Lamp/);
  assert.match(preview({ shift: 'Test red', caption: 'Lava Lamp' }), /Shift colors.*class="m">Test red/);
});

test('Empty design screens distinguish hidden strips from a missing layout', () => {
  const prompt = props => render('../../../v3/CreativeStates.jsx', 'LayoutPrompt', props);
  const empty = prompt({ onOpen() {} });
  assert.match(empty, /Add a strip.*<button.*aria-hidden="true".*Open Layout/);
  const hidden = prompt({ hiddenStrips: true });
  assert.match(hidden, /Show a strip.*href="#screen=layout"/);
  assert.doesNotMatch(hidden, /Add a strip/);
});

test('Live reports physical playback only while frames are reaching the card', () => {
  const status = props => render('../../../v3/CreativeStates.jsx', 'OutputStatus', props);
  assert.match(status({}), /role="status".*aria-hidden="true".*No card connected/);
  assert.match(status({ connected: true }), /Card connected/);
  assert.doesNotMatch(status({ connected: true }), /Playing/);
  assert.match(status({ connected: true, playing: true }), /Playing on the lights/);
});

test('Empty compact Timeline keeps creation tools but omits inactive playback until expanded', () => {
  const timeline = open => render('./TimelineHeader.jsx', 'TimelineHeader', {
    open, compact: true, moments: [], totalMs: 0, displayMs: 0, hasMoments: false, perform: { phase: 'idle' },
  });
  const folded = timeline(false);
  assert.ok(folded.includes('timeline-toggle') && folded.includes('timeline-record'));
  assert.ok(!folded.includes('timeline-play') && !folded.includes('timeline-time'));
  assert.ok(timeline(true).includes('timeline-play'));
});
