// Groupings: the different ways one piece's strips are gathered to be played.
//
// A piece's strips are the physical truth: which pin each is on, how many
// pixels it has, which end is fed. None of that lives here. A GROUPING is one
// tree of LAYERS over those strips, and a piece can have several, of which one
// is shown and played at a time (like layer comps over one set of layers).
// The full contract is docs/layout-layers-design.md.
//
//   { version: 3, activeId: 'g1',
//     swatches: { fire: { patternId: 'fire', speed: 2, brightness: 1, hueShift: 0 },
//                 s1: { patternId: 'fire', name: 'Slow fire', speed: 0.5, ... } },
//     groupings: [{ id: 'g1', name: 'Whole tree', seeded: true,
//       layers: [{ id: 'l1', name: 'Canopy', mirrorOf: null, look: { swatchId: 'fire' },
//                  children: [{ stripId: 'strip-3' }, { id: 'l2', ... }] }],
//       stripLooks: { 'strip-3': { swatchId: 's1' } } }] }
//
// PATTERNS ARE GLOBAL SWATCHES (like Illustrator). A pattern's speed, brightness
// and hue belong to a SWATCH; a layer or strip only points at one (`{ swatchId }`).
// Edit a swatch and every layer and strip using it changes; duplicate a swatch
// to get an independent variant. Every pattern id is itself a built-in swatch;
// `swatches[patternId]` exists only when its settings were changed. Custom
// swatches (ids s1, s2, ...) are named variants of a pattern.
//
// BUILT PATTERNS (Explore). `built: { [hash]: recipe }` holds the layered recipes
// Explore makes (lib/builtPattern.js); a swatch of one has `patternId: 'built:<hash>'`.
// The key is only there when a swatch uses a recipe, so older projects save
// unchanged. A recipe nothing points at is dropped when the record is read.
//
// Rules:
// - A layer holds strips and other layers, to any depth. The order listed is
//   the order it plays: one line through everything inside it.
// - The root of a grouping holds layers only. A strip in no layer is
//   "unsorted" and plays on its own; unsorted strips are not stored.
// - A strip appears at most once per grouping. Layer ids are unique across the
//   whole record, so a ref like 'layer:l3' is never ambiguous.
// - `mirrorOf` makes a layer show what another layer shows. `look` gives a
//   layer its own pattern. A layer has one or the other, never both.
// - `stripLooks` gives a single strip its own pattern, whether or not it sits
//   in a layer. Inside a mirror layer a strip's own look is ignored.
// - A KALEIDOSCOPE is a layer with `effect: 'kaleidoscope'` and `sides` (2..8,
//   2 is a plain mirror). Each direct child LAYER of it is a GROUP: all strips
//   inside, in listed order, chain into ONE virtual strip. The Kaleidoscope's
//   own direct strips, if any, form one more group, listed first. Each group's
//   line is cut into `sides` equal parts by LED count; part 1 plays the
//   pattern and the other parts reflect it (`kaleidoscopeMode: 'repeat'` copies
//   instead; the key exists only for repeat). Inside a Kaleidoscope strips' own
//   looks and layers' `mirrorOf` are ignored, and a Kaleidoscope nested inside
//   one acts as a plain group. A Kaleidoscope is never a player and its strips
//   are in no ancestor's line. The older `mirrorOf` link still plays but can no
//   longer be created from the panel, and is dropped on a Kaleidoscope, inside
//   one, or pointing into one.
//
// - A player layer may carry `flow` (see FLOW_KINDS): the pattern then travels
//   through the artwork in space instead of along the wire. It is dropped on a
//   Kaleidoscope, inside one, and on a mirror, and absent means along the wire.
//
// Every function is pure and returns new objects.

import { copyOverlays, normalizeOverlay, normalizeOverlays, overlaysField } from './overlays.js';
import { activeColumnOf, cellOf, clearedField, harvestColumn, hasColumns, materialiseColumn } from './compColumnCore.js';
import { normalizeOverlayPresets, overlayPresetsField } from './overlayPresets.js';
import { builtPatternHash, builtPatternId, isBuiltPatternId, normalizeBuiltPattern, sealBuiltPattern } from './builtPattern.js';
import { registerBuiltPatterns } from './builtPatternRegistry.js';
import { normalizeTakes, registerTakes, takesField } from './paintTake.js';
import { DEFAULT_FEEL, feelFields, isFeelId } from './swatchFeel.js';
import { normalizeReact, reactBytes, sameReact } from './soundReaction.js';
import { getCardPatternById } from './cardPatternBank.js';
import { isCardBankPatternId } from './cardBankPatterns.js';
import { canRecolour, normalizeLookPalette, recolouredBuiltId, sameLookPalette } from './lookPalette.js';
import { physicalStrips } from './stripTwins.js';

export const GROUPINGS_VERSION = 3;

// The id and ref of the pattern over the whole piece (`grouping.whole`). It sits
// above every layer, one per comp, and takes in the loose strips too.
export const WHOLE_PIECE = 'whole';
export const WHOLE_PIECE_NAME = 'Whole piece';

const text = value => (typeof value === 'string' ? value.trim() : '');

const DEFAULT_SETTINGS = { speed: 1, brightness: 1, hueShift: 0 };
const SETTING_KEYS = ['speed', 'brightness', 'hueShift'];
const feelIdOf = source => (isFeelId(source?.feel) ? source.feel : DEFAULT_FEEL);
const sameSettings = (a, b) => SETTING_KEYS.every(key => a[key] === b[key]) && feelIdOf(a) === feelIdOf(b) && sameReact(a?.react, b?.react)
  && sameLookPalette(a?.palette, b?.palette);
// The feel is stored only when it is not Still, and the sound reaction only when
// it is not Off, so a swatch without them keeps its old shape.
const settingsOf = source => ({
  speed: Number.isFinite(source?.speed) ? source.speed : DEFAULT_SETTINGS.speed,
  brightness: Number.isFinite(source?.brightness) ? source.brightness : DEFAULT_SETTINGS.brightness,
  hueShift: Number.isFinite(source?.hueShift) ? source.hueShift : DEFAULT_SETTINGS.hueShift,
  ...(feelIdOf(source) === DEFAULT_FEEL ? {} : { feel: source.feel }),
  ...(normalizeReact(source?.react) ? { react: normalizeReact(source.react) } : {}),
  // Other colours for the pattern (lib/lookPalette.js); absent = its own.
  ...(normalizeLookPalette(source?.palette) ? { palette: normalizeLookPalette(source.palette) } : {}),
});
// Where a pattern of the owner's own was made: Patterns' Design or Lab tab. Only its badge reads it.
const madeIn = source => (source?.made === 'design' || source?.made === 'lab' ? { made: source.made } : {});
// Custom swatch ids look like s1, s2. A built-in id is any pattern id.
const looksLikeCustomId = id => /^s\d+$/.test(id);

function uniqueId(prefix, taken) {
  let n = taken.size + 1;
  while (taken.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

// Custom swatch ids count up from s1 whatever else the table holds.
export function freshSwatchId(swatches) {
  let n = 1;
  while (swatches[`s${n}`]) n += 1;
  return `s${n}`;
}

// ---- refs: how the panel names a row without caring if it is a layer or a strip

export const layerRef = id => `layer:${id}`;
export const stripRef = id => `strip:${id}`;
export function parseRef(ref) {
  if (typeof ref !== 'string') return null;
  const at = ref.indexOf(':');
  const type = ref.slice(0, at);
  const id = ref.slice(at + 1);
  if (at < 0 || !id || (type !== 'layer' && type !== 'strip')) return null;
  return { type, id };
}

// ---- tree helpers

const isStrip = node => typeof node?.stripId === 'string';

// ---- kaleidoscope rules

export const KALEIDOSCOPE_SIDES = [2, 3, 4, 6, 8];
export const MIN_KALEIDOSCOPE_SIDES = 2;
export const MAX_KALEIDOSCOPE_SIDES = 8;
export const isKaleidoscope = layer => layer?.effect === 'kaleidoscope';

// ---- flow: how light travels through a layer in space
// A layer's pattern normally runs along the wire. `flow` sends it through
// the artwork instead: `straight` (an angle in degrees, 0 = left to right, 90 =
// top to bottom, as the canvas draws), `centre` (rings out from a point) or
// `around` (circling a point). `centre` is in artwork coordinates and absent
// means the middle of the layer's lights. `repeats` is 1..8 (absent = 1) and
// `reverse` runs it the other way (absent = off). Absent `flow` is along the wire.
// `path` follows a line the owner drew on the artwork: `path` holds its points
// in artwork coordinates, in drawing order (absent means not drawn yet, and the
// layer then plays along the wire until it is).
export const FLOW_KINDS = ['straight', 'centre', 'around', 'path'];
export const MAX_FLOW_PATH_POINTS = 64;
const roundPoint = value => Math.round(value * 100) / 100;
// The stored points of a drawn path: finite, rounded, repeats dropped, at most
// MAX_FLOW_PATH_POINTS (evenly picked, first and last kept). Null under two.
export function cleanFlowPath(raw) {
  if (!Array.isArray(raw)) return null;
  const points = [];
  for (const point of raw) {
    if (!point || !finite(point.x) || !finite(point.y)) continue;
    const next = { x: roundPoint(point.x), y: roundPoint(point.y) };
    const last = points[points.length - 1];
    if (last && last.x === next.x && last.y === next.y) continue;
    points.push(next);
  }
  if (points.length < 2) return null;
  if (points.length <= MAX_FLOW_PATH_POINTS) return points;
  const step = (points.length - 1) / (MAX_FLOW_PATH_POINTS - 1);
  return Array.from({ length: MAX_FLOW_PATH_POINTS }, (_, index) => points[Math.round(index * step)]);
}
export const MIN_FLOW_REPEATS = 1;
export const MAX_FLOW_REPEATS = 8;
const finite = value => typeof value === 'number' && Number.isFinite(value);

// The stored form of a flow, or null when it is not one. Defaults are not kept,
// so a project that never touched flow serializes exactly as before.
export function cleanFlow(raw) {
  if (!raw || typeof raw !== 'object' || !FLOW_KINDS.includes(raw.kind)) return null;
  const flow = { kind: raw.kind };
  if (raw.kind === 'straight') {
    const angle = finite(raw.angle) ? ((raw.angle % 360) + 360) % 360 : 0;
    const rounded = Math.round(angle * 100) / 100;
    if (rounded !== 0) flow.angle = rounded;
  } else if (raw.kind === 'path') {
    const path = cleanFlowPath(raw.path);
    if (path) flow.path = path;
  } else if (raw.centre && finite(raw.centre.x) && finite(raw.centre.y)) {
    flow.centre = { x: raw.centre.x, y: raw.centre.y };
  }
  const repeats = finite(raw.repeats) ? Math.min(MAX_FLOW_REPEATS, Math.max(MIN_FLOW_REPEATS, Math.round(raw.repeats))) : 1;
  if (repeats !== 1) flow.repeats = repeats;
  if (raw.reverse === true) flow.reverse = true;
  return flow;
}
const validSides = value => (Number.isInteger(value) && value >= MIN_KALEIDOSCOPE_SIDES && value <= MAX_KALEIDOSCOPE_SIDES ? value : null);
export const kaleidoscopeSidesOf = layer => validSides(layer?.sides) || MIN_KALEIDOSCOPE_SIDES;
// Reflect is the default; only repeat is stored.
export const kaleidoscopeReflects = layer => layer?.kaleidoscopeMode !== 'repeat';

// One line of `length` LEDs cut into `sides` equal parts by LED count. A part
// that would hold no LED is dropped. Part k (k >= 1) copies part 0.
export function kaleidoscopeParts(length, sides) {
  const total = Math.max(0, Math.floor(Number(length) || 0));
  const n = validSides(sides) || MIN_KALEIDOSCOPE_SIDES;
  const out = [];
  for (let k = 0; k < n; k++) {
    const start = Math.round(k * total / n);
    const end = Math.round((k + 1) * total / n);
    if (end > start) out.push({ start, count: end - start });
  }
  return out;
}
const nodeRef = node => (isStrip(node) ? stripRef(node.stripId) : layerRef(node.id));

// Every layer in a list of layers, depth first.
export function allLayers(layers, out = []) {
  for (const layer of layers) {
    out.push(layer);
    allLayers(layer.children.filter(node => !isStrip(node)), out);
  }
  return out;
}

// The layers from the root down to (and including) `layerId`, or null.
function pathTo(layers, layerId, trail = []) {
  for (const layer of layers) {
    const next = [...trail, layer];
    if (layer.id === layerId) return next;
    const found = pathTo(layer.children.filter(node => !isStrip(node)), layerId, next);
    if (found) return found;
  }
  return null;
}

// A layer's flow, copied so two layers never share the object. Nothing when none.
const flowCopy = layer => (layer.flow ? { flow: { ...layer.flow, ...(layer.flow.centre ? { centre: { ...layer.flow.centre } } : {}) } } : {});

function cloneLayer(layer) {
  return { ...layer, look: layer.look ? { ...layer.look } : null, ...flowCopy(layer), children: layer.children.map(node => (isStrip(node) ? { ...node } : cloneLayer(node))) };
}

// Rebuild the tree, replacing the layer `layerId` with `change(layer)`.
function updateLayer(layers, layerId, change) {
  return layers.map(layer => {
    if (layer.id === layerId) return change(layer);
    const children = layer.children.map(node => (isStrip(node) ? node : updateLayer([node], layerId, change)[0]));
    return children.some((node, index) => node !== layer.children[index]) ? { ...layer, children } : layer;
  });
}

// Replace the children of `parentId` (or of the root, when null).
function updateChildren(layers, parentId, change) {
  if (parentId == null) return change(layers);
  return updateLayer(layers, parentId, layer => ({ ...layer, children: change(layer.children) }));
}

export function findLayer(grouping, layerId) {
  return allLayers(grouping?.layers || []).find(layer => layer.id === layerId) || null;
}

export function parentOf(grouping, layerId) {
  const path = pathTo(grouping?.layers || [], layerId);
  return path && path.length > 1 ? path[path.length - 2] : null;
}

export function stripIdsIn(layer) {
  const out = [];
  for (const node of layer?.children || []) {
    if (isStrip(node)) out.push(node.stripId);
    else out.push(...stripIdsIn(node));
  }
  return out;
}

// The panel's rows, depth first. Strips sit one level below their layer.
export function flattenGrouping(grouping) {
  const rows = [];
  const walk = (layers, depth, parentId) => {
    for (const layer of layers) {
      rows.push({ type: 'layer', layer, depth, parentId });
      for (const node of layer.children) {
        if (isStrip(node)) rows.push({ type: 'strip', stripId: node.stripId, depth: depth + 1, parentId: layer.id });
        else walk([node], depth + 1, layer.id);
      }
    }
  };
  walk(grouping?.layers || [], 0, null);
  return rows;
}

const placedStripIds = layers => new Set(layers.flatMap(stripIdsIn));

// Project strips that sit in no layer, in wire (project) order.
export function unsortedStripIds(grouping, strips) {
  const placed = placedStripIds(grouping.layers);
  return strips.map(strip => strip.id).filter(stripId => !placed.has(stripId));
}

// ---- mirror rules

// The source must be a different layer in this grouping, not an ancestor or a
// descendant of the layer, and not a mirror itself nor inside one.
function mirrorValid(layers, layerId, sourceId) {
  if (!sourceId || sourceId === layerId) return false;
  const layerPath = pathTo(layers, layerId);
  const sourcePath = pathTo(layers, sourceId);
  if (!layerPath || !sourcePath) return false;
  if (layerPath.some(isKaleidoscope) || sourcePath.some(isKaleidoscope)) return false;
  if (layerPath.some(layer => layer.id === sourceId)) return false;
  if (sourcePath.some(layer => layer.id === layerId)) return false;
  if (sourcePath.some(layer => layer.mirrorOf)) return false;
  return true;
}

// Drop every link that breaks the rules. Works on a private copy and checks the
// links in listed order, so the result does not depend on how the tree was built.
// `grouping` is the one they come from: a link that is dropped gives the layer
// its own pattern back, and with columns that pattern is the open column's.
function cleanMirrors(layers, grouping = null) {
  const copy = layers.map(cloneLayer);
  for (const layer of allLayers(copy)) {
    if (layer.mirrorOf && !mirrorValid(copy, layer.id, layer.mirrorOf)) releaseMirror(layer, grouping);
    if (layer.mirrorOf) { layer.look = null; delete layer.lookOn; delete layer.covers; }
    else delete layer.mirrorFlip;
  }
  return copy;
}

// A mirror shows its source, so its own pattern, flow and strip order are put
// aside in `held` and come back when the link goes. With columns each column
// already keeps the layer's pattern, so `held` then leaves the pattern out.
function holdForMirror(grouping, layer) {
  const { mirrorFlip: _flip, flow, held: before, lookOn, covers, ...rest } = layer;
  if (layer.mirrorOf) return { ...rest, ...(before ? { held: before } : {}) };
  const held = {
    ...(layer.look && !hasColumns(grouping) ? { look: layer.look, ...(lookOn === false ? { lookOn } : {}), ...(covers ? { covers } : {}) } : {}),
    ...(flow ? { flow } : {}),
  };
  return { ...rest, look: null, ...(Object.keys(held).length ? { held } : {}) };
}

// Ends a link on a private copy of the layer, putting back what it held.
function releaseMirror(layer, grouping = null) {
  const { held } = layer;
  delete layer.held;
  delete layer.mirrorFlip;
  layer.mirrorOf = null;
  const column = activeColumnOf(grouping);
  const saved = column ? { look: column.looks?.[layer.id], lookOn: column.lookOn?.[layer.id], covers: column.covers?.[layer.id] } : held;
  if (!layer.look && saved?.look) {
    layer.look = saved.look;
    if (saved.lookOn === false) layer.lookOn = false;
    if (saved.covers) layer.covers = true;
  }
  if (!layer.flow && held?.flow) layer.flow = held.flow;
  if (held?.order) {
    const at = new Map(held.order.map((stripId, index) => [stripId, index]));
    if (layer.children.length === at.size && layer.children.every(node => isStrip(node) && at.has(node.stripId))) {
      layer.children = [...layer.children].sort((a, b) => at.get(a.stripId) - at.get(b.stripId));
    }
  }
  return layer;
}

// Is this layer (or one inside it) already the source of another layer's link?
// Making it a mirror would break that link, so it is refused instead.
function isUsedAsSource(layers, layerId) {
  const path = pathTo(layers, layerId);
  const inside = new Set(allLayers([path[path.length - 1]]).map(layer => layer.id));
  return allLayers(layers).some(layer => layer.mirrorOf && inside.has(layer.mirrorOf));
}

export function canMirror(grouping, layerId, sourceId) {
  const layers = grouping?.layers || [];
  if (!mirrorValid(layers, layerId, sourceId)) return false;
  return !isUsedAsSource(layers, layerId);
}

export function mirrorChoices(grouping, layerId) {
  return allLayers(grouping?.layers || []).filter(layer => canMirror(grouping, layerId, layer.id));
}

// ---- reading and cleaning a stored record

// Reads a stored look as it may have been saved: version 3 `{ swatchId }`, or
// the version 2 form with its settings inline (kept as-is until the whole
// record is read, then moved onto swatches by `finishLooks`).
function readLook(look) {
  if (!look || typeof look !== 'object') return null;
  const swatchId = text(look.swatchId);
  if (swatchId) return { swatchId };
  const patternId = text(look.patternId);
  if (!patternId) return null;
  return { patternId, ...settingsOf(look) };
}

// The swatch table as stored. An entry whose patternId equals its own id is a
// built-in override; any other entry is a custom swatch. Overrides equal to the
// defaults carry no information and are dropped.
function normalizeSwatches(raw, built = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, entry] of Object.entries(raw)) {
    const id = text(key);
    const patternId = text(entry?.patternId);
    if (!id || !patternId || !entry || typeof entry !== 'object') continue;
    // A swatch of a built pattern needs the recipe; without it the swatch is a dead link.
    if (isBuiltPatternId(patternId) && (patternId === id || !built[patternId.slice(6)])) continue;
    const settings = settingsOf(entry);
    if (patternId === id) {
      if (!sameSettings(settings, DEFAULT_SETTINGS)) out[id] = { patternId, ...settings };
    } else {
      out[id] = { patternId, name: text(entry.name) || patternId, ...settings, ...madeIn(entry) };
    }
  }
  return out;
}

