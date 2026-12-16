import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_WINDOW_KEYS, BROWSER_RESERVED, SHORTCUT_GROUPS, formatCombo, withShortcut, ariaShortcut, isTypingTarget, tip, visibleShortcutGroups } from './shortcuts.js';

test('no registered shortcut takes a key the browser keeps for itself', () => {
  const reserved = new Set(BROWSER_RESERVED.map(combo => combo.toLowerCase()));
  const appWindow = new Set(APP_WINDOW_KEYS.map(combo => combo.toLowerCase()));
  for (const group of SHORTCUT_GROUPS) {
    for (const item of group.items) {
      for (const combo of item.combos) {
        const key = combo.toLowerCase();
        if (!reserved.has(key)) continue;
        // Only the installed app's own window may take one, and only one it lists.
        assert.ok(item.installedOnly && appWindow.has(key), `${item.id} uses ${combo}`);
      }
    }
  }
});

test('the installed app keys stay out of the sheet in a browser tab', () => {
  const ids = groups => groups.flatMap(group => group.items.map(item => item.id));
  assert.ok(!ids(visibleShortcutGroups({ installed: false })).includes('duplicate'));
  assert.ok(ids(visibleShortcutGroups({ installed: true })).includes('duplicate'));
  // Never more than the few keys the window is given.
  assert.deepEqual(APP_WINDOW_KEYS, ['Mod+D']);
  for (const combo of APP_WINDOW_KEYS) assert.ok(BROWSER_RESERVED.includes(combo));
});

test('combos read as Mac glyphs on a Mac and words elsewhere', () => {
  assert.equal(formatCombo('Mod+Shift+Z', { mac: true }), '⌘⇧Z');
  assert.equal(formatCombo('Mod+Shift+Z', { mac: false }), 'Ctrl+Shift+Z');
  assert.equal(formatCombo('Alt+Scroll', { mac: true }), '⌥Scroll');
  assert.equal(formatCombo('Mod+Plus', { mac: true }), '⌘+');
  assert.equal(formatCombo('f', { mac: true }), 'F');
});

test('tooltips name their keys the same way everywhere', () => {
  assert.equal(withShortcut('Undo', ['Mod+Z'], { mac: true }), 'Undo (⌘Z)');
  assert.equal(withShortcut('Plain', []), 'Plain');
  assert.equal(tip('zoom-fit', 'Fit all', { mac: false }), 'Fit all (Ctrl+0, F)');
  assert.equal(ariaShortcut(['Mod+Z'], { mac: true }), 'Meta+Z');
});

test('typing in a field is never taken as a shortcut, a checkbox is not typing', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
});
