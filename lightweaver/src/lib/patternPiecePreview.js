import { PALETTE_DEFAULT } from '../data.js';
import { expandPatchBoard, normalizePatchBoard } from './patchBoard.js';
import { applyLookColorModifiers } from './previewColorModifiers.js';
import { normalizeReact } from './soundReaction.js';
import { motionPlaces } from './soundMotion.js';
import { compileWiring, playbackSourceIndices } from './wiringCompiler.js';
import { applyPreviewMirrors, sideFlippedByRule } from './mirrorFrame.js';
import { bankPreviewPatternId, getCardPatternById } from './cardPatternBank.js';
import { getPatternById } from './patternRegistry.js';
import { flippedPatternCoordinates } from './renderGeometry.js';

export function resolvePreviewPatternId(patternId) {
  // Connected to a card that plays bank 2: show what that card plays for the name.
  const bank = bankPreviewPatternId(patternId);
  if (bank) return bank;
  if (getPatternById(patternId)) return patternId;
  const card = getCardPatternById(patternId);
  const candidate = card?.previewPatternId || card?.preset;
  return candidate && getPatternById(candidate) ? candidate : null;
}

// v1 stored strip focus on every visit because strip was the former default.
// A new key lets the piece open as a whole without mistaking that old default
// for an intentional focus; explicit focus still persists within v2.
export const PATTERN_PREVIEW_UI_STORAGE_PREFIX = 'lw_pattern_piece_preview_v2:';

function storageFor(storage) {
  if (storage) return storage;
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

function previewStorageKey(projectId) {
  return `${PATTERN_PREVIEW_UI_STORAGE_PREFIX}${String(projectId || 'default')}`;
}

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function formatViewBoxNumber(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Turn independently addressable patch-board targets into virtual preview
 * strips. A virtual strip is one exact patch range, so split/reversed ranges
 * keep their real LED count, geometry, and physical order.
 */
export function buildPatternPreviewSegments(options) {
  return projectSegments(options);
}

function sameValues(left, right) {
  if (!left || !right || Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    // Playback slots and palettes are copied by index. Compare the actual
    // entries without allocating two lists of property names for each strip.
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      const value = left[i];
      if ((typeof value !== 'number' && typeof value !== 'string') || !Object.is(value, right[i])) return false;
    }
    return true;
  }
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && Object.is(left[key], right[key])
    && (left[key] === null || typeof left[key] !== 'object'));
}

// Each editor keeps only the previous projection. Resolve the wiring and bank
// again before reusing a section, including edits made in place.
export function preparePatternPreviewSegments(options) {
  let previous = [];
  return targets => {
    previous = projectSegments({ ...options, targets }, previous);
    return previous;
  };
}