// The recipes as stored: kept when the key is the hash of the recipe's content.
function normalizeBuilt(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    const recipe = sealBuiltPattern(normalizeBuiltPattern(value));
    if (recipe && builtPatternHash(recipe) === key) out[key] = recipe;
  }
  return out;
}

// Only the recipes some swatch points at.
function referencedBuilt(swatches, built) {
  const out = {};
  for (const entry of Object.values(swatches)) {
    const hash = isBuiltPatternId(entry.patternId) ? entry.patternId.slice(6) : '';
    if (hash && built[hash]) out[hash] = built[hash];
  }
  return out;
}
const builtField = built => (Object.keys(built).length ? { built } : {});

// Rebuilds every layer look with `change(look)` (null drops it, and a dropped
// look takes its on/off flag with it).
function mapLayerLooks(layers, change) {
  return layers.map(layer => {
    const look = layer.look ? change(layer.look) : null;
    const next = { ...layer, look, children: layer.children.map(node => (isStrip(node) ? node : mapLayerLooks([node], change)[0])) };
    if (!look) { delete next.lookOn; delete next.covers; }
    if (layer.held?.look) {
      const kept = change(layer.held.look);
      const { look: _look, lookOn: heldOn, covers: heldCovers, ...others } = layer.held;
      const held = kept ? { look: kept, ...(heldOn === false ? { lookOn: false } : {}), ...(heldCovers ? { covers: true } : {}), ...others } : others;
      if (Object.keys(held).length) next.held = held; else delete next.held;
    }
    return next;
  });
}

// The whole-piece look of a grouping or a column. A dropped look takes the field with it.
function mapWhole(holder, change) {
  if (!holder.whole) return holder;
  const look = change(holder.whole.look);
  const { whole, ...rest } = holder;
  return look ? { ...holder, whole: { ...whole, look } } : rest;
}

function mapGroupingLooks(grouping, change) {
  const stripLooks = {};
  for (const [stripId, look] of Object.entries(grouping.stripLooks || {})) {
    const next = change(look);
    if (next) stripLooks[stripId] = next;
  }
  const next = mapWhole({ ...grouping, layers: mapLayerLooks(grouping.layers, change), stripLooks }, change);
  if (hasColumns(grouping)) next.columns = grouping.columns.map(column => mapColumnLooks(column, change));
  return next;
}

// The same change over one column's layer looks and strip looks. A dropped look
// takes its on/off flag with it.
function mapColumnLooks(column, change) {
  const looks = {};
  for (const [layerId, look] of Object.entries(column.looks || {})) {
    const next = change(look);
    if (next) looks[layerId] = next;
  }
  const stripLooks = {};
  for (const [stripId, look] of Object.entries(column.stripLooks || {})) {
    const next = change(look);
    if (next) stripLooks[stripId] = next;
  }
  const lookOn = Object.fromEntries(Object.entries(column.lookOn || {}).filter(([layerId]) => looks[layerId]));
  const covers = Object.fromEntries(Object.entries(column.covers || {}).filter(([layerId]) => looks[layerId]));
  const { lookOn: _old, covers: _covers, ...rest } = column;
  return mapWhole({ ...rest, looks, ...(Object.keys(lookOn).length ? { lookOn } : {}), ...(Object.keys(covers).length ? { covers } : {}), stripLooks }, change);
}

// Once the whole record is read: move version 2 inline settings onto swatches so
// every layer keeps playing exactly what it played, and drop looks that point
// at a custom swatch that does not exist.
// A pattern's default settings stay on the built-in swatch when any look uses
// them (changing the built-in would change that look). Otherwise the first
// different settings become the built-in's override; any further different
// settings become custom swatches named "<pattern> 2", "<pattern> 3", ...
function finishLooks(groupings, storedSwatches) {
  const swatches = { ...storedSwatches };
  const legacy = [];
  const defaultUsed = new Set();
  const visit = look => {
    if (!look) return;
    if (look.swatchId) { if (!swatches[look.swatchId]) defaultUsed.add(look.swatchId); return; }
    legacy.push(look);
    if (sameSettings(look, DEFAULT_SETTINGS)) defaultUsed.add(look.patternId);
  };
  for (const grouping of groupings) {
    for (const layer of allLayers(grouping.layers)) visit(layer.look);
    for (const look of Object.values(grouping.stripLooks)) visit(look);
    for (const column of grouping.columns || []) {
      for (const look of Object.values(column.looks || {})) visit(look);
      for (const look of Object.values(column.stripLooks || {})) visit(look);
    }
  }
  const customNames = () => new Set(Object.values(swatches).filter(entry => entry.name).map(entry => entry.name));
  const settle = look => {
    const patternId = look.patternId;
    const builtin = swatches[patternId]?.patternId === patternId ? swatches[patternId] : DEFAULT_SETTINGS;
    if (sameSettings(look, builtin)) return patternId;
    if (!swatches[patternId] && !defaultUsed.has(patternId)) {
      swatches[patternId] = { patternId, ...settingsOf(look) };
      return patternId;
    }
    const same = Object.entries(swatches).find(([key, entry]) => key !== patternId && entry.patternId === patternId && sameSettings(entry, look));
    if (same) return same[0];
    const taken = customNames();
    let n = 2;
    while (taken.has(`${patternId} ${n}`)) n += 1;
    const id = freshSwatchId(swatches);
    swatches[id] = { patternId, name: `${patternId} ${n}`, ...settingsOf(look) };
    return id;
  };
  const settleAll = look => {
    if (look.swatchId) {
      // An id that looks custom but names nothing is a dead link.
      return looksLikeCustomId(look.swatchId) && !swatches[look.swatchId] ? null : { swatchId: look.swatchId };
    }
    return { swatchId: settle(look) };
  };
  const finished = groupings.map(grouping => mapGroupingLooks(grouping, settleAll));
  return { groupings: finished, swatches };
}

// The pattern over the whole piece: { look, on: false when hidden, above: rows
// chosen after it, which play on top }, as a field to spread. `rename` gives a
// layer's new id in a copy of the arrangement.
function wholeField(raw, rename = id => id) {
  const look = readLook(raw?.look);
  if (!look) return {};
  const above = [...new Set(Array.isArray(raw.above) ? raw.above : [])].map(parseRef).filter(Boolean)
    .map(row => (row.type === 'layer' ? rename(row.id) && layerRef(rename(row.id)) : stripRef(row.id))).filter(Boolean);
  return { whole: { look, ...(raw.on === false ? { on: false } : {}), ...(above.length ? { above } : {}) } };
}

// What a mirror layer put aside: its pattern, flow and strip order.
function readHeld(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const look = readLook(raw.look);
  const flow = cleanFlow(raw.flow);
  const order = Array.isArray(raw.order) ? raw.order.filter(stripId => typeof stripId === 'string') : [];
  const held = {
    ...(look ? { look, ...(raw.lookOn === false ? { lookOn: false } : {}), ...(raw.covers === true ? { covers: true } : {}) } : {}),
    ...(flow ? { flow } : {}),
    ...(order.length ? { order } : {}),
  };
  return Object.keys(held).length ? held : null;
}

