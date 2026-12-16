import test from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_RESERVED, SHORTCUT_GROUPS, formatCombo, withShortcut, ariaShortcut, isTypingTarget, tip } from './shortcuts.js';

test('no registered shortcut takes a key the browser keeps for itself', () => {
  const reserved = new Set(BROWSER_RESERVED.map(combo => combo.toLowerCase()));
  for (const group of SHORTCUT_GROUPS) {
    for (const item of group.items) {
      for (const combo of item.combos) assert.ok(!reserved.has(combo.toLowerCase()), `${item.id} uses ${combo}`);
    }
  }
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
