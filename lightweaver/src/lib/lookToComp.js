// An earlier saved look, opened as a comp. Saved looks are from before comps: a
// pattern for the whole piece and, for some sections, a pattern of their own.
// They stay in the project as they were; opening one makes a locked comp of it
// in the open arrangement, once (`column.lookId` remembers which). Pure.

import { addColumn, hasColumns, setColumnFields } from './compColumns.js';
import {
  WHOLE_PIECE, duplicateSwatch, playStripLook, setLayerLook, setStripLook, swatchOf, updateSwatch, withGrouping,
} from './groupings.js';
import { getCardPatternById } from './cardPatternBank.js';

const SETTINGS = ['speed', 'brightness', 'hueShift'];
// Settings a swatch cannot carry: the look then opens a little differently.
const EXTRA = ['customHue', 'customSaturation', 'breathing', 'drift', 'geometry'];
const settingsIn = look => Object.fromEntries(SETTINGS.filter(key => Number.isFinite(look?.[key])).map(key => [key, look[key]]));
const sameLook = (a, b) => a?.patternId === b?.patternId && [...SETTINGS, ...EXTRA].every(key => (a?.[key] ?? null) === (b?.[key] ?? null));

/** The comp made from a saved look: { groupingId, columnId }, or null. */
export function compOfLook(state, lookId) {
  for (const grouping of state?.groupings || []) {
    const column = hasColumns(grouping) ? grouping.columns.find(item => item.lookId === lookId) : null;
    if (column) return { groupingId: grouping.id, columnId: column.id };
  }
  return null;
}

// The strips a saved look's section key stands for: a patch of the patch board, a strip, or a symmetry side.
function stripsOfKey(key, { patchBoard, stripIds, symmetry }) {
  if (stripIds.includes(key)) return [key];
  const patch = (patchBoard?.patches || []).find(item => item.id === key);
  if (patch?.source?.stripId) return [patch.source.stripId];
  const side = (symmetry?.sides || []).find(item => item.id === key);
  return (side?.strips || side?.stripIds || []).map(item => (typeof item === 'string' ? item : item?.stripId || item?.id)).filter(Boolean);
}

/** Can this look be played by comps here? Every pattern it uses must be one a comp can hold. */
export function lookFitsComp(state, look) {
  if (!look || look.projectOnly || look.patternLabRecipe || look.nativeRecipe) return false;
  return [look.defaultLook, ...Object.values(look.sectionLooks || {})].every(item => Boolean(getCardPatternById(item?.patternId) && swatchOf(state, item.patternId)));
}

/**
 * Open a saved look as a comp of `groupingId`: the comp it was opened as before,
 * or a new locked one. Returns { state, groupingId, columnId }, or null when it
 * cannot be a comp.
 */
export function lookToComp(state, groupingId, look, { stripIds = [], patchBoard = null, symmetry = null } = {}) {
  const before = compOfLook(state, look?.id);
  if (before) return { state, ...before };
  if (!lookFitsComp(state, look)) return null;
  const made = addColumn(state, groupingId, { name: look.label });
  if (!made.columnId) return null;
  const { columnId } = made;
  const swatches = []; // [look, swatchId], so equal looks share one
  let next = withGrouping(made.state, groupingId, ({ whole: _whole, overlays: _overlays, ...grouping }) => {
    const bare = layer => {
      const { look: _look, lookOn: _on, covers: _covers, ...rest } = layer;
      return { ...rest, look: null, children: layer.children.map(node => (node.children ? bare(node) : node)) };
    };
    return { ...grouping, layers: grouping.layers.map(bare), stripLooks: {} };
  });
  const swatchFor = item => {
    const known = swatches.find(([seen]) => sameLook(seen, item));
    if (known) return known[1];
    const wanted = settingsIn(item);
    const base = swatchOf(next, item.patternId);
    let id = base.id;
    if (SETTINGS.some(key => key in wanted && wanted[key] !== base[key])) {
      const copy = duplicateSwatch(next, item.patternId, '');
      next = updateSwatch(copy.state, copy.swatchId, wanted);
      id = copy.swatchId;
    }
    swatches.push([item, id]);
    return id;
  };
  const own = new Map();
  for (const [key, item] of Object.entries(look.sectionLooks || {})) {
    for (const stripId of stripsOfKey(key, { patchBoard, stripIds, symmetry })) own.set(stripId, item);
  }
  const different = [...own].filter(([, item]) => !sameLook(item, look.defaultLook));
  if (different.length < stripIds.length) {
    const swatchId = swatchFor(look.defaultLook);
    next = setLayerLook(next, groupingId, WHOLE_PIECE, { swatchId });
  }
  const place = different.length < stripIds.length ? playStripLook : setStripLook;
  for (const [stripId, item] of different) {
    const swatchId = swatchFor(item);
    next = place(next, groupingId, stripId, { swatchId });
  }
  return { state: setColumnFields(next, groupingId, columnId, { locked: true, lookId: look.id }), groupingId, columnId };
}

/** The saved looks that have not been opened as a comp yet. */
export const earlierLooks = (state, looks) => (Array.isArray(looks) ? looks : []).filter(look => !compOfLook(state, look.id));
