// What the Layout canvas shows while the Timeline is engaged (docs/timeline.md,
// section 3). Pure: given the evaluator's state for an instant it says which
// (at most two) pictures to render, and mixes the two frames it gets back.
//
//   plan = timelinePreviewPlan(moments, state, tMs)
//     b   the incoming (or only) picture: a source
//     a   the outgoing picture, or null when nothing mixes
//     mix { kind: 'none' } | { kind: 'picture', amount, shape } | { kind: 'layers', amounts: { [layerId]: amount }, shapes }
//        shape is { kind: 'blend' | 'wipe' | 'dissolve', dir }: how the amount
//        spreads over the lights (lightAmount in timeline.js)
//     scale  0..1, the brightness level and a dark fade's scale
//     tA, tB seconds to render each picture at (A is held still: where the
//        transition began, never the present)
//   Pattern time follows the Moment's speed line (docs/timeline.md, section 3):
//   tA and tB are the loop time after each Moment's pace has been applied.
//   A source is { kind: 'comp', groupingId, swatches: { [layerId]: swatchId } },
//   { kind: 'pattern', patternId, groupingId }, { kind: 'look', lookId,
//   groupingId } (a saved look, drawn with its own section patterns) or
//   { kind: 'plain' } (a recording, which Studio cannot draw itself: the open
//   arrangement).

import { WHOLE_PIECE, allLayers, groupingLines, normalizeGroupings, resolveGrouping, setLayerLook, setStripLook } from './groupings.js';
import { layerTransitionStartMs, lightAmount, momentState, warpedMs } from './timeline.js';
import { mirrorSourceIndex } from './mirrorFrame.js';
import { columnView, firstColumnId, selectColumn } from './compColumns.js';

const swatchMap = (layers, pick) => Object.fromEntries(
  Object.entries(layers || {}).map(([layerId, layer]) => [layerId, pick(layer)]).filter(([, swatchId]) => swatchId),
);

export function momentSource(moment, swatches = {}) {
  if (!moment) return { kind: 'plain' };
  if (moment.type === 'comp') return { kind: 'comp', groupingId: moment.groupingId, ...(moment.columnId ? { columnId: moment.columnId } : {}), swatches };
  if (moment.type === 'pattern') return { kind: 'pattern', patternId: moment.entry?.patternId, groupingId: moment.entry?.groupingId || null };
  // A saved look: Studio draws its own section patterns (useTimelineFrame looks it up).
  if (moment.type === 'combo' && moment.entry?.lookId) return { kind: 'look', lookId: moment.entry.lookId, groupingId: moment.entry?.groupingId || null };
  return { kind: 'plain', groupingId: moment.entry?.groupingId || null };
}

/**
 * Pattern time, in ms, at the start of Moment `index` of pass `pass`: every
 * earlier Moment in the loop has run for its whole length at its own pace, so
 * a layer that is the same in two Moments does not jump at the boundary.
 */
export function patternTimeAtMomentStart(moments, index, pass = 0) {
  const whole = moment => warpedMs(moment.speed, moment.lengthMs);
  const loop = moments.reduce((sum, moment) => sum + whole(moment), 0);
  let before = 0;
  for (let k = 0; k < index; k += 1) before += whole(moments[k]);
  return pass * loop + before;
}

