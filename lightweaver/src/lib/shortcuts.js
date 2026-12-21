// Keyboard shortcuts: one list, one way of writing them.
//
// The Layout canvas, its panels and the Timeline follow Adobe Illustrator
// where Illustrator has an answer, because the people who use Studio already
// know those keys. This file holds no behaviour. It is the register the
// shortcuts sheet reads, and the one formatter every tooltip and menu uses, so
// a key is written the same way everywhere (⌘Z on a Mac, Ctrl+Z elsewhere).
//
// A combo is written in a neutral form: 'Mod' is Command on a Mac and Control
// elsewhere; 'Alt' is Option on a Mac. Parts are joined with '+', and a
// shortcut with two ways in lists both, e.g. ['Mod+0', 'F'].
//
// Studio runs in a browser, and the browser keeps some keys for itself. Never
// register: Cmd/Ctrl with a number (switches tabs, cannot be taken back),
// Cmd/Ctrl+D (bookmark), Cmd/Ctrl+U (page source), Cmd/Ctrl+Shift+A (tab
// search), Cmd/Ctrl+T, W, N, L, R, P, F, H, M, Q, or Tab (moves focus).
// What would need one goes in a menu instead (the View menu, a right-click).
// BROWSER_RESERVED below is checked by shortcuts.test.js.
//
// The one exception: Studio installed as an app (src/lib/installApp.js) runs
// in its own window with no bookmarks bar, so it may take the keys listed in
// APP_WINDOW_KEYS. Such an item is marked installedOnly, works only when
// isInstalledApp() is true, and the shortcut sheet shows it only there. In a
// browser tab the key stays the browser's.

export function isMacPlatform(nav = typeof navigator === 'undefined' ? null : navigator) {
  if (!nav) return false;
  const platform = nav.userAgentData?.platform || nav.platform || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const MAC_GLYPHS = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
const KEY_NAMES = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Escape: 'Esc', Backspace: '⌫', Delete: 'Del', Enter: '↩', Space: 'Space', Tab: 'Tab',
  Plus: '+', Minus: '−',
};

// Writes one combo for people to read: '⌘⇧Z' on a Mac, 'Ctrl+Shift+Z' elsewhere.
export function formatCombo(combo, { mac = isMacPlatform() } = {}) {
  const parts = String(combo).split('+').filter(Boolean);
  const words = parts.map((part, index) => {
    const last = index === parts.length - 1;
    if (!last && mac) return MAC_GLYPHS[part] || part;
    if (!last) return part === 'Mod' ? 'Ctrl' : part;
    const named = KEY_NAMES[part];
    if (named) return named;
    return part.length === 1 ? part.toUpperCase() : part;
  });
  return mac ? words.join('') : words.join('+');
}

// 'Undo' + ['Mod+Z'] -> 'Undo (⌘Z)'. Used for title= and aria-label text.
export function withShortcut(label, combos, options) {
  const list = (Array.isArray(combos) ? combos : [combos]).filter(Boolean);
  if (!list.length) return label;
  return `${label} (${list.map(combo => formatCombo(combo, options)).join(', ')})`;
}

// The value for aria-keyshortcuts, which wants Meta or Control spelled out.
export function ariaShortcut(combos, { mac = isMacPlatform() } = {}) {
  const list = Array.isArray(combos) ? combos : [combos];
  return list.filter(Boolean).map(combo => String(combo).split('+')
    .map(part => (part === 'Mod' ? (mac ? 'Meta' : 'Control') : part === 'Plus' ? '+' : part === 'Minus' ? '-' : part))
    .join('+')).join(' ');
}

// True when the event carries Command on a Mac or Control elsewhere. Both are
// accepted on either platform so a PC keyboard on a Mac still works.
export function hasMod(event) {
  return Boolean(event?.metaKey || event?.ctrlKey);
}

// Keys are never taken from someone typing, or from an open dialog.
export function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (target.type || 'text').toLowerCase();
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
}

