// Overlays on a comp: pictures that play over an arrangement's strip patterns.
//
// A comp is one Layout arrangement (a grouping, lib/groupings.js). Its strip
// patterns are the bottom of the stack; its overlays sit above them, in the
// order listed, top first (like Illustrator's Layers panel). The rule the
// owner sees: "Top wins where it covers." Outside an overlay's frame the strip
// patterns keep playing.
//
//   grouping.overlays = [{ id: 'o1', name: 'Ember rings',
//     picture: { kind: 'placed', mode: 'rings', frame, colours, ... },   // lib/placedLook.js
//     amount: 1,            // 0..1
//     blend: 'cover',       // 'cover' | 'add' | 'shape'
//     hidden: false,
//     targets: ['layer:l2', 'strip:s7'] }]   // optional; missing = everything
//
// Targets say which LEDs an overlay may change: every strip inside a targeted
// layer (nested layers too) and every targeted strip. The frame still decides
// where the picture is. No targets means the whole arrangement, and the key is
// only written when there are some. A targeted overlay whose last target is
// deleted goes with it, as a layer's own look goes with the layer. A mirror
// layer as a target: the picture is mixed over that layer's LEDs as they show
// after mirroring (the overlay mixes over the finished pattern frame). With
// targets and Cover at 100, a picture IS that layer's pattern inside its frame.
//
// Mixing, per LED, with base = the strip pattern's colour, over = the
// picture's colour there (already dimmed by its bands), a = amount:
// - cover: inside the frame out = base * (1 - a) + over * a. The picture's
//   dark gaps cover too (they are black). Outside the frame nothing changes.
// - add ("Add light"): out = min(255, base + over * a). Black changes nothing.
// - shape: inside the frame out = base * (1 - a + a * level), where level is
//   the picture's own brightness 0..1. The colours stay the pattern's.
// Overlays apply bottom to top: the last in the list first, index 0 last.
// Hidden overlays do nothing.
//
// The key `overlays` is only written on a grouping that has at least one, so a
// project with none saves exactly as it did before. Every function is pure.

import { normalizePlacedLook, placedLookSample } from './placedLook.js';
import {
  colourEffects, createOverlayTrails, effectsField, hasOverlayEffects, normalizeOverlayEffects, overlayLoopPlan,
  sampleWithEffects, softenOffsets,
} from './overlayEffects.js';
import { dropRow, harvestColumn, hasColumns, overlayRowCount } from './compColumnCore.js';
import { findLayer, layerRef, parseRef, stripIdsIn, stripRef } from './groupings.js';
import { mediaDurationSeconds, overlayPictureKey } from './overlayMedia.js';
import { OVERLAY_LOOP_SECONDS, overlayLoopById } from './overlayLoops.js';
import { takeById, takePeriodSeconds } from './paintTake.js';
import { mirrorSourceIndex, planSymmetrySides } from './mirrorFrame.js';
import { flippedPatternCoordinates } from './renderGeometry.js';
import { throughStripCurve } from './overlayStripColour.js';

export const MAX_OVERLAYS = 4;
export const OVERLAY_BLENDS = Object.freeze(['cover', 'add', 'shape']);
export const OVERLAY_BLEND_WORDS = Object.freeze({
  cover: Object.freeze({ label: 'Cover', title: 'The picture replaces the pattern' }),
  add: Object.freeze({ label: 'Add light', title: 'The picture is added on top; black changes nothing' }),
  shape: Object.freeze({ label: 'Shape', title: 'The pattern keeps its colors; the picture decides where it is bright' }),
});
export const OVERLAY_RULE = 'Top wins where it covers';
// The card does not play overlays from a saved comp yet (the comp's zones
// carry only the strip patterns), so a comp that has one says so.
// A comp with an overlay goes to the card as a recording (compOverlayCardSave.js).
export const OVERLAY_CARD_NOTE = 'Saved to the card as a 20 second recording.';

const text = value => (typeof value === 'string' ? value.trim() : '');
const clamp01 = value => Math.max(0, Math.min(1, value));
const capital = word => (word ? word.charAt(0).toUpperCase() + word.slice(1) : '');

