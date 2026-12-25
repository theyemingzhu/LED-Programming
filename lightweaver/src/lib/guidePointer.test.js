import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GUIDE_PATHS, GUIDE_POINTER_KEY, GUIDE_POINTER_STEPS, GUIDE_SEQUENCES, createGuidePointerStore, isGuideStep, stepAfter } from './guidePointer.js';

const fakeStorage = () => {
  const data = new Map();
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key), data };
};

test('each sequence walks its steps and ends', () => {
  assert.deepEqual(['look', stepAfter('look'), stepAfter('brightness')], ['look', 'brightness', '']);
  assert.deepEqual(['together', stepAfter('together'), stepAfter('together-look')], ['together', 'together-look', '']);
  assert.equal(stepAfter('check'), '');
  assert.equal(stepAfter('nonsense'), '');
  for (const id of GUIDE_SEQUENCES) assert.ok(isGuideStep(id));
});

test('every step names a control, a few words and the event that counts as using it', () => {
  for (const [id, step] of Object.entries(GUIDE_POINTER_STEPS)) {
    assert.ok(step.target, id);
    assert.ok(step.text.split(/\s+/).length <= 8, id);
    assert.ok(['click', 'change', 'pointerup'].includes(step.use), id);
    assert.ok(step.next === '' || isGuideStep(step.next), id);
    assert.ok(!/—|–/.test(step.text), id);
  }
});

test('the step is kept in the session storage under one key and survives a new store', () => {
  const storage = fakeStorage();
  const store = createGuidePointerStore(() => storage);
  assert.equal(store.read(), '');
  store.start('look');
  assert.equal(storage.data.get(GUIDE_POINTER_KEY), 'look');
  assert.equal(createGuidePointerStore(() => storage).read(), 'look');
});

test('advance moves on only from the current step, and the last step ends the pointer', () => {
  const storage = fakeStorage();
  const store = createGuidePointerStore(() => storage);
  store.start('look');
  store.advance('brightness');
  assert.equal(store.read(), 'look');
  store.advance('look');
  assert.equal(store.read(), 'brightness');
  store.advance('brightness');
  assert.equal(store.read(), '');
});

test('end can be limited to some steps, and a step that is not known is never believed', () => {
  const storage = fakeStorage();
  const store = createGuidePointerStore(() => storage);
  store.start('check');
  store.end(['look', 'brightness']);
  assert.equal(store.read(), 'check');
  store.end(['check']);
  assert.equal(store.read(), '');
  store.start('bogus');
  assert.equal(store.read(), '');
  storage.setItem(GUIDE_POINTER_KEY, 'old-step');
  assert.equal(store.read(), '');
});

test('listeners hear every change, and storage that throws only means memory', () => {
  const store = createGuidePointerStore(() => { throw new Error('no storage'); });
  let heard = 0;
  const stop = store.subscribe(() => { heard += 1; });
  store.start('together');
  assert.equal(store.read(), 'together');
  store.advance('together');
  store.end();
  stop();
  store.start('look');
  assert.equal(heard, 3);
});

import { placeBubble, visiblePart } from './guidePointer.js';

const view = { width: 390, height: 844 };

test('the bubble goes below a control near the top and above one near the bottom, never over it', () => {
  const high = placeBubble({ target: { top: 100, left: 20, width: 350, height: 300 }, bubble: { width: 240, height: 60 }, view });
  assert.equal(high.side, 'below');
  assert.ok(high.top >= 400);
  const low = placeBubble({ target: { top: 760, left: 20, width: 350, height: 40 }, bubble: { width: 240, height: 60 }, view });
  assert.equal(low.side, 'above');
  assert.ok(low.top + 60 <= 760);
});

test('the bubble stays inside the viewport sideways and falls back to the top when there is no room', () => {
  const edge = placeBubble({ target: { top: 100, left: 300, width: 80, height: 40 }, bubble: { width: 260, height: 60 }, view });
  assert.ok(edge.left >= 8 && edge.left + 260 <= 390 - 8 + 0.001);
  const none = placeBubble({ target: { top: 10, left: 0, width: 390, height: 820 }, bubble: { width: 260, height: 60 }, view });
  assert.equal(none.side, 'inside');
  assert.equal(none.top, 8);
});

test('only the part of a control inside the viewport is pointed at', () => {
  assert.deepEqual(visiblePart({ top: -20, left: 10, width: 100, height: 100 }, view), { top: 0, left: 10, width: 100, height: 80 });
  assert.equal(visiblePart({ top: 900, left: 10, width: 100, height: 100 }, view), null);
});

test('a picture guide counts its steps, and Next moves on without using the control', () => {
  const store = createGuidePointerStore(() => fakeStorage());
  for (const steps of Object.values(GUIDE_PATHS)) {
    steps.forEach((id, index) => {
      const step = GUIDE_POINTER_STEPS[id];
      assert.deepEqual([step.at, step.of, step.next], [index + 1, steps.length, steps[index + 1] || '']);
    });
  }
  const kept = fakeStorage();
  const walking = createGuidePointerStore(() => kept);
  walking.start('playlist-start');
  walking.skip();
  assert.equal(walking.read(), 'playlist-order');
  store.skip();
  assert.equal(store.read(), '');
});