// The register. Groups and order are what the shortcuts sheet shows.
export const SHORTCUT_GROUPS = [
  {
    id: 'tools', title: 'Tools',
    items: [
      { id: 'tool-select', label: 'Selection', combos: ['V'] },
      { id: 'tool-select-hold', label: 'Selection while held', combos: ['Mod'] },
      { id: 'tool-direct', label: 'Direct Selection', combos: ['A'] },
      { id: 'tool-scissors', label: 'Scissors', combos: ['C'] },
      { id: 'tool-rotate', label: 'Rotate', combos: ['R'] },
      { id: 'tool-reflect', label: 'Reflect', combos: ['O'] },
      { id: 'tool-hand', label: 'Hand', combos: ['H'] },
      { id: 'tool-hand-hold', label: 'Hand while held', combos: ['Space'] },
      { id: 'tool-zoom', label: 'Zoom (Alt-click zooms out)', combos: ['Z'] },
      { id: 'tool-pen', label: 'Draw a strip', combos: ['P'] },
    ],
  },
  {
    id: 'view', title: 'View',
    items: [
      { id: 'zoom-in', label: 'Zoom in', combos: ['Mod+Plus'] },
      { id: 'zoom-out', label: 'Zoom out', combos: ['Mod+Minus'] },
      { id: 'zoom-fit', label: 'Fit all', combos: ['Mod+0', 'F'] },
      { id: 'scroll-zoom', label: 'Zoom at the pointer', combos: ['Scroll'] },
      { id: 'scroll-pan', label: 'Move the artwork', combos: ['Space+Drag', 'Shift+Scroll', 'Alt+Scroll'] },
    ],
  },
  {
    id: 'select', title: 'Select and edit',
    items: [
      { id: 'select-all', label: 'Select all strips', combos: ['Mod+A'] },
      { id: 'add-to-selection', label: 'Add to the selection', combos: ['Shift+Click'] },
      { id: 'copy', label: 'Copy', combos: ['Mod+C'] },
      { id: 'paste', label: 'Paste', combos: ['Mod+V'] },
      { id: 'duplicate', label: 'Duplicate', combos: ['Mod+D'], installedOnly: true },
      { id: 'alt-drag', label: 'Drag a copy', combos: ['Alt+Drag'] },
      { id: 'shift-drag', label: 'Keep a move straight', combos: ['Shift+Drag'] },
      { id: 'nudge', label: 'Nudge', combos: ['ArrowUp'] },
      { id: 'nudge-far', label: 'Nudge 10', combos: ['Shift+ArrowUp'] },
      { id: 'deselect', label: 'Deselect', combos: ['Escape'] },
      { id: 'delete', label: 'Delete', combos: ['Delete'] },
      { id: 'undo', label: 'Undo', combos: ['Mod+Z'] },
      { id: 'redo', label: 'Redo', combos: ['Mod+Shift+Z'] },
    ],
  },
  {
    id: 'layers', title: 'Layers',
    items: [
      { id: 'group', label: 'Group into a layer', combos: ['Mod+G'] },
      { id: 'ungroup', label: 'Ungroup', combos: ['Mod+Shift+G'] },
      { id: 'rename', label: 'Rename', combos: ['F2'] },
      { id: 'options', label: 'Options', combos: ['Enter'] },
      { id: 'fold-panel', label: 'Fold a panel: double-click its title', combos: ['Double-click'] },
    ],
  },
  {
    id: 'timeline', title: 'Timeline',
    items: [
      { id: 'play', label: 'Play or pause', combos: ['Space'] },
      { id: 'timeline-start', label: 'Go to the start', combos: ['Home'] },
      { id: 'timeline-end', label: 'Go to the end', combos: ['End'] },
      { id: 'timeline-step', label: 'Previous or next moment', combos: ['ArrowLeft', 'ArrowRight'] },
      { id: 'timeline-leave', label: 'Leave the Timeline', combos: ['Escape'] },
    ],
  },
  {
    id: 'fields', title: 'Number fields',
    items: [
      { id: 'field-step', label: 'Up or down by 1', combos: ['ArrowUp', 'ArrowDown'] },
      { id: 'field-step-far', label: 'By 10', combos: ['Shift+ArrowUp'] },
      { id: 'field-scrub', label: 'Drag the label to change it', combos: ['Drag'] },
      { id: 'field-revert', label: 'Put the old value back', combos: ['Escape'] },
    ],
  },
  {
    id: 'help', title: 'Help',
    items: [
      { id: 'sheet', label: 'This list', combos: ['?'] },
    ],
  },
];

export const BROWSER_RESERVED = [
  ...'0123456789'.split('').filter(digit => digit !== '0').map(digit => `Mod+${digit}`),
  'Mod+D', 'Mod+U', 'Mod+Shift+A', 'Mod+T', 'Mod+W', 'Mod+N', 'Mod+L', 'Mod+R',
  'Mod+P', 'Mod+F', 'Mod+H', 'Mod+M', 'Mod+Q', 'Mod+Shift+T', 'Mod+Shift+N', 'Tab', 'Shift+Tab',
];

// Keys the browser keeps in a tab that the installed app's window may use.
export const APP_WINDOW_KEYS = ['Mod+D'];

// The register as the shortcut sheet should list it, here.
export function visibleShortcutGroups({ installed = false } = {}) {
  return SHORTCUT_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => installed || !item.installedOnly) }))
    .filter(group => group.items.length);
}

const BY_ID = new Map(SHORTCUT_GROUPS.flatMap(group => group.items.map(item => [item.id, item])));

export function shortcutFor(id) {
  return BY_ID.get(id) || null;
}

// Tooltip text for a registered shortcut: tip('undo', 'Undo') -> 'Undo (⌘Z)'.
export function tip(id, label, options) {
  const item = BY_ID.get(id);
  return withShortcut(label ?? item?.label ?? '', item?.combos || [], options);
}