function projectSegments({
  strips = [],
  patchBoard = null,
  wiring = null,
  compiledWiring = null,
  symmetry = null,
  targets = [],
  previewPlaybackDirection = false,
  resolvePatternId = patternId => patternId,
  paletteForPattern = () => PALETTE_DEFAULT,
} = {}, previous = []) {
  const compiled = compiledWiring || (wiring ? compileWiring({ wiring, strips, symmetry }) : null);
  const stripsById = strips.some(strip => strip.pathPlaybackFlipped === true)
    ? new Map(strips.map(strip => [strip.id, strip])) : null;
  const pixelsByTargetId = new Map();
  const playbackOrderByTarget = new Map();
  // A side compiles to ONE continuous zone of several ranges, one per strip in
  // the side's order. Its segment is one virtual strip holding every strip's
  // pixels in that order, so the pattern flows through the side as the card
  // plays it.
  // Zone flip flags, for callers that hand over compiled zones but no symmetry.
  const zoneFlipById = new Map();
  // A continuous zone is one pattern run: its index and count span the zone.
  const continuousZoneIds = new Set();
  if (compiled?.ok) {
    // Path flips are already in the SVG. Only a reversed physical run
    // needs a playback permutation, even when the two flips cancel.
    const playbackIndices = previewPlaybackDirection && compiled.runs?.some(run => run.reversed)
      ? playbackSourceIndices(compiled, { includePathFlip: false }) : null;
    for (const zone of compiled.zones || []) {
      const pixels = [];
      const indices = playbackIndices && !zone.continuous ? [] : null;
      if (zone.continuous) continuousZoneIds.add(zone.id);
      for (const range of zone.ranges || []) {
        const start = Math.max(0, Math.trunc(Number(range.start) || 0));
        const count = Math.max(0, Math.trunc(Number(range.count) || 0));
        for (let index = 0; index < count; index += 1) {
          const pixel = compiled.pixels[start + index];
          if (pixel && !pixel.inactive) {
            pixels.push(pixel);
            if (indices) indices.push(start + index);
          }
        }
      }
      if (pixels.length) pixelsByTargetId.set(zone.id, pixels);
      if (indices && indices.some(index => playbackIndices[index] !== index)) {
        const offsets = new Map(indices.map((index, offset) => [index, offset]));
        playbackOrderByTarget.set(zone.id, indices.map((index, offset) => offsets.get(playbackIndices[index]) ?? offset));
      }
      if (zone.mirrorFlip != null) zoneFlipById.set(zone.id, Boolean(zone.mirrorFlip));
    }
  } else {
    const board = normalizePatchBoard(patchBoard, strips);
    const expanded = expandPatchBoard(board, strips);
    for (const pixel of expanded.pixels) {
      if (!pixel?.patchId || pixel.inactive) continue;
      if (!pixelsByTargetId.has(pixel.patchId)) pixelsByTargetId.set(pixel.patchId, []);
      pixelsByTargetId.get(pixel.patchId).push(pixel);
    }
  }

  function positions(pixels, old) {
    if (old?.length === pixels.length && pixels.every((pixel, index) => {
      const point = old[index];
      if (!point || point.index !== index || point.stripId !== pixel.stripId || point.sourceLed !== pixel.sourceLed
          || !Object.is(point.x, finite(pixel.x, 0)) || !Object.is(point.y, finite(pixel.y, 0))) return false;
      const flip = stripsById && flippedPatternCoordinates(stripsById.get(pixel.stripId), pixel.sourceLed, point);
      return Object.is(point.patternX, flip?.patternX) && Object.is(point.patternY, flip?.patternY);
    })) return old;
    return pixels.map((pixel, index) => {
      const x = finite(pixel.x, 0);
      const y = finite(pixel.y, 0);
      const point = { x, y, index, sourceLed: pixel.sourceLed, stripId: pixel.stripId };
      const flip = stripsById && flippedPatternCoordinates(stripsById.get(pixel.stripId), pixel.sourceLed, point);
      if (flip) Object.assign(point, flip);
      return point;
    });
  }
  let index = 0;
  const next = (targets || [])
    .filter(target => target?.kind === 'section' && target.id)
    .flatMap(target => {
      // Compiled geometry keeps the original strip/group id even when the
      // card stores a normalized spelling. Uncompiled pixels use patch ids.
      const geometryId = compiled?.ok && target.compiledZoneId
        ? target.compiledZoneId
        : pixelsByTargetId.has(target.id) ? target.id : target.zoneId;
      const pixels = pixelsByTargetId.get(geometryId) || [];
      if (!pixels.length) return [];
      const look = { ...(target.look || {}) };
      const sourcePatternId = String(look.patternId || 'aurora');
      const patternId = resolvePatternId(sourcePatternId) || sourcePatternId;
      const segmentFor = (id, segmentPixels, extra = {}, continuous = false) => {
        const old = previous[index++];
        const label = String(target.label || target.id);
        const coords = positions(segmentPixels, old?.pixels);
        const playbackOrder = playbackOrderByTarget.get(id === target.id ? geometryId : id);
        // Resolve the bank and palette again even if the look ID is unchanged.
        const palette = paletteForPattern(sourcePatternId) || PALETTE_DEFAULT;
        if (old && old.id === id && old.label === label && old.targetId === target.id
          && old.pixels === coords && (old.playbackOrder === playbackOrder || sameValues(old.playbackOrder, playbackOrder))
          && Boolean(old.run) === continuous
          && old.mirrorOf === extra.mirrorOf && old.mirrorFlip === extra.mirrorFlip
          && old.sourcePatternId === sourcePatternId && old.patternId === patternId
          && sameValues(old.visualLook, look) && sameValues(old.palette, palette)) return old;
        return {
          ...(continuous ? { run: { before: 0, length: segmentPixels.length } } : {}),
          id,
          label,
          targetId: target.id,
          sourcePatternId,
          patternId,
          pixels: coords,
          brightness: finite(look.brightness, 1),
          speed: finite(look.speed, 1),
          // Leaving the frame-engine degree shift at zero avoids applying
          // the card hue shift twice. It runs in the visual post-pass.
          hueShift: 0,
          visualLook: look,
          playbackOrder,
          palette: Array.isArray(palette) ? palette.slice() : palette,
          ...extra,
        };
      };
      const segments = [segmentFor(target.id, pixels, {}, continuousZoneIds.has(geometryId))];
      // "Both sides, mirrored": the target names the sides that copy it. Each
      // becomes a virtual strip of its own (so the whole piece is lit) that the
      // renderer fills from this segment, stretched to its length and reversed
      // when the flip rule says so.
      const sideOrder = Array.isArray(symmetry?.sides) ? symmetry.sides.map(side => side?.id) : [];
      for (const [position, sideId] of (Array.isArray(target.mirroredSides) ? target.mirroredSides : []).entries()) {
        const sidePixels = pixelsByTargetId.get(sideId);
        if (!sidePixels?.length) continue;
        const sideIndex = sideOrder.indexOf(sideId);
        const mirrorFlip = sideIndex >= 0
          ? sideFlippedByRule(symmetry, sideIndex)
          : zoneFlipById.get(sideId) ?? sideFlippedByRule(symmetry, position + 1);
        segments.push(segmentFor(sideId, sidePixels, { mirrorOf: target.id, mirrorFlip, mirrorSideId: sideId },
          continuousZoneIds.has(sideId)));
      }
      return segments;
    });
  return next.length === previous.length && next.every((segment, i) => segment === previous[i]) ? previous : next;
}

