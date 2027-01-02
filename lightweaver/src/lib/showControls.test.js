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

test('Show labels the local preview once and keeps sound help keyboard accessible', () => {
  const html = show(false);
  assert.ok(html.includes('Studio preview') && !html.includes('>Live sound<'));
  assert.match(html, /<details[^>]*><summary><svg class="inspector-chevron" aria-hidden="true"[^>]*><path[^>]*><\/path><\/svg>How sound works<\/summary>/);
  assert.match(html, /role="status"[^>]*>Quiet/);
});

test('A blocked mic and an unreadable song offer specific recovery by the source controls', () => {
  const panel = (type, name) => renderToStaticMarkup(createElement(mod.exports.AudioRecovery, {
    issue: { type, name },
  }));
  const mic = panel('mic', 'NotAllowedError');
  assert.match(mic, /role="alert".*permission denied.*site settings/);
  assert.match(mic, />Retry mic</);
  assert.match(panel('mic', 'NotFoundError'), /No microphone found/);
  assert.match(panel('file', 'NotSupportedError'), /MP3.*Choose another file/);
});

test('Audio failure actions match the available recovery controls', () => {
  const panel = type => renderToStaticMarkup(createElement(mod.exports.AudioRecovery, {
    issue: { type, name: 'NotAllowedError' },
  }));
  assert.match(panel('file'), /Choose another file.*>Choose another file</);
  assert.match(panel('demo'), /built-in track.*>Retry track</);
});

test('Failed built-in music setup leaves the active source alone', () => {
  const prepare = mod.exports.prepareShowDemo;
  assert.equal(prepare(() => { throw new Error('No AudioContext'); }, 'ember'), null);
  const active = { ctx: {}, demo: { dispose: () => assert.fail('stopped current audio') } };
  assert.equal(prepare(() => active, 'unknown-track'), null);
});

test('Show consistently names the piece and marks the built-in source as a disclosure', () => {
  const html = show(false);
  assert.match(html, /data-testid="show-template-connected"[^>]*>Piece layout</);
  assert.match(html, /data-testid="show-destination".*Whole piece/);
  assert.match(html, /<button type="button"[^>]*data-testid="show-source-demo"[^>]*aria-expanded="false"[^>]*><svg class="inspector-chevron" aria-hidden="true"[^>]*><path[^>]*><\/path><\/svg>Built-in<\/button>/);
  assert.ok(!html.includes('show-strip-note'));
});

test('Mobile Show keeps one output action in a separate row while sound controls scroll', () => {
  const html = show(false);
  assert.match(html, /class="transport sh-output-row".*show-destination.*show-output-action/);
  assert.ok(html.indexOf('show-try-demo') < html.indexOf('sh-output-row'));
  assert.equal(html.split('data-testid="show-output-action"').length, 2);
});
