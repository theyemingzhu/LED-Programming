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

/**
 * The frame with Stage's light on it. `pixels` is [[r, g, b], ...] 0..255 and is
 * not changed; the same array comes back when no source has anything to say.
 */
export function applyStageLight(pixels, places, nowMs) {
  if (!stageLightActive() || !Array.isArray(pixels) || !pixels.length) return pixels;
  let out = pixels;
  const own = () => { if (out === pixels) out = pixels.map(rgb => [rgb[0], rgb[1], rgb[2]]); return out; };
  for (const { render, mode } of lights.values()) {
    let extra = null;
    try { extra = render(places, nowMs); } catch { extra = null; /* one broken source must not stop the lights */ }
    if (!Array.isArray(extra) || extra.length !== pixels.length) continue;
    const frame = own();
    for (let i = 0; i < frame.length; i += 1) {
      const add = extra[i];
      if (!add) continue;
      if (mode === 'replace') { frame[i][0] = clamp(add[0]); frame[i][1] = clamp(add[1]); frame[i][2] = clamp(add[2]); }
      else { frame[i][0] = clamp(frame[i][0] + add[0]); frame[i][1] = clamp(frame[i][1] + add[1]); frame[i][2] = clamp(frame[i][2] + add[2]); }
    }
  }
  let share = 1;
  for (const level of dims.values()) {
    let value = 1;
    try { value = Number(level(nowMs)); } catch { value = 1; }
    if (Number.isFinite(value)) share *= Math.max(0, Math.min(1, value));
  }
  if (share < 1) { const frame = own(); for (const rgb of frame) { rgb[0] *= share; rgb[1] *= share; rgb[2] *= share; } }
  return out;
}
