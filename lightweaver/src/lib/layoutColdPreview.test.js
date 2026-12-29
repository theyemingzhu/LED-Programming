import assert from 'node:assert/strict';
import test from 'node:test';
import { createLayoutFrameOwner } from '../components/layout/hooks/layoutFrameOwner.js';
import { mapLayoutPatternFrame } from '../components/layout/hooks/layoutFrameMapping.js';
import { renderIsolatedPixelFrame } from './isolatedFrameEngine.js';
import { compilePattern, renderPixelFrame } from './frameEngine.js';
import { packPatternFrameJob } from './patternFrameProtocol.js';
import { getPatternById } from './patternRegistry.js';
import { frameBudget, startFrameDeadline } from './previewRecovery.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('Layout explains a stalled picture separately from startup or invalid data without quoting worker text', async () => {
  const { layoutPreviewNotice } = await import('../components/layout/hooks/layoutFrameOwner.js');
  const timeout = layoutPreviewNotice(new Error('Pattern execution deadline exceeded.'));
  assert.match(timeout.detail, /picture.*too long/);
  assert.match(timeout.title, /deadline/);
  assert.match(layoutPreviewNotice(new Error('Pattern isolation startup deadline.')).detail, /start/);
  assert.match(layoutPreviewNotice(new DOMException('private document', 'DataCloneError')).detail, /prepare/);
  assert.doesNotMatch(JSON.stringify(layoutPreviewNotice(new Error('private code or path'))), /private/);
});

// A restored Layout asks for one still even when Play is off. Exercise the
// owner, the actual batch/descriptor collection and the page's timer. Only
// the isolated RGB reply is supplied by the test.
function firstPicture(t, { animated = false, openingStill = false, attached = true, startup = false, override = 'ocean', sizes } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const errors = [], frames = [], waiting = [];
  const length = sizes ? sizes.reduce((a, b) => a + b) : animated ? 402 : 12;
  let deliver, fail, count = 0, visible = true;
  const services = [];
  const createService = options => {
    services.push(options);
    return {
      dispose() {},
      render(job) {
        count++;
        const copy = structuredClone(packPatternFrameJob(job));
        assert.equal(copy.sampleCount, length);
        const budget = frameBudget({ deadlineMs: 500, dialect: 'modern', warmed: false, ...options, ...job });
        if (startup) budget.startupMs = 3000;
        return new Promise((resolve, reject) => {
          const stop = startFrameDeadline(budget, reject, budget.waitMs > 500 ? options.onWaiting : null, () => attached);
          deliver = () => { stop(); resolve(new Uint8Array(3 * length).fill(73)); };
          fail = () => { stop(); reject(new Error(startup ? 'Pattern isolation startup deadline.' : 'Pattern execution deadline exceeded.')); };
        });
      },
    };
  };
  const owner = createLayoutFrameOwner({
    isPreviewCurrent: () => visible,
    createService,
    renderFrame: async ({ inputs, t }, service) => {
      const frame = await renderIsolatedPixelFrame({ ...inputs.options, t }, service);
      return mapLayoutPatternFrame(frame, { renderSegments: [] });
    },
    onError: error => { if (error) errors.push(error.message); },
    onFrame: frame => frames.push(frame),
    onWaiting: value => waiting.push(value),
  });
  const pts = n => Array.from({ length: n }, (_, i) => ({ x: i, y: 2, p: i / (n - 1) }));
  const strips = animated || sizes
    ? (sizes || [134, 134, 134]).map((size, i) => ({ id: 'ring' + (i + 1), patternId: override, pts: pts(size) }))
    : [{ id: 's16', patternId: openingStill ? 'ripple' : 'fire', pts: pts(12) }];
  const inputs = { options: { patternId: 'aurora', strips } };
  const identity = { inputs, animated, openingStill };
  const request = t => owner.request({ inputs, t }, identity);
  request(8.75);
  t.after(() => owner.dispose());
  return { frames, errors, waiting, services, request, inputs, hide: () => { visible = false; },
    deliver: () => deliver(), fail: () => fail(), attempts: () => count, retry: () => owner.retry() };
}

test('an unlit opening Layout paints the same 12-light Ripple still once when the attached picture times out', async t => {
  const p = firstPicture(t, { openingStill: true });
  t.mock.timers.tick(1099);
  await flush();
  assert.deepEqual(p.frames, []);
  t.mock.timers.tick(1);
  await flush();
  const expected = renderPixelFrame({ ...p.inputs.options, t: 8.75, perStripFns: new Map([['ripple', compilePattern('ripple')]]) });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.frames, [mapLayoutPatternFrame(expected, { renderSegments: [] })]);
  assert.deepEqual(p.waiting, [true, false]);
  p.deliver();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(p.frames.length, 1);
  assert.equal(p.services.length, 1);
  assert.equal(p.attempts(), 1);
});

test('an unlit first Layout paints one exact Plasma still if its attached sandbox misses startup', async t => {
  const p = firstPicture(t, { openingStill: true, startup: true, override: 'plasma', sizes: [47, ...Array(11).fill(46)] });
  t.mock.timers.tick(2999);
  await flush();
  assert.deepEqual(p.frames, []);
  assert.deepEqual(p.errors, []);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(p.errors, []);
  const expected = renderPixelFrame({ ...p.inputs.options, t: 8.75, perStripFns: new Map([['plasma', compilePattern('plasma')]]) });
  assert.equal(expected.stripFrames.reduce((n, strip) => n + strip.leds.length, 0), 553);
  assert.deepEqual(p.frames, [mapLayoutPatternFrame(expected, { renderSegments: [] })]);
  p.deliver();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(p.frames.length, 1);
  assert.equal(p.services.length, 1);
  assert.equal(p.attempts(), 1);
});