function normalizeLayer(raw, ctx) {
  if (!raw || typeof raw !== 'object') return null;
  let id = text(raw.id);
  if (ctx.generateIds) id = uniqueId('l', ctx.layerIds);
  if (!id || ctx.layerIds.has(id)) return null;
  ctx.layerIds.add(id);
  const children = [];
  for (const node of Array.isArray(raw.children) ? raw.children : []) {
    if (isStrip(node)) {
      if (ctx.taken.has(node.stripId) || (ctx.live && !ctx.live.has(node.stripId))) continue;
      ctx.taken.add(node.stripId);
      children.push({ stripId: node.stripId });
    } else {
      const layer = normalizeLayer(node, ctx);
      if (layer) children.push(layer);
    }
  }
  const look = readLook(raw.look);
  // `lookOn: false` keeps the layer's pattern but hands the layer back to its
  // parent, like hiding a layer effect. The key exists only when it is off.
  const mirrorOf = text(raw.mirrorOf) || null;
  // `mirrorFlip: true` plays a mirror from its other end. Only a mirror carries it.
  const kaleidoscope = raw.effect === 'kaleidoscope'
    ? { effect: 'kaleidoscope', sides: validSides(raw.sides) || MIN_KALEIDOSCOPE_SIDES, ...(raw.kaleidoscopeMode === 'repeat' ? { kaleidoscopeMode: 'repeat' } : {}) }
    : {};
  // A flow never rides on a mirror. A Kaleidoscope may carry one: it runs through the source part first.
  const flow = !mirrorOf ? cleanFlow(raw.flow) : null;
  // `group: true` marks a layer made by Group, so Ungroup can take it apart.
  // `covers: true`: the layer's pattern plays over the patterns inside it.
  const held = mirrorOf ? readHeld(raw.held) : null;
  return { id, name: text(raw.name) || 'Layer', ...(raw.group === true ? { group: true } : {}), ...kaleidoscope, mirrorOf, look, ...(look && raw.lookOn === false ? { lookOn: false } : {}), ...(look && raw.covers === true ? { covers: true } : {}), ...(held ? { held } : {}), ...(mirrorOf && raw.mirrorFlip === true ? { mirrorFlip: true } : {}), ...(flow ? { flow } : {}), children };
}

// Version 1 had flat folders (and a divider we no longer keep). Each folder
// becomes a root layer with the same strips.
function layersFromGrouping(grouping, ctx) {
  if (Array.isArray(grouping.layers)) {
    return grouping.layers.map(layer => normalizeLayer(layer, ctx)).filter(Boolean);
  }
  const folders = Array.isArray(grouping.folders) ? grouping.folders : [];
  return folders.map(folder => normalizeLayer({
    name: folder?.name,
    children: (Array.isArray(folder?.stripIds) ? folder.stripIds : []).filter(stripId => typeof stripId === 'string').map(stripId => ({ stripId })),
  }, { ...ctx, generateIds: true })).filter(Boolean);
}

// A strip's own look: kept only when it is a valid look and the strip still
// exists (when the live strips are known). Always an object, empty when none.
function normalizeStripLooks(raw, live) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [stripId, value] of Object.entries(raw)) {
    if (!stripId || (live && !live.has(stripId))) continue;
    const look = readLook(value);
    if (look) out[stripId] = look;
  }
  return out;
}

// The columns of one stored grouping, read: ids unique, looks only for layers
// that exist, cells only for rows, every cell a valid overlay. Null when the
// grouping has none (it is then one implicit column).
function normalizeColumns(raw, { ownLayers, live, overlayIds, targetExists }) {
  const list = Array.isArray(raw?.columns) ? raw.columns : [];
  if (!list.length) return null;
  const rows = [];
  for (const row of Array.isArray(raw.overlayRows) ? raw.overlayRows : []) {
    const id = text(row?.id);
    if (!id || rows.length >= 4 || overlayIds.has(id)) continue;
    overlayIds.add(id);
    rows.push({ id, name: text(row.name).slice(0, 60) || 'Overlay' });
  }
  const columns = [];
  const ids = new Set();
  for (const item of list) {
    const id = text(item?.id);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const looks = {};
    const lookOn = {};
    const covers = {};
    for (const [layerId, value] of Object.entries(item.looks && typeof item.looks === 'object' ? item.looks : {})) {
      const look = ownLayers.has(layerId) ? readLook(value) : null;
      if (!look) continue;
      looks[layerId] = look;
      if (item.lookOn?.[layerId] === false) lookOn[layerId] = false;
      if (item.covers?.[layerId] === true) covers[layerId] = true;
    }
    const cells = {};
    for (const row of rows) {
      const cell = item.cells?.[row.id];
      const overlay = cell ? normalizeOverlay({ ...cell, id: row.id, name: row.name }, targetExists) : null;
      if (overlay) cells[row.id] = cellOf(overlay);
    }
    columns.push({
      id, name: text(item.name).slice(0, 60) || `Comp ${columns.length + 1}`, ...(item.locked === true ? { locked: true } : {}), ...(text(item.lookId) ? { lookId: text(item.lookId) } : {}),
      looks, ...(Object.keys(lookOn).length ? { lookOn } : {}), ...(Object.keys(covers).length ? { covers } : {}),
      stripLooks: normalizeStripLooks(item.stripLooks, live), ...wholeField(item.whole, id => ownLayers.has(id) && id), ...clearedField(item), cells,
    });
  }
  if (!columns.length) return null;
  const used = new Set(columns.flatMap(column => Object.keys(column.cells)));
  return {
    columns,
    columnId: columns.some(column => column.id === raw.columnId) ? raw.columnId : columns[0].id,
    overlayRows: rows.filter(row => used.has(row.id)),
  };
}

// `strips`, when given, drops ids of strips that no longer exist. Layers are
// kept even when empty: an empty layer is something the owner is still filling.
export function normalizeGroupings(value, strips = null) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  const live = Array.isArray(strips) ? new Set(strips.map(strip => strip.id)) : null;
  const groupingIds = new Set();
  const layerIds = new Set();
  const overlayIds = new Set();
  const groupings = [];
  for (const grouping of Array.isArray(value?.groupings) ? value.groupings : []) {
    const id = text(grouping?.id);
    if (!id || groupingIds.has(id)) continue;
    groupingIds.add(id);
    const ctx = { live, layerIds, taken: new Set(), generateIds: false };
    const layers = cleanMirrors(layersFromGrouping(grouping, ctx));
    // An overlay's targets must still exist: a layer of this arrangement, or a
    // strip of the piece. One whose last target went goes with it.
    const ownLayers = new Set(allLayers(layers).map(layer => layer.id));
    const targetExists = ref => (ref.type === 'layer' ? ownLayers.has(ref.id) : !live || live.has(ref.id));
    const made = {
      id,
      name: text(grouping.name) || (groupings.length ? `Arrangement ${groupings.length + 1}` : 'By GPIO'),
      seeded: grouping.seeded === true,
      layers,
      stripLooks: normalizeStripLooks(grouping.stripLooks, live),
      ...clearedField(grouping),
      ...wholeField(grouping.whole, layerId => ownLayers.has(layerId) && layerId),
      // Pictures over the strip patterns (lib/overlays.js). The key is only
      // there when the arrangement has one, so older projects save unchanged.
      // With columns the tree's overlays are only the open column poured in: the
      // columns hold the truth (read below), and reading both would claim every
      // overlay id twice and drop the row.
      ...(Array.isArray(grouping.columns) && grouping.columns.length ? {} : overlaysField(normalizeOverlays(grouping.overlays, overlayIds, targetExists))),
    };
    // Comp columns (lib/compColumns.js): the stored columns are the truth, and
    // the active one is poured into the tree. Only a grouping that has some
    // carries the keys, so older projects save unchanged.
    const columns = normalizeColumns(grouping, { ownLayers, live, overlayIds, targetExists });
    groupings.push(columns ? materialiseColumn({ ...made, ...columns }, columns.columns.find(column => column.id === columns.columnId)) : made);
  }
  if (!groupings.length) groupings.push({ id: 'g1', name: 'By GPIO', seeded: false, layers: [], stripLooks: {} });
  const activeId = groupings.some(grouping => grouping.id === value?.activeId) ? value.activeId : groupings[0].id;
  const storedBuilt = normalizeBuilt(value?.built);
  const finished = finishLooks(groupings, normalizeSwatches(value?.swatches, storedBuilt));
  // Settling looks may have rewritten them; the tree shows the column again.
  finished.groupings = finished.groupings.map(grouping => (hasColumns(grouping)
    ? materialiseColumn(grouping, grouping.columns.find(column => column.id === grouping.columnId)) : grouping));
  const built = referencedBuilt(finished.swatches, storedBuilt);
  registerBuiltPatterns(built);
  // Painted takes (lib/paintTake.js): the owner's library, all kept (at most 24).
  const takes = normalizeTakes(value?.takes);
  registerTakes(takes);
  // Saved overlay presets (lib/overlayPresets.js), next to the pattern swatches.
  // The key is only there when there is one.
  return {
    version: GROUPINGS_VERSION, activeId, swatches: finished.swatches, groupings: finished.groupings,
    ...builtField(built),
    ...takesField(takes),
    ...overlayPresetsField(normalizeOverlayPresets(value?.overlayPresets)),
  };
}

export const activeGrouping = state => state.groupings.find(grouping => grouping.id === state.activeId) || state.groupings[0];

// Hands back the very same state when the change left the grouping alone, so
// callers can tell "refused" from "done" by identity.
export function withGrouping(state, groupingId, change) {
  // A grouping with comp columns is written on its tree (the active column);
  // the result is copied back into that column here, the one choke point.
  const groupings = state.groupings.map(grouping => {
    if (grouping.id !== groupingId) return grouping;
    const next = change(grouping);
    // The first new pattern ends an explicit Clear all. An untouched grouping
    // has no marker, so it still inherits the project's section patterns.
    if (next.patternsCleared && (next.whole || Object.keys(next.stripLooks || {}).length || allLayers(next.layers).some(layer => layer.look))) {
      const { patternsCleared, ...playing } = next;
      return harvestColumn(playing);
    }
    return next === grouping ? grouping : harvestColumn(next);
  });
  return groupings.some((grouping, index) => grouping !== state.groupings[index]) ? { ...state, groupings } : state;
}

const recordLayerIds = state => new Set(state.groupings.flatMap(grouping => allLayers(grouping.layers).map(layer => layer.id)));
const hasGrouping = (state, groupingId) => state.groupings.some(grouping => grouping.id === groupingId);

// ---- groupings

export function selectGrouping(state, groupingId) {
  return hasGrouping(state, groupingId) ? { ...state, activeId: groupingId } : state;
}

// A new grouping starts as a copy of the one being looked at, so a variation
// is a few drags away rather than a rebuild. Every layer gets a fresh id.
export function addGrouping(state, name = '') {
  const id = uniqueId('g', new Set(state.groupings.map(grouping => grouping.id)));
  const source = activeGrouping(state);
  const taken = recordLayerIds(state);
  const idMap = new Map();
  const copy = layer => {
    const layerId = uniqueId('l', taken);
    taken.add(layerId);
    idMap.set(layer.id, layerId);
    return { ...layer, id: layerId, look: layer.look ? { ...layer.look } : null, ...flowCopy(layer), children: layer.children.map(node => (isStrip(node) ? { ...node } : copy(node))) };
  };
  const copied = source.layers.map(copy);
  for (const layer of allLayers(copied)) {
    layer.mirrorOf = layer.mirrorOf ? (idMap.get(layer.mirrorOf) || null) : null;
    if (!layer.mirrorOf) delete layer.mirrorFlip;
  }
  return {
    ...state,
    activeId: id,
    groupings: [...state.groupings, {
      id,
      name: text(name) || `Arrangement ${state.groupings.length + 1}`,
      seeded: source.seeded,
      layers: copied,
      stripLooks: Object.fromEntries(Object.entries(source.stripLooks || {}).map(([stripId, own]) => [stripId, { ...own }])),
      ...wholeField(source.whole, layerId => idMap.get(layerId)),
      ...clearedField(source),
      ...overlaysField(copyOverlays(state, source.overlays, idMap)),
    }],
  };
}

// A new arrangement with no layers and no strip looks, ready to be seeded. It
// becomes the open one.
export function addBlankGrouping(state, name = '') {
  const id = uniqueId('g', new Set(state.groupings.map(grouping => grouping.id)));
  return {
    ...state,
    activeId: id,
    groupings: [...state.groupings, {
      id, name: text(name) || `Arrangement ${state.groupings.length + 1}`, seeded: false, layers: [], stripLooks: {},
    }],
  };
}

// An Empty comp: no layers, and marked seeded so nothing ever fills it. Every
// strip in it is loose and plays on its own, as wired. It becomes the open one.
export function addEmptyGrouping(state, name = '') {
  const made = addBlankGrouping(state, name || 'Empty');
  return withGrouping(made, made.activeId, item => ({ ...item, seeded: true }));
}

export function renameGrouping(state, groupingId, name) {
  const clean = text(name);
  return clean ? withGrouping(state, groupingId, grouping => ({ ...grouping, name: clean })) : state;
}

export function removeGrouping(state, groupingId) {
  if (state.groupings.length < 2 || !hasGrouping(state, groupingId)) return state;
  const groupings = state.groupings.filter(grouping => grouping.id !== groupingId);
  return { ...state, groupings, activeId: state.activeId === groupingId ? groupings[0].id : state.activeId };
}

// ---- layers

// A layer seeded for one strip carries that strip's name (an artwork layer,
// say). When the strip is renamed, such a layer follows, as long as it still
// holds only that strip and still has the strip's old name; a layer named
// separately keeps its own. Works on the stored record (`layout.groupings`),
// and returns it unchanged when nothing follows.
export function renameStripLayers(record, stripId, previous, name) {
  const clean = text(name);
  if (!record || !Array.isArray(record.groupings) || !clean || !previous || clean === previous) return record;
  const follow = layers => {
    if (!Array.isArray(layers)) return layers;
    let changed = false;
    const next = layers.map(layer => {
      if (!layer || typeof layer !== 'object' || isStrip(layer)) return layer;
      const children = Array.isArray(layer.children) ? layer.children : [];
      const own = children.length === 1 && isStrip(children[0]) && children[0].stripId === stripId && layer.name === previous;
      const nested = own ? children : follow(children);
      if (!own && nested === children) return layer;
      changed = true;
      return { ...layer, ...(own ? { name: clean } : { children: nested }) };
    });
    return changed ? next : layers;
  };
  let changed = false;
  const groupings = record.groupings.map(grouping => {
    const layers = follow(grouping?.layers);
    if (layers === grouping?.layers) return grouping;
    changed = true;
    return { ...grouping, layers };
  });
  return changed ? { ...record, groupings } : record;
}

