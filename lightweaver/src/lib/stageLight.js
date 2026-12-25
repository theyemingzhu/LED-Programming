// Stage's extra light: what Music, Voice, Room and Breath add to the piece while
// Stage is open. Each source registers one function; the Layout frame asks
// applyStageLight() once per frame, after the comp and Paint live are drawn.
// In-session only, like Paint live's store: nothing here is saved.
//
//   a light source   (places, nowMs) => [[r, g, b], ...] one per light, 0..255, or null for "nothing now"
//   mode 'add'       its colours are added on top (Music)
//   mode 'replace'   its colours take the place of the comp underneath (Breath)
//   a dim source     (nowMs) => 0..1, a share of the brightness (Room)
//
// `places` come from stagePlaces(): every light measured from the middle of the
// piece, so a source can say "the centre", "the rim" or "this side" on any piece.

const lights = new Map();
const dims = new Map();
const listeners = new Set();
const changed = () => { for (const listener of listeners) listener(); };

export function setStageLight(id, render, { mode = 'add' } = {}) {
  if (typeof render === 'function') lights.set(id, { render, mode: mode === 'replace' ? 'replace' : 'add' });
  else lights.delete(id);
  changed();
}

export function setStageDim(id, level) {
  if (typeof level === 'function') dims.set(id, level);
  else dims.delete(id);
  changed();
}

export function clearStageLight() { lights.clear(); dims.clear(); changed(); }
export const stageLightActive = () => lights.size > 0 || dims.size > 0;
export function subscribeStageLight(listener) { listeners.add(listener); return () => listeners.delete(listener); }

const clamp = value => (value < 0 ? 0 : value > 255 ? 255 : value);

/** Each light from the middle of the piece: x, y in -1..1, r 0..1 (1 = the furthest light), a = angle in radians. */
export function stagePlaces(points) {
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return [];
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const point of list) {
    if (point.x < minX) minX = point.x; if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y; if (point.y > maxY) maxY = point.y;
  }
  const cx = (minX + maxX) / 2; const cy = (minY + maxY) / 2;
  let reach = 0;
  for (const point of list) reach = Math.max(reach, Math.hypot(point.x - cx, point.y - cy));
  const k = reach || 1;
  return list.map((point, index) => {
    const x = (point.x - cx) / k; const y = (point.y - cy) / k;
    return { index, x, y, r: Math.min(1, Math.hypot(x, y)), a: Math.atan2(y, x) };
  });
}

// Ask every source once: what it adds this frame and how far it dims.
function collectStageLight(count, places, nowMs) {
  const layers = [];
  for (const { render, mode } of lights.values()) {
    let extra = null;
    try { extra = render(places, nowMs); } catch { extra = null; /* one broken source must not stop the lights */ }
    if (Array.isArray(extra) && extra.length === count) layers.push({ extra, mode });
  }
  let share = 1;
  for (const level of dims.values()) {
    let value = 1;
    try { value = Number(level(nowMs)); } catch { value = 1; }
    if (Number.isFinite(value)) share *= Math.max(0, Math.min(1, value));
  }
  return { layers, share };
}

function paintStage(pixels, { layers, share }) {
  if (!layers.length && share >= 1) return pixels;
  const frame = pixels.map(rgb => [rgb[0], rgb[1], rgb[2]]);
  for (const { extra, mode } of layers) {
    for (let i = 0; i < frame.length; i += 1) {
      const add = extra[i];
      if (!add) continue;
      if (mode === 'replace') { frame[i][0] = clamp(add[0]); frame[i][1] = clamp(add[1]); frame[i][2] = clamp(add[2]); }
      else { frame[i][0] = clamp(frame[i][0] + add[0]); frame[i][1] = clamp(frame[i][1] + add[1]); frame[i][2] = clamp(frame[i][2] + add[2]); }
    }
  }
  if (share < 1) for (const rgb of frame) { rgb[0] *= share; rgb[1] *= share; rgb[2] *= share; }
  return frame;
}

/**
 * The frame with Stage's light on it. `pixels` is [[r, g, b], ...] 0..255 and is
 * not changed; the same array comes back when no source has anything to say.
 */
export function applyStageLight(pixels, places, nowMs) {
  if (!stageLightActive() || !Array.isArray(pixels) || !pixels.length) return pixels;
  return paintStage(pixels, collectStageLight(pixels.length, places, nowMs));
}

const rgbOf = led => (led ? [Number(led.r ?? led.avgR) || 0, Number(led.g ?? led.avgG) || 0, Number(led.b ?? led.avgB) || 0] : [0, 0, 0]);

/**
 * The same for the Layout canvas's own frame: a Map of strip id to { leds, stripLeds? }.
 * `strips` are the lights in the order `places` was measured. `stripLeds` (raw values
 * for the strip itself) gets the same light as `leds`, from one asking of the sources.
 */
export function applyStageLightToFrame(byStrip, strips, places, nowMs) {
  if (!stageLightActive() || !Array.isArray(strips)) return byStrip;
  const read = byStrip && typeof byStrip.get === 'function' ? id => byStrip.get(id) : () => null;
  const flat = [];
  const onStrip = [];
  let raw = false;
  for (const strip of strips) {
    const under = read(strip.id);
    if (under?.stripLeds) raw = true;
    const count = strip.pixels?.length || 0;
    for (let i = 0; i < count; i += 1) {
      flat.push(rgbOf(under?.leds?.[i]));
      onStrip.push(rgbOf((under?.stripLeds || under?.leds)?.[i]));
    }
  }
  if (!flat.length) return byStrip;
  const collected = collectStageLight(flat.length, places, nowMs);
  const shown = paintStage(flat, collected);
  if (shown === flat) return byStrip;
  const sent = raw ? paintStage(onStrip, collected) : null;
  const out = new Map(byStrip || []);
  let at = 0;
  for (const strip of strips) {
    const under = read(strip.id);
    const count = strip.pixels?.length || 0;
    const write = (frame, leds) => Array.from({ length: count }, (_, i) => {
      const rgb = frame[at + i];
      return { ...(leds?.[i] || null), r: Math.round(rgb[0]), g: Math.round(rgb[1]), b: Math.round(rgb[2]) };
    });
    out.set(strip.id, {
      ...(under || null),
      leds: write(shown, under?.leds),
      ...(under?.stripLeds ? { stripLeds: write(sent, under.stripLeds) } : null),
    });
    at += count;
  }
  return out;
}
