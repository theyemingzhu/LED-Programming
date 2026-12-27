import test from 'node:test';
import assert from 'node:assert/strict';
import { getPatternById, isShippedPreviewSource, listPatterns } from './patternRegistry.js';
import { frameBudget } from './previewRecovery.js';

const frameDeadline = options => frameBudget(options).waitMs;

test('only an exact shipped-to-shipped transition can wait 700ms for a new worker, and the wait always ends', () => {
  const plan = (ids, lastShipped = false) => frameBudget({ deadlineMs: 500, dialect: 'modern',
    warmed: lastShipped, sources: ids.map(id => getPatternById(id)?.code || 'return [1,2,3]'),
    descriptors: ids.map((id, index) => [id, index]),
  });
  const first = plan(['lw2-forge']);
  assert.equal(first.waitMs, 500);
  const next = plan(['lw2-forge', 'ocean'], first.shipped);
  assert.ok(next.waitMs > 700);
  assert.equal(next.waitMs, 1100);
  const unknown = plan(['lw2-forge', 'custom-other'], next.shipped);
  assert.deepEqual(unknown, { shipped: false, waitMs: 500 });
  assert.equal(plan(['fire'], unknown.shipped).waitMs, 500);
  assert.equal(plan(['fire']).waitMs, 500, 'a failed worker leaves no earlier success to spend');
});

test('rendering shipped patterns avoids reading unrelated custom projects on every frame', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const custom = { id: 'custom-test', code: 'return [1, 2, 3]' };
  const ids = ['fire', 'plasma', 'lw2-forge'];
  const shipped = ids.map(id => getPatternById(id, { storage: { getItem: () => null } }));
  const collisions = ids.map(id => ({ id, code: custom.code }));
  let reads = 0;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem(key) { reads++; return key === 'lw_custom_patterns' ? JSON.stringify([custom, ...collisions]) : null; },
  } });
  try {
    const sources = ids.map((id, index) => {
      const entry = getPatternById(id);
      assert.equal(entry, shipped[index], 'the shipped pattern wins an ID collision');
      assert.equal(isShippedPreviewSource(id, collisions[index].code), false);
      return entry.code;
    });
    const descriptors = ids.map((id, index) => [id, index]);
    assert.equal(frameDeadline({ deadlineMs: 500, warmed: true, dialect: 'modern', sources, descriptors }), 1100);
    assert.equal(reads, 0);
    assert.equal(isShippedPreviewSource(custom.id, custom.code), false);
    assert.equal(reads, 0);
    assert.deepEqual(getPatternById(custom.id), custom);
    assert.ok(reads > 0);
    assert.deepEqual(listPatterns().slice(-4), [custom, ...collisions]);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
});

test('only a previously rendered set of exact shipped pixels gets bounded scheduling tolerance', () => {
  const warmed = { deadlineMs: 500, warmed: true, dialect: 'modern',
    sources: ['plasma', 'lw2-forge'].map(id => getPatternById(id).code),
    descriptors: [['plasma', 0], ['lw2-forge', 1]] };
  assert.equal(frameDeadline(warmed), 1100);
  for (const change of [
    { warmed: false }, { dialect: 'mapper' }, { descriptors: null },
    { descriptors: [['plasma', 0]] }, { descriptors: [...warmed.descriptors, ['unknown', 0]] },
    { sources: [warmed.sources[0], 'return [1,2,3]'] },
  ]) assert.equal(frameDeadline({ ...warmed, ...change }), 500);
  assert.equal(frameDeadline({ ...warmed, deadlineMs: 50 }), 50);
});