export function renameLayer(state, groupingId, layerId, name) {
  const clean = text(name);
  if (!clean) return state;
  return withGrouping(state, groupingId, grouping => ({ ...grouping, layers: updateLayer(grouping.layers, layerId, layer => ({ ...layer, name: clean })) }));
}

// Takes the nodes named by `refs` out of the tree and hands back what is left.
// A ref inside another moving layer is left alone (it travels with its parent).
// `nodes` come back in tree order; `takenKeys` names exactly the ones taken.
function extract(layers, refKeys) {
  const nodes = [];
  const takenKeys = new Set();
  const walk = list => {
    const kept = [];
    for (const node of list) {
      const key = nodeRef(node);
      if (refKeys.has(key)) { nodes.push(node); takenKeys.add(key); continue; }
      kept.push(isStrip(node) ? node : { ...node, children: walk(node.children) });
    }
    return kept;
  };
  return { rest: walk(layers), nodes, takenKeys };
}

// The shared core of "move these refs somewhere": returns the new layers, or
// null when nothing would change. `wrap` turns the moved nodes into what is
// inserted (themselves for a move, one new layer for addLayer).
function relocate(grouping, refs, { parentId = null, beforeRef = null }, wrap) {
  const layers = grouping.layers;
  if (parentId != null && !findLayer(grouping, parentId)) return null;
  const seen = new Set();
  const parsed = (Array.isArray(refs) ? refs : []).map(parseRef).filter(ref => {
    if (!ref || seen.has(`${ref.type}:${ref.id}`)) return false;
    seen.add(`${ref.type}:${ref.id}`);
    return true;
  }).filter(ref => {
    if (ref.type === 'strip') return true;
    const layer = findLayer(grouping, ref.id);
    if (!layer) return false;
    // A layer cannot go into itself or into something inside it.
    return parentId == null || !allLayers([layer]).some(inner => inner.id === parentId);
  });
  if (!parsed.length) return null;
  const placed = placedStripIds(layers);
  const { rest, nodes, takenKeys } = extract(layers, new Set(parsed.map(ref => `${ref.type}:${ref.id}`)));
  // Strips that were unsorted are not in the tree yet; they join after the rest.
  const fresh = parsed.filter(ref => ref.type === 'strip' && !placed.has(ref.id)).map(ref => ({ stripId: ref.id }));
  const moving = [...nodes, ...fresh];
  if (!moving.length) return null;

  const before = parentId == null ? layers : findLayer(grouping, parentId).children;
  // A beforeRef that is itself moving means "at that position": the next
  // sibling that is staying put.
  let anchorKey = null;
  const beforeAt = before.findIndex(node => nodeRef(node) === beforeRef);
  if (beforeAt >= 0) {
    const anchor = before.slice(beforeAt).find(node => !takenKeys.has(nodeRef(node)));
    anchorKey = anchor ? nodeRef(anchor) : null;
  }
  const inserted = wrap(parentId == null ? moving.filter(node => !isStrip(node)) : moving, parentId, moving);
  const next = updateChildren(rest, parentId, children => {
    const at = anchorKey == null ? -1 : children.findIndex(node => nodeRef(node) === anchorKey);
    return at < 0 ? [...children, ...inserted] : [...children.slice(0, at), ...inserted, ...children.slice(at)];
  });
  return next;
}

export function addLayer(state, groupingId, { parentId = null, name = '', refs = [], beforeRef = null } = {}) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping || (parentId != null && !findLayer(grouping, parentId))) return { state, layerId: null };
  const layerId = uniqueId('l', recordLayerIds(state));
  const label = text(name) || `Layer ${allLayers(grouping.layers).length + 1}`;
  const make = children => ({ id: layerId, name: label, mirrorOf: null, look: null, children });
  const moved = relocate(grouping, refs, { parentId, beforeRef }, (_layersOnly, _parent, all) => [make(all)]);
  const layers = moved || updateChildren(grouping.layers, parentId, children => {
    const at = children.findIndex(node => nodeRef(node) === beforeRef);
    const empty = make([]);
    return at < 0 ? [...children, empty] : [...children.slice(0, at), empty, ...children.slice(at)];
  });
  return { state: withGrouping(state, groupingId, item => ({ ...item, layers: cleanMirrors(layers, item) })), layerId };
}

// Removing a layer removes everything inside it; its strips become unsorted.
export function removeLayer(state, groupingId, layerId) {
  return withGrouping(state, groupingId, grouping => {
    const gone = findLayer(grouping, layerId);
    if (!gone) return grouping;
    const goneIds = new Set(allLayers([gone]).map(layer => layer.id));
    const prune = list => list.filter(node => isStrip(node) || !goneIds.has(node.id))
      .map(node => {
        if (isStrip(node)) return node;
        const next = { ...node, children: prune(node.children) };
        return goneIds.has(node.mirrorOf) ? releaseMirror(next, grouping) : next;
      });
    return { ...grouping, layers: prune(grouping.layers) };
  });
}

// Turn a layer into a Kaleidoscope, or edit one. `sides` is 2..8 and `mode` is
// 'reflect' or 'repeat'; a value left out (or invalid) keeps what the layer has.
// A Kaleidoscope carries no legacy mirror link. Same state back for a missing layer.
export function setKaleidoscope(state, groupingId, layerId, { sides, mode } = {}) {
  return withGrouping(state, groupingId, grouping => {
    if (!findLayer(grouping, layerId)) return grouping;
    const layers = updateLayer(grouping.layers, layerId, layer => {
      const { mirrorFlip, kaleidoscopeMode, ...rest } = layer;
      const repeat = mode === 'repeat' || (mode !== 'reflect' && kaleidoscopeMode === 'repeat');
      return {
        ...rest,
        effect: 'kaleidoscope',
        sides: validSides(sides) || (isKaleidoscope(layer) ? kaleidoscopeSidesOf(layer) : MIN_KALEIDOSCOPE_SIDES),
        ...(repeat ? { kaleidoscopeMode: 'repeat' } : {}),
        mirrorOf: null,
      };
    });
    return { ...grouping, layers: cleanMirrors(layers, grouping) };
  });
}

// Take the effect off. The layer, its strips and its pattern stay.
export function removeKaleidoscope(state, groupingId, layerId) {
  return withGrouping(state, groupingId, grouping => {
    const layer = findLayer(grouping, layerId);
    if (!layer || !isKaleidoscope(layer)) return grouping;
    return { ...grouping, layers: updateLayer(grouping.layers, layerId, item => { const { effect, sides, kaleidoscopeMode, ...rest } = item; return rest; }) };
  });
}

// A new Kaleidoscope around `refs`: layers become its groups as they are, strips
// go in as its own direct strips. It sits where the first ref was. With no refs
// it is an empty one at the root.
export function addKaleidoscope(state, groupingId, refs = [], { name = '' } = {}) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping) return { state, layerId: null };
  const parsed = (Array.isArray(refs) ? refs : []).map(parseRef).filter(Boolean);
  const moving = new Set(parsed.filter(ref => ref.type === 'layer').map(ref => ref.id));
  const first = parsed[0];
  let parentId = null;
  let beforeRef = null;
  if (first) {
    const ownerPath = first.type === 'layer'
      ? pathTo(grouping.layers, first.id)?.slice(0, -1)
      : stripPath(grouping.layers, first.id);
    beforeRef = first.type === 'layer' ? layerRef(first.id) : stripRef(first.id);
    for (const ancestor of ownerPath || []) {
      if (moving.has(ancestor.id)) { beforeRef = layerRef(ancestor.id); break; }
      parentId = ancestor.id;
    }
  }
  const made = addLayer(state, groupingId, { parentId, name: text(name) || 'Kaleidoscope', refs, beforeRef });
  if (!made.layerId) return made;
  return { state: setKaleidoscope(made.state, groupingId, made.layerId, { sides: MIN_KALEIDOSCOPE_SIDES }), layerId: made.layerId };
}

// The layers from the root down to the layer holding strip `stripId`, or null.
function stripPath(layers, stripId, trail = []) {
  for (const layer of layers) {
    const next = [...trail, layer];
    if (layer.children.some(node => isStrip(node) && node.stripId === stripId)) return next;
    const found = stripPath(layer.children.filter(node => !isStrip(node)), stripId, next);
    if (found) return found;
  }
  return null;
}

// The mirror's strips in the order they line up with the source. Only a layer
// that holds nothing but these strips is reordered; the old order is held.
function orderedForMirror(layer, order) {
  if (!Array.isArray(order) || order.length !== layer.children.length) return layer;
  const byId = new Map(layer.children.filter(isStrip).map(node => [node.stripId, node]));
  if (byId.size !== order.length || !order.every(stripId => byId.has(stripId))) return layer;
  const now = layer.children.map(node => node.stripId);
  if (order.every((stripId, index) => stripId === now[index])) return layer;
  return { ...layer, children: order.map(stripId => byId.get(stripId)), held: { ...layer.held, order: layer.held?.order || now } };
}

// Setting a mirror puts the layer's own look aside (it comes back when the link
// goes), and giving it a look ends the mirror. A group around it that covers it
// lets go, unless the source is inside that group too. `options.order` lists its strips
// in the order that lines up with the source.
// `options.flip` says the mirror plays from its other end (a reflection rather
// than a copy); with a source set it sets or clears `mirrorFlip`. Clearing the
// mirror clears the flag too.
export function setLayerMirror(state, groupingId, layerId, sourceId, options = {}) {
  return withGrouping(state, groupingId, grouping => {
    if (!findLayer(grouping, layerId)) return grouping;
    if (sourceId == null) {
      return { ...grouping, layers: updateLayer(grouping.layers, layerId, layer => releaseMirror({ ...layer }, grouping)) };
    }
    if (!canMirror(grouping, layerId, sourceId)) return grouping;
    const flip = options?.flip === true;
    const free = (pathTo(grouping.layers, layerId) || []).slice(0, -1)
      .filter(layer => layer.covers && !allLayers([layer]).some(item => item.id === sourceId))
      .reduce((layers, layer) => updateLayer(layers, layer.id, ({ covers, ...rest }) => rest), grouping.layers);
    return { ...grouping, layers: updateLayer(free, layerId, layer => ({ ...orderedForMirror(holdForMirror(grouping, layer), options?.order), mirrorOf: sourceId, ...(flip ? { mirrorFlip: true } : {}) })) };
  });
}

// The mirror's direction alone. Same state back when nothing changes or the
// layer is not a mirror.
export function setLayerMirrorFlip(state, groupingId, layerId, flip) {
  return withGrouping(state, groupingId, grouping => {
    const layer = findLayer(grouping, layerId);
    if (!layer || !layer.mirrorOf || (layer.mirrorFlip === true) === (flip === true)) return grouping;
    return { ...grouping, layers: updateLayer(grouping.layers, layerId, item => { const { mirrorFlip, ...rest } = item; return flip === true ? { ...rest, mirrorFlip: true } : rest; }) };
  });
}