test('a delayed valid opening still needs no next animation tick to paint', async t => {
  const p = firstPicture(t, { openingStill: true });
  t.mock.timers.tick(800);
  p.deliver();
  await flush();
  assert.equal(p.frames.length, 1);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.waiting, [true, false]);
});

const invalidStills = ['hidden', 'detached', 'changed', 'edited', 'edited at request', 'worker error', 'already paused'];
for (const startup of [false, true]) for (const mode of invalidStills) {
  test(`a Layout still leaves a real ${startup ? 'startup' : 'frame'} failure visible (${mode})`, async t => {
    const ripple = getPatternById('ripple');
    const original = ripple.code;
    t.after(() => { ripple.code = original; });
    if (mode === 'edited at request') ripple.code = 'return [3, 8, 9]';
    const p = firstPicture(t, { openingStill: mode !== 'already paused', attached: mode !== 'detached', startup });
    if (mode === 'edited at request') ripple.code = original;
    if (mode === 'hidden') p.hide();
    if (mode === 'changed') p.inputs.options.strips[0].patternId = 'ocean';
    if (mode === 'edited') ripple.code = 'return [3, 8, 9]';
    if (mode === 'worker error') p.fail();
    t.mock.timers.tick(startup ? 3000 : 1100);
    await flush();
    assert.deepEqual(p.errors, [startup ? 'Pattern isolation startup deadline.' : 'Pattern execution deadline exceeded.']);
    assert.equal(p.frames.length, 0);
    assert.equal(p.attempts(), 1);
    if (mode === 'detached') {
      p.retry();
      p.deliver();
      await flush();
      assert.equal(p.frames.length, 1);
      assert.equal(p.attempts(), 2);
    }
  });
}

for (const startup of [false, true]) test(`playing Layout resamples Ocean after the first attached ${startup ? 'startup' : 'frame'} deadline`, async t => {
  const p = firstPicture(t, { animated: true, startup });
  t.mock.timers.tick(startup ? 2999 : 2199);
  await flush();
  assert.deepEqual(p.errors, []);
  p.request(9);
  t.mock.timers.tick(1);
  await flush();
  p.deliver();
  await flush();
  assert.deepEqual(p.frames, []);
  for (const time of [11.25, 11.75]) {
    p.request(time);
    await flush();
    const expected = renderPixelFrame({ ...p.inputs.options, t: time, perStripFns: new Map([['ocean', compilePattern('ocean')]]) });
    assert.deepEqual(p.frames.at(-1), mapLayoutPatternFrame(expected, { renderSegments: [] }));
  }
  assert.equal(p.attempts(), 1);
  assert.equal(p.services.length, 1);
  assert.equal(p.frames.length, 2);
  assert.notDeepEqual(p.frames[0], p.frames[1]);
  assert.deepEqual(p.errors, []);
  if (!startup) assert.deepEqual(p.waiting, [true, false]);
});

for (const mode of ['hidden', 'detached', 'changed', 'edited', 'edited in flight', 'unsupported']) {
  test(`animated Layout refuses stock recovery when ${mode}`, async t => {
    const ocean = getPatternById('ocean');
    const source = ocean.code;
    t.after(() => { ocean.code = source; });
    if (mode === 'edited') ocean.code = 'return [2, 3, 5]';
    const p = firstPicture(t, { animated: true, attached: mode !== 'detached',
      override: mode === 'unsupported' ? 'lw2-forge' : 'ocean' });
    if (mode === 'hidden') p.hide();
    if (mode === 'changed') p.inputs.options.strips[0].patternId = 'plasma';
    if (mode === 'edited in flight') ocean.code = 'return [2, 3, 5]';
    t.mock.timers.tick(mode === 'edited' ? 500 : mode === 'detached' ? 1100 : 2200);
    await flush();
    p.deliver();
    p.request(12);
    await flush();
    assert.deepEqual(p.errors, ['Pattern execution deadline exceeded.']);
    assert.deepEqual(p.frames, []);
    assert.equal(p.attempts(), 1);
    assert.equal(p.services.length, 1);
  });
}

test('an animated picture that arrives after the warning never paints over a newer time', async t => {
  const p = firstPicture(t, { animated: true });
  t.mock.timers.tick(1400);
  p.deliver();
  await flush();
  assert.deepEqual(p.frames, []);
  p.request(11);
  p.deliver();
  await flush();
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.waiting, [true, false]);
  assert.equal(p.frames.length, 1);
  assert.equal(p.attempts(), 2);
});

test('a paused 12-light Layout can paint its first bundled Aurora/Fire picture after 800ms', async t => {
  const preview = firstPicture(t);
  t.mock.timers.tick(800);
  await flush();
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.waiting, [true]);
  preview.deliver();
  await flush();
  assert.deepEqual(preview.waiting, [true, false]);
  assert.equal(preview.frames[0].get('s16').leds.length, 12);
  assert.equal(preview.attempts(), 1);
});

for (const modified of [false, true]) test(`a missing first Layout picture still stops once (${modified ? 'edited strip' : 'stock'})`, async t => {
  const fire = getPatternById('fire');
  const original = fire.code;
  if (modified) {
    fire.code = 'return [8,9,10]';
    t.after(() => { fire.code = original; });
  }
  const preview = firstPicture(t);
  t.mock.timers.tick(modified ? 500 : 1100);
  await flush();
  assert.deepEqual(preview.errors, ['Pattern execution deadline exceeded.']);
  preview.deliver();
  await flush();
  assert.equal(preview.attempts(), 1);
  assert.deepEqual(preview.frames, []);
});
