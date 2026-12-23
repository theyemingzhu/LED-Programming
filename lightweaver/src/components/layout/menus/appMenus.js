import { useSyncExternalStore } from 'react';
import { OPEN_SHORTCUT_SHEET_EVENT } from '../../shortcuts/ShortcutSheet.jsx';

// The Menu button's contents on pages that are not Layout: the commands that apply
// everywhere (projects, Workshop, theme, shortcuts). Layout fills the same button with
// its full seven menus (layoutMenus.js), so the button is one control on every page.
export function appMenus(c) {
  return [
    { id: 'file', label: 'File', items: [
      { id: 'file-new', label: 'New project…', run: () => c.openHome?.('recent') },
      { id: 'file-open', label: 'Open…', run: () => c.openHome?.('files') },
      { sep: true },
      { id: 'file-workshop', label: 'Workshop…', run: () => window.dispatchEvent(new Event('lw:open-workshop')) },
      { sep: true },
      { id: 'file-preferences', label: 'Preferences…', run: () => window.dispatchEvent(new Event('lw:open-preferences')) },
    ] },
    { id: 'view', label: 'View', items: [
      // The same four brightness levels as Layout's View menu (layoutMenus.js).
      { heading: 'Interface brightness' },
      { id: 'view-theme-dark', label: 'Dark', radio: true, checked: c.theme !== 'daylight' && c.shade !== 'medium', run: () => c.setTheme?.('studio', 'full') },
      { id: 'view-theme-medium-dark', label: 'Medium dark', radio: true, checked: c.theme !== 'daylight' && c.shade === 'medium', run: () => c.setTheme?.('studio', 'medium') },
      { id: 'view-theme-medium-light', label: 'Medium light', radio: true, checked: c.theme === 'daylight' && c.shade === 'medium', run: () => c.setTheme?.('daylight', 'medium') },
      { id: 'view-theme-light', label: 'Light', radio: true, checked: c.theme === 'daylight' && c.shade !== 'medium', run: () => c.setTheme?.('daylight', 'full') },
    ] },
    { id: 'help', label: 'Help', items: [
      { id: 'help-keys', label: 'Keyboard shortcuts', shortcut: 'sheet', run: () => window.dispatchEvent(new Event(OPEN_SHORTCUT_SHEET_EVENT)) },
    ] },
  ];
}

// Whether Layout has put its own menus in the header slot (so the page menus step aside).
let layoutActive = false;
const listeners = new Set();
export function setLayoutMenusActive(value) {
  if (layoutActive === value) return;
  layoutActive = value;
  listeners.forEach(fn => fn());
}
export function useLayoutMenusActive() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => layoutActive, () => false);
}