export function timelinePreviewPlan(moments, state, tMs) {
  if (!state || !moments?.[state.index]) return null;
  const moment = moments[state.index];
  const base = patternTimeAtMomentStart(moments, state.index, state.pass || 0);
  const patternNow = (base + state.clockMs) / 1000;
  const plan = {
    a: null, b: momentSource(moment, swatchMap(state.layers, layer => layer.swatchId)),
    mix: { kind: 'none' }, scale: state.brightnessLevel / 100, tA: patternNow, tB: patternNow,
  };
  const out = state.outgoingIndex >= 0 ? moments[state.outgoingIndex] : null;
  // A layer change that comes while a held picture is still mixing (a fade
  // from a different comp, a pattern, a recording or a saved look) does not
  // mix on the card: it is applied to the zone at once, under the held
  // picture, and no layer mix is started for it, so it is still not mixing
  // once the held picture has gone (main.cpp timelineApplyDueCues,
  // `if (!timelineHeldActive) timelineStartZoneMix`). The preview shows the
  // same: such a layer is simply its new swatch. Studio's preview only plays
  // Moments' own fades (timelineStateAt), never a goto's override.
  const heldUntilMs = state.outgoingIndex >= 0 && !state.sameComp && ['blend', 'wipe', 'dissolve'].includes(state.kind)
    ? moment.fadeMs : 0;
  const layers = Object.fromEntries(Object.entries(state.layers || {}).map(([layerId, layer]) => {
    if (!layer.fromSwatchId || !(heldUntilMs > 0)) return [layerId, layer];
    const startedMs = layerTransitionStartMs(moment, layerId, state.localMs);
    return [layerId, startedMs > 0 && startedMs < heldUntilMs ? { ...layer, fromSwatchId: null, amount: 255 } : layer];
  }));
  // A layer change mixes inside a steady Moment as well as a same-comp fade.
  const layerMixing = (state.mode === 'layers' || state.mode === 'steady')
    && Object.values(layers).some(layer => layer.fromSwatchId);
  if (layerMixing) {
    plan.a = momentSource(moment, swatchMap(layers, layer => layer.fromSwatchId || layer.swatchId));
    // The card mixes from a still copy of the old layer: picture A is held at
    // the instant the layer's transition began. Layers that mix together share
    // the one A picture, so it is held at the latest of their starts.
    const mixing = Object.entries(layers).filter(([, layer]) => layer.fromSwatchId).map(([layerId]) => layerTransitionStartMs(moment, layerId, state.localMs));
    plan.tA = (base + warpedMs(moment.speed, Math.max(...mixing))) / 1000;
    plan.mix = {
      kind: 'layers',
      amounts: Object.fromEntries(Object.entries(layers).map(([id, layer]) => [id, layer.amount])),
      shapes: Object.fromEntries(Object.entries(layers).map(([id, layer]) => [id, { kind: layer.kind || 'blend', dir: layer.dir || 'forward' }])),
    };
  } else if (state.mode === 'held' && out && state.pictureAmount < 255) {
    const ending = momentState(moments, state.outgoingIndex, out.lengthMs);
    plan.a = momentSource(out, swatchMap(ending.layers, layer => layer.swatchId));
    plan.tA = base / 1000;
    plan.mix = { kind: 'picture', amount: state.pictureAmount, shape: { kind: state.kind === 'wipe' || state.kind === 'dissolve' ? state.kind : 'blend', dir: state.dir || 'forward' } };
  } else if (state.mode === 'dark') {
    plan.scale *= state.darkScale / 255;
    if (state.showing === 'out' && out) {
      const playing = momentState(moments, state.outgoingIndex, Math.min(state.outgoingLocalMs, out.lengthMs));
      plan.b = momentSource(out, swatchMap(playing.layers, layer => layer.swatchId));
      // The outgoing Moment plays on at the pace it ended on.
      plan.tB = (base + state.outgoingClockMs - warpedMs(out.speed, out.lengthMs)) / 1000;
    }
  }
  return plan;
}

/** A key that changes only when the pictures to render change (not their time). */
export function planSourcesKey(plan) {
  if (!plan) return '';
  const part = source => (source ? JSON.stringify(source) : '');
  return `${part(plan.a)}|${part(plan.b)}`;
}

