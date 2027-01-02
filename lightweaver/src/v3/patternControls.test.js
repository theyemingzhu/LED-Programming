import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deriveSectionPresentationRows } from '../lib/sectionPresentation.js';

function load(file) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return mod.exports;
}

test('A disconnected layout preview visibly identifies Studio and keeps the selection accessible', () => {
  const { PreviewMeta } = load('./PieceCaption.jsx');
  const html = renderToStaticMarkup(createElement(PreviewMeta, { connected: false, caption: 'Fire', selection: 'Fire' }));
  assert.match(html, /class="pm-preview-label"[^>]*>Studio preview/);
  assert.match(html, /class="sr-only">Fire/);
});

test('Shared looks keep one visible name, mixed sections keep their own', () => {
  const { SectionPatternName } = load('./PatternControls.jsx');
  function names(other) {
    const [all, first, second] = deriveSectionPresentationRows({ targets: [
      { kind: 'all', id: 'all' },
      { kind: 'section', id: 'first', look: { patternId: 'Fire' } },
      { kind: 'section', id: 'second', look: other },
    ] });
    return [all, first, second].map(row => renderToStaticMarkup(createElement(SectionPatternName, { row, all })));
  }
  const uniform = names({ patternId: 'Fire' });
  assert.match(uniform[0], /class="pm-section-pattern-name".*>Fire/);
  assert.match(uniform[1], /class="sr-only".*>Fire/);
  assert.match(uniform[2], /class="sr-only".*>Fire/);
  for (const row of names({ patternId: 'Ocean' })) assert.doesNotMatch(row, /sr-only/);
  for (const row of names({ patternId: 'Fire', speed: 2 })) assert.doesNotMatch(row, /sr-only/);
});

test('Category buttons expose selection and keep the last filter reachable', () => {
  const { PatternCategories } = load('./PatternControls.jsx');
  const html = renderToStaticMarkup(createElement(PatternCategories, { selected: 'shape', categories: [
    { id: 'all', label: 'All' }, { id: 'shape', label: 'Shape' },
  ] }));
  assert.match(html, /Clear the Shape category filter/);
  assert.match(html, /aria-pressed="false">All/);
  assert.match(html, /aria-pressed="true">Shape/);
});

test('Category arrows and Home/End move focus without changing the active filter', () => {
  const { focusCategory } = load('./PatternControls.jsx');
  const focused = [];
  const buttons = [0, 1, 2].map(i => ({ focus() { focused.push(i); } }));
  const press = (key, index, modifiers) => focusCategory({
    key, target: buttons[index], currentTarget: { children: buttons }, preventDefault() {}, ...modifiers,
  });
  press('ArrowRight', 0);
  press('ArrowLeft', 1);
  press('End', 0);
  press('Home', 2);
  press('ArrowLeft', 0, { altKey: true });
  press('Enter', 1);
  assert.deepEqual(focused, [1, 0, 2, 0]);
});

test('Only a quiet local preview with the default target can fold its duplicate context', () => {
  const { compactBankContext } = load('./PatternControls.jsx');
  const local = { label: 'Previewing in Studio', all: true };
  assert.equal(compactBankContext(local), true);
  for (const change of [{ connected: true }, { held: true }, { all: false }, { invalid: true },
    { origin: 'outer' }, { label: 'Sending to Lightweaver' }, { label: 'Preview sent to card' }]) {
    assert.equal(compactBankContext({ ...local, ...change }), false);
  }
});

test('Editing an earlier look keeps the library open without boards covering Preview in Lab', async () => {
  const { showCompBoards } = await import('./pattern-tabs.js');
  assert.equal(showCompBoards('stacks', null), true);
  assert.equal(showCompBoards('stacks', 'plum-tide'), false);
  assert.equal(showCompBoards('stacks', ''), false);
  assert.equal(showCompBoards('patterns', null), false);
});
