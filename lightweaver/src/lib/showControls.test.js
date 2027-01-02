import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Render the real Show with an empty project and inline room controls. No
// effects, audio graph, card communication or browser APIs run on the server.
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../v3/lw-show.jsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
  define: { 'import.meta': '{}', __LIGHTWEAVER_BUILD_TARGET__: '"public-https"' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'empty-room', setup(build) {
    build.onLoad({ filter: /ProjectContext\.jsx$/ }, () => ({
      contents: 'export const useProject = () => ({ strips: [], hidden: [], layerGroups: [] })',
    }));
    build.onLoad({ filter: /RoomSlot\.jsx$/ }, () => ({
      contents: 'export const RoomSlot = ({ children }) => children',
    }));
  } }],
});
const mod = {};
new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
const show = connected => renderToStaticMarkup(createElement(mod.exports.ShowScreen, { connected, onOpenConnectionCenter() {} }));

test('Live show offers local music and a way to connect before it offers live playback', () => {
  const html = show(false);
  assert.ok(html.includes('Try built-in music') && html.indexOf('Try built-in music') < html.indexOf('<canvas'));
  assert.ok(html.includes('>Connect a card</button>'));
  assert.ok(!html.includes('Play on the lights') && !html.includes('during playback'));
  assert.ok(show(true).includes('>Play on the lights</button>'));
});

test('Sound starts quiet with built-in tracks collapsed and one shared mode selector', () => {
  const html = show(false);
  assert.match(html, /data-testid="show-source-demo"[^>]*aria-expanded="false"/);
  assert.ok(!html.includes('Slow Ember') && !html.includes('>What plays<'));
  assert.ok(html.includes('aria-label="Input level"') && html.includes('aria-label="Sensitivity"'));
  assert.equal(html.split('data-testid="show-engine-modes"').length, 2);
});