// Splits one layer's strips into two new sublayers and links the second to
// mirror the first, as one state change. `first` and `second` are strip ids in
// the order they should play; strips not listed stay where they are. The two
// layers take the place of the first strip moved. Same state back (null ids)
// when the layer is missing, is a mirror or sits inside one, or a side has no
// strip in the layer.
export function mirrorLayerHalves(state, groupingId, layerId, { first = [], second = [], names = [], flip = false } = {}) {
  const none = { state, firstId: null, secondId: null };
  const grouping = state.groupings.find(item => item.id === groupingId);
  const layer = grouping && findLayer(grouping, layerId);
  if (!layer) return none;
  if ((pathTo(grouping.layers, layerId) || []).some(item => item.mirrorOf)) return none;
  const inside = new Set(stripIdsIn(layer));
  const seen = new Set();
  const take = ids => (Array.isArray(ids) ? ids : []).filter(id => {
    if (typeof id !== 'string' || !inside.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const firstIds = take(first);
  const secondIds = take(second);
  if (!firstIds.length || !secondIds.length) return none;
  const taken = recordLayerIds(state);
  const firstId = uniqueId('l', taken);
  const secondId = uniqueId('l', new Set([...taken, firstId]));
  const label = (index, fallback) => text(names?.[index]) || fallback;
  const half = (id, name, ids, extra) => ({ id, name, mirrorOf: null, look: null, ...extra, children: ids.map(stripId => ({ stripId })) });
  const pair = [
    half(firstId, label(0, 'Left'), firstIds, {}),
    half(secondId, label(1, 'Right'), secondIds, { mirrorOf: firstId, ...(flip === true ? { mirrorFlip: true } : {}) }),
  ];
  let placed = false;
  const walk = list => {
    const out = [];
    for (const node of list) {
      if (isStrip(node)) {
        if (!seen.has(node.stripId)) { out.push(node); continue; }
        if (!placed) { placed = true; out.push(...pair); }
        continue;
      }
      out.push({ ...node, children: walk(node.children) });
    }
    return out;
  };
  const layers = updateLayer(grouping.layers, layerId, item => ({ ...item, children: walk(item.children) }));
  return { state: withGrouping(state, groupingId, item => ({ ...item, layers: cleanMirrors(layers, item) })), firstId, secondId };
}

// ---- swatches: a pattern's settings live here, once, for everyone who uses it

// One swatch as the UI reads it, or null for a custom id that does not exist.
// A built-in swatch IS a pattern id: its settings are the override when the
// owner changed it, the defaults otherwise.
export function swatchOf(state, swatchId) {
  const id = text(swatchId);
  if (!id) return null;
  const entry = state?.swatches?.[id];
  if (entry && entry.patternId !== id) {
    const settings = settingsOf(entry);
    return { id, patternId: entry.patternId, name: text(entry.name) || entry.patternId, ...settings, ...madeIn(entry), custom: true, changed: !sameSettings(settings, DEFAULT_SETTINGS) };
  }
  if (!entry && (looksLikeCustomId(id) || isBuiltPatternId(id))) return null;
  return { id, patternId: id, name: '', ...settingsOf(entry), custom: false, changed: Boolean(entry) };
}

const customKeys = state => Object.keys(state?.swatches || {}).filter(key => state.swatches[key].patternId !== key)
  .sort((a, b) => (Number(a.slice(1)) - Number(b.slice(1))) || a.localeCompare(b));

export const customSwatches = state => customKeys(state).map(key => swatchOf(state, key));

// Change a swatch's settings (and a custom swatch's name). Every layer and strip
// pointing at it follows, in every grouping, because they hold only its id.
// An override that comes back to the defaults is removed. Nothing to change, or
// an unknown custom id, hands back the same state.
export function updateSwatch(state, swatchId, patch = {}) {
  const current = swatchOf(state, swatchId);
  if (!current) return state;
  const next = { ...settingsOf(current) };
  for (const key of SETTING_KEYS) if (Number.isFinite(patch?.[key])) next[key] = patch[key];
  if (isFeelId(patch?.feel)) {
    if (patch.feel === DEFAULT_FEEL) delete next.feel;
    else next.feel = patch.feel;
  }
  if (patch && Object.hasOwn(patch, 'palette')) {
    const palette = canRecolour(current.patternId) ? normalizeLookPalette(patch.palette) : null;
    if (palette) next.palette = palette;
    else delete next.palette;
  }
  if (patch && Object.hasOwn(patch, 'react')) {
    const react = normalizeReact(patch.react);
    if (react) next.react = react;
    else delete next.react;
  }
  const swatches = { ...(state.swatches || {}) };
  if (current.custom) {
    const name = text(patch?.name) || current.name;
    const made = madeIn(patch?.made ? patch : current);
    if (name === current.name && made.made === current.made && sameSettings(next, current)) return state;
    swatches[current.id] = { patternId: current.patternId, name, ...next, ...made };
  } else {
    if (sameSettings(next, current)) return state;
    if (sameSettings(next, DEFAULT_SETTINGS)) delete swatches[current.id];
    else swatches[current.id] = { patternId: current.id, ...next };
  }
  return { ...state, swatches };
}

// A new custom swatch starting from the source's current settings, so changing
// it never touches the original's users. Default name: "<base> copy", then
// "<base> copy 2", "copy 3" while taken.
export function duplicateSwatch(state, swatchId, name = '') {
  const source = swatchOf(state, swatchId);
  if (!source) return { state, swatchId: null };
  const swatches = { ...(state.swatches || {}) };
  const id = freshSwatchId(swatches);
  let label = text(name);
  if (!label) {
    const taken = new Set(customSwatches(state).map(entry => entry.name));
    const base = source.custom ? source.name : (getCardPatternById(source.patternId)?.label || source.patternId);
    label = `${base} copy`;
    for (let n = 2; taken.has(label); n += 1) label = `${base} copy ${n}`;
  }
  swatches[id] = { patternId: source.patternId, name: label, ...settingsOf(source), ...madeIn(source) };
  return { state: { ...state, swatches }, swatchId: id };
}

// How many layers and strips use a swatch, counted across every grouping.
export function swatchUsage(state, swatchId) {
  let layers = 0;
  let strips = 0;
  for (const grouping of state?.groupings || []) {
    layers += allLayers(grouping.layers).filter(layer => layer.look?.swatchId === swatchId).length;
    strips += Object.values(grouping.stripLooks || {}).filter(look => look?.swatchId === swatchId).length;
    if (grouping.whole?.look.swatchId === swatchId) layers += 1;
  }
  return { layers, strips };
}

/** True when a layer or strip plays a card bank pattern in other colours (lib/lookPalette.js). */
export function groupingsUseBankColours(state) {
  const used = look => {
    const swatch = look?.swatchId ? swatchOf(state, look.swatchId) : null;
    return Boolean(swatch?.palette) && isCardBankPatternId(swatch.patternId);
  };
  return (state?.groupings || []).some(grouping => allLayers(grouping.layers || []).some(layer => used(layer.look))
    || Object.values(grouping.stripLooks || {}).some(used) || used(grouping.whole?.look));
}

// Remove a custom swatch: whoever used it falls back to its pattern's built-in
// swatch. For a built-in, removing its override resets it to the defaults.
export function removeSwatch(state, swatchId) {
  const current = swatchOf(state, swatchId);
  if (!current) return state;
  const { [current.id]: _gone, ...swatches } = state.swatches || {};
  if (!current.custom) return state.swatches?.[current.id] ? { ...state, swatches } : state;
  // A built pattern has no built-in swatch to fall back on, so its users go back to no pattern of their own.
  const repoint = look => (look?.swatchId === current.id ? (isBuiltPatternId(current.patternId) ? null : { swatchId: current.patternId }) : look);
  return { ...state, swatches, groupings: state.groupings.map(grouping => mapGroupingLooks(grouping, repoint)) };
}

// A look as a layer or strip stores it. Accepts null, a swatch id, `{ swatchId }`
// or the old `{ patternId, speed?, brightness?, hueShift? }`; with the old shape
// any setting that differs is applied to that swatch, so the old sliders become
// global edits. Returns { state, look } (look null to clear), or null when the
// input names no swatch.
function coerceLook(state, look) {
  if (look == null) return { state, look: null };
  let id = '';
  let patch = null;
  if (typeof look === 'string') id = text(look);
  else if (typeof look === 'object') {
    if (text(look.swatchId)) id = text(look.swatchId);
    else if (text(look.patternId)) {
      id = text(look.patternId);
      patch = Object.fromEntries(SETTING_KEYS.filter(key => Number.isFinite(look[key])).map(key => [key, look[key]]));
    }
  }
  if (!swatchOf(state, id)) return null;
  return { state: patch ? updateSwatch(state, id, patch) : state, look: { swatchId: id } };
}

// The swatch a stored look points at, with its current settings: the full look
// the preview and the card compile read. Null when it names nothing.
export function resolveLook(state, look) {
  const id = typeof look === 'string' ? text(look) : text(look?.swatchId);
  const swatch = id ? swatchOf(state, id) : null;
  if (!swatch) return null;
  // Other colours: a built pattern becomes the same recipe in those colours; a
  // bank pattern keeps its id and carries the stops to the preview and the card.
  const stops = canRecolour(swatch.patternId) ? swatch.palette?.stops : null;
  const built = stops && isBuiltPatternId(swatch.patternId);
  return {
    swatchId: swatch.id,
    patternId: built ? recolouredBuiltId(swatch.patternId, stops, state.built?.[swatch.patternId.slice(6)]) : swatch.patternId,
    ...(stops && !built ? { palette: stops } : {}),
    speed: swatch.speed, brightness: swatch.brightness, hueShift: swatch.hueShift,
    ...(feelIdOf(swatch) === DEFAULT_FEEL ? {} : feelFields(swatch.feel)),
    ...(swatch.react ? { react: reactBytes(swatch.react) } : {}),
  };
}

// A copy of a grouping in which every layer look and strip look is resolved.
export function resolveGrouping(state, grouping) {
  if (!grouping) return grouping;
  return mapGroupingLooks(grouping, look => resolveLook(state, look));
}

export const resolvedActiveGrouping = state => resolveGrouping(state, activeGrouping(state));

// `layerId` WHOLE_PIECE is the pattern over everything.
export function setLayerLook(state, groupingId, layerId, look) {
  const coerced = coerceLook(state, look);
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!coerced || !grouping || (layerId !== WHOLE_PIECE && !findLayer(grouping, layerId))) return state;
  const clean = coerced.look;
  if (layerId === WHOLE_PIECE) {
    return withGrouping(coerced.state, groupingId, ({ whole, ...rest }) => (clean ? { ...rest, whole: { ...whole, look: clean } } : rest));
  }
  return withGrouping(coerced.state, groupingId, item => ({
    ...item,
    layers: updateLayer(item.layers, layerId, layer => {
      if (!clean) { const { covers, ...bare } = layer; return { ...bare, look: clean }; }
      const free = layer.mirrorOf ? releaseMirror({ ...layer }, item) : layer;
      return { ...free, look: clean };
    }),
  }));
}

// A strip's own pattern, set or cleared (look null). It works for a strip in a
// layer and for one in no layer. An invalid look hands back the same state.
export function setStripLook(state, groupingId, stripId, look) {
  if (typeof stripId !== 'string' || !stripId) return state;
  const coerced = coerceLook(state, look);
  if (!coerced || !hasGrouping(state, groupingId)) return state;
  const clean = coerced.look;
  return withGrouping(coerced.state, groupingId, grouping => {
    const current = grouping.stripLooks || {};
    if (!clean) {
      if (!current[stripId]) return grouping.stripLooks ? grouping : { ...grouping, stripLooks: {} };
      const { [stripId]: _gone, ...rest } = current;
      return { ...grouping, stripLooks: rest };
    }
    return { ...grouping, stripLooks: { ...current, [stripId]: clean } };
  });
}

export const stripLookOf = (grouping, stripId) => grouping?.stripLooks?.[stripId] || null;

// A look the preview and compile can read: it needs `patternId` and the three
// settings. A resolved look has them all; one that only names its swatch is read
// as that pattern with default settings (the swatch id of a built-in IS the
// pattern id). Callers should pass `resolveGrouping` output; this only keeps an
// unresolved one from breaking a player.
export function lookWithPattern(look) {
  if (!look) return null;
  if (look.patternId) return look;
  if (!look.swatchId) return null;
  return { ...look, patternId: look.swatchId, ...settingsOf(look) };
}

// The layer's own pattern is in charge: it has one, and it is switched on.
export const playsOwnLook = layer => Boolean(layer?.look) && layer.lookOn !== false;

// Switch a layer's own pattern off (its parent plays it again) or back on.
// The pattern and its settings are kept either way.
export function setLayerLookOn(state, groupingId, layerId, on) {
  return withGrouping(state, groupingId, grouping => ({
    ...grouping,
    layers: updateLayer(grouping.layers, layerId, layer => {
      if (!layer.look || (layer.lookOn !== false) === Boolean(on)) return layer;
      const { lookOn, ...rest } = layer;
      return on ? rest : { ...rest, lookOn: false };
    }),
  }));
}

// ---- a pattern on a group plays over the patterns inside it
//
// `covers: true` on a layer with a pattern: everything inside plays that
// pattern, and the patterns inside are kept but wait. A layer without the flag
// follows the older rule (the smallest thing wins: a strip or sublayer with a
// pattern of its own plays it), so projects saved before the flag play as they
// did. Studio sets it through the "play" functions below, where the newest
// choice wins. `playedGrouping` is the one place that turns the flag into what
// plays; groupingLines starts from it, so the preview and the card agree.

//
// `grouping.whole` is the same rule over everything: { look, on: false when
// hidden, above }. A row the owner chooses while it plays goes in `above`: it
// plays on top, just there, and the rest stays under the whole-piece pattern.

export const wholePlays = grouping => Boolean(grouping?.whole?.look) && grouping.whole.on !== false;
const coversInside = layer => layer?.covers === true && !layer.mirrorOf && playsOwnLook(layer);

// Is there a pattern inside this layer that would play instead of the layer's?
export function hasPatternInside(grouping, layer) {
  const inside = new Set(allLayers([layer]).map(item => item.id));
  const walk = (node, folded) => node.children.some(child => {
    if (isStrip(child)) return !folded && Boolean(grouping?.stripLooks?.[child.stripId]);
    if (child.mirrorOf) return !inside.has(child.mirrorOf);
    return playsOwnLook(child) || walk(child, folded || isKaleidoscope(child));
  });
  return Boolean(layer) && walk(layer, isKaleidoscope(layer));
}

// The grouping as it plays: inside a covering layer nothing keeps a pattern of
// its own. A mirror inside stays when its source is inside too; any other one
// joins the group. The same object comes back when nothing covers.
// A pattern over the whole piece plays as one layer around all of it, along the
// wire: `stripIds` lists every strip in wiring order, so the loose ones take part.
export function playedGrouping(grouping, stripIds = null) {
  if (wholePlays(grouping)) {
    const { whole, ...parts } = grouping;
    // What plays on top plays as it would without the whole-piece pattern.
    const rest = whole.above?.length ? playedGrouping(parts) : parts;
    const placed = placedStripIds(rest.layers || []);
    const loose = [...new Set([...(stripIds || []), ...Object.keys(rest.stripLooks || {})])].filter(stripId => !placed.has(stripId));
    const around = {
      id: WHOLE_PIECE, name: WHOLE_PIECE_NAME, mirrorOf: null, look: whole.look, covers: true, ...(stripIds ? { order: stripIds } : {}),
      children: [...(rest.layers || []), ...loose.map(stripId => ({ stripId }))],
    };
    return coveredGrouping({ ...rest, layers: [around] }, new Set(whole.above || []));
  }
  return coveredGrouping(grouping);
}

function coveredGrouping(grouping, above = new Set()) {
  if (!allLayers(grouping?.layers || []).some(coversInside)) return grouping;
  const stripLooks = { ...(grouping.stripLooks || {}) };
  // Done once: the result carries no flag, so reading it again changes nothing.
  const cover = ({ covers: _done, ...layer }, inside) => ({
    ...layer,
    children: layer.children.map(node => {
      if (above.has(nodeRef(node))) return node;
      if (isStrip(node)) { delete stripLooks[node.stripId]; return node; }
      if (node.mirrorOf && inside.has(node.mirrorOf)) return node;
      const { lookOn, covers, mirrorFlip, ...rest } = node;
      return cover({ ...rest, look: null, mirrorOf: null }, inside);
    }),
  });
  const walk = layer => {
    if (layer.mirrorOf) return layer;
    if (coversInside(layer)) return cover(layer, new Set(allLayers([layer]).map(item => item.id)));
    return { ...layer, children: layer.children.map(node => (isStrip(node) ? node : walk(node))) };
  };
  return { ...grouping, layers: grouping.layers.map(walk), stripLooks };
}

// The grouping as if nothing covered: every layer that could play a pattern does.
export function uncoveredGrouping(grouping) {
  if (!grouping) return grouping;
  const bare = ({ covers, ...layer }) => ({ ...layer, children: layer.children.map(node => (isStrip(node) ? node : bare(node))) });
  const { whole, ...rest } = grouping;
  return { ...rest, layers: (grouping.layers || []).map(bare) };
}

/**
 * What the pattern of a row does now:
 *   'none'     the row has no pattern of its own
 *   'playing'  it plays, on at least one strip
 *   'waiting'  it is kept, and a group around it plays over it
 *   'hidden'   it is kept, and shows nowhere
 */
export function patternStateOf(grouping, ref) {
  if (ref === layerRef(WHOLE_PIECE)) return !grouping?.whole ? 'none' : wholePlays(grouping) ? 'playing' : 'hidden';
  const row = parseRef(ref);
  if (!row) return 'none';
  const played = playedGrouping(grouping);
  if (row.type === 'strip') {
    if (!grouping?.stripLooks?.[row.id]) return 'none';
    const around = stripPath(grouping.layers || [], row.id) || [];
    if (around.some(layer => layer.mirrorOf || isKaleidoscope(layer))) return 'waiting';
    return played.stripLooks?.[row.id] ? 'playing' : 'waiting';
  }
  const path = pathTo(grouping?.layers || [], row.id);
  const layer = path?.[path.length - 1];
  if (!layer?.look || layer.mirrorOf) return 'none';
  if (path.some(item => item.mirrorOf)) return 'waiting';
  if (layer.lookOn === false) return 'hidden';
  if (!findLayer(played, row.id)?.look) return 'waiting';
  if (!stripIdsIn(layer).length) return 'playing';
  const reaches = node => node.children.some(child => {
    if (isStrip(child)) return isKaleidoscope(node) || !played.stripLooks?.[child.stripId];
    if (child.mirrorOf || playsOwnLook(child)) return false;
    // A group inside a Kaleidoscope plays as one, whatever its strips have.
    return isKaleidoscope(node) || path.slice(0, -1).some(isKaleidoscope) ? stripIdsIn(child).length > 0 : reaches(child);
  });
  return path.slice(0, -1).some(isKaleidoscope) || reaches(findLayer(played, row.id)) ? 'playing' : 'hidden';
}

const withWhole = (grouping, change) => (grouping.whole ? { ...grouping, ...wholeField({ ...grouping.whole, ...change }) } : grouping);
const setWholeOn = (grouping, on) => (wholePlays(grouping) === on ? grouping : withWhole(grouping, { on }));

const pathOfRow = (grouping, ref) => {
  const row = parseRef(ref);
  return (row?.type === 'strip' ? stripPath(grouping?.layers || [], row.id) : pathTo(grouping?.layers || [], row?.id)) || [];
};

// The row on top of the whole-piece pattern that `ref` belongs to, or null:
// itself, or a group around it.
function rowAbove(grouping, ref) {
  if (!wholePlays(grouping)) return null;
  const above = grouping.whole.above || [];
  return [ref, ...pathOfRow(grouping, ref).map(layer => layerRef(layer.id))].find(item => above.includes(item)) || null;
}

// Put a row on top of the whole-piece pattern, just there. Rows inside it come along.
function raiseOverWhole(grouping, ref) {
  if (!wholePlays(grouping) || rowAbove(grouping, ref)) return grouping;
  const inside = new Set((grouping.whole.above || []).filter(item => pathOfRow(grouping, item).some(layer => layerRef(layer.id) === ref)));
  return withWhole(grouping, { above: [...(grouping.whole.above || []).filter(item => !inside.has(item)), ref] });
}

// Send a row back under the whole-piece pattern.
const lowerUnderWhole = (grouping, ref) => (grouping.whole?.above?.includes(ref)
  ? withWhole(grouping, { above: grouping.whole.above.filter(item => item !== ref) }) : grouping);

const isAboveWhole = (grouping, ref) => wholePlays(grouping) && Boolean(grouping.whole.above?.includes(ref));

// The groups around a row stop playing over it, and it goes on top of the whole-piece pattern.
function uncoverAround(grouping, ref) {
  const row = parseRef(ref);
  const path = (row.type === 'strip' ? stripPath(grouping.layers, row.id) : pathTo(grouping.layers, row.id)?.slice(0, -1)) || [];
  return path.filter(layer => layer.covers).reduce((next, layer) => ({
    ...next,
    layers: updateLayer(next.layers, layer.id, ({ covers, ...rest }) => rest),
  }), raiseOverWhole(grouping, ref));
}

/** What plays over what now, so a trial can put it back: the covering layers and the whole-piece switch. */
export const coversOf = grouping => ({
  layers: allLayers(grouping?.layers || []).filter(layer => layer.covers).map(layer => layer.id),
  whole: grouping?.whole ? { on: wholePlays(grouping), above: grouping.whole.above || [] } : null,
});

/** Put back what `coversOf` read. */
export function restoreCovers(state, groupingId, covers) {
  const wanted = new Set(covers?.layers || []);
  const walk = list => list.map(node => {
    if (isStrip(node)) return node;
    const { covers: _now, ...rest } = node;
    return { ...rest, ...(node.look && wanted.has(node.id) ? { covers: true } : {}), children: walk(node.children) };
  });
  return withGrouping(state, groupingId, grouping => withWhole({ ...grouping, layers: walk(grouping.layers) }, covers?.whole || {}));
}

// Bring a layer's kept pattern to the front: on, over what is inside it, and
// no longer under a group around it.
function bringLayerForward(grouping, layerId) {
  const layer = findLayer(grouping, layerId);
  if (!layer?.look) return grouping;
  const covers = hasPatternInside(grouping, layer);
  const next = uncoverAround(grouping, layerRef(layerId));
  if (next === grouping && layer.lookOn !== false && Boolean(layer.covers) === (covers || Boolean(layer.covers))) return grouping;
  return {
    ...next,
    layers: updateLayer(next.layers, layerId, ({ lookOn, covers: before, ...rest }) => ({ ...rest, ...(covers || before ? { covers: true } : {}) })),
  };
}

// The owner puts a pattern on a layer: it plays on everything inside at once.
// `null` takes the layer's pattern away and what is inside plays again.
export function playLayerLook(state, groupingId, layerId, look) {
  const next = setLayerLook(state, groupingId, layerId, look);
  if (layerId === WHOLE_PIECE) return withGrouping(next, groupingId, grouping => withWhole(grouping, { on: true, above: [] }));
  if (!look) return withGrouping(next, groupingId, grouping => lowerUnderWhole(grouping, layerRef(layerId)));
  const layer = findLayer(next.groupings.find(item => item.id === groupingId), layerId);
  return layer?.look ? withGrouping(next, groupingId, grouping => bringLayerForward(grouping, layerId)) : next;
}

// One pattern over the whole piece, or null to take it away. It plays over
// everything, and what every layer and strip had is kept underneath.
export const playWholeLook = (state, groupingId, look) => playLayerLook(state, groupingId, WHOLE_PIECE, look);
export const setWholeShown = (state, groupingId, shown) => setPatternShown(state, groupingId, layerRef(WHOLE_PIECE), shown);

// The owner puts a pattern on one strip: it shows, whatever covered the strip.
export function playStripLook(state, groupingId, stripId, look) {
  const next = setStripLook(state, groupingId, stripId, look);
  if (!look) return withGrouping(next, groupingId, item => lowerUnderWhole(item, stripRef(stripId)));
  const grouping = next.groupings.find(item => item.id === groupingId);
  return grouping?.stripLooks?.[stripId] ? withGrouping(next, groupingId, item => uncoverAround(item, stripRef(stripId))) : next;
}

/**
 * Show or hide the pattern a row keeps. A hidden layer pattern shows nowhere:
 * the patterns inside play, and the rest plays what is around the layer. A row on top of the whole-piece pattern goes back under it. Otherwise a
 * strip's pattern can only be brought forward. Nothing is removed.
 */
export function setPatternShown(state, groupingId, ref, shown) {
  const row = parseRef(ref);
  if (!row) return state;
  if (ref === layerRef(WHOLE_PIECE)) return withGrouping(state, groupingId, grouping => setWholeOn(grouping, Boolean(shown)));
  if (!shown && isAboveWhole(state.groupings.find(item => item.id === groupingId), ref)) {
    return withGrouping(state, groupingId, grouping => lowerUnderWhole(grouping, ref));
  }
  if (row.type === 'strip') {
    return shown ? withGrouping(state, groupingId, grouping => (grouping.stripLooks?.[row.id] ? uncoverAround(grouping, ref) : grouping)) : state;
  }
  if (shown) return withGrouping(state, groupingId, grouping => bringLayerForward(grouping, row.id));
  return setLayerLookOn(withGrouping(state, groupingId, grouping => ({
    ...grouping, layers: updateLayer(grouping.layers, row.id, ({ covers, ...rest }) => rest),
  })), groupingId, row.id, false);
}

/**
 * Take patterns off: of these rows and everything inside them, or without
 * `refs` of the whole arrangement, the whole-piece pattern included. Strips,
 * layers, links and overlays stay. Also drops what a mirror put aside there.
 */
export function clearPatterns(state, groupingId, refs = null) {
  return withGrouping(state, groupingId, grouping => {
    const all = !refs || refs.includes(layerRef(WHOLE_PIECE));
    const rows = (refs || []).map(parseRef).filter(Boolean);
    const layerIds = new Set(rows.filter(row => row.type === 'layer').map(row => row.id));
    const stripIds = new Set(rows.filter(row => row.type === 'strip').map(row => row.id));
    const cleared = new Set();
    const walk = (list, inside) => list.map(node => {
      const off = inside || (isStrip(node) ? stripIds.has(node.stripId) : layerIds.has(node.id));
      if (off) cleared.add(nodeRef(node));
      if (isStrip(node)) return node;
      const children = walk(node.children, off);
      if (!off) return { ...node, children };
      const { lookOn, covers, held, ...rest } = node;
      const { look: _look, lookOn: _on, covers: _covers, ...aside } = held || {};
      return { ...rest, look: null, ...(Object.keys(aside).length ? { held: aside } : {}), children };
    });
    const layers = walk(grouping.layers || [], all);
    for (const id of stripIds) cleared.add(stripRef(id));
    const stripLooks = Object.fromEntries(Object.entries(grouping.stripLooks || {}).filter(([id]) => !all && !cleared.has(stripRef(id))));
    const { whole, ...rest } = grouping;
    const kept = all || !whole ? {} : wholeField({ ...whole, above: (whole.above || []).filter(ref => !cleared.has(ref)) });
    return { ...rest, layers, stripLooks, ...kept, ...(all ? { patternsCleared: true } : {}) };
  });
}

/** What one click on a row's pattern square does: 'show', 'hide' or null (nothing). */
export function patternClickOf(grouping, ref) {
  const now = patternStateOf(grouping, ref);
  if (now === 'waiting') {
    const row = parseRef(ref);
    const path = (row.type === 'strip' ? stripPath(grouping.layers, row.id) : pathTo(grouping.layers, row.id)) || [];
    // Inside a mirror or a Kaleidoscope a strip's pattern has nowhere to show.
    return path.some(layer => layer.mirrorOf || (row.type === 'strip' && isKaleidoscope(layer))) ? null : 'show';
  }
  if (now === 'hidden') return 'show';
  if (ref === layerRef(WHOLE_PIECE)) return now === 'playing' ? 'hide' : null;
  const row = parseRef(ref);
  if (now === 'playing' && isAboveWhole(grouping, ref)) return 'hide';
  if (now !== 'playing' || row.type !== 'layer') return null;
  const layer = findLayer(grouping, row.id);
  return !layer.covers && hasPatternInside(grouping, layer) ? 'show' : 'hide';
}

// The pattern a row shows now, as a swatch to give to a group around it.
function shownLook(grouping, ref) {
  const { whole, ...parts } = grouping;
  const played = playedGrouping(parts);
  const row = parseRef(ref);
  if (row.type === 'strip' && played.stripLooks?.[row.id]) return played.stripLooks[row.id];
  const path = (row.type === 'strip' ? stripPath(played.layers, row.id) : pathTo(played.layers, row.id)) || [];
  const mirror = path.find(layer => layer.mirrorOf);
  if (mirror) return shownLook(grouping, layerRef(mirror.mirrorOf));
  const owner = [...path].reverse().find(playsOwnLook);
  if (owner) return owner.look;
  const inside = layer => {
    for (const node of layer.children) {
      const look = isStrip(node) ? played.stripLooks?.[node.stripId] : playsOwnLook(node) ? node.look : inside(node);
      if (look) return look;
    }
    return null;
  };
  return row.type === 'layer' && path.length ? inside(path[path.length - 1]) : null;
}

// The rows of a group in listed order, without a row that sits inside another
// one, and the place of the first: { rows, parentId, beforeRef }.
function groupPlace(grouping, refs) {
  const asked = new Set(refs);
  const rows = [];
  let place = null;
  const walk = (children, parentId) => children.forEach((node, index) => {
    const ref = nodeRef(node);
    if (!asked.has(ref)) { if (!isStrip(node)) walk(node.children, node.id); return; }
    rows.push(ref);
    if (place) return;
    const next = children.slice(index + 1).find(other => !asked.has(nodeRef(other)));
    place = { parentId, beforeRef: next ? nodeRef(next) : null };
  });
  walk(grouping.layers || [], null);
  const placed = placedStripIds(grouping.layers || []);
  for (const ref of asked) if (parseRef(ref)?.type === 'strip' && !placed.has(parseRef(ref).id)) rows.push(ref);
  return { rows, ...(place || { parentId: null, beforeRef: null }) };
}

/** What a new group is called: "GPIO 15 + GPIO 18", or "GPIO 15 + 2 more". */
export function groupNameOf(grouping, refs, stripName = id => id) {
  const names = groupPlace(grouping, refs).rows.map(ref => {
    const row = parseRef(ref);
    return row.type === 'strip' ? stripName(row.id) : findLayer(grouping, row.id)?.name;
  }).filter(Boolean);
  return names.length > 2 ? `${names[0]} + ${names.length - 1} more` : names.join(' + ');
}

/**
 * Make rows one layer: a new layer around them, in the place of the first, that
 * plays as one line with one pattern, the first one they show. What each row had
 * is kept inside, and `ungroupLayer` brings it back. The layer carries
 * `group: true`, which a list shows as one closed row. Returns { state, layerId }.
 */
export function groupRows(state, groupingId, { refs: asked = [], name = '', stripName } = {}) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping) return { state, layerId: null };
  const { rows: refs, parentId, beforeRef } = groupPlace(grouping, asked);
  if (!refs.length) return { state, layerId: null };
  const look = refs.map(ref => shownLook(grouping, ref)).find(Boolean) || null;
  const raised = refs.some(ref => rowAbove(grouping, ref));
  const made = addLayer(state, groupingId, { parentId, name: name || groupNameOf(grouping, refs, stripName), refs, beforeRef });
  if (!made.layerId) return made;
  const next = withGrouping(made.state, groupingId, found => {
    const item = raised ? raiseOverWhole(found, layerRef(made.layerId)) : found;
    const layer = findLayer(item, made.layerId);
    const own = look && hasPatternInside(item, layer);
    return { ...item, layers: updateLayer(item.layers, made.layerId, current => ({ ...current, group: true, ...(own ? { look: { ...look }, covers: true } : {}) })) };
  });
  return { state: next, layerId: made.layerId };
}

