import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreviewFrameRenderer, renderIsolatedPixelFrame } from './isolatedFrameEngine.js';
import { buildPatternPreviewSegments, preparePatternPreviewSegments } from './patternPiecePreview.js';
import { fixedPreviewFor } from './fixedPreviewPixels.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';
import { normalizePalette } from './frameEngine.js';
import { packPatternFrameJob } from './patternFrameProtocol.js';

function tree(count = 12) {
  const strips = Array.from({ length: count }, (_, index) => ({
    id: 'run-' + index,
    pixels: Array.from({ length: index === 0 ? 47 : 46 }, (_, sourceLed) => ({
      x: index * 14, y: sourceLed * 3, stripId: 'run-' + index, sourceLed,
    })),
  }));
  let start = 0;
  const zones = strips.map(({ id, pixels }) => {
    const range = { start, count: pixels.length };
    start += range.count;
    return { id, ranges: [range] };
  });
  const compiledWiring = { ok: true, zones, pixels: strips.flatMap(s => s.pixels) };
  const targets = strips.map(({ id }) => ({ id, kind: 'section', look: { patternId: 'plasma' } }));
  return { strips, compiledWiring, targets, previewPlaybackDirection: true };
}

test('a change on one strip keeps the geometry of all 553 lights and updates just that look', () => {
  const inputs = tree();
  const bind = preparePatternPreviewSegments(inputs);
  const first = bind(inputs.targets);
  const targets = structuredClone(inputs.targets);
  targets[6].look = { patternId: 'ocean', speed: 2, brightness: 0.75 };
  const next = bind(targets);
  assert.deepEqual(next, buildPatternPreviewSegments({ ...inputs, targets }));
  assert.equal(next.reduce((sum, strip, index) => sum + (strip.pixels === first[index].pixels ? strip.pixels.length : 0), 0), 553);
  assert.equal(first[6].patternId, 'plasma');
  assert.equal(next[6].patternId, 'ocean');
  assert.equal(next.filter((strip, i) => strip !== first[i]).length, 1);
  assert.equal(bind(structuredClone(targets)), next);
  inputs.compiledWiring.pixels[12].x = 43;
  const moved = bind(targets);
  assert.deepEqual(moved, buildPatternPreviewSegments({ ...inputs, targets }));
  assert.equal(next[0].pixels[12].x, 0);
  assert.equal(moved.filter((strip, i) => strip !== next[i]).length, 1);
});

test('a repeated look still resolves the current bank, palette and mirrored side order', () => {
  const inputs = tree(2);
  const [target, other] = inputs.targets;
  const colors = ['#ff0000'];
  let pattern = 'plasma';
  const bind = preparePatternPreviewSegments({ ...inputs, resolvePatternId: () => pattern, paletteForPattern: () => colors });
  const first = bind([target, other]);
  pattern = 'ocean';
  const second = bind([target, other]);
  assert.equal(second[0].patternId, pattern);
  assert.notEqual(first, second);
  colors[0] = '#ff00ff';
  const next = bind([target, other]);
  assert.notEqual(second, next);
  assert.equal(next[0].palette[0], colors[0]);
  target.mirroredSides = [other.id];
  assert.equal(bind([target])[1].mirrorOf, target.id);
  target.mirroredSides = [];
  assert.equal(bind([other, target])[0].id, other.id);
});

test('straight runs visit each physical slot once and a later GPIO edit still moves and reverses the right pixels', () => {
  const options = tree();
  const { compiledWiring: wiring, strips, targets } = options;
  const colors = ['#123456', '#abcdef'];
  options.paletteForPattern = () => colors;
  const bind = preparePatternPreviewSegments(options);
  let visits = 0;
  const slots = wiring.pixels;
  wiring.pixels = new Proxy(slots, { get(list, key) {
    if (typeof key === 'string' && /^\d+$/.test(key)) visits++;
    return list[key];
  } });
  wiring.runs = [{ start: 47, count: 46, gpio: 15, reversed: false }];
  const first = bind(targets);
  visits = 0;
  targets[6].look.speed = 1.75;
  const edited = bind(targets);
  assert.equal(visits, 553);
  assert.equal(edited[6].speed, 1.75);
  assert.equal(edited.filter((row, i) => row !== first[i]).length, 1);

  // A moved output can occupy a different span of the same pixel buffer.
  slots.splice(47, 92, ...strips[2].pixels, ...strips[1].pixels);
  Object.assign(wiring.runs[0], { gpio: 18, reversed: true, playbackReversed: false });
  strips[2].pathPlaybackFlipped = true;
  colors[0] = '#ffffff';
  const moved = bind(targets);
  assert.equal(moved[1].pixels[0].stripId, strips[2].id);
  assert.equal(moved[1].pixels[0].patternY, 135);
  assert.equal(moved[1].playbackOrder[0], 45);
  assert.equal(moved[1].palette[0], '#ffffff');
  assert.equal(edited[1].palette[0], '#123456');
  assert.deepEqual(moved, buildPatternPreviewSegments(options));
  wiring.runs[0].reversed = false;
  strips[2].pathPlaybackFlipped = false;
  slots[48].inactive = true;
  const restored = bind(targets);
  assert.equal(restored[1].pixels.length, 45);
  assert.equal(restored[1].playbackOrder, undefined);
  assert.equal(restored[1].pixels[0].patternY, undefined);
  assert.deepEqual(restored, buildPatternPreviewSegments(options));
});

