import { physicalStrips, shownTwins, twinRuns, withTwinSegments } from './stripTwins.js';

// About 30 pictures a second. Kept under two 60 Hz screen frames (33.3 ms), because their
// spacing wobbles by a millisecond and a missed one makes the motion stutter.
export const PREVIEW_FRAME_MS = 29;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function visiblePreviewStrips(strips, hidden) {
  if (!hidden) return strips;
  const visible = strips.filter(strip => !hidden[strip.id]);
  return visible.length === strips.length ? strips : visible;
}

// Touching a mirrored strip answers for its source. Keep the drawing
// positions unchanged so the same list can also size the preview.
export function previewTouchSegments(segments, twins) {
  if (!twins.length) return segments;
  return withTwinSegments(segments, twins).map(segment => {
    const twin = segments.includes(segment) ? null : twins.find(strip => segment.id.startsWith(`${strip.id}:`));
    return twin ? { ...segment, pixels: segment.pixels.map(pixel => ({ ...pixel, stripId: twin.twinOf })) } : segment;
  });
}

// `twins` are the places of the twin lights ({ x, y, of }): `of` is the light in
// `pts` each one copies. They are only drawn, so nothing else here counts them.
export function createProjectPreviewStrip({ compiledWiring = null, strips = [], hidden = {}, twins = shownTwins(strips, hidden) } = {}) {
  const compiledPixels = compiledWiring?.pixels || [];
  const samples = compiledPixels.length
    ? compiledPixels
    : physicalStrips(strips).flatMap(strip => hidden[strip.id] ? [] : (strip.pixels || []).map((pixel, sourceLed) => ({ ...pixel, stripId: strip.id, sourceLed, inactive: false })));
  return {
    id: 'project-preview',
    pts: samples.map((sample, index) => ({ x: sample.x, y: sample.y, p: samples.length > 1 ? index / (samples.length - 1) : 0.5 })),
    offIndexes: samples.map((sample, index) => sample.inactive || sample.stripId === null ? index : -1).filter(index => index >= 0),
    order: samples.map(sample => sample.inactive || sample.stripId === null ? 'inactive' : `${sample.stripId}:${sample.sourceLed}`),
    twins: twinRuns([samples], twins, line => line).flatMap(run => run.lights.map(({ x, y, from }) => ({ x, y, of: from }))),
    brightness: 1,
    speed: 1,
  };
}

export function ledRgb(led = {}) {
  return {
    r: Math.max(0, Math.min(255, Math.round(Number(led.r ?? led.avgR ?? 0) || 0))),
    g: Math.max(0, Math.min(255, Math.round(Number(led.g ?? led.avgG ?? 0) || 0))),
    b: Math.max(0, Math.min(255, Math.round(Number(led.b ?? led.avgB ?? 0) || 0))),
  };
}

export function ledIntensity(led = {}) {
  const { r, g, b } = ledRgb(led);
  return clamp(Math.max(r, g, b) / 255, 0, 1);
}

// One LED's light as its own colour at full strength plus how strong it is (0..1).
// Painted at that opacity it fades to nothing, so an LED passing through dark never
// pops in, pops out or changes colour. `null` when the frame does not hold this LED.
export function ledLight(led) {
  if (!led) return null;
  const { r, g, b } = ledRgb(led);
  const peak = Math.max(r, g, b);
  if (!peak) return { color: 'black', level: 0 };
  const full = channel => Math.round(channel * 255 / peak);
  return { color: `rgb(${full(r)} ${full(g)} ${full(b)})`, level: peak / 255 };
}

export function restingLedAlpha(led = {}, { selected = false } = {}) {
  const intensity = ledIntensity(led);
  const selectedBoost = selected ? 0.035 : 0;
  return clamp(0.075 + intensity * 0.115 + selectedBoost, 0.06, selected ? 0.22 : 0.18);
}

export function activeLedCoreAlpha(led = {}, { selected = false } = {}) {
  const intensity = ledIntensity(led);
  if (intensity <= 0.015) return 0;
  const selectedBoost = selected ? 0.12 : 0;
  return clamp(0.28 + intensity * 0.42 + selectedBoost, 0.3, selected ? 0.86 : 0.74);
}

export function activeLedCoronaAlpha(led = {}) {
  const intensity = ledIntensity(led);
  if (intensity <= 0.015) return 0;
  return clamp(0.05 + intensity * 0.1, 0.05, 0.16);
}

export function restingLedColor(led = {}) {
  const intensity = ledIntensity(led);
  const alpha = restingLedAlpha(led).toFixed(3);
  if (intensity <= 0.015) return `rgba(70, 90, 118, ${alpha})`;
  const { r, g, b } = ledRgb(led);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function ledCssColor(led = {}, fallback = 'oklch(58% 0.03 70)') {
  if (ledIntensity(led) <= 0.015) return fallback;
  const { r, g, b } = ledRgb(led);
  return `rgb(${r} ${g} ${b})`;
}