/** A default name from the picture: "Rings" or "Sweep". */
export function overlayDefaultName(picture, palette = '') {
  if (picture?.mode === 'media') return text(picture.media?.name).replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60) || 'Clip';
  if (picture?.mode === 'loop') return overlayLoopById(picture.loop)?.name || 'Loop';
  if (picture?.mode === 'take') return takeById(picture.takeId)?.name || 'Take';
  if (picture?.mode === 'live') return 'Live tab';
  const mode = picture?.mode === 'sweep' ? 'sweep' : 'rings';
  return palette ? `${capital(palette)} ${mode}` : capital(mode);
}

// Refs as stored: well formed, each once, in the order given. With `valid`,
// only refs it accepts are kept.
function cleanTargets(raw, valid = null) {
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const ref = parseRef(item);
    if (!ref) continue;
    const key = ref.type === 'layer' ? layerRef(ref.id) : stripRef(ref.id);
    if (out.includes(key) || (valid && !valid(ref))) continue;
    out.push(key);
  }
  return out;
}

/** The targets key: `{ targets }` when there are any, `{}` for everything. */
export const targetsField = targets => (Array.isArray(targets) && targets.length ? { targets } : {});

/**
 * One overlay, clamped and filled in, or null when it has no usable id.
 * `valid(ref)`, when given, says which targets still exist; an overlay that
 * had targets and has none left is gone (null).
 */
export function normalizeOverlay(raw, valid = null) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id);
  if (!id) return null;
  const targets = cleanTargets(raw.targets, valid);
  if (!targets.length && Array.isArray(raw.targets) && raw.targets.length && valid) return null;
  const picture = normalizePlacedLook(raw.picture);
  const amount = Number.isFinite(Number(raw.amount)) && raw.amount !== null && raw.amount !== '' ? clamp01(Number(raw.amount)) : 1;
  return {
    id,
    name: text(raw.name).slice(0, 60) || overlayDefaultName(picture),
    picture,
    amount,
    blend: OVERLAY_BLENDS.includes(raw.blend) ? raw.blend : 'cover',
    hidden: raw.hidden === true,
    ...(raw.locked === true ? { locked: true } : {}),
    ...targetsField(targets),
    ...effectsField(normalizeOverlayEffects(raw.effects)),
  };
}

/**
 * A grouping's overlays as stored: at most MAX_OVERLAYS, ids unique across
 * the whole record (`takenIds`, a Set that this adds to). Always an array.
 */
export function normalizeOverlays(raw, takenIds = new Set(), valid = null) {
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_OVERLAYS) break;
    const overlay = normalizeOverlay(item, valid);
    if (!overlay || takenIds.has(overlay.id)) continue;
    takenIds.add(overlay.id);
    out.push(overlay);
  }
  return out;
}

/** The overlays key for a grouping: `{ overlays }` when there are any, `{}` otherwise. */
export const overlaysField = overlays => (Array.isArray(overlays) && overlays.length ? { overlays } : {});

export const overlaysOf = grouping => (Array.isArray(grouping?.overlays) ? grouping.overlays : []);
export const visibleOverlays = grouping => overlaysOf(grouping).filter(overlay => !overlay.hidden);
export const hasVisibleOverlays = grouping => visibleOverlays(grouping).length > 0;

// The drawer and Hold to see before temporarily change only the drawing.
// Outside a comparison useOverlayCanvas returns the exact same list for both.
export function layoutOverlayFrames({ placed, showing, previewTrails, ...options }) {
  return {
    playing: placed.length ? mixOverlays({ ...options, overlays: placed }) : null,
    preview: showing === placed ? null : mixOverlays({ ...options, overlays: showing, trails: previewTrails }),
  };
}

// Every overlay id in the record, rows of comp columns included (a row no
// column shows right now still owns its id).
const recordOverlayIds = state => new Set((state?.groupings || []).flatMap(grouping => [
  ...overlaysOf(grouping).map(overlay => overlay.id),
  ...(grouping.overlayRows || []).map(row => row.id),
]));

function freshOverlayId(taken) {
  let n = 1;
  while (taken.has(`o${n}`)) n += 1;
  return `o${n}`;
}

/**
 * Copies of a grouping's overlays with ids fresh in `state` (for Save a copy).
 * `layerIds` maps the original's layer ids to the copy's, so a targeted
 * overlay targets the copy's layers.
 */
