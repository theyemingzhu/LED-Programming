import { useSyncExternalStore } from 'react';

// Small shared state for the Wiring toolkit: two view switches kept in this
// browser, and a bridge to the Wiring panel's Test lights so a tool in the strip
// and the button in the panel drive one test.

export const FROM_BEHIND_KEY = 'lw_layout_from_behind_v1';
export const WIRES_KEY = 'lw_layout_wires_v1';

// The tools the left strip shows in Wiring, and what each says in the status bar.
export const WIRING_TOOL_IDS = ['select', 'wire', 'reverse', 'scissors', 'join', 'find'];
export const WIRING_TOOL_HINTS = {
  select: 'Select: click a strip',
  wire: "Drag from a strip's end to the next strip",
  reverse: 'Click a strip to swap its LED 1',
  scissors: 'Click a strip to cut it in two',
  find: 'Click a strip to light it on the piece',
};

const read = (key, fallback) => {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === 'on';
  } catch { return fallback; }
};

let prefs = { fromBehind: false, wires: true };
let loaded = false;
const listeners = new Set();
const load = () => {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  prefs = { fromBehind: read(FROM_BEHIND_KEY, false), wires: read(WIRES_KEY, true) };
};
const emit = () => listeners.forEach(listener => listener());
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export function setWirePref(name, value) {
  load();
  prefs = { ...prefs, [name]: Boolean(value) };
  try { window.localStorage.setItem(name === 'fromBehind' ? FROM_BEHIND_KEY : WIRES_KEY, prefs[name] ? 'on' : 'off'); } catch { /* kept for this visit */ }
  emit();
}
export function useWirePrefs() {
  load();
  return useSyncExternalStore(subscribe, () => prefs, () => prefs);
}

// Test lights lives in the Wiring panel. It publishes whether the test is on and
// two commands; tools call them. Publishing the commands notifies nobody.
let test = { on: false, colors: false, handle: null };
const testListeners = new Set();
export function publishWireTest(patch) {
  const changed = ('on' in patch && patch.on !== test.on) || ('colors' in patch && patch.colors !== test.colors);
  test = { ...test, ...patch };
  if (changed) testListeners.forEach(listener => listener());
}
export function wireTestHandle() { return test.handle; }
export function useWireTestOn() {
  return useSyncExternalStore(
    listener => { testListeners.add(listener); return () => testListeners.delete(listener); },
    () => test.on, () => false);
}
// The color check: the artwork shows each strip in red, green and blue parts.
export function useWireColorsOn() {
  return useSyncExternalStore(
    listener => { testListeners.add(listener); return () => testListeners.delete(listener); },
    () => test.colors, () => false);
}
