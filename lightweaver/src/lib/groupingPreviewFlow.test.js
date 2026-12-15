// A layer with a flow plays on a short virtual line, and every real light of
// the layer shows the virtual sample at its place along the flow.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPatternPreviewSegments } from './patternPiecePreview.js';
import { compilePattern, renderPixelFrame } from './frameEngine.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { compileWiring } from './wiringCompiler.js';
import { applyGroupingToPreviewSegments } from './groupingPreview.js';
import { activeGrouping, addLayer, normalizeGroupings, setLayerFlow, setLayerMirror, setLayerLook, setKaleidoscope, resolveGrouping } from './groupings.js';
import { mapLayoutPatternFrame } from '../components/layout/hooks/layoutFrameMapping.js';

// Four vertical strips of 5 lights at x = 0, 10, 20, 30, wired in a zig-zag
// order so the wire does not follow the artwork.
const strips = [0, 1, 2, 3].map(index => ({
  id: `s${index + 1}`, name: `S${index + 1}`, pixelCount: 5,
  pixels: Array.from({ length: 5 }, (_, led) => ({ x: index * 10, y: led * 4 })),
}));
const targets = strips.map(strip => ({ kind: 'section', id: strip.id, look: { patternId: 'plasma' } }));

function scene({ flow = null, mirror = false, flipped = [], kaleidoscope = 0 } = {}) {
  const runs = strips.map(strip => ({
    id: `run-${strip.id}`, type: 'strip', source: { stripId: strip.id, from: 0, to: 4 },
    physicalDirection: flipped.includes(strip.id) ? 'source-reverse' : 'source-forward', verified: true,
  }));
  const wiring = { version: 1, locked: true, verified: true, runs, outputs: [{ id: 'main', pin: 16, runIds: runs.map(run => run.id) }] };
  const compiledWiring = compileWiring({ strips, wiring });
  assert.equal(compiledWiring.ok, true);
  let state = normalizeGroupings(null, strips);
  const gid = activeGrouping(state).id;
  const left = addLayer(state, gid, { name: 'Left', refs: ['strip:s1', 'strip:s3', 'strip:s2'] });
  state = left.state;
  const right = addLayer(state, gid, { name: 'Right', refs: ['strip:s4'] });
  state = right.state;
  state = setLayerLook(state, gid, left.layerId, { patternId: 'plasma', speed: 1, brightness: 1, hueShift: 0 });
  if (mirror) state = setLayerMirror(state, gid, right.layerId, left.layerId);
  if (flow) state = setLayerFlow(state, gid, left.layerId, flow);
  if (kaleidoscope) state = setKaleidoscope(state, gid, left.layerId, { sides: kaleidoscope, mode: 'repeat' });
  const base = buildPatternPreviewSegments({ strips, compiledWiring, targets, previewPlaybackDirection: true, patchBoard: createDefaultPatchBoard(strips) });
  const grouping = resolveGrouping(state, activeGrouping(state));
  return { base, segments: applyGroupingToPreviewSegments(base, grouping), left: left.layerId, right: right.layerId };
}

test('no flow: the segments are exactly what they were before flow existed', () => {
  const plain = scene();
  const same = scene({ flow: null });
  assert.deepEqual(same.segments, plain.segments);
  const layer = plain.segments.find(segment => segment.id === `layer:${plain.left}`);
  assert.equal(layer.pixels.length, 15);
  assert.ok(layer.pixels.every(pixel => !String(pixel.stripId).startsWith('flow:')));
});

test('a flow layer is one segment of virtual pixels with no wire order', () => {
  const { segments, left } = scene({ flow: { kind: 'straight' } });
  const layer = segments.find(segment => segment.id === `layer:${left}`);
  assert.equal(layer.pixels.length, 15, 'K = the number of real lights');
  assert.ok(layer.pixels.every(pixel => pixel.stripId === `flow:${left}`));
  assert.equal(layer.playbackOrder, undefined);
  assert.equal(layer.run.length, 15);
  assert.equal(layer.patternId, 'plasma');
  // Laid out left to right across the layer's lights.
  const xs = layer.pixels.map(pixel => pixel.x);
  assert.equal(xs[0], 0);
  assert.equal(xs[14], 20);
  assert.deepEqual([...xs].sort((a, b) => a - b), xs);
});

