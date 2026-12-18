// Workspace comfort settings: how roomy and how large the panels are, how far the
// chrome dims while a look plays, and whether the canvas draws the selection.
// Each is kept in this browser and applied to the page root on load, so every
// screen follows. The View menu and Preferences both write through here, and a
// change is announced on the window so the other one stays in step.

import { LIGHTS_DOWN_KEY } from './lightsDown.js';

export const DENSITY_KEY = 'lw_workspace_density_v1';
export const TEXT_SIZE_KEY = 'lw_workspace_text_v1';
export const LIGHTS_DOWN_STRENGTH_KEY = 'lw_layout_lights_down_strength_v1';
export const SHOW_SELECTION_KEY = 'lw_layout_show_selection_v1';
export const WORKSPACE_PREFS_EVENT = 'lw:workspace-prefs';

export const DENSITIES = ['compact', 'comfortable'];
export const TEXT_SIZES = ['standard', 'larger'];
export const LIGHTS_DOWN_LEVELS = ['off', 'gentle', 'deep'];

function read(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function write(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* Kept for this visit. */ }
}
const pick = (list, value, fallback) => (list.includes(value) ? value : fallback);

export const readDensity = () => pick(DENSITIES, read(DENSITY_KEY), 'compact');
export const readTextSize = () => pick(TEXT_SIZES, read(TEXT_SIZE_KEY), 'standard');
// Off is the existing on/off key; the strength is only asked when it is on. Deep is the long-standing dim.
export function readLightsDownLevel() {
  if (read(LIGHTS_DOWN_KEY) === 'off') return 'off';
  return pick(['gentle', 'deep'], read(LIGHTS_DOWN_STRENGTH_KEY), 'deep');
}
export const readShowSelectionPref = () => read(SHOW_SELECTION_KEY) !== 'off';

export function applyWorkspacePrefs(root = typeof document === 'undefined' ? null : document.documentElement) {
  if (!root) return;
  root.dataset.density = readDensity();
  root.dataset.text = readTextSize();
  root.dataset.lightsDown = readLightsDownLevel();
}

const announce = () => {
  applyWorkspacePrefs();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(WORKSPACE_PREFS_EVENT));
};

export function setDensity(value) { write(DENSITY_KEY, pick(DENSITIES, value, 'compact')); announce(); }
export function setTextSize(value) { write(TEXT_SIZE_KEY, pick(TEXT_SIZES, value, 'standard')); announce(); }
export function setLightsDownLevel(level) {
  const next = pick(LIGHTS_DOWN_LEVELS, level, 'deep');
  write(LIGHTS_DOWN_KEY, next === 'off' ? 'off' : 'on');
  if (next !== 'off') write(LIGHTS_DOWN_STRENGTH_KEY, next);
  announce();
}
export function setLightsDownEnabled(on) {
  write(LIGHTS_DOWN_KEY, on ? 'on' : 'off');
  announce();
}
export function setShowSelectionPref(on) { write(SHOW_SELECTION_KEY, on ? 'on' : 'off'); announce(); }
