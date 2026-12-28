import assert from 'node:assert/strict';
import test from 'node:test';
import { createLayoutFrameOwner } from '../components/layout/hooks/layoutFrameOwner.js';
import { mapLayoutPatternFrame } from '../components/layout/hooks/layoutFrameMapping.js';
import { renderIsolatedPixelFrame } from './isolatedFrameEngine.js';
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
function firstPicture(t) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const errors = [], frames = [], waiting = [];
  let deliver, count = 0;
  const owner = createLayoutFrameOwner({
    createService: options => ({
      dispose() {},
      render(job) {
        count++;
        const copy = structuredClone(packPatternFrameJob(job));
        assert.equal(copy.sampleCount, 12);
        const budget = frameBudget({ deadlineMs: 500, dialect: 'modern', warmed: false, ...options, ...job });
        return new Promise((resolve, reject) => {
          const stop = startFrameDeadline(budget, reject, budget.waitMs > 500 ? options.onWaiting : null, () => true);
          deliver = () => { stop(); resolve(new Uint8Array(36).fill(73)); };
        });
      },
    }),
    renderFrame: async ({ inputs, t }, service) => {
      const frame = await renderIsolatedPixelFrame({ ...inputs.options, t }, service);
      return mapLayoutPatternFrame(frame, { renderSegments: [] });
    },
    onError: error => { if (error) errors.push(error.message); },
    onFrame: frame => frames.push(frame),
    onWaiting: value => waiting.push(value),
  });
  const pts = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 2, p: i / 11 }));
  const inputs = { options: { patternId: 'aurora', strips: [{ id: 's16', patternId: 'fire', pts }] } };
  owner.request({ inputs, t: 8.75 }, inputs);
  t.after(() => owner.dispose());
  return { frames, errors, waiting, deliver: () => deliver(), attempts: () => count };
}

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
