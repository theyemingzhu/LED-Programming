// "Sound across layers": one click that makes an arrangement an equaliser. The
// layers that play their own look, in list order, are split into three runs:
// the first answers the bass, the middle the mids, the last the highs, each
// glowing only for its own part of the sound. A reaction lives on the swatch and
// swatches are shared, so a layer whose swatch is used elsewhere gets a copy.
// Both functions are pure, idempotent, and hand back the same state when nothing
// changes.

import {
  allLayers, duplicateSwatch, playsOwnLook, setLayerLook, swatchOf, swatchUsage, updateSwatch,
} from './groupings.js';
import { columnView } from './compColumns.js';
import { normalizeReact, reactStyle, sameReact } from './soundReaction.js';
import { getCardPatternById } from './cardPatternBank.js';

const BANDS = ['bass', 'mid', 'high'];
const none = () => ({ to: 'none', amount: 0 });

// The band each of `count` players answers: one player takes the bass, two take
// bass and high, more split into three runs as evenly as possible (the first
// runs take the extra layers).
export function spreadBands(count) {
  if (count <= 0) return [];
  if (count === 1) return ['bass'];
  if (count === 2) return ['bass', 'high'];
  const base = Math.floor(count / 3);
  const extra = count % 3;
  const sizes = [base + (extra > 0 ? 1 : 0), base + (extra > 1 ? 1 : 0), base];
  return sizes.flatMap((size, at) => Array.from({ length: size }, () => BANDS[at]));
}

// The one band a reaction answers, 'bass' | 'mid' | 'high', or null when it
// answers none or more than one (a ready-made Swell, Sparkle or Full, or a
// custom mix). Pulse is the bass. Pure; used for the chip's "answers the bass".
export function bandOfReact(react) {
  const value = normalizeReact(react);
  if (!value) return null;
  if (reactStyle(value)) return reactStyle(value) === 'pulse' ? 'bass' : null;
  const lit = BANDS.filter(band => value[band] && value[band].to !== 'none' && Number(value[band].amount) > 0);
  return lit.length === 1 ? lit[0] : null;
}

// The name a copy is made from: the swatch's own name, else its pattern's label (not its id).
const baseName = swatch => (swatch.custom ? swatch.name : (getCardPatternById(swatch.patternId)?.label || swatch.patternId));

// The reaction where only `band` glows. The bass one is the ready-made Pulse.
export function bandReaction(band) {
  if (band === 'bass') return 'pulse';
  return { quiet: 25, slow: false, bass: none(), mid: none(), high: none(), [band]: { to: 'glow', amount: 100 } };
}

// The layers that play their own look and are not mirrors (a mirror copies).
export const spreadPlayers = grouping => allLayers(grouping?.layers || [])
  .filter(layer => playsOwnLook(layer) && !layer.mirrorOf && layer.look?.swatchId);

const withoutReact = swatch => ({ patternId: swatch.patternId, speed: swatch.speed, brightness: swatch.brightness, hueShift: swatch.hueShift, feel: swatch.feel || '' });
const sameBase = (a, b) => JSON.stringify(withoutReact(a)) === JSON.stringify(withoutReact(b));

// An existing swatch like `source` (same pattern and settings) that carries
// `react` (null for none), other than `source` itself.
function findLike(state, source, react) {
  // A built-in swatch (its id is the pattern id) counts too, even with no record.
  const keys = new Set([...Object.keys(state.swatches || {}), source.patternId]);
  for (const key of keys) {
    if (key === source.id) continue;
    const candidate = swatchOf(state, key);
    if (candidate && sameBase(candidate, source) && sameReact(candidate.react, react)) return key;
  }
  return null;
}

function repoint(state, groupingId, layerId, swatchId) {
  return setLayerLook(state, groupingId, layerId, { swatchId });
}

export function spreadSoundAcrossLayers(state, groupingId = state?.activeId) {
  const grouping = state?.groupings?.find(item => item.id === groupingId);
  if (!grouping) return state;
  const players = spreadPlayers(grouping);
  const bands = spreadBands(players.length);
  let next = state;
  players.forEach((layer, at) => {
    const wanted = bandReaction(bands[at]);
    const current = swatchOf(next, layer.look.swatchId);
    if (!current || sameReact(current.react, wanted)) return;
    const reuse = findLike(next, current, wanted);
    if (reuse) { next = repoint(next, grouping.id, layer.id, reuse); return; }
    const copy = duplicateSwatch(next, current.id, `${baseName(current)} ${bands[at]}`);
    if (!copy.swatchId) return;
    next = updateSwatch(copy.state, copy.swatchId, { react: wanted });
    next = repoint(next, grouping.id, layer.id, copy.swatchId);
  });
  return next;
}

// Every layer of the grouping that has a look stops reacting. A swatch also
// used outside these layers is left alone: the layer moves to a look without a
// reaction instead (an existing one, else a copy).
export function soundOffForLayers(state, groupingId = state?.activeId) {
  const grouping = state?.groupings?.find(item => item.id === groupingId);
  if (!grouping) return state;
  const mine = allLayers(grouping.layers || []).filter(layer => layer.look?.swatchId);
  let next = state;
  const ids = [...new Set(mine.map(layer => layer.look.swatchId))];
  for (const id of ids) {
    const swatch = swatchOf(next, id);
    if (!swatch || !normalizeReact(swatch.react)) continue;
    const insideLayers = mine.filter(layer => layer.look.swatchId === id);
    const usage = swatchUsage(next, id);
    if (usage.strips === 0 && usage.layers === insideLayers.length) {
      next = updateSwatch(next, id, { react: null });
      continue;
    }
    let target = findLike(next, swatch, null);
    if (!target) {
      const copy = duplicateSwatch(next, id, `${baseName(swatch)} still`);
      if (!copy.swatchId) continue;
      next = updateSwatch(copy.state, copy.swatchId, { react: null });
      target = copy.swatchId;
    }
    for (const layer of insideLayers) next = repoint(next, grouping.id, layer.id, target);
  }
  return next;
}

// True when any look of the grouping, a layer's or a single strip's own, reacts to sound.
// Asked of the comp the arrangement shows now.
export const groupingReactsToSound = (state, groupingId = state?.activeId) => viewReactsToSound(state, state?.groupings?.find(item => item.id === groupingId));

// The same for one comp of it, open or not. No `columnId` means the first, as a Moment plays it.
export const compReactsToSound = (state, groupingId, columnId = null) => viewReactsToSound(state, columnView(state, groupingId, columnId));

function viewReactsToSound(state, grouping) {
  if (!grouping) return false;
  const reacts = look => Boolean(look?.swatchId) && Boolean(normalizeReact(swatchOf(state, look.swatchId)?.react));
  return allLayers(grouping.layers || []).some(layer => reacts(layer.look))
    || Object.values(grouping.stripLooks || {}).some(reacts) || reacts(grouping.whole?.look);
}
