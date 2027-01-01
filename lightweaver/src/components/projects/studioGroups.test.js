import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Exercise the actual components without a card, network, or session.
function render(entry, component, props) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return renderToStaticMarkup(createElement(mod.exports[component], props));
}

test('Project navigation separates storage from installations and preserves phone destinations', () => {
  const nav = render('../home/HomeNav.jsx', 'HomeNav', { page: 'cards', guest: true });
  assert.match(nav, /<optgroup label="Storage">.*On this device.*Files on this computer.*<\/optgroup>/);
  assert.match(nav, /<optgroup label="Installations">.*Artworks and places.*value="cards" selected="">Cards/);
  assert.doesNotMatch(nav, /Archived/);
  assert.equal(nav.match(/class="home-nav-heading"><svg[^>]*aria-hidden="true"/g)?.length, 3);
  assert.match(nav, /value="preferences"/);
});

test('Control and Projects share the same decorative mark for named and renamed devices', () => {
  for (const [title, symbol] of [['Oxygen', 'O'], ['Neon 2', 'Ne'], ['Lamp', 'L'], [null, '·'], [undefined, '·']]) {
    const mark = render('../card/DeviceChip.jsx', 'DeviceChip', { title });
    assert.match(mark, /aria-hidden="true"/);
    assert.ok(mark.includes('>' + symbol + '</text>'));
  }
});