test('every real light of the layer is an echo, and lights at the same place share a sample', () => {
  const { segments, left } = scene({ flow: { kind: 'straight' } });
  const layer = segments.find(segment => segment.id === `layer:${left}`);
  assert.equal(layer.echo.length, 15);
  const keys = new Set(layer.echo.map(e => `${e.stripId}:${e.sourceLed}`));
  assert.equal(keys.size, 15);
  assert.deepEqual([...new Set(layer.echo.map(e => e.stripId))].sort(), ['s1', 's2', 's3']);
  const at = (stripId, led) => layer.echo.find(e => e.stripId === stripId && e.sourceLed === led).ledIndex;
  for (let led = 0; led < 5; led += 1) {
    assert.equal(at('s1', led), 0, 'the left strip is the start of the flow');
    assert.equal(at('s3', led), at('s3', 0));
    assert.equal(at('s2', led), 7);
  }
  assert.equal(at('s3', 0), 14);
  const reversed = scene({ flow: { kind: 'straight', reverse: true } }).segments.find(segment => segment.id === `layer:${left}`);
  assert.equal(reversed.echo.find(e => e.stripId === 's1').ledIndex, 14);
});

test('a strip flip does not change a spatial flow', () => {
  const a = scene({ flow: { kind: 'centre' } });
  const b = scene({ flow: { kind: 'centre' }, flipped: ['s2'] });
  const get = ({ segments, left }) => segments.find(segment => segment.id === `layer:${left}`);
  assert.deepEqual(get(b).echo, get(a).echo);
  assert.equal(get(b).playbackOrder, undefined);
});

test('a layer that mirrors a flow layer shows the same colours', () => {
  const { segments, left } = scene({ flow: { kind: 'straight' }, mirror: true });
  const layer = segments.find(segment => segment.id === `layer:${left}`);
  assert.equal(layer.echo.length, 15 + 5);
  assert.ok(layer.echo.some(e => e.stripId === 's4'));
  assert.ok(layer.echo.every(e => e.ledIndex >= 0 && e.ledIndex < 15));
});

test('rendering: the virtual segment survives the engine and paints every real light in rings', () => {
  const { segments, left } = scene({ flow: { kind: 'centre' } });
  const frame = renderPixelFrame({
    t: 1.3, patternId: 'plasma', activeFn: compilePattern('plasma'),
    strips: normalizeProjectRenderStrips(segments.map(segment => ({ ...segment, patternId: 'plasma' }))),
  });
  const byStrip = mapLayoutPatternFrame(frame, { strips, renderSegments: segments, previewTime: 1.3, mirrorSides: false, hidden: {} });
  for (const id of ['s1', 's2', 's3']) {
    const leds = Array.from(byStrip.get(id).leds);
    assert.equal(leds.length, 5);
    assert.ok(leds.every(Boolean), `${id} is fully painted`);
  }
  assert.equal(byStrip.has(`flow:${left}`), false);
  // Rings: the two outer strips are at the same distance from the centre, so they match light for light.
  const hex = led => [led.r, led.g, led.b].join();
  const outerLeft = Array.from(byStrip.get('s1').leds).map(hex);
  const outerRight = Array.from(byStrip.get('s3').leds).map(hex);
  assert.deepEqual(outerLeft, outerRight);
});

// ---- a sound reaction reaches every kind of segment that plays a look

import { addKaleidoscope, setStripLook, updateSwatch } from './groupings.js';

