import assert from 'node:assert/strict';
import test from 'node:test';
import { restoreSetupFocus } from './connectPanelFocus.js';

function pairingPage() {
  const body = {};
  const doc = Object.assign(new EventTarget(), { body, activeElement: body });
  const button = () => ({
    isConnected: true, matches: () => false, getClientRects: () => [{}],
    focus() { doc.activeElement = this; },
  });
  const setup = button(), play = button(), outside = button();
  const actions = { 'installed-control-open': setup, 'installed-project-opening': {} };
  doc.querySelector = selector => actions[selector.split('"')[1]];
  doc.querySelectorAll = selector => [doc.querySelector(selector)].filter(Boolean);
  let changed, timedOut;
  doc.defaultView = Object.assign(new EventTarget(), {
    MutationObserver: class {
      constructor(fn) { changed = fn; }
      observe() {}
      disconnect() { changed = null; }
    },
    setTimeout(fn) { timedOut = fn; return 1; },
    clearTimeout() { timedOut = null; },
  });
  return {
    doc, setup, play, outside,
    finish() {
      delete actions['installed-project-opening'];
      delete actions['installed-control-open'];
      if (doc.activeElement === setup) doc.activeElement = body;
      actions['play-patterns'] = play;
      changed?.();
    },
    timeout() { timedOut?.(); },
    pending() { return Boolean(changed || timedOut); },
  };
}

test('Escape during installed project opening focuses Play patterns when it replaces setup', () => {
  const page = pairingPage();
  restoreSetupFocus({ isConnected: false }, page.doc);
  page.finish();
  assert.equal(page.doc.activeElement, page.play);
  assert.equal(page.pending(), false);
});

test('a surviving opener gets focus immediately, and an outside control keeps its focus', () => {
  const page = pairingPage();
  restoreSetupFocus(page.setup, page.doc);
  assert.equal(page.doc.activeElement, page.setup);
  assert.equal(page.pending(), false);
  page.outside.focus();
  restoreSetupFocus(page.setup, page.doc);
  assert.equal(page.doc.activeElement, page.outside);
});

test('user input cancels the delayed return, even if focus is briefly on the page body', () => {
  for (const type of ['keydown', 'pointerdown', 'focusin', 'blur']) {
    const page = pairingPage();
    restoreSetupFocus(null, page.doc);
    assert.equal(page.pending(), true);
    const target = type === 'blur' ? page.doc.defaultView : page.doc;
    target.dispatchEvent(new Event(type));
    assert.equal(page.pending(), false);
    page.finish();
    assert.equal(page.doc.activeElement, page.doc.body);
    assert.equal(page.pending(), false);
  }
});

test('if playback is already mounted there is no deferred focus', () => {
  const page = pairingPage();
  page.finish();
  restoreSetupFocus(null, page.doc);
  assert.equal(page.doc.activeElement, page.play);
  assert.equal(page.pending(), false);
});

test('if the project stalls, return to an available action once and stop watching', () => {
  const page = pairingPage();
  restoreSetupFocus(null, page.doc);
  assert.equal(page.doc.activeElement, page.doc.body);
  page.timeout();
  assert.equal(page.doc.activeElement, page.setup);
  assert.equal(page.pending(), false);
});