export function copyOverlays(state, overlays, layerIds = null) {
  const taken = recordOverlayIds(state);
  return overlaysOf({ overlays }).map(overlay => {
    const id = freshOverlayId(taken);
    taken.add(id);
    const { targets, ...rest } = overlay;
    const moved = (targets || []).map(item => {
      const ref = parseRef(item);
      return ref?.type === 'layer' && layerIds?.has(ref.id) ? layerRef(layerIds.get(ref.id)) : item;
    });
    return { ...rest, id, picture: normalizePlacedLook(overlay.picture), ...targetsField(moved) };
  });
}

/** Whether an overlay plays on everything (no targets). */
export const overlayOnEverything = overlay => !(overlay?.targets?.length);

/** The overlays that sit on a layer or strip row in the panel (`ref`). */
export const overlaysOnRef = (grouping, ref) => overlaysOf(grouping).filter(overlay => (overlay.targets || []).includes(ref));

/**
 * The strip ids an overlay may change in `grouping`, or null for every strip.
 * A layer target covers every strip inside it, nested layers included.
 */
export function overlayStripIds(overlay, grouping = null) {
  if (overlayOnEverything(overlay)) return null;
  const out = new Set();
  for (const item of overlay.targets) {
    const ref = parseRef(item);
    if (ref?.type === 'strip') out.add(ref.id);
    else if (ref?.type === 'layer') for (const stripId of stripIdsIn(findLayer(grouping, ref.id))) out.add(stripId);
  }
  return out;
}

/** Point an overlay at `targets` (refs); an empty list is everything. */
export function setOverlayTargets(state, groupingId, overlayId, targets = []) {
  return updateOverlay(state, groupingId, overlayId, { targets: cleanTargets(targets) });
}

/** Add one ref to an overlay's targets (an overlay on everything stays as it is). */
export function addOverlayTarget(state, groupingId, overlayId, ref) {
  const overlay = overlaysOf(state?.groupings?.find(item => item.id === groupingId)).find(item => item.id === overlayId);
  if (!overlay || overlayOnEverything(overlay)) return setOverlayTargets(state, groupingId, overlayId, [ref]);
  return setOverlayTargets(state, groupingId, overlayId, [...overlay.targets, ref]);
}

// Same state back when nothing changed, so callers can tell "refused" from "done".
function withOverlays(state, groupingId, change) {
  let touched = false;
  const groupings = (state?.groupings || []).map(grouping => {
    if (grouping.id !== groupingId) return grouping;
    const current = overlaysOf(grouping);
    const next = change(current);
    if (!next || next === current) return grouping;
    touched = true;
    const { overlays: _gone, ...rest } = grouping;
    // With comp columns the change is copied into the active column's cells and
    // the shared rows (a new overlay is a new row, a move moves rows).
    return harvestColumn({ ...rest, ...overlaysField(next) });
  });
  return touched ? { ...state, groupings } : state;
}

/**
 * Add an overlay at the top of a grouping. `overlay` needs a `picture`; name,
 * amount, blend and hidden are optional. Returns `{ state, overlayId }`, with
 * the same state and a null id when the grouping is missing or already holds
 * MAX_OVERLAYS.
 */
export function addOverlay(state, groupingId, overlay = {}, { palette = '' } = {}) {
  const grouping = state?.groupings?.find(item => item.id === groupingId);
  if (!grouping || overlayRowCount(grouping) >= MAX_OVERLAYS) return { state, overlayId: null };
  const id = freshOverlayId(recordOverlayIds(state));
  const picture = normalizePlacedLook(overlay.picture);
  const made = normalizeOverlay({ ...overlay, id, picture, name: text(overlay.name) || overlayDefaultName(picture, palette) });
  return { state: withOverlays(state, groupingId, list => [made, ...list]), overlayId: id };
}

/** Change one overlay. `patch` may hold picture, name, amount, blend, hidden, effects (the whole set). */
export function updateOverlay(state, groupingId, overlayId, patch = {}) {
  return withOverlays(state, groupingId, list => {
    const at = list.findIndex(overlay => overlay.id === overlayId);
    if (at < 0) return list;
    const current = list[at];
    const next = normalizeOverlay({
      ...current, ...patch, id: current.id,
      targets: patch.targets !== undefined ? patch.targets : current.targets,
      name: patch.name !== undefined ? (text(patch.name) || current.name) : current.name,
    });
    if (JSON.stringify(next) === JSON.stringify(current)) return list;
    return list.map((overlay, index) => (index === at ? next : overlay));
  });
}