/** Take a layer apart: what is inside moves up to its place, with its patterns. */
export function ungroupLayer(state, groupingId, layerId) {
  const layer = findLayer(state.groupings.find(item => item.id === groupingId), layerId);
  if (!layer || layer.mirrorOf) return state;
  const rows = layer.children.map(nodeRef);
  const free = withGrouping(state, groupingId, grouping => (isAboveWhole(grouping, layerRef(layerId))
    ? withWhole(grouping, { above: [...grouping.whole.above.filter(ref => ref !== layerRef(layerId)), ...rows] }) : grouping));
  return removeLayer(releaseNodes(free, groupingId, rows), groupingId, layerId);
}


// The layer's flow, or none. Only a layer that plays (a "player") can have one,
// or a Kaleidoscope itself (its flow runs through the source part, then the fold
// copies it): not inside a Kaleidoscope, not a mirror. Same state back when the
// layer is missing, cannot flow, or nothing changes.
export function setLayerFlow(state, groupingId, layerId, flow) {
  return withGrouping(state, groupingId, grouping => {
    const layer = findLayer(grouping, layerId);
    if (!layer) return grouping;
    const next = flow == null ? null : cleanFlow(flow);
    if (next && !layerCanFlow(grouping, layerId)) return grouping;
    if (JSON.stringify(layer.flow || null) === JSON.stringify(next)) return grouping;
    return {
      ...grouping,
      layers: updateLayer(grouping.layers, layerId, item => {
        const { flow: _old, ...rest } = item;
        return next ? { ...rest, flow: next } : rest;
      }),
    };
  });
}