test('visualLook.react is present for a layer, a flowing layer, a strip with its own look and a Kaleidoscope', () => {
  const reactive = state => updateSwatch(state, 'plasma', { react: 'pulse' });
  const build = change => {
    const runs = strips.map(strip => ({ id: `run-${strip.id}`, type: 'strip', source: { stripId: strip.id, from: 0, to: 4 }, physicalDirection: 'source-forward', verified: true }));
    const wiring = { version: 1, locked: true, verified: true, runs, outputs: [{ id: 'main', pin: 16, runIds: runs.map(run => run.id) }] };
    const compiledWiring = compileWiring({ strips, wiring });
    let state = normalizeGroupings(null, strips);
    const gid = activeGrouping(state).id;
    state = change(state, gid);
    const base = buildPatternPreviewSegments({ strips, compiledWiring, targets, previewPlaybackDirection: true, patchBoard: createDefaultPatchBoard(strips) });
    return applyGroupingToPreviewSegments(base, resolveGrouping(reactive(state), activeGrouping(state)));
  };
  const look = { patternId: 'plasma', speed: 1, brightness: 1, hueShift: 0 };
  const reacts = segment => Array.isArray(segment.visualLook?.react) && segment.visualLook.react.length === 11;

  const layered = build((state, gid) => {
    const made = addLayer(state, gid, { name: 'L', refs: ['strip:s1', 'strip:s2'] });
    return setLayerLook(made.state, gid, made.layerId, look);
  });
  assert.ok(reacts(layered.find(segment => segment.id.startsWith('layer:'))), 'layer');

  const flowing = build((state, gid) => {
    const made = addLayer(state, gid, { name: 'L', refs: ['strip:s1', 'strip:s2'] });
    return setLayerFlow(setLayerLook(made.state, gid, made.layerId, look), gid, made.layerId, { kind: 'straight' });
  });
  const flowSegment = flowing.find(segment => segment.id.startsWith('layer:'));
  assert.ok(flowSegment.pixels.every(pixel => String(pixel.stripId).startsWith('flow:')));
  assert.ok(reacts(flowSegment), 'flow');

  const own = build((state, gid) => setStripLook(state, gid, 's3', look));
  assert.ok(reacts(own.find(segment => segment.id === 'strip:s3')), 'strip with its own look');

  const kaleido = build((state, gid) => {
    const made = addKaleidoscope(state, gid, ['strip:s1', 'strip:s2', 'strip:s3'], { name: 'K' });
    const id = activeGrouping(made.state ?? made).layers.find(item => item.effect === 'kaleidoscope')?.id;
    return setLayerLook(made.state ?? made, gid, id, look);
  });
  const kaleidoSegments = kaleido.filter(segment => segment.visualLook?.react);
  assert.ok(kaleidoSegments.length >= 1, 'kaleidoscope');
});

test('flow then Kaleidoscope: the flow runs through the source part, then the fold copies it', () => {
  const { segments, left } = scene({ flow: { kind: 'straight' }, kaleidoscope: 2 });
  const flowed = segments.find(segment => segment.id === `layer:kaleido-${left}-strips`) || segments.find(segment => segment.layerId === left);
  assert.ok(flowed, 'the source part plays');
  assert.ok(flowed.pixels.every(pixel => String(pixel.stripId).startsWith('flow:')), 'the flow is drawn on a virtual line');
  const at = (stripId, led) => flowed.echo.find(e => e.stripId === stripId && e.sourceLed === led)?.ledIndex;
  // Parts of 8 and 7 lights over s1, s3, s2 in line order.
  // The first light of the second part copies the first light of the source part.
  const line = ['s1', 's3', 's2'].flatMap(id => Array.from({ length: 5 }, (_, led) => ({ id, led })));
  const second = line[8];
  assert.equal(at(second.id, second.led), at('s1', 0), 'mirrored positions show the same sample');
  const last = line[14];
  assert.equal(at(last.id, last.led), at(line[7].id, line[7].led), 'the last light copies the last of the source part');
  // Without a flow the same arrangement plays the plain source segment.
  const plain = scene({ kaleidoscope: 2 }).segments.find(segment => segment.layerId === left);
  assert.ok(plain.pixels.every(pixel => !String(pixel.stripId).startsWith('flow:')));
});
