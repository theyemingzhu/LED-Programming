import test from 'node:test';
import assert from 'node:assert/strict';
import { createLayoutFrameOwner, sameOpeningStill } from '../components/layout/hooks/layoutFrameOwner.js';
import { getPatternById } from './patternRegistry.js';

const flush = () => new Promise(resolve => setImmediate(resolve));
test('only the unaltered opening Layout, sources and project can repeat a still', () => {
  const first = {
    openingStill: true, sourceRevision: 2, projectId: 'one',
    inputs: {
      options: {
        patternId: 'plasma', strips: [{ id: 's1', pts: [{ x: 1, y: 2 }] }],
        perStripPalettes: new Map([['s1', [[100, 75, 10]]]]), gammaLUT: new Uint8Array([0, 25, 90]),
      },
      mapping: { renderSegments: [{ id: 's1', pixels: [{ stripId: 's1', sourceLed: 0 }] }] },
    },
  };
  assert.equal(sameOpeningStill(first, structuredClone(first)), true);
  assert.equal(sameOpeningStill({ ...first, openingStill: false }, first), false);
  for (const edit of [
    next => { next.projectId = 'two'; },
    next => { next.sourceRevision++; },
    next => { next.inputs.options.strips[0].pts[0].x++; },
    next => { next.inputs.options.patternId = 'ocean'; },
    next => { next.inputs.options.perStripPalettes.get('s1')[0][0]++; },
    next => { next.inputs.options.perStripPalettes.clear(); },
    next => { next.inputs.options.gammaLUT[1]++; },
    next => { next.inputs.mapping.renderSegments[0].pixels[0].sourceLed++; },
    next => { next.inputs.mapping.hidden = { s1: true }; },
  ]) {
    const next = structuredClone(first);
    edit(next);
    assert.equal(sameOpeningStill(first, next), false, String(edit));
  }
});

function harness() {
  const calls = [], frames = [], errors = [], services = [];
  const owner = createLayoutFrameOwner({
    createService: () => { const service = { disposed: false, dispose() { this.disposed = true; } }; services.push(service); return service; },
    renderFrame: (input, service) => new Promise((resolve, reject) => calls.push({ input, service, resolve, reject })),
    onFrame: frame => frames.push(frame), onError: error => errors.push(error),
  });
  return { owner, calls, frames, errors, services };
}
test('one running frame coalesces animation requests to the latest input', async () => {
  const h = harness(), identity = {};
  h.owner.request({ t: 1 }, identity); h.owner.request({ t: 2 }, identity); h.owner.request({ t: 3 }, identity);
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve('first'); await flush();
  assert.deepEqual(h.frames, ['first']); assert.equal(h.calls.length, 2); assert.equal(h.calls[1].input.t, 3);
  h.calls[1].resolve('latest'); await flush(); assert.deepEqual(h.frames, ['first', 'latest']); h.owner.dispose();
});
test('new geometry/source generation cancels old work and stale success or rejection cannot publish', async () => {
  const h = harness(); h.owner.request({ t: 1 }, {}); h.owner.request({ t: 2 }, {});
  assert.equal(h.services[0].disposed, true); assert.equal(h.calls.length, 2);
  h.calls[0].resolve('stale'); h.calls[1].resolve('new'); await flush();
  assert.deepEqual(h.frames, ['new']); assert.deepEqual(h.errors, [null, null]);
  h.owner.request({ t: 3 }, {}); h.owner.dispose(); h.calls[2].reject(Error('late')); await flush();
  assert.deepEqual(h.frames, ['new']); assert.equal(h.errors.length, 3);
});
test('failure retains the last frame and stops ticking until explicit retry or changed inputs', async () => {
  const h = harness(), identity = {};
  h.owner.request({ t: 1 }, identity); h.calls[0].resolve('held'); await flush();
  h.owner.request({ t: 2 }, identity); h.owner.request({ t: 3 }, identity);
  h.calls[1].reject(Error('deadline')); await flush();
  assert.deepEqual(h.frames, ['held']); assert.equal(h.errors.at(-1).message, 'deadline'); assert.equal(h.services[0].disposed, true);
  h.owner.request({ t: 4 }, identity); assert.equal(h.calls.length, 2);
  h.owner.retry(); assert.equal(h.calls.length, 3); assert.equal(h.calls[2].input.t, 4);
  h.calls[2].resolve('recovered'); await flush(); assert.deepEqual(h.frames, ['held', 'recovered']); h.owner.dispose();
});

const timeout = () => new Error('Pattern execution deadline exceeded.');
const preview = (t, secondary = 'ocean') => ({
  t, inputs: { options: { patternId: 'aurora', strips: [{ patternId: 'lw2-forge' }, { patternId: secondary }] } },
});

test('a running shipped Layout pattern retries the latest queued frame once in a fresh service', async () => {
  const h = harness(), identity = {};
  h.owner.request(preview(1), identity);
  h.calls[0].resolve('first'); await flush();
  h.owner.request(preview(2), identity);
  h.owner.request(preview(3), identity);
  h.calls[1].reject(timeout()); await flush();
  assert.equal(h.services[0].disposed, true);
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].input.t, 3);
  assert.notEqual(h.calls[2].service, h.calls[1].service);
  assert.deepEqual(h.errors, [null]);
  h.calls[2].resolve('fresh'); await flush();
  h.owner.request(preview(4), identity);
  h.calls[3].reject(timeout()); await flush();
  assert.equal(h.calls.length, 4);
  assert.match(h.errors.at(-1).message, /deadline/);
  assert.deepEqual(h.frames, ['first', 'fresh']);
  h.owner.dispose();
});

test('a first frame, unidentified or edited source and a new generation cannot inherit a retry', async () => {
  const bundled = getPatternById('aurora');
  const original = bundled.code;
  try {
    for (const mode of ['first', 'unknown', 'edited', 'new']) {
      const h = harness(), identity = {};
      const input = preview(1, mode === 'unknown' ? 'lw2-missing' : 'ocean');
      if (mode === 'edited') bundled.code = 'return [0, 128, 255];';
      if (mode !== 'first') {
        h.owner.request(input, identity);
        h.calls[0].resolve('first'); await flush();
      }
      h.owner.request(input, mode === 'new' ? {} : identity);
      const count = h.calls.length;
      h.calls.at(-1).reject(timeout()); await flush();
      assert.equal(h.calls.length, count, mode);
      assert.match(h.errors.at(-1).message, /deadline/);
      h.owner.dispose();
      bundled.code = original;
    }
  } finally { bundled.code = original; }
});