// Is this layer a player that can take a flow?
export function layerCanFlow(grouping, layerId) {
  const layer = findLayer(grouping, layerId);
  if (!layer || layer.mirrorOf) return false;
  if (isKaleidoscope(layer)) return groupingLines(grouping).kaleidoscopes.some(group => group.layer.id === layerId);
  return groupingLines(grouping).players.some(player => player.layer.id === layerId);
}

// The flow a layer really plays: its own when it is an eligible player, else null.
export function effectiveFlow(grouping, layerId) {
  const layer = findLayer(grouping, layerId);
  return layer?.flow && layerCanFlow(grouping, layerId) ? layer.flow : null;
}

// Does a Kaleidoscope layer in the arrangement carry a flow? A card cannot play
// that pair natively (flow runs first, then the fold), so it needs a recording.
export function groupingHasKaleidoscopeFlow(grouping) {
  return groupingLines(grouping || { layers: [] }).kaleidoscopes.some(group => Boolean(group.layer.flow));
}

// Does any layer in the arrangement play a flow?
export function groupingHasFlows(grouping) {
  return groupingLines(grouping || { layers: [] }).players.some(player => Boolean(player.layer.flow));
}

// A copy of a layer's STRUCTURE, set down right after it: the same sublayers,
// names and patterns, but no strips, because a strip is a real piece of LED
// and sits in one layer only. With `mirror`, the copy mirrors the original,
// ready for the matching strips to be dragged in.
export function duplicateLayer(state, groupingId, layerId, { mirror = false, flip = false } = {}) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  const source = grouping && findLayer(grouping, layerId);
  if (!source) return { state, layerId: null };
  const taken = new Set(state.groupings.flatMap(item => allLayers(item.layers).map(layer => layer.id)));
  const copy = (layer, top) => {
    const id = uniqueId('l', taken);
    taken.add(id);
    const { lookOn, mirrorFlip, covers, held, ...rest } = layer;
    return {
      ...rest,
      id,
      name: top ? `${layer.name} copy` : layer.name,
      mirrorOf: null,
      look: layer.look ? { ...layer.look } : null,
      ...flowCopy(layer),
      ...(layer.look && lookOn === false ? { lookOn: false } : {}),
      ...(layer.look && covers ? { covers: true } : {}),
      children: layer.children.filter(node => !isStrip(node)).map(node => copy(node, false)),
    };
  };
  const made = copy(source, true);
  const parent = parentOf(grouping, layerId);
  const insert = nodes => {
    const at = nodes.findIndex(node => !isStrip(node) && node.id === layerId);
    return [...nodes.slice(0, at + 1), made, ...nodes.slice(at + 1)];
  };
  let next = withGrouping(state, groupingId, item => ({
    ...item,
    layers: parent ? updateLayer(item.layers, parent.id, layer => ({ ...layer, children: insert(layer.children) })) : insert(item.layers),
  }));
  if (mirror) next = setLayerMirror(next, groupingId, made.id, layerId, { flip });
  return { state: next, layerId: made.id };
}

// ---- moving

const sameShape = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function canMoveNodes(grouping, refs, { parentId = null, beforeRef = null } = {}) {
  const next = relocate(grouping, refs, { parentId, beforeRef }, nodes => nodes);
  return next != null && !sameShape(next, grouping.layers);
}

// Strips moved to the root leave the tree (the root holds layers only), so
// they become unsorted.
export function moveNodes(state, groupingId, refs, { parentId = null, beforeRef = null } = {}) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping) return state;
  const next = relocate(grouping, refs, { parentId, beforeRef }, nodes => nodes);
  if (!next || sameShape(next, grouping.layers)) return state;
  return withGrouping(state, groupingId, item => ({ ...item, layers: cleanMirrors(next, item) }));
}

// Takes rows out of their layer, one level up, set down right after that layer.
// A strip released from a top layer leaves the tree and becomes unsorted. Rows
// with no layer around them stay where they are. Callers pass rows without any
// ancestor that is also in the list.
export function releaseNodes(state, groupingId, refs) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping) return state;
  const groups = new Map(); // owner layer id -> its rows being released
  for (const ref of Array.isArray(refs) ? refs : []) {
    const parsed = parseRef(ref);
    if (!parsed) continue;
    const owner = parsed.type === 'layer'
      ? parentOf(grouping, parsed.id)
      : allLayers(grouping.layers).find(layer => layer.children.some(node => isStrip(node) && node.stripId === parsed.id));
    if (owner) groups.set(owner.id, [...(groups.get(owner.id) || []), ref]);
  }
  let next = state;
  for (const [ownerId, group] of groups) {
    const current = next.groupings.find(item => item.id === groupingId);
    if (!current || !findLayer(current, ownerId)) continue;
    const grand = parentOf(current, ownerId);
    const siblings = grand ? grand.children : current.layers;
    const at = siblings.findIndex(node => !isStrip(node) && node.id === ownerId);
    const after = siblings.slice(at + 1).find(node => !group.includes(nodeRef(node)));
    next = moveNodes(next, groupingId, group, { parentId: grand ? grand.id : null, beforeRef: after ? nodeRef(after) : null });
  }
  return next;
}

// A strip that was split leaves its second half beside it, in the same layer.
export function insertStripAfter(state, stripId, newStripId) {
  const insert = list => {
    const at = list.findIndex(node => isStrip(node) && node.stripId === stripId);
    if (at >= 0) return [...list.slice(0, at + 1), { stripId: newStripId }, ...list.slice(at + 1)];
    return list.map(node => (isStrip(node) ? node : { ...node, children: insert(node.children) }));
  };
  return {
    ...state,
    groupings: state.groupings.map(grouping => {
      const placed = placedStripIds(grouping.layers);
      let next = grouping;
      if (placed.has(stripId) && !placed.has(newStripId)) next = { ...next, layers: insert(grouping.layers) };
      // The new half keeps the pattern its original strip had.
      const own = grouping.stripLooks?.[stripId];
      if (own && !grouping.stripLooks[newStripId]) next = { ...next, stripLooks: { ...grouping.stripLooks, [newStripId]: { ...own } } };
      // An overlay on the strip stays on both halves.
      if ((grouping.overlays || []).some(overlay => overlay.targets?.includes(stripRef(stripId)))) {
        next = { ...next, overlays: grouping.overlays.map(overlay => (overlay.targets?.includes(stripRef(stripId)) && !overlay.targets.includes(stripRef(newStripId))
          ? { ...overlay, targets: [...overlay.targets, stripRef(newStripId)] } : overlay)) };
      }
      // Every other column keeps the same promises: the split strip's look and
      // the overlay targets.
      if (hasColumns(next)) {
        next = { ...next, columns: next.columns.map(column => splitStripInColumn(column, stripId, newStripId)) };
      }
      return next;
    }),
  };
}

function splitStripInColumn(column, stripId, newStripId) {
  let out = column;
  const own = column.stripLooks?.[stripId];
  if (own && !column.stripLooks[newStripId]) out = { ...out, stripLooks: { ...column.stripLooks, [newStripId]: { ...own } } };
  const touched = Object.entries(column.cells || {}).filter(([, cell]) => cell.targets?.includes(stripRef(stripId)) && !cell.targets.includes(stripRef(newStripId)));
  if (touched.length) {
    const cells = { ...out.cells };
    for (const [rowId, cell] of touched) cells[rowId] = { ...cell, targets: [...cell.targets, stripRef(newStripId)] };
    out = { ...out, cells };
  }
  return out;
}

// First open of an empty grouping: one layer per bucket (the artwork's own
// layers, say). Runs once; emptying the grouping by hand later does not refill
// it. Nothing is marked seeded while there is nothing to seed from.
export function seedGrouping(state, groupingId, buckets) {
  const grouping = state.groupings.find(item => item.id === groupingId);
  if (!grouping || grouping.layers.length || grouping.seeded) return state;
  const taken = recordLayerIds(state);
  const used = new Set();
  const layers = [];
  for (const bucket of Array.isArray(buckets) ? buckets : []) {
    const stripIds = (Array.isArray(bucket?.stripIds) ? bucket.stripIds : []).filter(stripId => typeof stripId === 'string' && !used.has(stripId) && used.add(stripId));
    if (!stripIds.length) continue;
    const id = uniqueId('l', taken);
    taken.add(id);
    layers.push({ id, name: text(bucket.name) || `Layer ${layers.length + 1}`, mirrorOf: null, look: null, children: stripIds.map(stripId => ({ stripId })) });
  }
  if (!layers.length) return state;
  return withGrouping(state, groupingId, item => ({ ...item, seeded: true, layers }));
}

// ---- playing

// The mirror rule, in one place. A mirror line has `length` positions and its
// source has `sourceLength`. Position k shows what the matching source position
// shows: first with first, last with last, in step in between.
export function mirrorSource(position, length, sourceLength) {
  if (sourceLength <= 1 || length <= 1) return 0;
  return Math.round(position * (sourceLength - 1) / (length - 1));
}

