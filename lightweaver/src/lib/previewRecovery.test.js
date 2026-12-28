import test from 'node:test';
import assert from 'node:assert/strict';
import { getPatternById, isShippedPreviewSource, listPatterns } from './patternRegistry.js';
import { canRetryPreviewTile, createPreviewRecovery, frameBudget, startFrameDeadline } from './previewRecovery.js';

const frameDeadline = options => frameBudget(options).waitMs;

const plasma = { deadlineMs: 500, dialect: 'modern', animatedPreview: true,
  sources: [getPatternById('plasma').code], descriptors: [['plasma', 0]] };

test('a trusted Plasma preview waits through 1.4s of scheduling pressure on a first, running or replacement frame', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const warmed of [false, true, false]) {
    const budget = frameBudget({ ...plasma, warmed });
    assert.equal(budget.waitMs, 1100);
    let waiting = 0, expired = 0;
    const stop = startFrameDeadline(budget, () => expired++, () => waiting++, () => true);
    t.mock.timers.tick(550);
    assert.equal(waiting, 1);
    t.mock.timers.tick(850);
    assert.equal(expired, 0, 'the attached isolated worker can still reply');
    stop();
    t.mock.timers.tick(3000);
    assert.equal(expired, 0);
  }
});

test('a lost or hung renderer still has a hard stop and a missing first frame never retries', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const [change, attached, expires] of [
    [{}, false, 1100], [{}, true, 2200],
    [{ sources: ['while (true) {}'] }, true, 500],
    [{ descriptors: [['custom', 0]] }, true, 500],
    [{ descriptors: [...plasma.descriptors, ['untrusted', 0]] }, true, 500],
    [{ dialect: 'mapper' }, true, 500], [{ deadlineMs: 150 }, true, 150],
  ]) {
    let expired = 0;
    startFrameDeadline(frameBudget({ ...plasma, warmed: true, ...change }), () => expired++, null, () => attached);
    t.mock.timers.tick(expires - 1);
    assert.equal(expired, 0);
    t.mock.timers.tick(1);
    assert.equal(expired, 1);
    t.mock.timers.tick(3000);
    assert.equal(expired, 1, 'a dead worker cannot keep producing retries');
  }
  const recovery = createPreviewRecovery();
  const error = new Error('Pattern execution deadline exceeded.');
  const pattern = { patternId: 'plasma' };
  assert.equal(recovery.takeRetry(1, error, pattern), false);
  recovery.painted(1);
  assert.equal(recovery.takeRetry(1, error, pattern), true);
  recovery.painted(1);
  assert.equal(recovery.takeRetry(1, error, pattern), false);
});

test('a delayed frame is resampled instead of replayed across a hidden tab, look or card switch', () => {
  const recovery = createPreviewRecovery();
  const owner = {};
  const frame = { owner, currentOwner: owner, hidden: false, delayed: false };
  assert.equal(recovery.fresh(1, { ...frame, hidden: true }), false);
  assert.equal(recovery.fresh(1, { ...frame, currentOwner: {} }), false);
  assert.equal(recovery.fresh(1, { ...frame, delayed: true }), false);
  assert.equal(recovery.fresh(1, frame), true);
  recovery.painted(1);
  const late = { ...frame, delayed: true };
  assert.equal(recovery.fresh(1, late), false);
  assert.equal(recovery.fresh(1, late), false);
  assert.throws(() => recovery.fresh(1, late), /keep up/);
  assert.equal(recovery.fresh(2, late), false);
});

test('only a human reselecting the stopped shipped preview can retry without editing its cells', () => {
  const click = { trusted: true, error: 'Pattern preview stopped', selected: 'plasma', id: 'plasma',
    strips: [{ patternId: 'plasma' }, { patternId: 'lw2-forge' }] };
  assert.equal(canRetryPreviewTile(click), true);
  for (const change of [{ trusted: false }, { error: null }, { error: { waiting: true } },
    { selected: 'fire' }, { strips: [] }, { strips: [...click.strips, { patternId: 'custom-test' }] }]) {
    assert.equal(canRetryPreviewTile({ ...click, ...change }), false);
  }
});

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