export function removeOverlay(state, groupingId, overlayId) {
  const removed = withOverlays(state, groupingId, list => (list.some(overlay => overlay.id === overlayId)
    ? list.filter(overlay => overlay.id !== overlayId) : list));
  if (removed === state) return state;
  // A removed overlay is a removed ROW: its cell goes from every column.
  return { ...removed, groupings: removed.groupings.map(grouping => (grouping.id === groupingId && hasColumns(grouping) ? dropRow(grouping, overlayId) : grouping)) };
}

/** Move an overlay to position `toIndex` (0 is the top). */
export function moveOverlay(state, groupingId, overlayId, toIndex) {
  return withOverlays(state, groupingId, list => {
    const from = list.findIndex(overlay => overlay.id === overlayId);
    if (from < 0) return list;
    const to = Math.max(0, Math.min(list.length - 1, Math.round(Number(toIndex) || 0)));
    if (to === from) return list;
    const next = list.filter(overlay => overlay.id !== overlayId);
    next.splice(to, 0, list[from]);
    return next;
  });
}

export function setOverlayHidden(state, groupingId, overlayId, hidden) {
  return updateOverlay(state, groupingId, overlayId, { hidden: hidden === true });
}

/** Locked: its frame stays where it is on the artwork (no drag, size or nudge) until unlocked. */
export function setOverlayLocked(state, groupingId, overlayId, locked) {
  return updateOverlay(state, groupingId, overlayId, { locked: locked === true });
}

/**
 * Solo: show this overlay and hide every other one. A second solo on an
 * overlay that is already the only one showing shows them all again.
 */
export function soloOverlay(state, groupingId, overlayId) {
  return withOverlays(state, groupingId, list => {
    if (!list.some(overlay => overlay.id === overlayId)) return list;
    const alone = list.every(overlay => overlay.hidden === (overlay.id !== overlayId));
    return list.map(overlay => ({ ...overlay, hidden: alone ? false : overlay.id !== overlayId }));
  });
}

// ---- mixing

// The picture under every LED of the strips, in strip order, as one flat list
// of `{ rgb, level }` (null outside the frame). `sampleAt(point)` samples one
// artwork point. With "alike on sides" and the piece's symmetry, sides 2..n
// take side 1's samples through the same plan and stretch the preview uses,
// so an overlay agrees with the placed look itself.
function pictureSamples(picture, strips, symmetry, sampleAt) {
  const samples = [];
  for (const strip of strips) {
    (strip.pixels || []).forEach((point, index) => {
      const sampling = flippedPatternCoordinates(strip, index);
      const at = sampling ? { x: sampling.patternX, y: sampling.patternY } : point;
      samples.push(Number.isFinite(at?.x) && Number.isFinite(at?.y) ? sampleAt(at) : null);
    });
  }
  if (!picture.alikeOnSides || !symmetry) return samples;
  const runs = planSymmetrySides({ symmetry, strips });
  const lead = runs[0];
  if (!lead || !lead.length) return samples;
  const source = lead.spans.flatMap(span => samples.slice(span.offset, span.offset + span.length));
  for (const run of runs.slice(1)) {
    if (!run.length) continue;
    let k = 0;
    for (const span of run.spans) {
      for (let i = 0; i < span.length; i += 1, k += 1) {
        const logical = run.flip ? run.length - 1 - k : k;
        samples[span.offset + i] = source[mirrorSourceIndex(logical, run.length, source.length)];
      }
    }
  }
  return samples;
}

const lerpSample = (a, b, w) => (a && b
  ? { rgb: [0, 1, 2].map(i => a.rgb[i] + (b.rgb[i] - a.rgb[i]) * w), level: a.level + (b.level - a.level) * w }
  : a || b);

/**
 * `sampleAt(t)` for one overlay: every LED's picture at `t` seconds with its
 * effects (Slow, Soften, Hue, Tint) but before Trails. With `loopSeconds` (a
 * recording) and effects set, the picture's time wraps to the loop and the
 * loop closes (overlayLoopPlan): its speed nudged to whole passes, or its last
 * second crossfaded into its first.
 */
