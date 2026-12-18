// Whether the Layout screen dims its chrome while a look plays and the pointer
// rests. A per-browser preference, on unless turned off in the View menu.

export const LIGHTS_DOWN_KEY = 'lw_layout_lights_down_v1';
export const LIGHTS_DOWN_IDLE_MS = 2500;

export function readLightsDown() {
  try { return window.localStorage.getItem(LIGHTS_DOWN_KEY) !== 'off'; } catch { return true; }
}
export function writeLightsDown(on) {
  try { window.localStorage.setItem(LIGHTS_DOWN_KEY, on ? 'on' : 'off'); } catch { /* Kept in memory for this visit. */ }
}
