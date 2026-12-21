import test from 'node:test';
import assert from 'node:assert/strict';
import { lightAmount, timelineMoments, timelineStateAt, warpedMs } from './timeline.js';
import { normalizeGroupings, addGrouping, addLayer, setLayerLook, swatchOf } from './groupings.js';
import { lightLines, patternTimeAtMomentStart, timelinePreviewPlan, mixFrames, mixLed, planSourcesKey, resolvedGroupingForSource, stripLayerMap } from './timelinePreview.js';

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

test('a layer change inside a fade from a different picture does not mix, as on the card', () => {
  // The card applies a change that comes while a held picture is mixing at
  // once, with no layer mix of its own, and starts none when the held picture
  // ends (main.cpp timelineApplyDueCues: `if (!timelineHeldActive)`).
  const g = setup();
  const list = [
    { id: 'p', type: 'pattern', patternId: 'ocean', enabled: true, dwellSeconds: 10 },
    entry('a', { fade: { ms: 4000, kind: 'blend' }, changes: [
      { id: 'c1', at: 20, layerId: 'l1', swatchId: 'gold', fadeMs: 4000 },
      { id: 'c2', at: 50, layerId: 'l2', swatchId: 'teal', fadeMs: 4000 },
    ] }),
  ];
  const { moments } = timelineMoments(list, { fadeMs: 1000 }, { groupings: g });
  // Inside the fade: the incoming picture already shows the new swatch.
  const during = timelinePreviewPlan(moments, timelineStateAt(moments, 13000), 13000);
  assert.equal(during.mix.kind, 'picture');
  assert.equal(during.b.swatches.l1, 'gold');
  // After the fade, the evaluator still has c1 mid-fade, but the card never
  // started that mix: l1 is simply gold. c2 came after the fade and mixes.
  const state = timelineStateAt(moments, 15500);
  assert.equal(state.mode, 'steady');
  assert.equal(state.layers.l1.fromSwatchId, 'ember');
  const after = timelinePreviewPlan(moments, state, 15500);
  assert.equal(after.mix.kind, 'layers');
  assert.equal(after.a.swatches.l1, 'gold');
  assert.equal(after.mix.amounts.l1, 255);
  assert.equal(after.a.swatches.l2, 'ocean');
  assert.equal(after.b.swatches.l2, 'teal');
  assert.ok(after.mix.amounts.l2 > 0 && after.mix.amounts.l2 < 255);
  assert.equal(after.tA, patternTimeAtMomentStart(moments, 1) / 1000 + 5);
  // With only the change that came under the fade, nothing mixes at all.
  const only = timelineMoments([list[0], entry('a', { fade: { ms: 4000, kind: 'blend' }, changes: [list[1].changes[0]] })], { fadeMs: 1000 }, { groupings: g }).moments;
  const quiet = timelinePreviewPlan(only, timelineStateAt(only, 15500), 15500);
  assert.equal(quiet.mix.kind, 'none');
  assert.equal(quiet.a, null);
  assert.equal(quiet.b.swatches.l1, 'gold');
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

test('a Looks Moment draws its own pattern on every layer of its arrangement, not the layers\' own looks', () => {
  const g = setup();
  const resolved = resolvedGroupingForSource(g, { kind: 'pattern', patternId: 'ocean', groupingId: 'x' });
  for (const id of ['l1', 'l2']) assert.equal(resolved.layers.find(l => l.id === id).look.patternId, 'ocean');
  const other = resolvedGroupingForSource(g, { kind: 'pattern', patternId: 'fire', groupingId: 'x' });
  assert.equal(other.layers.find(l => l.id === 'l1').look.patternId, 'fire');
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

const line = (strip, count, colour) => [strip, { leds: Array.from({ length: count }, () => ({ ...colour })) }];

test('a wipe over a held picture mixes each light by its place along the whole piece, in wiring order', () => {
  const red = { r: 200, g: 0, b: 0 };
  const green = { r: 0, g: 200, b: 0 };
  const a = new Map([line('s1', 4, red), line('s2', 3, red)]);
  const b = new Map([line('s1', 4, green), line('s2', 3, green)]);
  const plan = { scale: 1, mix: { kind: 'picture', amount: 128, shape: { kind: 'wipe', dir: 'forward' } } };
  // Wiring order runs s2 first: its lights are places 0..2 of 7.
  const mixed = mixFrames(a, b, plan, new Map(), { order: ['s2', 's1'] });
  const expected = (place) => Math.round(200 * (1 - lightAmount({ kind: 'wipe', dir: 'forward', e: 128, i: place, n: 7 }) / 255));
  assert.deepEqual(mixed.get('s2').leds.map(led => led.r), [0, 1, 2].map(expected));
  assert.deepEqual(mixed.get('s1').leds.map(led => led.r), [3, 4, 5, 6].map(expected));
  assert.ok(mixed.get('s2').leds[0].r < mixed.get('s1').leds[3].r, 'the wipe has reached the first lights further');
  // Without an order the frame's own order stands in.
  const plain = mixFrames(a, b, plan, new Map());
  assert.deepEqual(plain.get('s1').leds.map(led => led.r), [0, 1, 2, 3].map(expected));
  // A blend shape is the old whole-picture mix.
  const blend = mixFrames(a, b, { scale: 1, mix: { kind: 'picture', amount: 128, shape: { kind: 'blend', dir: 'forward' } } }, new Map());
  assert.equal(blend.get('s1').leds[0].r, Math.round(200 * (1 - 128 / 255)));
});

test('a layer wipe runs along the layer in play order, and a mirrored copy follows its source', () => {
  const red = { r: 200, g: 0, b: 0 };
  const green = { r: 0, g: 200, b: 0 };
  const a = new Map([line('s1', 3, red), line('s2', 3, red), line('t1', 6, red)]);
  const b = new Map([line('s1', 3, green), line('s2', 3, green), line('t1', 6, green)]);
  const layerOf = new Map([['s1', 'l1'], ['s2', 'l1']]);
  const lights = { lines: new Map([['l1', ['s1', 's2']]]), mirrors: [{ stripIds: ['t1'], sourceStripIds: ['s1', 's2'], sourceLayerId: 'l1', flip: false }], order: null };
  const plan = { scale: 1, mix: { kind: 'layers', amounts: { l1: 128 }, shapes: { l1: { kind: 'wipe', dir: 'forward' } } } };
  const mixed = mixFrames(a, b, plan, layerOf, lights);
  const r = (place) => Math.round(200 * (1 - lightAmount({ kind: 'wipe', dir: 'forward', e: 128, i: place, n: 6 }) / 255));
  assert.deepEqual(mixed.get('s1').leds.map(led => led.r), [0, 1, 2].map(r));
  assert.deepEqual(mixed.get('s2').leds.map(led => led.r), [3, 4, 5].map(r));
  assert.deepEqual(mixed.get('t1').leds.map(led => led.r), [0, 1, 2, 3, 4, 5].map(r), 'twin of the same length shows what its source shows');
  const flipped = mixFrames(a, b, plan, layerOf, { ...lights, mirrors: [{ ...lights.mirrors[0], flip: true }] });
  assert.deepEqual(flipped.get('t1').leds.map(led => led.r), [5, 4, 3, 2, 1, 0].map(r));
});

test('lightLines reads the player lines and the mirrors of a resolved arrangement', () => {
  const g = setup();
  const resolved = resolvedGroupingForSource(g, { kind: 'comp', groupingId: 'x', swatches: {} });
  const lights = lightLines(resolved, ['s2', 's1']);
  assert.deepEqual([...lights.lines.keys()], ['l1', 'l2']);
  assert.deepEqual(lights.lines.get('l1'), ['s1']);
  assert.deepEqual(lights.order, ['s2', 's1']);
});

test('the plan names the wipe, and pattern time follows the speed line', () => {
  const g = setup();
  const { moments } = timelineMoments([
    entry('a', { dwellSeconds: 10, speed: [{ at: 0, rate: 200 }] }),
    entry('b', { dwellSeconds: 10, fade: { ms: 1000, kind: 'wipe', dir: 'out' }, speed: [{ at: 0, rate: 50 }] }),
  ], { fadeMs: 1000 }, { groupings: g });
  const inside = timelinePreviewPlan(moments, timelineStateAt(moments, 5000), 5000);
  assert.equal(inside.tB, 10, 'five seconds at double pace is ten seconds of pattern');
  assert.equal(patternTimeAtMomentStart(moments, 1), 20000);
  const later = timelinePreviewPlan(moments, timelineStateAt(moments, 14000), 14000);
  assert.equal(later.tB, (20000 + warpedMs(moments[1].speed, 4000)) / 1000);
  assert.equal(later.tB, 22);
  const held = timelineMoments([
    { id: 'p', type: 'pattern', patternId: 'plasma', enabled: true, dwellSeconds: 10, speed: [{ at: 0, rate: 200 }] },
    { id: 'q', type: 'pattern', patternId: 'ocean', enabled: true, dwellSeconds: 10, speed: [{ at: 0, rate: 50 }] },
  ], { fadeMs: 1000 }).moments;
  const during = timelinePreviewPlan(held, timelineStateAt(held, 10500), 10500);
  assert.equal(during.tA, 20, 'a held picture stays where the outgoing Moment ended, in pattern time');
  assert.equal(during.tB, 20.25);
});

test('a held wipe is named on the plan', () => {
  const { moments } = timelineMoments([
    { id: 'p', type: 'pattern', patternId: 'plasma', enabled: true, dwellSeconds: 10 },
    { id: 'q', type: 'pattern', patternId: 'ocean', enabled: true, dwellSeconds: 10, fade: { ms: 1000, kind: 'wipe', dir: 'in' } },
  ], { fadeMs: 1000 });
  const plan = timelinePreviewPlan(moments, timelineStateAt(moments, 10500), 10500);
  assert.deepEqual(plan.mix, { kind: 'picture', amount: 126, shape: { kind: 'wipe', dir: 'in' } });
});

test('a comp Moment that names no comp shows the first comp, whichever comp is open', async () => {
  const { addColumn, selectColumn } = await import('./compColumns.js');
  const strips = [{ id: 'a', pixelCount: 4 }, { id: 'b', pixelCount: 4 }];
  let state = normalizeGroupings({ groupings: [{ id: 'g1', name: 'Piece', layers: [
    { id: 'l1', name: 'Top', children: [{ stripId: 'a' }] },
    { id: 'l2', name: 'Bottom', children: [{ stripId: 'b' }] },
  ] }] }, strips);
  state = setLayerLook(setLayerLook(state, 'g1', 'l1', { swatchId: 'ocean' }), 'g1', 'l2', { swatchId: 'ocean' });
  state = addColumn(state, 'g1', { name: 'Night' }).state;
  state = setLayerLook(setLayerLook(state, 'g1', 'l1', { swatchId: 'fire' }), 'g1', 'l2', { swatchId: 'fire' });
  const look = (grouping, layerId) => grouping.layers.find(layer => layer.id === layerId).look?.swatchId;
  for (const open of ['c1', 'c2']) {
    const shown = selectColumn(state, 'g1', open);
    const plain = resolvedGroupingForSource(shown, { kind: 'comp', groupingId: 'g1', swatches: {} });
    assert.equal(look(plain, 'l1'), 'ocean', `with ${open} open`);
    assert.equal(look(plain, 'l2'), 'ocean', `with ${open} open`);
    // A layer change of that Moment lands on the first comp too.
    const changed = resolvedGroupingForSource(shown, { kind: 'comp', groupingId: 'g1', swatches: { l1: 'aurora' } });
    assert.equal(look(changed, 'l1'), 'aurora', `with ${open} open`);
    assert.equal(look(changed, 'l2'), 'ocean', `with ${open} open`);
    const night = resolvedGroupingForSource(shown, { kind: 'comp', groupingId: 'g1', columnId: 'c2', swatches: {} });
    assert.equal(look(night, 'l1'), 'fire', `with ${open} open`);
  }
});
