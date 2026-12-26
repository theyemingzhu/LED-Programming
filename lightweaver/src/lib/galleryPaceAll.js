// "Gallery pace for all": one press slows every look in the project to the pace
// that reads as calm on a wall (lib/patternPace.js). It only ever slows. A look
// already at or below gallery pace, and a pattern Studio cannot time, are left
// as they are.
//
// A look's speed lives in three places: the swatches (Layout), the sections'
// playback on the patch board (Patterns), and the saved looks with the default
// look (the card controller). Layout's Undo covers the first two only.

import { allLayers, swatchOf, updateSwatch } from './groupings.js';
import { paceOf } from './patternPace.js';

// The gallery speed for a look that is faster than it, else null.
function slower(look) {
  const pace = look?.patternId ? paceOf(look.patternId, look.speed ?? 1) : null;
  return pace && !pace.atGallery ? pace.gallerySpeed : null;
}

function slowSwatches(groupings) {
  const ids = new Set(Object.keys(groupings?.swatches || {}));
  for (const grouping of groupings?.groupings || []) {
    if (grouping.whole?.look?.swatchId) ids.add(grouping.whole.look.swatchId);
    for (const layer of allLayers(grouping.layers)) if (layer.look?.swatchId) ids.add(layer.look.swatchId);
    for (const look of Object.values(grouping.stripLooks || {})) if (look?.swatchId) ids.add(look.swatchId);
  }
  let state = groupings;
  let count = 0;
  for (const id of ids) {
    const speed = slower(swatchOf(state, id));
    if (speed === null) continue;
    const next = updateSwatch(state, id, { speed });
    if (next !== state) count += 1;
    state = next;
  }
  return { state, count };
}

function slowSections(patchBoard) {
  const seen = new Set(); // one look on several strips counts once
  const patches = (patchBoard?.patches || []).map(patch => {
    const speed = slower(patch?.playback);
    if (speed === null) return patch;
    seen.add(`${patch.playback.patternId} ${patch.playback.speed ?? 1}`);
    return { ...patch, playback: { ...patch.playback, speed } };
  });
  return { patchBoard: seen.size ? { ...patchBoard, patches } : patchBoard, count: seen.size };
}

function slowSavedLook(saved) {
  // A recorded or Pattern Lab look plays its own frames; its speed is not ours to change.
  if (saved?.nativeRecipe || saved?.patternLabRecipe) return saved;
  let changed = false;
  const slow = look => {
    const speed = slower(look);
    if (speed === null) return look;
    changed = true;
    return { ...look, speed };
  };
  const defaultLook = slow(saved?.defaultLook);
  const sectionLooks = Object.fromEntries(Object.entries(saved?.sectionLooks || {}).map(([key, look]) => [key, slow(look)]));
  if (!changed) return saved;
  return {
    ...saved,
    ...(saved.defaultLook ? { defaultLook } : {}),
    ...(saved.sectionLooks ? { sectionLooks } : {}),
  };
}

function slowController(controller) {
  let count = 0;
  const looks = (Array.isArray(controller?.looks) ? controller.looks : []).map(saved => {
    const next = slowSavedLook(saved);
    if (next !== saved) count += 1;
    return next;
  });
  const speed = slower(controller?.defaultLook);
  if (speed !== null) count += 1;
  if (!count) return { patch: null, count };
  return {
    patch: {
      ...(Array.isArray(controller.looks) ? { looks } : {}),
      ...(speed !== null ? { defaultLook: { ...controller.defaultLook, speed } } : {}),
    },
    count,
  };
}

/**
 * -> { groupings, patchBoard, controllerPatch, count, savedCount }
 * Unchanged parts come back as the same object (controllerPatch as null).
 * savedCount is the part of `count` that Layout's Undo does not reach.
 */
export function galleryPaceAll({ groupings, patchBoard, controller }) {
  const swatches = slowSwatches(groupings);
  const sections = slowSections(patchBoard);
  const saved = slowController(controller);
  return {
    groupings: swatches.state,
    patchBoard: sections.patchBoard,
    controllerPatch: saved.patch,
    count: swatches.count + sections.count + saved.count,
    savedCount: saved.count,
  };
}

export function galleryPaceSentence({ count, savedCount }) {
  if (!count) return 'Every look is already at gallery pace.';
  const first = `${count} ${count === 1 ? 'look' : 'looks'} slowed to gallery pace.`;
  return savedCount ? `${first} Undo does not bring back saved looks or the default look.` : first;
}
