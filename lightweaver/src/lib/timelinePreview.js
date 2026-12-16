// What the Layout canvas shows while the Timeline is engaged (docs/timeline.md,
// section 3). Pure: given the evaluator's state for an instant it says which
// (at most two) pictures to render, and mixes the two frames it gets back.
//
//   plan = timelinePreviewPlan(moments, state, tMs)
//     b   the incoming (or only) picture: a source
//     a   the outgoing picture, or null when nothing mixes
//     mix { kind: 'none' } | { kind: 'picture', amount } | { kind: 'layers', amounts: { [layerId]: amount } }
//     scale  0..1, the brightness level and a dark fade's scale
//     tA, tB seconds to render each picture at (A is held still: where the
//        transition began, never the present)
//   A source is { kind: 'comp', groupingId, swatches: { [layerId]: swatchId } },
//   { kind: 'pattern', patternId, groupingId } or { kind: 'plain' } (a saved
//   look or a recording, which Studio cannot draw itself: the open arrangement).

import { groupingLines, normalizeGroupings, resolveGrouping, setLayerLook } from './groupings.js';
import { layerTransitionStartMs, momentState } from './timeline.js';

const swatchMap = (layers, pick) => Object.fromEntries(
  Object.entries(layers || {}).map(([layerId, layer]) => [layerId, pick(layer)]).filter(([, swatchId]) => swatchId),
);

export function momentSource(moment, swatches = {}) {
  if (!moment) return { kind: 'plain' };
  if (moment.type === 'comp') return { kind: 'comp', groupingId: moment.groupingId, swatches };
  if (moment.type === 'pattern') return { kind: 'pattern', patternId: moment.entry?.patternId, groupingId: moment.entry?.groupingId || null };
  return { kind: 'plain', groupingId: moment.entry?.groupingId || null };
}

export function timelinePreviewPlan(moments, state, tMs) {
  if (!state || !moments?.[state.index]) return null;
  const moment = moments[state.index];
  const seconds = tMs / 1000;
  const plan = {
    a: null, b: momentSource(moment, swatchMap(state.layers, layer => layer.swatchId)),
    mix: { kind: 'none' }, scale: state.brightnessLevel / 100, tA: seconds, tB: seconds,
  };
  const out = state.outgoingIndex >= 0 ? moments[state.outgoingIndex] : null;
  // A layer change mixes inside a steady Moment as well as a same-comp fade.
  const layerMixing = (state.mode === 'layers' || state.mode === 'steady')
    && Object.values(state.layers).some(layer => layer.fromSwatchId);
  if (layerMixing) {
    plan.a = momentSource(moment, swatchMap(state.layers, layer => layer.fromSwatchId || layer.swatchId));
    // The card mixes from a still copy of the old layer: picture A is held at
    // the instant the layer's transition began. Layers that mix together share
    // the one A picture, so it is held at the latest of their starts.
    const mixing = Object.entries(state.layers).filter(([, layer]) => layer.fromSwatchId).map(([layerId]) => layerTransitionStartMs(moment, layerId, state.localMs));
    plan.tA = (tMs - state.localMs + Math.max(...mixing)) / 1000;
    plan.mix = { kind: 'layers', amounts: Object.fromEntries(Object.entries(state.layers).map(([id, layer]) => [id, layer.amount])) };
  } else if (state.mode === 'held' && out && state.pictureAmount < 255) {
    const ending = momentState(moments, state.outgoingIndex, out.lengthMs);
    plan.a = momentSource(out, swatchMap(ending.layers, layer => layer.swatchId));
    plan.tA = (tMs - state.localMs) / 1000;
    plan.mix = { kind: 'picture', amount: state.pictureAmount };
  } else if (state.mode === 'dark') {
    plan.scale *= state.darkScale / 255;
    if (state.showing === 'out' && out) {
      const playing = momentState(moments, state.outgoingIndex, Math.min(state.outgoingLocalMs, out.lengthMs));
      plan.b = momentSource(out, swatchMap(playing.layers, layer => layer.swatchId));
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
  let next = state;
  if (source?.kind === 'comp') {
    for (const [layerId, swatchId] of Object.entries(source.swatches || {})) {
      next = setLayerLook(next, base.id, layerId, { swatchId });
    }
  }
  return resolveGrouping(next, next.groupings.find(item => item.id === base.id));
}

/** Strip id -> player layer id, for the strips a layer change can reach. */
export function stripLayerMap(grouping) {
  const map = new Map();
  for (const { layer, stripIds } of groupingLines(grouping).players) for (const id of stripIds) map.set(id, layer.id);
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

/**
 * The frame to draw. `frameB` and `frameA` are Maps of strip id -> { leds }.
 * `layerOfStrip` (Map) says which layer a strip belongs to, for a layer mix.
 */
export function mixFrames(frameA, frameB, plan, layerOfStrip = new Map()) {
  if (!frameB) return frameB;
  const scale = plan?.scale ?? 1;
  const mix = plan?.mix || { kind: 'none' };
  if ((mix.kind === 'none' || !frameA) && scale === 1) return frameB;
  const out = new Map();
  for (const [id, strip] of frameB) {
    let aWeight = 0;
    if (frameA && mix.kind === 'picture') aWeight = 1 - mix.amount / 255;
    else if (frameA && mix.kind === 'layers') {
      const amount = mix.amounts[layerOfStrip.get(id)];
      aWeight = amount === undefined ? 0 : 1 - amount / 255;
    }
    const aLeds = frameA?.get(id)?.leds;
    const leds = Array.from(strip.leds || [], (led, index) => mixLed(aWeight > 0 ? aLeds?.[index] : null, led, aWeight, scale));
    const lit = leds.filter(Boolean);
    const mean = key => (lit.length ? Math.round(lit.reduce((sum, led) => sum + led[key], 0) / lit.length) : 0);
    out.set(id, { ...strip, leds, avgR: mean('r'), avgG: mean('g'), avgB: mean('b') });
  }
  return out;
}
