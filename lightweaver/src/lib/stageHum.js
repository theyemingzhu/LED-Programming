// "Hum to it" on Stage: what a few seconds of a voice make, the light of that
// look on the piece, and keeping it in the project. Pure.
import { makeName, makeRecipe } from './ownerMake.js';
import { renderBuiltPattern } from './builtPattern.js';
import { voiceMake, voiceSentence, voiceTraits } from './stageVoice.js';
import { WHOLE_PIECE, addBuiltSwatch, allLayers, setLayerLook, setStripLook, unsortedStripIds } from './groupings.js';
import { activeColumnId, addColumn, columnsOf, setOverlayCell } from './compColumns.js';

export const HUM_MIN_MS = 1400;
export const HUM_MAX_MS = 6000;

/** Frames of a voice ({ level, pitchHz }) into a look. `recipe` is null when nobody was heard. */
export function humLook(frames, { fps = 30 } = {}) {
  const traits = voiceTraits(frames, { fps });
  const sentence = voiceSentence(traits);
  if (!traits.heard) return { traits, sentence, make: null, recipe: null };
  const make = voiceMake(traits);
  return { traits, sentence, make, recipe: makeRecipe(make) };
}

/** "Ada's light", or the look's own name when no name was typed. Unique among `taken`. */
export function humName(typed, make, taken = []) {
  const who = String(typed || '').trim().slice(0, 40);
  if (!who) return makeName(make, taken);
  const used = new Set(taken.map(name => String(name).toLowerCase()));
  const base = `${who}'s light`;
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  return name;
}

/**
 * A Stage light source for the recipe: each strip is its own line, as it will be
 * once kept; when the strips do not add up to the lights, one line over them all.
 */
export function humRender(recipe, stripCounts = [], startMs = 0) {
  let bytes = null;
  return (places, nowMs) => {
    const n = places.length;
    const sum = stripCounts.reduce((total, count) => total + count, 0);
    const runs = sum === n ? stripCounts : [n];
    const seconds = Math.max(0, nowMs - startMs) / 1000;
    const out = new Array(n);
    let at = 0;
    for (const count of runs) {
      if (!bytes || bytes.length < count * 3) bytes = new Uint8Array(count * 3);
      renderBuiltPattern(recipe, count, seconds, bytes);
      for (let i = 0; i < count; i += 1) out[at + i] = [bytes[i * 3], bytes[i * 3 + 1], bytes[i * 3 + 2]];
      at += count;
    }
    return out;
  };
}

/**
 * Keep the look: a swatch, and a new comp of the open arrangement where every
 * layer and strip plays it (a new pad on Stage). Returns { state, swatchId,
 * columnId, name }; columnId is null when only the swatch could be kept.
 */
export function keepHumLook(state, recipe, { typed = '', make = null, strips = [] } = {}) {
  const grouping = state.groupings.find(item => item.id === state.activeId) || state.groupings[0];
  const taken = [...columnsOf(grouping).map(column => column.name), ...Object.values(state.swatches || {}).map(swatch => swatch.name || '')];
  const name = humName(typed, make, taken);
  const kept = addBuiltSwatch(state, recipe, name);
  if (!kept.swatchId || !grouping) return { state: kept.state, swatchId: kept.swatchId, columnId: null, name };
  const made = addColumn(kept.state, grouping.id, { name, copyFrom: activeColumnId(grouping) });
  if (!made.columnId) return { state: kept.state, swatchId: kept.swatchId, columnId: null, name };

  const look = { swatchId: kept.swatchId };
  let next = made.state;
  const open = () => next.groupings.find(item => item.id === grouping.id);
  for (const layer of allLayers(open().layers)) {
    if (!layer.mirrorOf) next = setLayerLook(next, grouping.id, layer.id, look);
  }
  // A pattern over the whole piece would hide it too.
  next = setLayerLook(next, grouping.id, WHOLE_PIECE, null);
  // A layer that had its pattern switched off follows its group again, which now plays this.
  for (const stripId of Object.keys(open().stripLooks || {})) next = setStripLook(next, grouping.id, stripId, null);
  for (const stripId of unsortedStripIds(open(), strips)) next = setStripLook(next, grouping.id, stripId, look);
  // The overlays of the comp it was copied from would hide the voice.
  for (const overlay of open().overlays || []) next = setOverlayCell(next, grouping.id, made.columnId, overlay.id, null);
  return { state: next, swatchId: kept.swatchId, columnId: made.columnId, name };
}