/** Return a tight, padded SVG viewBox around the supplied preview segments. */
export function fitPreviewViewBox(segments = [], fallbackViewBox = '0 0 640 400') {
  const points = (segments || []).flatMap(segment => segment?.pixels || []);
  if (!points.length) return fallbackViewBox;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    const x = finite(point?.x, NaN);
    const y = finite(point?.y, NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) return fallbackViewBox;

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const padding = Math.max(4, Math.max(width, height) * 0.08);
  return [
    minX - padding,
    minY - padding,
    width + padding * 2,
    height + padding * 2,
  ].map(formatViewBoxNumber).join(' ');
}

/**
 * Apply each virtual segment's firmware color post-pass to its pixel slice.
 *
 * Mirrors are applied AFTER the looks, never before: a look is a per-strip
 * recolour, so running it over a twin that already holds the lead's colours
 * (with a different look on the twin) would make the twin differ from the lead.
 * On the card a mirrored side copies the lead's finished colours. Segments that
 * carry `mirrorOf` copy their source; `symmetry` + `sidesMirrored` mirror layout
 * strips whose ids the symmetry names.
 */
// Keep the SVG positions and authored pattern coordinates fixed. Move only
// completed RGB samples, as the card does at its native output boundary.
export function applySectionPlaybackOrder(leds, order) {
  if (!order) return;
  const colors = order.map(index => {
    const led = leds[index];
    return led ? { r: led.r, g: led.g, b: led.b } : null;
  });
  colors.forEach((color, index) => {
    if (leds[index] && color) Object.assign(leds[index], color);
  });
}

// `sound` (a sound state) is given only by a live on-screen preview. Recordings and
// card saves call this without it, so they never contain a reaction.
// True when any segment's look answers to sound, so a live preview should hear
// the shared sound source.
export const segmentsReactToSound = (segments = []) => (segments || [])
  .some(segment => normalizeReact(segment?.visualLook?.react) !== null);

export function applyPatternPreviewSegmentLooks(pixels = [], segments = [], tMs = 0, { symmetry = null, sidesMirrored = true, sound = null } = {}) {
  const places = sound?.motion?.presence > 0
    ? motionPlaces((segments || []).map(segment => ({ pixels: segment?.pixels?.length ? segment.pixels : segment?.pts }))) : [];
  let offset = 0;
  for (const [at, segment] of (segments || []).entries()) {
    const count = segment?.pixels?.length || segment?.pts?.length || 0;
    if (count > 0) {
      applyLookColorModifiers(pixels.slice(offset, offset + count), tMs, segment.visualLook || {}, sound, places[at]);
    }
    offset += count;
  }
  const mirrors = (segments || []).some(segment => segment?.mirrorOf);
  if (symmetry || mirrors) {
    // The mirror pass reads a strip's length from `pts`; segments may carry
    // `pixels` instead, so hand it the lengths this function already used.
    const lengths = (segments || []).map(segment => ({
      id: segment?.id,
      mirrorOf: segment?.mirrorOf,
      mirrorFlip: segment?.mirrorFlip,
      pts: { length: segment?.pixels?.length || segment?.pts?.length || 0 },
    }));
    applyPreviewMirrors({ framePixels: pixels, strips: lengths, symmetry, sidesMirrored });
  }
  offset = 0;
  for (const segment of segments || []) {
    const count = segment?.pixels?.length || segment?.pts?.length || 0;
    if (segment?.playbackOrder) applySectionPlaybackOrder(pixels.slice(offset, offset + count), segment.playbackOrder);
    offset += count;
  }
  return pixels;
}

export function readPatternPreviewUiState({ projectId, targetIds = [], storage = null } = {}) {
  const validTargetIds = (targetIds || []).filter(Boolean);
  const fallbackTargetId = validTargetIds[0] || '';
  let parsed = null;
  try {
    const raw = storageFor(storage)?.getItem(previewStorageKey(projectId));
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const rememberedTargetId = String(parsed?.lastTargetId || '');
  return {
    mode: parsed?.mode === 'strip' ? 'strip' : 'piece',
    lastTargetId: validTargetIds.includes(rememberedTargetId)
      ? rememberedTargetId
      : fallbackTargetId,
    restored: Boolean(parsed),
  };
}

export function writePatternPreviewUiState({ projectId, state, storage = null } = {}) {
  try {
    storageFor(storage)?.setItem(previewStorageKey(projectId), JSON.stringify({
      mode: state?.mode === 'strip' ? 'strip' : 'piece',
      lastTargetId: String(state?.lastTargetId || ''),
    }));
  } catch {
    // Preview preferences are optional UI state; storage failure must not block
    // pattern authoring or touch the project document.
  }
}