/** The arrangement a source plays on, with each layer's look set to the source's swatch and everything resolved. */
export function resolvedGroupingForSource(groupingsState, source) {
  const state = normalizeGroupings(groupingsState);
  const wanted = source?.groupingId;
  const base = state.groupings.find(item => item.id === wanted) || state.groupings.find(item => item.id === state.activeId) || state.groupings[0];
  if (!base) return null;
  // A comp of an arrangement with columns shows its own comp (column). A comp
  // Moment that names none plays the first comp, as on the card
  // (compColumns.setCellLook, columnView), never whichever comp is open now.
  // A pattern Moment plays its pattern on every line of its arrangement: each
  // layer that is not a mirror, and each strip with a look of its own, takes
  // the pattern (a mirror keeps copying its source).
  const drawn = source?.kind === 'comp' || source?.kind === 'pattern';
  const columnId = drawn ? source.columnId || firstColumnId(base) : null;
  let next = columnId ? selectColumn(state, base.id, columnId) : state;
  if (source?.kind === 'comp') {
    for (const [layerId, swatchId] of Object.entries(source.swatches || {})) {
      next = setLayerLook(next, base.id, layerId, { swatchId });
    }
  } else if (source?.kind === 'pattern' && source.patternId) {
    const view = (columnId ? columnView(next, base.id, columnId) : null) || next.groupings.find(item => item.id === base.id);
    for (const layer of allLayers(view?.layers || [])) {
      if (!layer.mirrorOf) next = setLayerLook(next, base.id, layer.id, { swatchId: source.patternId });
    }
    if (view?.whole) next = setLayerLook(next, base.id, WHOLE_PIECE, { swatchId: source.patternId });
    for (const stripId of Object.keys(view?.stripLooks || {})) next = setStripLook(next, base.id, stripId, null);
  }
  return resolveGrouping(next, (drawn ? columnView(next, base.id, columnId) : null) || next.groupings.find(item => item.id === base.id));
}

/** The lines a Wipe or Dissolve spreads over, from a resolved arrangement (see mixFrames). `order` is every strip id in wiring order. */
export function lightLines(grouping, order = null) {
  const lines = groupingLines(grouping, order);
  return {
    lines: new Map(lines.players.map(({ layer, stripIds }) => [layer.id, stripIds])),
    mirrors: lines.mirrors.map(({ stripIds, sourceStripIds, source, flip }) => ({ stripIds, sourceStripIds, sourceLayerId: source.id, flip })),
    order,
  };
}

/** Strip id -> player layer id, for the strips a layer change can reach. */
export function stripLayerMap(grouping, order = null) {
  const map = new Map();
  for (const { layer, stripIds } of groupingLines(grouping, order).players) for (const id of stripIds) map.set(id, layer.id);
  return map;
}

const clamp8 = value => Math.max(0, Math.min(255, Math.round(value)));
const channels = led => (led ? [Number(led.r) || 0, Number(led.g) || 0, Number(led.b) || 0] : [0, 0, 0]);

/** One LED: `a` weighs `aWeight` (0..1), `b` the rest, then everything times `scale`. Undefined stays undefined when it never lit. */
export function mixLed(a, b, aWeight, scale = 1) {
  if (!a && !b) return b;
  if (aWeight <= 0 && scale === 1) return b;
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  const w = Math.max(0, Math.min(1, aWeight));
  return {
    ...(b || a),
    r: clamp8((ar * w + br * (1 - w)) * scale),
    g: clamp8((ag * w + bg * (1 - w)) * scale),
    b: clamp8((ab * w + bb * (1 - w)) * scale),
  };
}

const shaped = shape => Boolean(shape && (shape.kind === 'wipe' || shape.kind === 'dissolve'));

// Where each light of each strip sits in a line, as a Map of strip id ->
// { start, n }: `start` is the line position of the strip's first light, `n`
// the number of lights in the whole line. Strips missing from the frame are
// skipped; a strip in two lines keeps its first.
function linePlaces(stripIds, frame, places = new Map(), key = null) {
  const present = stripIds.filter(id => frame.has(id));
  const n = present.reduce((sum, id) => sum + (frame.get(id)?.leds?.length || 0), 0);
  let start = 0;
  for (const id of present) {
    if (!places.has(id)) places.set(id, { start, n, key });
    start += frame.get(id)?.leds?.length || 0;
  }
  return places;
}

