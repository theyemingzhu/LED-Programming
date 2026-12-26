import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.window = new EventTarget();
globalThis.window.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
globalThis.CustomEvent = class extends Event { constructor(name) { super(name); } };
const prefs = await import('./workspacePrefs.js');

test('defaults are compact, standard and no dimming', () => {
  store.clear();
  assert.equal(prefs.readDensity(), 'compact');
  assert.equal(prefs.readTextSize(), 'standard');
  assert.equal(prefs.readLightsDownLevel(), 'off');
  assert.equal(prefs.readShowSelectionPref(), true);
});

test('lights down: an "on" stored while it was the default does not count', () => {
  store.clear();
  store.set('lw_layout_lights_down_v1', 'on');
  assert.equal(prefs.readLightsDownLevel(), 'off');
});

test('lights down: off uses the existing key, gentle and deep keep a strength', () => {
  store.clear();
  prefs.setLightsDownLevel('gentle');
  assert.equal(store.get('lw_layout_lights_down_v2'), 'on');
  assert.equal(prefs.readLightsDownLevel(), 'gentle');
  prefs.setLightsDownLevel('off');
  assert.equal(store.get('lw_layout_lights_down_v2'), 'off');
  assert.equal(prefs.readLightsDownLevel(), 'off');
  prefs.setLightsDownLevel('deep');
  assert.equal(prefs.readLightsDownLevel(), 'deep');
});

test('a change is announced and unknown values fall back', () => {
  store.clear();
  let heard = 0;
  window.addEventListener('lw:workspace-prefs', () => { heard += 1; });
  prefs.setDensity('comfortable');
  prefs.setTextSize('huge');
  assert.equal(heard, 2);
  assert.equal(prefs.readDensity(), 'comfortable');
  assert.equal(prefs.readTextSize(), 'standard');
  prefs.setShowSelectionPref(false);
  assert.equal(prefs.readShowSelectionPref(), false);
});
