import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineMoments, timelineStateAt } from './timeline.js';
import { normalizeGroupings, addGrouping, addLayer, setLayerLook, swatchOf } from './groupings.js';
import { timelinePreviewPlan, mixFrames, mixLed, planSourcesKey, resolvedGroupingForSource, stripLayerMap } from './timelinePreview.js';

function build() {
  let g = normalizeGroupings(null, [{ id: 's1' }, { id: 's2' }]);
  const grouping = g.groupings[0];
  const layers = grouping.layers.map(l => l.id);
  return { g, grouping, layers };
}

const entry = (id, extra = {}) => ({ id, type: 'comp', groupingId: 'x', enabled: true, dwellSeconds: 10, ...extra });

function setup() {
  const g = normalizeGroupings({ version: 3, activeId: 'x', groupings: [{ id: 'x', name: 'X', layers: [
    { id: 'l1', name: 'One', children: [{ stripId: 's1' }], look: { swatchId: 'ember' } },
    { id: 'l2', name: 'Two', children: [{ stripId: 's2' }], look: { swatchId: 'ocean' } },
  ] }] }, [{ id: 's1' }, { id: 's2' }]);
  return g;
}

test('a steady moment renders one picture at full scale', () => {
  const g = setup();
  const { moments } = timelineMoments([entry('a'), entry('b')], { fadeMs: 1000 }, { groupings: g });
  const state = timelineStateAt(moments, 5000);
  const plan = timelinePreviewPlan(moments, state, 5000);
  assert.equal(plan.a, null);
  assert.equal(plan.mix.kind, 'none');
  assert.equal(plan.scale, 1);
  assert.equal(plan.b.kind, 'comp');
});

test('a layer change mixes only that layer, from the old swatch', () => {
  const g = setup();
  const { moments } = timelineMoments([entry('a', { changes: [{ id: 'c1', at: 20, layerId: 'l1', swatchId: 'gold', fadeMs: 4000 }] })], { fadeMs: 0 }, { groupings: g });
  const state = timelineStateAt(moments, 4000);
  const plan = timelinePreviewPlan(moments, state, 4000);
  assert.equal(plan.mix.kind, 'layers');
  assert.equal(plan.a.swatches.l1, 'ember');
  assert.equal(plan.b.swatches.l1, 'gold');
  assert.equal(plan.b.swatches.l2, 'ocean');
  assert.ok(plan.mix.amounts.l1 > 0 && plan.mix.amounts.l1 < 255);
  assert.equal(plan.mix.amounts.l2, 255);
});

test('different comps hold the outgoing picture and mix over it', () => {
  const g = setup();
  const list = [entry('a'), { id: 'p', type: 'pattern', patternId: 'ocean', enabled: true, dwellSeconds: 10, fade: { ms: 4000, kind: 'blend' } }];
  const { moments } = timelineMoments(list, { fadeMs: 1000 }, { groupings: g });
  const state = timelineStateAt(moments, 11000);
  const plan = timelinePreviewPlan(moments, state, 11000);
  assert.equal(plan.mix.kind, 'picture');
  assert.equal(plan.tA, 10);
  assert.equal(plan.a.kind, 'comp');
  assert.equal(plan.b.kind, 'pattern');
  // done mixing: only one picture
  const done = timelinePreviewPlan(moments, timelineStateAt(moments, 15000), 15000);
  assert.equal(done.a, null);
});

test('through dark scales and swaps halfway', () => {
  const g = setup();
  const list = [entry('a'), { id: 'p', type: 'pattern', patternId: 'ocean', enabled: true, dwellSeconds: 10, fade: { ms: 4000, kind: 'dark' } }];
  const { moments } = timelineMoments(list, {}, { groupings: g });
  const early = timelinePreviewPlan(moments, timelineStateAt(moments, 11000), 11000);
  assert.equal(early.b.kind, 'comp');
  assert.ok(early.scale < 1 && early.scale > 0);
  const late = timelinePreviewPlan(moments, timelineStateAt(moments, 13000), 13000);
  assert.equal(late.b.kind, 'pattern');
  const mid = timelinePreviewPlan(moments, timelineStateAt(moments, 12000), 12000);
  assert.equal(mid.scale, 0);
});

test('brightness level scales the picture', () => {
  const g = setup();
  const { moments } = timelineMoments([entry('a', { brightness: [{ at: 0, level: 40 }] })], {}, { groupings: g });
  const plan = timelinePreviewPlan(moments, timelineStateAt(moments, 1000), 1000);
  assert.equal(plan.scale, 0.4);
});

test('mixLed', () => {
  assert.deepEqual(mixLed({ r: 200, g: 0, b: 0 }, { r: 0, g: 100, b: 0 }, 0.5), { r: 100, g: 50, b: 0 });
  const b = { r: 10, g: 20, b: 30 };
  assert.equal(mixLed(null, b, 0, 1), b);
  assert.deepEqual(mixLed(null, { r: 100, g: 100, b: 100 }, 0, 0.5), { r: 50, g: 50, b: 50 });
  assert.equal(mixLed(undefined, undefined, 0.5), undefined);
});

test('mixFrames weighs per layer and per picture', () => {
  const a = new Map([['s1', { leds: [{ r: 200, g: 0, b: 0 }] }], ['s2', { leds: [{ r: 200, g: 0, b: 0 }] }]]);
  const b = new Map([['s1', { leds: [{ r: 0, g: 200, b: 0 }] }], ['s2', { leds: [{ r: 0, g: 200, b: 0 }] }]]);
  const layers = new Map([['s1', 'l1'], ['s2', 'l2']]);
  const mixed = mixFrames(a, b, { scale: 1, mix: { kind: 'layers', amounts: { l1: 0, l2: 255 } } }, layers);
  assert.deepEqual([mixed.get('s1').leds[0].r, mixed.get('s1').leds[0].g], [200, 0]);
  assert.deepEqual([mixed.get('s2').leds[0].r, mixed.get('s2').leds[0].g], [0, 200]);
  const pic = mixFrames(a, b, { scale: 0.5, mix: { kind: 'picture', amount: 128 } }, layers);
  assert.equal(pic.get('s1').leds[0].r, Math.round(200 * (1 - 128 / 255) * 0.5));
  assert.equal(mixFrames(a, b, { scale: 1, mix: { kind: 'none' } }, layers), b);
});

test('the resolved grouping carries the swatch of each layer; strips map to layers', () => {
  const g = setup();
  const resolved = resolvedGroupingForSource(g, { kind: 'comp', groupingId: 'x', swatches: { l1: 'gold' } });
  const l1 = resolved.layers.find(l => l.id === 'l1');
  assert.equal(l1.look.patternId, swatchOf(g, 'gold').patternId);
  assert.equal(stripLayerMap(resolved).get('s2'), 'l2');
  assert.notEqual(planSourcesKey({ a: null, b: { kind: 'plain' } }), planSourcesKey({ a: null, b: { kind: 'comp' } }));
});

test('a layer mix holds the outgoing layer still at the instant the change began', () => {
  const g = setup();
  const { moments } = timelineMoments([entry('a', { changes: [{ id: 'c1', at: 20, layerId: 'l1', swatchId: 'gold', fadeMs: 4000 }] })], { fadeMs: 0 }, { groupings: g });
  const plan = timelinePreviewPlan(moments, timelineStateAt(moments, 4000), 4000);
  assert.equal(plan.tA, 2);
  assert.equal(plan.tB, 4);
  const later = timelinePreviewPlan(moments, timelineStateAt(moments, 5000), 5000);
  assert.equal(later.tA, 2);
});
