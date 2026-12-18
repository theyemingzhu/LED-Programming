// How bright the LEDs look on the Layout canvas. A view setting only: it never
// changes what the card plays or its brightness. Four steps, Normal by default.
export const LED_PREVIEW_LEVELS = [
  { id: 'low', label: 'Low', glow: 0.35, core: 0.6 },
  { id: 'medium', label: 'Medium', glow: 0.65, core: 0.8 },
  { id: 'normal', label: 'Normal', glow: 1, core: 1 },
  { id: 'high', label: 'High', glow: 1.45, core: 1.25 },
];
export const LED_PREVIEW_KEY = 'lw_layout_led_level_v1';
export const LED_PREVIEW_EVENT = 'lw:led-level';

export function ledPreviewLevel(id) {
  return LED_PREVIEW_LEVELS.find(level => level.id === id) || LED_PREVIEW_LEVELS[2];
}

export function readLedPreviewLevel() {
  try { return ledPreviewLevel(localStorage.getItem(LED_PREVIEW_KEY)).id; } catch { return 'normal'; }
}

export function writeLedPreviewLevel(id) {
  const level = ledPreviewLevel(id).id;
  try { localStorage.setItem(LED_PREVIEW_KEY, level); } catch { /* private mode: keep it for this page */ }
  window.dispatchEvent(new CustomEvent(LED_PREVIEW_EVENT, { detail: { level } }));
  return level;
}