// Who plays and who mirrors, as lines of strip ids (no pixel counts yet), so
// the compiled map and the preview cannot disagree about the order.
// A root layer is a player; so is a nested layer with its own look. A layer
// that mirrors is never a player and its strips play nowhere on their own.
// A strip with its own look is its own player too: it is left out of every
// line around it, except inside a mirror layer where its look is ignored.
// `strips` lists them: placed ones (inside a layer) and unplaced ones (in
// `stripLooks` but in no layer). A mirror's SOURCE line is untouched by this:
// it is still every strip inside the source, so the mirror copies whatever
// those pixels show.
// `stripIds` (every strip, in wiring order) is needed when the whole-piece pattern plays.
export function groupingLines(stored, stripIds = null) {
  const grouping = playedGrouping(stored, stripIds);
  const players = [];
  const mirrors = [];
  const strips = [];
  const stripLooks = grouping?.stripLooks || {};
  const ownLook = stripId => stripLooks[stripId] || null;
  const playerLine = layer => layer.children.flatMap(node => {
    if (isStrip(node)) return ownLook(node.stripId) ? [] : [node.stripId];
    if (node.mirrorOf || isKaleidoscope(node) || playsOwnLook(node)) return [];
    return playerLine(node);
  });
  const alongWire = (layer, ids) => {
    if (!layer.order) return ids;
    const at = new Map(layer.order.map((stripId, index) => [stripId, index]));
    return [...ids].sort((a, b) => (at.get(a) ?? Infinity) - (at.get(b) ?? Infinity));
  };
  const kaleidoscopes = [];
  // A group's pattern: its own, else the Kaleidoscope's, else the nearest
  // ancestor's that plays one. Null keeps the look the strips already had.
  const kaleidoscopeLook = (group, layer, trail) => {
    const owner = [group, layer, ...[...trail].reverse()].find(playsOwnLook);
    return owner ? { ...lookWithPattern(owner.look) } : null;
  };
  const kaleidoscopeGroups = (layer, trail) => {
    const base = { layer, sides: kaleidoscopeSidesOf(layer), reflect: kaleidoscopeReflects(layer) };
    const own = layer.children.filter(isStrip).map(node => node.stripId);
    if (own.length) kaleidoscopes.push({ ...base, groupId: `${layer.id}-strips`, groupName: layer.name, stripIds: own, look: kaleidoscopeLook(null, layer, trail) });
    for (const node of layer.children) {
      if (isStrip(node)) continue;
      kaleidoscopes.push({ ...base, groupId: node.id, groupName: node.name, stripIds: stripIdsIn(node), look: kaleidoscopeLook(node, layer, trail) });
    }
  };
  const walk = (layer, isRoot, trail = []) => {
    if (isKaleidoscope(layer)) { kaleidoscopeGroups(layer, trail); return; }
    if (layer.mirrorOf) {
      const source = findLayer(grouping, layer.mirrorOf);
      if (source) { mirrors.push({ layer, stripIds: stripIdsIn(layer), source, sourceStripIds: stripIdsIn(source), flip: layer.mirrorFlip === true }); return; }
    } else {
      for (const node of layer.children) {
        if (isStrip(node) && ownLook(node.stripId)) strips.push({ stripId: node.stripId, look: { ...lookWithPattern(ownLook(node.stripId)) }, placed: true });
      }
    }
    if (isRoot || playsOwnLook(layer)) players.push({ layer, stripIds: alongWire(layer, playerLine(layer)) });
    for (const node of layer.children) if (!isStrip(node)) walk(node, false, [...trail, layer]);
  };
  for (const layer of grouping?.layers || []) walk(layer, true);
  const inLayers = placedStripIds(grouping?.layers || []);
  for (const stripId of Object.keys(stripLooks)) {
    if (!inLayers.has(stripId)) strips.push({ stripId, look: { ...lookWithPattern(stripLooks[stripId]) }, placed: false });
  }
  return { players, mirrors, strips, kaleidoscopes };
}

// The lookup tables. A line is runs of { stripId, count } in play order; that
// table is all a card needs: position k is found by walking the runs.
export function compileGroupingMap(grouping, strips) {
  const byId = new Map(strips.map(strip => [strip.id, strip]));
  const runsOf = stripIds => stripIds.filter(stripId => byId.has(stripId))
    .map(stripId => ({ stripId, count: Math.max(0, Number(byId.get(stripId).pixelCount) || 0) }))
    .filter(run => run.count > 0);
  const total = runs => runs.reduce((sum, run) => sum + run.count, 0);
  const lines = groupingLines(grouping, strips.map(strip => strip.id));
  const players = lines.players.map(({ layer, stripIds }) => {
    const runs = runsOf(stripIds);
    return { layerId: layer.id, name: layer.name, look: playsOwnLook(layer) ? { ...lookWithPattern(layer.look) } : null, runs, length: total(runs) };
  }).filter(player => player.length > 0);
  const mirrors = lines.mirrors.map(({ layer, stripIds, source, sourceStripIds, flip }) => {
    const runs = runsOf(stripIds);
    const sourceRuns = runsOf(sourceStripIds);
    return { layerId: layer.id, name: layer.name, ofLayerId: source.id, runs, length: total(runs), sourceRuns, sourceLength: total(sourceRuns), flip };
  }).filter(mirror => mirror.length > 0 && mirror.sourceLength > 0);
  const kaleidoscopes = lines.kaleidoscopes.map(({ layer, groupId, groupName, stripIds, sides, reflect, look }) => {
    const runs = runsOf(stripIds);
    const length = total(runs);
    return { layerId: layer.id, groupId, name: groupName, sides, reflect, look, runs, length, parts: kaleidoscopeParts(length, sides) };
  }).filter(entry => entry.length > 0);
  const stripPlayers = lines.strips.filter(entry => byId.has(entry.stripId))
    .map(({ stripId, look }) => ({ stripId, look: { ...look }, count: Math.max(0, Number(byId.get(stripId).pixelCount) || 0) }))
    .filter(entry => entry.count > 0);
  return { groupingId: grouping.id, players, mirrors, kaleidoscopes, stripPlayers, unsorted: unsortedStripIds(grouping, strips) };
}

// ---- saving in the project

// A record that carries no choice: one grouping, no layers, no strip looks, no overlays, no swatch settings, no saved overlay presets. Its
// name does not count. A `seeded` grouping with no layers does: it is an Empty
// comp, or one the owner emptied, and must not be filled by GPIO again. Such a
// record is never stored in the project, so a project that never used layers
// saves exactly as it did before.
export function groupingsAreEmpty(state) {
  if (Object.keys(state?.swatches || {}).length) return false;
  if (Object.keys(state?.built || {}).length) return false;
  if (state?.overlayPresets?.length) return false;
  if (Object.keys(state?.takes || {}).length) return false;
  const list = state?.groupings;
  if (!Array.isArray(list) || list.length !== 1) return !Array.isArray(list) || list.length === 0;
  const [only] = list;
  return !only?.seeded && !only?.whole && !(only?.columns?.length) && !(only?.layers?.length) && !Object.keys(only?.stripLooks || {}).length && !(only?.overlays?.length);
}

// What the project stores for a record: the normalised record, or undefined
// when it is empty (the caller then leaves the key out).
export function groupingsForProject(value, strips = null) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  if (value == null) return undefined;
  const state = normalizeGroupings(value, strips);
  return groupingsAreEmpty(state) ? undefined : state;
}

// Rewrites strip ids when strips are renumbered on load. An id that maps to
// nothing is left as it is here and falls out when the record is normalised
// against the live strips. Works on the raw saved shape (layers, or the old
// v1 folders) so it can run before normalising.
export function remapGroupingsStripIds(value, oldToNew) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.groupings)) return value;
  const lookup = id => (oldToNew.has(id) ? oldToNew.get(id) : id);
  const remapNode = node => {
    if (!node || typeof node !== 'object') return node;
    if (typeof node.stripId === 'string') return { ...node, stripId: lookup(node.stripId) };
    return Array.isArray(node.children) ? { ...node, children: node.children.map(remapNode) } : node;
  };
  return {
    ...value,
    groupings: value.groupings.map(grouping => {
      if (!grouping || typeof grouping !== 'object') return grouping;
      const next = { ...grouping };
      if (Array.isArray(grouping.layers)) next.layers = grouping.layers.map(remapNode);
      if (Array.isArray(grouping.folders)) {
        next.folders = grouping.folders.map(folder => (Array.isArray(folder?.stripIds)
          ? { ...folder, stripIds: folder.stripIds.map(lookup) } : folder));
      }
      if (grouping.stripLooks && typeof grouping.stripLooks === 'object') {
        next.stripLooks = Object.fromEntries(Object.entries(grouping.stripLooks).map(([id, look]) => [lookup(id), look]));
      }
      if (Array.isArray(grouping.overlays)) {
        next.overlays = grouping.overlays.map(overlay => (Array.isArray(overlay?.targets)
          ? { ...overlay, targets: overlay.targets.map(ref => (typeof ref === 'string' && ref.startsWith('strip:') ? stripRef(lookup(ref.slice(6))) : ref)) }
          : overlay));
      }
      if (Array.isArray(grouping.columns)) {
        const mapRef = ref => (typeof ref === 'string' && ref.startsWith('strip:') ? stripRef(lookup(ref.slice(6))) : ref);
        next.columns = grouping.columns.map(column => (column && typeof column === 'object' ? {
          ...column,
          ...(column.stripLooks && typeof column.stripLooks === 'object'
            ? { stripLooks: Object.fromEntries(Object.entries(column.stripLooks).map(([id, look]) => [lookup(id), look])) } : {}),
          ...(column.cells && typeof column.cells === 'object'
            ? { cells: Object.fromEntries(Object.entries(column.cells).map(([rowId, cell]) => [rowId, Array.isArray(cell?.targets) ? { ...cell, targets: cell.targets.map(mapRef) } : cell])) } : {}),
        } : column));
      }
      return next;
    }),
  };
}

// ---- built patterns (Explore)

/** The recipe a swatch plays, when it is a built pattern. */
export function builtRecipeOfSwatch(state, swatchId) {
  const swatch = swatchOf(state, swatchId);
  return swatch && isBuiltPatternId(swatch.patternId) ? state.built?.[swatch.patternId.slice(6)] || null : null;
}

/**
 * Keep a recipe as a custom swatch: the recipe goes into `built`, the swatch gets
 * `name` (made unique among custom swatches) and the default look. The same recipe
 * is never kept twice: its existing swatch comes back. Returns { state, swatchId }.
 */
export function addBuiltSwatch(state, recipe, name = '') {
  const sealed = sealBuiltPattern(recipe);
  if (!sealed) return { state, swatchId: null };
  const hash = builtPatternHash(sealed);
  const patternId = builtPatternId(sealed);
  const built = { ...(state.built || {}), [hash]: sealed };
  const existing = customSwatches(state).find(swatch => swatch.patternId === patternId);
  if (existing) return { state: state.built?.[hash] ? state : { ...state, built }, swatchId: existing.id };
  const swatches = { ...(state.swatches || {}) };
  const taken = new Set(customSwatches(state).map(swatch => swatch.name.toLowerCase()));
  const base = text(name) || 'Explored pattern';
  let label = base;
  for (let n = 2; taken.has(label.toLowerCase()); n += 1) label = `${base} ${n}`;
  const id = freshSwatchId(swatches);
  swatches[id] = { patternId, name: label, ...DEFAULT_SETTINGS };
  registerBuiltPatterns({ [hash]: sealed });
  return { state: { ...state, built, swatches }, swatchId: id };
}

/**
 * Keep a card bank pattern as a custom swatch named `name`, in other colors when
 * `stops` are given. An untouched swatch of the same pattern and colors comes
 * back instead of a second one. Returns { state, swatchId }.
 */
export function addBankSwatch(state, { patternId, stops = null, name = '' }) {
  if (!isCardBankPatternId(patternId)) return { state, swatchId: null };
  const palette = normalizeLookPalette(stops ? { id: 'mood', stops } : null);
  const settings = { ...DEFAULT_SETTINGS, ...(palette ? { palette } : {}) };
  const existing = customSwatches(state).find(swatch => swatch.patternId === patternId && sameSettings(settingsOf(swatch), settings));
  if (existing) return { state, swatchId: existing.id };
  const swatches = { ...(state.swatches || {}) };
  const taken = new Set(customSwatches(state).map(swatch => swatch.name.toLowerCase()));
  const base = text(name) || getCardPatternById(patternId)?.label || patternId;
  let label = base;
  for (let n = 2; taken.has(label.toLowerCase()); n += 1) label = `${base} ${n}`;
  const id = freshSwatchId(swatches);
  swatches[id] = { patternId, name: label, ...settings };
  return { state: { ...state, swatches }, swatchId: id };
}

/**
 * Pattern Builder: the recipe a built swatch plays becomes `recipe`. Recipes are
 * named by their content, so this swaps the swatch's patternId to the new
 * recipe's id; the swatch id, its name and every layer and strip using it stay,
 * so they all follow. A recipe no swatch plays any more is dropped. A swatch
 * that is not a built pattern, or a recipe that does not normalise, changes nothing.
 */
export function setSwatchRecipe(state, swatchId, recipe) {
  const swatch = swatchOf(state, swatchId);
  if (!swatch || !swatch.custom || !isBuiltPatternId(swatch.patternId)) return state;
  const sealed = sealBuiltPattern(recipe);
  if (!sealed) return state;
  const hash = builtPatternHash(sealed);
  const patternId = builtPatternId(sealed);
  if (patternId === swatch.patternId) return state;
  const swatches = { ...(state.swatches || {}), [swatch.id]: { ...state.swatches[swatch.id], patternId } };
  registerBuiltPatterns({ [hash]: sealed });
  const built = referencedBuilt(swatches, { ...(state.built || {}), [hash]: sealed });
  const { built: _old, ...rest } = state;
  return { ...rest, swatches, ...builtField(built) };
}

/**
 * Pattern Builder from a pattern that is not built (a coded pattern, or a
 * variant of one): keep `recipe` as a new built swatch named `name`, and move
 * every layer and strip that used `swatchId` onto it, so the wall shows the
 * edit at once. Returns { state, swatchId } (swatchId null when nothing was made).
 */
export function buildFromSwatch(state, swatchId, recipe, name = '') {
  const from = swatchOf(state, swatchId);
  const made = addBuiltSwatch(state, recipe, name);
  if (!made.swatchId || !from) return made;
  const repoint = look => (look?.swatchId === from.id ? { swatchId: made.swatchId } : look);
  const next = made.state;
  return { state: { ...next, groupings: next.groupings.map(grouping => mapGroupingLooks(grouping, repoint)) }, swatchId: made.swatchId };
}

/** True when any layer or strip look of the grouping plays a built pattern (the card save path must bake it). */
export function groupingHasBuiltPatterns(state, grouping) {
  if (!grouping) return false;
  const isBuilt = look => {
    const swatch = look?.swatchId ? swatchOf(state, look.swatchId) : null;
    if (swatch) return isBuiltPatternId(swatch.patternId);
    return isBuiltPatternId(look?.patternId);
  };
  return allLayers(grouping.layers || []).some(layer => isBuilt(layer.look))
    || Object.values(grouping.stripLooks || {}).some(isBuilt);
}
