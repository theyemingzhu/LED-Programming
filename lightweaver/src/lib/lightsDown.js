// Whether the Layout screen dims its chrome while a look plays and the pointer
// rests. A per-browser preference, off unless chosen in the View menu or Preferences:
// Studio is a work tool, so nothing fades while you think. The key is v2 because v1
// was on by default, and an "on" stored then was not a choice of this.

export const LIGHTS_DOWN_KEY = 'lw_layout_lights_down_v2';
export const LIGHTS_DOWN_IDLE_MS = 2500;

export function readLightsDown() {
  try { return window.localStorage.getItem(LIGHTS_DOWN_KEY) === 'on'; } catch { return false; }
}
export function writeLightsDown(on) {
  try { window.localStorage.setItem(LIGHTS_DOWN_KEY, on ? 'on' : 'off'); } catch { /* Kept in memory for this visit. */ }
}
