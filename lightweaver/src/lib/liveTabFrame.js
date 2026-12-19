// The newest picture of a shared browser tab, shrunk to a small grid. The tab
// capture (lib/tabCapture.js) writes here about 30 times a second; a Live tab
// overlay (picture mode 'live', lib/placedLook.js) reads here, so the sampler
// stays plain data and needs no browser. Nothing here is kept in the project.

let frame = null; // { width, height, rgb: Uint8Array, at }
const listeners = new Set();

export function setLiveTabFrame(next) {
  if (!next) frame = null;
  else {
    const width = Math.trunc(next.width), height = Math.trunc(next.height);
    if (!(width > 0 && height > 0) || !(next.rgb?.length >= width * height * 3)) return;
    frame = { width, height, rgb: next.rgb, at: Number(next.at) || 0 };
  }
  for (const listener of [...listeners]) listener(frame);
}

export const liveTabFrame = () => frame;

export function subscribeLiveTabFrame(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The tab's picture under frame position `u`, `v` (0..1): `{ rgb, level }`,
 * mixed from the four nearest cells, or null when no tab is shared.
 */
export function liveTabSample(u, v, source = frame) {
  if (!source || !(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
  const { width, height, rgb: bytes } = source;
  const x = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const y = Math.max(0, Math.min(height - 1, v * height - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const at = (px, py, c) => bytes[(py * width + px) * 3 + c];
  const rgb = [0, 1, 2].map(c => Math.round(
    (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) + (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy));
  return { rgb, level: (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 };
}

export function resetLiveTabFrame() { frame = null; listeners.clear(); }