export function overlaySampler(overlay, strips, { symmetry = null, loopSeconds = 0 } = {}) {
  const picture = overlay.picture;
  const effects = overlay.effects || null;
  const offsets = softenOffsets(effects, picture.frame);
  const recolour = colourEffects(effects);
  const raw = t => pictureSamples(picture, strips, symmetry,
    at => sampleWithEffects((point, time) => placedLookSample(picture, point, time), at, t, effects, offsets));
  const processed = recolour ? t => raw(t).map(recolour) : raw;
  // A live tab has no time of its own: a recording for the card cannot replay
  // it, so it adds nothing there. Record in Overlay options keeps it as a clip.
  if (picture.mode === 'live' && loopSeconds > 0) return t => processed(t).map(() => null);
  // A clip always closes its loop: it runs on its own length, which the
  // recording's seconds rarely hold a whole number of times.
  const isClip = picture.mode === 'media' || picture.mode === 'loop' || picture.mode === 'take';
  if (!(loopSeconds > 0) || !(hasOverlayEffects(overlay) || isClip)) return processed;
  const L = loopSeconds;
  const length = picture.mode === 'loop' ? OVERLAY_LOOP_SECONDS : picture.mode === 'take' ? takePeriodSeconds(picture) : mediaDurationSeconds(picture.media);
  const passesPerSecond = isClip ? (effects?.slow ?? 1) / Math.max(0.001, length) : (picture.speed || 0) * (effects?.slow ?? 1);
  const plan = overlayLoopPlan(passesPerSecond, L);
  return t => {
    const at = ((t % L) + L) % L;
    const now = processed(at * plan.scale);
    if (!plan.crossfade || at < L - plan.crossfade) return now;
    const w = (at - (L - plan.crossfade)) / plan.crossfade;
    const head = processed((at - L) * plan.scale);
    return now.map((sample, index) => lerpSample(sample, head[index], w));
  };
}

const trailKey = (overlay, strips) => JSON.stringify([overlayPictureKey(overlay.picture), overlay.effects || null, overlay.targets || null,
  strips.map(strip => [strip.id, strip.pixels?.length || 0])]);

/** The overlay's samples at `t`, trailed through `trails` (createOverlayTrails) when it has Trails. */
function overlaySamplesAt(overlay, strips, t, { symmetry, trails, loopSeconds }) {
  const sampleAt = overlaySampler(overlay, strips, { symmetry, loopSeconds });
  if (!trails || !(overlay.effects?.trails > 0)) return sampleAt(t);
  return trails.stepper(overlay.id, trailKey(overlay, strips), overlay.effects.trails).advance(t, sampleAt);
}

const showingOverlays = overlays => (overlays || []).map(overlay => normalizeOverlay(overlay))
  .filter(overlay => overlay && !overlay.hidden && overlay.amount > 0);

/**
 * Run the trails of every showing overlay through one whole loop before a
 * recording starts, so its first frame carries the trail its last frame
 * leaves and the loop has no seam. `trails` is the recording's own memory.
 */
export function preRollOverlayTrails({ overlays = [], strips = [], symmetry = null, trails, loopSeconds, fps } = {}) {
  if (!trails || !(loopSeconds > 0) || !(fps > 0)) return;
  const list = (strips || []).filter(Boolean);
  const frames = Math.round(loopSeconds * fps);
  for (const overlay of showingOverlays(overlays)) {
    if (!(overlay.effects?.trails > 0)) continue;
    for (let frame = -frames; frame < 0; frame += 1) {
      overlaySamplesAt(overlay, list, frame / fps, { symmetry, trails, loopSeconds });
    }
  }
}

export { createOverlayTrails };

const channel = value => Math.max(0, Math.min(255, Math.round(value)));

function mixOne(base, sample, overlay) {
  const a = overlay.amount;
  if (!sample || a <= 0) return base;
  const from = base || { r: 0, g: 0, b: 0 };
  const [r, g, b] = sample.rgb;
  if (overlay.blend === 'add') {
    return { ...from, r: channel(from.r + r * a), g: channel(from.g + g * a), b: channel(from.b + b * a) };
  }
  if (overlay.blend === 'shape') {
    const k = 1 - a + a * sample.level;
    return { ...from, r: channel(from.r * k), g: channel(from.g * k), b: channel(from.b * k) };
  }
  return { ...from, r: channel(from.r * (1 - a) + r * a), g: channel(from.g * (1 - a) + g * a), b: channel(from.b * (1 - a) + b * a) };
}

