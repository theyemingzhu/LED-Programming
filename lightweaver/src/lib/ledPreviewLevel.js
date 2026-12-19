// How bright the light looks on the Layout canvas. A view setting only: it never
// changes what the card plays or its brightness. Three steps, 2 by default.
// The top bar's Light button steps Off, 1, 2, 3 and back to Off.
export const LED_PREVIEW_LEVELS = [
  { id: 'low', label: '1', glow: 0.5, core: 0.7 },
  { id: 'normal', label: '2', glow: 1, core: 1 },
  { id: 'high', label: '3', glow: 1.45, core: 1.25 },
];
export const LED_PREVIEW_KEY = 'lw_layout_led_level_v1';
export const LED_PREVIEW_EVENT = 'lw:led-level';

// 'medium' was a fourth step before 2026-12-19; it reads as the softest step now.
const RENAMED = { medium: 'low' };

export function ledPreviewLevel(id) {
  const key = RENAMED[id] || id;
  return LED_PREVIEW_LEVELS.find(level => level.id === key) || LED_PREVIEW_LEVELS[1];
}

export function ledPreviewStep(id) {
  return LED_PREVIEW_LEVELS.indexOf(ledPreviewLevel(id)) + 1;
}

// One click on Light: off -> 1, 1 -> 2, 2 -> 3, 3 -> off.
export function nextLightStep({ shown, level }) {
  if (!shown) return { shown: true, level: 'low' };
  const step = ledPreviewStep(level);
  if (step >= LED_PREVIEW_LEVELS.length) return { shown: false, level };
  return { shown: true, level: LED_PREVIEW_LEVELS[step].id };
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
