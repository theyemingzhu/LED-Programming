import test from 'node:test';
import { readFileSync } from 'node:fs';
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

test('The working copy, saved list and card task have independent headings and emphasis', () => {
  const home = readFileSync(new URL('../home/HomeScreen.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes('Open in Studio</h3>'));
  assert.ok(home.includes('Saved projects</h3>'));
  assert.ok(home.includes("page === 'cards' ? 'btn' : 'btn primary'"));
  assert.ok(home.includes("page === 'device' || page === 'recent') && recovery"));
});

test('An unreachable session has one retry in the service panel, not the project sidebar', () => {
  const sidebar = readFileSync(new URL('../home/HomeStatus.jsx', import.meta.url), 'utf8');
  assert.ok(sidebar.includes('Sign-in unverified'));
  assert.ok(!sidebar.includes('retrySession'));
  const panel = readFileSync(new URL('./AccountAccessPanel.jsx', import.meta.url), 'utf8');
  assert.equal(panel.match(/Check sign-in again/g)?.length, 1);
});

test('A narrow palette fits the six initial swatches and Add in two balanced rows', () => {
  const styles = readFileSync(new URL('../../styles/v3-settings-console.css', import.meta.url), 'utf8');
  assert.ok(/@container [^{]+\{\s*\.set \.set-pal \{[^}]*grid-template-columns: repeat\(4,/.test(styles));
});
