import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function loadInspector() {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL('./InspectorSection.jsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    jsx: 'automatic', loader: { '.css': 'empty' },
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return mod.exports;
}

test('Inspector sections open by default, keep their live value and separate the reset action', () => {
  const { InspectorSection } = loadInspector();
  const html = renderToStaticMarkup(createElement(InspectorSection, {
    title: 'Color', value: 'Ocean', action: createElement('button', null, 'Reset'),
  }, createElement('input', { type: 'range' })));
  const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
  assert.ok(controls && html.includes('id="' + controls + '"'));
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /Color.*Ocean.*<\/button>.*<button>Reset<\/button>.*type="range"/);
});

test('Lab steps grow inside the sheet without an inner vertical scroll area', () => {
  for (const file of ['pattern-lab.css', 'pattern-lab-workbench.css']) {
    const css = readFileSync(new URL('../pattern-lab/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /\.plab-compact-step-body\s*\{[^}]*(?:max-height:\s*\d|overflow-y:\s*auto)/);
  }
});

test('Opening a section reveals only what is clipped inside its column and preserves the heading', () => {
  const { revealInspectorSection } = loadInspector();
  const column = { clientHeight: 500, scrollHeight: 900, scrollTop: 0, getBoundingClientRect: () => ({ top: 100, bottom: 600 }) };
  const show = (top, bottom) => revealInspectorSection({
    closest: () => column, getBoundingClientRect: () => ({ top, bottom }),
  });
  show(110, 570);
  assert.equal(column.scrollTop, 0);
  show(540, 700);
  assert.equal(column.scrollTop, 100);
  show(200, 980);
  assert.equal(column.scrollTop, 200);
});

test('Slider explanations remain available on demand without repeating them below labels', () => {
  const { SliderHelp } = loadInspector();
  const html = renderToStaticMarkup(createElement(SliderHelp, { label: 'Speed', hint: 'How fast it moves' }));
  assert.match(html, /^<details class="inspector-help"><summary.*Speed<\/summary>/);
  assert.match(html, /How fast it moves/);
  assert.doesNotMatch(html, / open=/);
});

test('Nested disclosures and outer sections use the same decorative left chevron', () => {
  const { InspectorSection, InspectorChevron } = loadInspector();
  const icon = renderToStaticMarkup(createElement(InspectorChevron));
  const heading = renderToStaticMarkup(createElement(InspectorSection, { title: 'Sound' }));
  assert.ok(heading.includes(icon));
  assert.match(icon, /aria-hidden="true"/);
});
