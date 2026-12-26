// A small moving picture of a planned show, drawn from the plan itself so it can
// be shown before anything is written to the project. It places each LED along its
// part's flow exactly as the canvas and the card do (lib/layerFlow.js), and asks
// the same recipe for its colour (lib/builtPattern.js).

import { renderBuiltPatternAt } from './builtPattern.js';
import { flowCoordinates, flowPhase } from './layerFlow.js';
import { shownTwins } from './stripTwins.js';
import { levelOf } from './showComposer.js';

/**
 * The lights of a piece, by part. Past `maxLights` it draws every second, third... LED:
 * a small picture does not need them all. -> { xy: Float32Array, groups: [{ partId, from, points }], count }
 */
export function pictureLights(strips, parts, { maxLights = 900 } = {}) {
  const byId = new Map((strips || []).map(strip => [strip.id, strip]));
  const total = parts.reduce((sum, part) => sum + part.stripIds.reduce((n, id) => n + (byId.get(id)?.pixels?.length || 0), 0), 0);
  const step = Math.max(1, Math.ceil(total / maxLights));
  const xy = []; const groups = [];
  for (const part of parts) {
    const all = part.stripIds.flatMap(id => byId.get(id)?.pixels || []);
    const along = part.flow ? flowCoordinates(part.flow, all).map(value => flowPhase(value, part.flow))
      : all.map((_, i) => (all.length > 1 ? i / (all.length - 1) : 0.5));
    const from = xy.length / 2; const points = [];
    // Small parts keep every light, or a dot could vanish.
    const every = all.length < 40 ? 1 : step;
    for (let i = 0; i < all.length; i += every) { xy.push(all[i].x, all[i].y); points.push({ p: along[i], index: i }); }
    // Twins: the same light again, at the twin's own places.
    let before = 0;
    for (const id of part.stripIds) {
      const count = byId.get(id)?.pixels?.length || 0;
      for (const twin of shownTwins(strips).filter(item => item.twinOf === id)) {
        for (let i = 0; i < count; i += 1) {
          const place = twin.pixels?.[i];
          if ((before + i) % every === 0 && place) { xy.push(place.x, place.y); points.push({ p: along[before + i], index: before + i }); }
        }
      }
      before += count;
    }
    groups.push({ partId: part.id, from, points });
  }
  return { xy: Float32Array.from(xy), groups, count: xy.length / 2 };
}

/** The colours of comp `index` at `t` seconds, `r, g, b` per light, added into `out` at `share` (0 to 1). */
export function paintComp(lights, plan, index, t, out, share = 1) {
  const comp = plan.comps[index];
  for (const group of lights.groups) {
    const cell = comp.cells[group.partId];
    const bytes = renderBuiltPatternAt(plan.recipes.get(cell.key).recipe, group.points, t);
    const level = levelOf(cell) * share;
    for (let i = 0, o = group.from * 3; i < bytes.length; i += 1, o += 1) out[o] += bytes[i] * level;
  }
  return out;
}

export const PICTURE_STAY = 4.2; // seconds each comp is shown in a small picture
const PICTURE_FADE = 1.6;

/** The whole show in half a minute: which comp is on at `t`, and its colours mixed with the next. */
export function paintShow(lights, plan, t, out) {
  out.fill(0);
  const count = plan.comps.length;
  const at = ((t % (count * PICTURE_STAY)) + count * PICTURE_STAY) % (count * PICTURE_STAY);
  const index = Math.floor(at / PICTURE_STAY);
  const into = at - index * PICTURE_STAY - (PICTURE_STAY - PICTURE_FADE);
  const mix = into > 0 ? into / PICTURE_FADE : 0;
  paintComp(lights, plan, index, t, out, 1 - mix);
  if (mix > 0) paintComp(lights, plan, (index + 1) % count, t, out, mix);
  return { index, mix };
}