/**
 * The strip patterns with the overlays laid over them, at time `t` (seconds).
 * `baseByStrip` is the canvas's Map (strip id -> { leds, avgR, avgG, avgB });
 * `strips` are the strips that are showing, in their usual order, each with
 * `pixels`. Returns a new Map of the same shape; the input is not changed.
 * An LED the base frame does not have stays empty unless an overlay lights it.
 * `grouping` resolves layer targets; without it only strip targets count.
 * `stripOf(strip, index)` names the real strip of an LED when `strips` are
 * stand-ins (the Patterns drawing samples points along a segment).
 * Effects (lib/overlayEffects.js) apply to each picture before it mixes.
 * `trails` (createOverlayTrails) is the memory Trails needs; without it an
 * overlay shows no trail (the still drawings in Patterns). `loopSeconds`, for
 * a recording, closes the loop of an overlay with effects.
 * `stripCurve` (lib/overlayStripColour.js), for a strip that plays raw values,
 * adds `stripLeds` beside `leds`: the same mix with each picture's colours
 * converted for the LEDs. `leds` is always what the screen shows.
 */
export function mixOverlays({
  baseByStrip = null, overlays = [], strips = [], t = 0, symmetry = null, grouping = null, stripOf = null, trails = null, loopSeconds = 0, stripCurve = null,
} = {}) {
  const list = (strips || []).filter(Boolean);
  const read = baseByStrip && typeof baseByStrip.get === 'function' ? id => baseByStrip.get(id) : () => null;
  const flat = [];
  const onStrip = stripCurve ? [] : null; // the same LEDs as the strip should get them
  const owner = []; // the strip id of each LED in `flat`
  for (const strip of list) {
    const under = read(strip.id);
    const leds = under?.leds;
    const underStrip = under?.stripLeds || leds;
    const count = strip.pixels?.length || 0;
    for (let index = 0; index < count; index += 1) {
      flat.push(Array.isArray(leds) ? leds[index] : undefined);
      onStrip?.push(Array.isArray(underStrip) ? underStrip[index] : undefined);
      owner.push(stripOf ? stripOf(strip, index) : strip.id);
    }
  }
  const showing = showingOverlays(overlays);
  trails?.keep?.(new Set(showing.map(overlay => overlay.id)));
  // Bottom first: the last overlay listed is laid down first, the top one last.
  for (let at = showing.length - 1; at >= 0; at -= 1) {
    const overlay = showing[at];
    const samples = overlaySamplesAt(overlay, list, t, { symmetry, trails, loopSeconds });
    // A targeted overlay changes only the LEDs of its strips.
    const only = overlayStripIds(overlay, grouping);
    for (let index = 0; index < flat.length; index += 1) {
      if (only && !only.has(owner[index])) continue;
      const sample = samples[index];
      flat[index] = mixOne(flat[index], sample, overlay);
      if (onStrip) onStrip[index] = mixOne(onStrip[index], sample && { rgb: throughStripCurve(sample.rgb, stripCurve), level: sample.level }, overlay);
    }
  }
  const out = new Map();
  let offset = 0;
  for (const strip of list) {
    const count = strip.pixels?.length || 0;
    const leds = flat.slice(offset, offset + count);
    const stripLeds = onStrip?.slice(offset, offset + count);
    offset += count;
    const { stripLeds: _before, ...under } = read(strip.id) || {};
    const lit = leds.filter(Boolean);
    const avg = key => (lit.length ? Math.round(lit.reduce((sum, led) => sum + (Number(led[key]) || 0), 0) / lit.length) : 0);
    out.set(strip.id, { ...under, id: strip.id, leds, ...(stripLeds ? { stripLeds } : {}), avgR: avg('r'), avgG: avg('g'), avgB: avg('b') });
  }
  // Strips the base had but that are not showing keep their frame.
  if (baseByStrip && typeof baseByStrip.forEach === 'function') {
    baseByStrip.forEach((frame, id) => { if (!out.has(id)) out.set(id, frame); });
  }
  return out;
}