test('prepared geometry avoids repeated deep copies while every clock tick still makes a fresh isolated sample', async t => {
  const segments = buildPatternPreviewSegments(tree(2));
  const strips = normalizeProjectRenderStrips(segments);
  const render = createPreviewFrameRenderer();
  const baseline = fixedPreviewFor(['plasma']);
  const calls = t.mock.method(baseline, 'render');
  const clone = t.mock.method(globalThis, 'structuredClone');
  const first = await render({ strips, patternId: 'plasma', t: 0 }, baseline);
  clone.mock.resetCalls();
  const second = await render({ strips, patternId: 'plasma', t: 2.75 }, baseline);
  assert.equal(calls.mock.callCount(), 2);
  assert.notDeepEqual(second.pixels, first.pixels);
  assert.equal(clone.mock.calls.filter(call => call.arguments[0]?.strips?.some(strip => strip.pts || strip.pixels)).length, 0);
  // A tuner adjustment re-normalizes both strips. The two sets of identical
  // points can still be used, but a moved light invalidates its own strip.
  const adjusted = normalizeProjectRenderStrips(segments);
  adjusted[0].brightness = 0.75;
  adjusted[1].pts[4].x += 7;
  clone.mock.resetCalls();
  const third = await render({ strips: adjusted, patternId: 'plasma', t: 2.75 }, baseline);
  const pointCopies = clone.mock.calls.filter(call => Array.isArray(call.arguments[0]));
  assert.equal(pointCopies.length, 1);
  assert.equal(pointCopies[0].arguments[0], adjusted[1].pts);
  assert.deepEqual(third, await renderIsolatedPixelFrame({ strips: adjusted, patternId: 'plasma', t: 2.75 }, baseline));
});

test('isolated samples retain exact colours through in-place changes, a late reply, a blend and replacement geometry', async () => {
  const render = createPreviewFrameRenderer();
  const strips = normalizeProjectRenderStrips(buildPatternPreviewSegments(tree(2)));
  const options = { strips, patternId: 'plasma', t: 3, stripPhases: new Map([[strips[1].id, 6]]),
    masterSaturation: 0.7, masterHueShift: 16, perStripPalettes: new Map([[strips[0].id, normalizePalette()]]) };
  const service = fixedPreviewFor(['plasma']);
  const original = await renderIsolatedPixelFrame(options, service);
  let release;
  const pending = render(options, { render: job => new Promise(resolve => { release = () => resolve(service.render(job)); }) });
  strips[1].pts[3].x = 89;
  strips[0].pts.reverse();
  strips[1].brightness = 0.5;
  options.stripPhases.set(strips[1].id, 12);
  release();
  assert.deepEqual(await pending, original);
  const changed = await render(options, service);
  assert.notDeepEqual(changed.pixels, original.pixels);
  assert.deepEqual(changed, await renderIsolatedPixelFrame(options, service));
  options.strips = normalizeProjectRenderStrips(buildPatternPreviewSegments(tree(1)));
  options.strips[0].pts[1].y = 56;
  options.blendPatternId = 'ocean';
  options.blendAmount = 0.45;
  const blend = fixedPreviewFor(['plasma', 'ocean']);
  assert.deepEqual(await render(options, blend), await renderIsolatedPixelFrame(options, blend));
  await assert.rejects(render({ ...options, evaluatePixel() {} }, blend), /Callback patterns/);
});

test('a static reflected strip changes its exact worker arguments on a path flip, a new fold or a new assignment', async () => {
  const input = tree(1);
  const bind = preparePatternPreviewSegments(input);
  const render = createPreviewFrameRenderer();
  let packet;
  const service = { render(job) {
    packet = packPatternFrameJob(job);
    return fixedPreviewFor(job.descriptors.map(([id]) => id)).render(job);
  } };
  let last;
  for (const edit of [
    () => {},
    () => { input.strips[0].pathPlaybackFlipped = true; },
    () => { input.strips[0].kaleidoscope = { enabled: true, pointCount: 4, startLed: 0, offsets: [0, 0, 0, 0] }; },
    () => { input.targets[0].look.patternId = 'fire'; },
  ]) {
    edit();
    const strips = normalizeProjectRenderStrips(bind(input.targets).map(strip => ({
      ...strip, kaleidoscope: input.strips[0].kaleidoscope,
    })));
    const args = { strips, patternId: strips[0].patternId, t: 0 };
    const expected = await renderIsolatedPixelFrame(args, service);
    const exact = packet;
    assert.deepEqual(await render(args, service), expected);
    assert.deepEqual(packet, exact);
    assert.notDeepEqual(packet, last);
    last = packet;
  }
});