/**
 * The frame to draw. `frameB` and `frameA` are Maps of strip id -> { leds }.
 * `layerOfStrip` (Map) says which layer a strip belongs to, for a layer mix.
 *
 * A Wipe or Dissolve needs each light's place in a line (docs/timeline.md,
 * section 2). `lights` says where the lines are:
 *   lines   Map of layer id -> strip ids in play order (a layer's own lights)
 *   mirrors [{ stripIds, sourceStripIds, sourceLayerId, flip }] mirrored layers,
 *           whose lights show what their source's lights show
 *   order   every strip id in wiring order (the line for a held picture)
 * Left out, the frame's own strip order stands in for each.
 */
export function mixFrames(frameA, frameB, plan, layerOfStrip = new Map(), lights = null) {
  if (!frameB) return frameB;
  const scale = plan?.scale ?? 1;
  const mix = plan?.mix || { kind: 'none' };
  if ((mix.kind === 'none' || !frameA) && scale === 1) return frameB;
  const out = new Map();
  let places = null;
  let mirrorPlaces = null;
  if (frameA && mix.kind === 'picture' && shaped(mix.shape)) {
    places = linePlaces(lights?.order || [...frameB.keys()], frameB);
  } else if (frameA && mix.kind === 'layers') {
    places = new Map();
    const byLayer = new Map();
    for (const [stripId, layerId] of layerOfStrip) byLayer.set(layerId, [...(byLayer.get(layerId) || []), stripId]);
    for (const [layerId, ids] of byLayer) linePlaces(lights?.lines?.get(layerId) || ids, frameB, places, layerId);
    mirrorPlaces = new Map();
    for (const mirror of lights?.mirrors || []) {
      const twin = mirror.stripIds.filter(id => frameB.has(id));
      const m = twin.reduce((sum, id) => sum + (frameB.get(id)?.leds?.length || 0), 0);
      const length = (mirror.sourceStripIds || []).filter(id => frameB.has(id)).reduce((sum, id) => sum + (frameB.get(id)?.leds?.length || 0), 0);
      let start = 0;
      for (const id of twin) {
        mirrorPlaces.set(id, { start, m, flip: mirror.flip === true, layerId: mirror.sourceLayerId, length });
        start += frameB.get(id)?.leds?.length || 0;
      }
    }
  }
  const weightOf = (amount, shape, i, n) => (shaped(shape) ? 1 - lightAmount({ kind: shape.kind, dir: shape.dir, e: amount, i, n }) / 255 : 1 - amount / 255);
  for (const [id, strip] of frameB) {
    const aLeds = frameA?.get(id)?.leds;
    const place = places?.get(id) || null;
    const twin = mirrorPlaces?.get(id) || null;
    const weightAt = index => {
      if (!frameA) return 0;
      if (mix.kind === 'picture') {
        if (!shaped(mix.shape) || !place) return 1 - mix.amount / 255;
        return weightOf(mix.amount, mix.shape, place.start + index, place.n);
      }
      if (mix.kind === 'layers') {
        if (twin && mix.amounts[twin.layerId] !== undefined) {
          const shape = mix.shapes?.[twin.layerId];
          const length = twin.length;
          const j = twin.start + index;
          const at = mirrorSourceIndex(twin.flip ? twin.m - 1 - j : j, twin.m, length);
          return weightOf(mix.amounts[twin.layerId], shape, at, length);
        }
        const amount = mix.amounts[layerOfStrip.get(id)];
        if (amount === undefined) return 0;
        const shape = mix.shapes?.[layerOfStrip.get(id)];
        return place && shaped(shape) ? weightOf(amount, shape, place.start + index, place.n) : 1 - amount / 255;
      }
      return 0;
    };
    const leds = Array.from(strip.leds || [], (led, index) => {
      const aWeight = weightAt(index);
      return mixLed(aWeight > 0 ? aLeds?.[index] : null, led, aWeight, scale);
    });
    const lit = leds.filter(Boolean);
    const mean = key => (lit.length ? Math.round(lit.reduce((sum, led) => sum + led[key], 0) / lit.length) : 0);
    out.set(id, { ...strip, leds, avgR: mean('r'), avgG: mean('g'), avgB: mean('b') });
  }
  return out;
}
