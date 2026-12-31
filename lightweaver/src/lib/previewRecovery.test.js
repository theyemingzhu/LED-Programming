import test from 'node:test';
import assert from 'node:assert/strict';
import { getPatternById, isShippedPreviewSource, listPatterns } from './patternRegistry.js';
import { canRetryPreviewTile, createPreviewRecovery, frameBudget, startFrameDeadline, stockPreviewKey } from './previewRecovery.js';
import { renderIsolatedPixelFrame } from './isolatedFrameEngine.js';
import { renderPixelFrame } from './frameEngine.js';
import { compile, evalPixel } from './patterns.js';

const frameDeadline = options => frameBudget(options).waitMs;

const plasma = { deadlineMs: 500, dialect: 'modern', animatedPreview: true,
  sources: [getPatternById('plasma').code], descriptors: [['plasma', 0]] };

test('Patterns reports the local stop reason without displaying worker text or guessing attachment', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const recovery = createPreviewRecovery(), owner = {}, other = {};
  const frame = { owner, currentOwner: owner, hidden: false };
  const timeout = (startup, attached, request = plasma) => {
    let error;
    const budget = frameBudget(request);
    if (startup) budget.startupMs = 3000;
    startFrameDeadline(budget, reason => { error = reason; }, null, () => attached);
    t.mock.timers.tick(3000);
    return error;
  };
  const lead = 'Pattern preview stopped: isolated rendering took too long or is unavailable in this browser. ';
  const unknown = 'Pattern preview stopped: rendering failed.';
  const start = timeout(true, true), pixels = timeout(false, true);
  assert.equal(recovery.stopMessage(1, start, frame), lead + 'Startup timeout (renderer attached).');
  assert.equal(recovery.stopMessage(1, pixels, frame), lead + 'Frame timeout (renderer attached).');
  assert.equal(recovery.stopMessage(1, timeout(true, false), frame), lead + 'Startup timeout.');
  assert.equal(recovery.stopMessage(1, timeout(false, false), frame), lead + 'Frame timeout.');
  assert.equal(recovery.stopMessage(1, timeout(false, true, { ...plasma, sources: ['private program'] }), frame),
    lead + 'Frame timeout.');
  const late = { ...frame, delayed: true };
  for (let i = 0; i < 2; i++) assert.equal(recovery.fresh(1, late), false);
  assert.throws(() => recovery.fresh(1, late), error => {
    assert.equal(recovery.stopMessage(1, error, frame), 'Pattern preview stopped: The preview could not keep up. Three late replies.');
    return true;
  });
  for (const message of [start.message, pixels.message, 'The preview could not keep up.', 'private name, URL, source or deadline']) {
    const forged = Object.assign(new Error(message), { attached: true, kind: 'startup', owner: other });
    assert.equal(recovery.stopMessage(1, forged, frame), unknown);
  }
  recovery.painted(1, owner, { patternId: 'plasma' });
  for (const changed of [{ ...frame, currentOwner: other }, { owner: other, currentOwner: other }]) {
    assert.equal(recovery.stopMessage(1, pixels, changed), lead + 'Frame timeout (renderer attached). Preview session changed.');
  }
  assert.equal(recovery.stopMessage(1, null, { owner }), unknown);
  assert.equal(recovery.stopMessage(2, null, { owner: other, currentOwner: other }), unknown);
});

for (const startup of [true, false]) {
  test(`a stale Aurora ${startup ? 'startup' : 'pixel'} deadline cannot stop the first sample after connection settles`, async t => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    const recovery = createPreviewRecovery(), opening = {}, owner = { opening }, connected = { opening };
    const options = { patternId: 'aurora', strips: [{ id: 'strip', patternId: 'aurora',
      pts: Array.from({ length: 12 }, (_, i) => ({ x: i, y: i % 3, p: i / 11 })) }] };
    let attempts = 0, expired;
    const isolated = {
      render(job) {
        assert.equal(job.samples.length, 12);
        if (++attempts === 2) return new Uint8Array(36).fill(123);
        return new Promise((_, reject) => {
          const budget = frameBudget({ ...plasma, ...job });
          if (startup) budget.startupMs = 3000;
          startFrameDeadline(budget, error => { expired = error; reject(error); }, null, () => true);
        });
      },
    };
    const first = renderIsolatedPixelFrame({ ...options, t: 0 }, recovery.rendererFor(1, isolated, owner));
    const stale = { owner, currentOwner: connected, hidden: false };
    assert.equal(recovery.fresh(1, stale), false, 'an old reply must never paint on the new connection');
    t.mock.timers.tick(startup ? 2999 : 2199);
    assert.equal(expired, undefined);
    t.mock.timers.tick(1);
    await assert.rejects(first, /deadline/);
    assert.equal(recovery.takeRetry(1, expired, options, stale), true);
    const next = recovery.rendererFor(1, isolated, connected);
    assert.equal(next, isolated, 'no fallback authorization may cross the change of owner');
    assert.equal(recovery.takeRetry(1, expired, options, stale), false, 'no unbounded restarts');
    const { pixels } = await renderIsolatedPixelFrame({ ...options, t: 3.5 }, next);
    assert.equal(attempts, 2);
    assert.equal(pixels.length, 12);
    assert.deepEqual(pixels[0], { r: 123, g: 123, b: 123 });
    assert.equal(recovery.fresh(1, { owner: connected, currentOwner: connected, hidden: false }), true);
  });
}

test('settling never grants a new sample to a hidden, changed or untrusted opening or a detached worker', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const opening = {};
  const stale = { owner: { opening }, currentOwner: { opening }, hidden: false };
  const timeout = (id = 'plasma', attached = true) => {
    let error;
    const budget = frameBudget({ ...plasma, descriptors: [[id, 0]], sources: [getPatternById(id)?.code || 'while(true){}'] });
    startFrameDeadline({ ...budget, startupMs: 3000 }, reason => { error = reason; }, null, () => attached);
    t.mock.timers.tick(3000);
    return error;
  };
  const error = timeout();
  for (const [reason, look, change] of [
    [new Error(error.message)], [timeout('plasma', false)], [timeout('custom')], [timeout('lw2-forge'), { patternId: 'lw2-forge' }],
    [error, { patternId: 'fire' }], [error, { strips: [{ patternId: 'custom' }] }],
    [error, {}, { hidden: true }], [error, {}, { currentOwner: { opening: {} } }],
    [error, {}, { owner: {} }], [error, {}, { layoutPreview: true }],
  ]) {
    const recovery = createPreviewRecovery();
    assert.equal(recovery.takeRetry(1, reason, { patternId: 'plasma', ...look }, { ...stale, ...change }), false);
    assert.equal(recovery.rendererFor(1, null, stale.currentOwner), null);
  }
});

test('identical Aurora artwork gets a clean view on a different document, card or comp only for exact stock', () => {
  const strips = [{ patternId: 'aurora' }];
  const selection = ['project', 2, 'card', 'group', 'comp'];
  const key = stockPreviewKey(strips, selection);
  assert.ok(key);
  assert.equal(stockPreviewKey(structuredClone(strips), [...selection]), key);
  selection.forEach((value, i) => {
    const other = [...selection];
    other[i] = String(value) + '-changed';
    assert.notEqual(stockPreviewKey(strips, other), key);
  });
  for (const id of ['custom', 'lw2-forge', 'toString']) {
    assert.equal(stockPreviewKey([...strips, { patternId: id }], selection), null);
  }
  const entry = getPatternById('aurora'), source = entry.code;
  try {
    entry.code = 'while (true) {}';
    assert.equal(stockPreviewKey(strips, selection), null);
  } finally { entry.code = source; }
});

for (const [patternId, count, startup] of [['ripple', 12, true], ['fire', 553, false]]) {
  test(`an attached cold ${patternId} deadline recovers a fresh sample without a new worker`, async t => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    const recovery = createPreviewRecovery();
    if (!startup) recovery.painted(1, {}, { patternId: 'ripple' });
    const generation = startup ? 1 : 2;
    const owner = {};
    const context = { owner, currentOwner: owner, hidden: false };
    const look = { patternId, strips: [{ id: 'whole', patternId,
      pts: Array.from({ length: count }, (_, i) => ({ x: i, y: i % 3, p: i / (count - 1) })) }] };
    const budget = frameBudget({ ...plasma, sources: [getPatternById(patternId).code], descriptors: [[patternId, 0]] });
    let timeout;
    startFrameDeadline({ ...budget, ...(startup && { startupMs: 3000 }) }, error => { timeout = error; }, null, () => true);
    t.mock.timers.tick(startup ? 2999 : 2199);
    assert.equal(timeout, undefined);
    t.mock.timers.tick(1);
    assert.match(timeout.message, /deadline/);
    assert.equal(recovery.takeRetry(generation, timeout, look, context), true);
    const worker = { render() { assert.fail('a cold deadline must not silently start another worker'); } };
    const fixed = recovery.rendererFor(generation, worker, owner);
    const now = await renderIsolatedPixelFrame({ ...look, t: 4 }, fixed);
    const later = await renderIsolatedPixelFrame({ ...look, t: 4.2 }, fixed);
    assert.deepEqual(now, renderPixelFrame({ ...look, t: 4 }));
    assert.deepEqual(later, renderPixelFrame({ ...look, t: 4.2 }));
    assert.notDeepEqual(now, later);
    assert.equal(recovery.takeRetry(generation, timeout, look, context), false);
    assert.equal(recovery.rendererFor(generation + 1, worker, owner), worker);
    assert.equal(recovery.rendererFor(generation, worker, {}), worker);
  });
}

test('a cold fallback requires the actual attached deadline, exact look and unchanged visible owner', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const owner = {}, service = {};
  const visible = { owner, currentOwner: owner, hidden: false };
  const look = { patternId: 'plasma' };
  const deadline = (change = {}, attached = true, startupMs = 3000) => {
    let expired;
    startFrameDeadline({ ...frameBudget({ ...plasma, ...change }), startupMs }, error => { expired = error; }, null, () => attached);
    t.mock.timers.tick(startupMs);
    return expired;
  };
  const timeout = deadline();
  for (const [error, sample = look, context = visible] of [
    [new Error(timeout.message)], [new Error('Invalid pattern frame reply.')], [deadline({}, false)],
    [deadline({ animatedPreview: false })], [deadline({ dialect: 'mapper' })], [deadline({}, true, 200)],
    [deadline({ sources: ['return 0'] })], [deadline({ descriptors: [['user-pattern', 0]] })],
    [timeout, look, { ...visible, hidden: true }], [timeout, look, { ...visible, currentOwner: {} }],
    [timeout, look, {}], [timeout, { patternId: 'ripple' }], [timeout, { patternId: 'toString' }],
    [timeout, { ...look, strips: [{ patternId: 'fire' }] }], [timeout, { ...look, blendPatternId: 'custom' }],
    [deadline({ descriptors: [['lw2-forge', 0]], sources: [getPatternById('lw2-forge').code] }), { patternId: 'lw2-forge' }],
  ]) {
    const recovery = createPreviewRecovery();
    assert.equal(recovery.takeRetry(1, error, sample, context), false);
    assert.equal(recovery.rendererFor(1, service, owner), service);
  }
  const pattern = getPatternById('plasma');
  const original = pattern.code;
  try {
    pattern.code = 'return [1, 0, 0]';
    assert.equal(createPreviewRecovery().takeRetry(1, timeout, look, visible), false);
  } finally { pattern.code = original; }
});

test('an attached Plasma comp that stalls twice keeps rendering current pixels without a third sandbox', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const recovery = createPreviewRecovery();
  const owner = {};
  const patternId = 'plasma';
  const strips = [{ id: 'whole', patternId, pts: Array.from({ length: 12 }, (_, i) => ({ x: i, y: i % 3, p: i / 11 })) }];
  const pattern = { patternId, strips };
  const stall = () => {
    let resume = false;
    startFrameDeadline(frameBudget(plasma), error => { resume = recovery.takeRetry(7, error, pattern); }, null, () => true);
    t.mock.timers.tick(2200);
    return resume;
  };
  recovery.painted(7);
  assert.equal(stall(), true);
  recovery.painted(7);
  assert.equal(stall(), true, 'a second scheduling stall must not kill an already playing Plasma comp');
  const unavailable = { render() { assert.fail('do not restart the stalled sandbox'); } };
  const first = await renderIsolatedPixelFrame({ ...pattern, t: 116 }, recovery.rendererFor(7, unavailable));
  const next = await renderIsolatedPixelFrame({ ...pattern, t: 119 }, recovery.rendererFor(7, unavailable));
  assert.deepEqual(first, renderPixelFrame({ ...pattern, t: 116 }));
  assert.deepEqual(next, renderPixelFrame({ ...pattern, t: 119 }));
  assert.notDeepEqual(next, first);
  assert.equal(recovery.fresh(7, { owner, currentOwner: {}, hidden: false }), false);
  assert.equal(recovery.fresh(7, { owner, currentOwner: owner, hidden: true }), false);
  assert.equal(recovery.rendererFor(8, unavailable), unavailable);
});

test('a playing Forge and Ocean comp backs off after two attached stalls and samples fresh isolated pixels once', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const owner = {}, frame = { owner, currentOwner: owner, hidden: false };
  const look = { patternId: 'lw2-forge', strips: Array.from({ length: 12 }, (_, i) => ({
    id: 'strip-' + i, patternId: i === 1 ? 'ocean' : 'lw2-forge',
    pts: Array.from({ length: i ? 46 : 47 }, (_, x) => ({ x, y: i, p: x / 46 })),
  })) };
  for (const startup of [false, true]) {
    let now = 360000, waiting = 0, requests = 0;
    const recovery = createPreviewRecovery({ now: () => now });
    recovery.painted(1, owner, look);
    const isolated = { render(job) {
      requests++;
      assert.equal(job.samples.length, 553);
      assert.deepEqual(job.descriptors, [['lw2-forge', 0], ['ocean', 1]]);
      if (requests === 3) {
        assert.equal(job.samples[0].args[3], now / 1000);
        return new Uint8Array(553 * 3).fill(89);
      }
      const budget = frameBudget({ ...plasma, ...job });
      if (requests === 2 && startup) budget.startupMs = 3000;
      let timeout;
      startFrameDeadline(budget, reason => { timeout = reason; }, () => { waiting++; }, () => true);
      const ms = budget.startupMs || 2200;
      t.mock.timers.tick(ms);
      now += ms;
      throw timeout;
    } };
    const sample = () => renderIsolatedPixelFrame({ ...look, t: now / 1000 }, recovery.rendererFor(1, isolated, owner));
    const stall = async expected => {
      await assert.rejects(sample(), error => {
        assert.match(error.message, /deadline/);
        assert.equal(recovery.takeRetry(1, error, look, frame), expected);
        return true;
      });
    };
    await stall(true);
    // A replacement can stall at startup or after painting for several
    // seconds. Neither case has reached 300 healthy frames yet.
    if (!startup) for (let i = 0; i < 299; i++) {
      now += 34;
      assert.equal(recovery.fresh(1, frame), true);
      recovery.painted(1, owner, look);
    }
    await stall(true);
    assert.equal(waiting, startup ? 1 : 2);
    assert.equal(recovery.readyToSample(1), false);
    assert.equal(recovery.fresh(1, frame), false, 'a previous reply cannot reopen the save gate during backoff');
    assert.equal(recovery.readyToSample(2), true, 'never hold up a different generation');
    now += 1099;
    assert.equal(recovery.readyToSample(1), false);
    now++;
    assert.equal(recovery.readyToSample(1), true);
    assert.equal(recovery.fresh(1, { ...frame, delayed: true, look }), false);
    const { pixels } = await sample();
    assert.equal(requests, 3, 'no on-page signature fallback');
    assert.equal(recovery.fresh(1, frame), true);
    assert.deepEqual(pixels[0], { r: 89, g: 89, b: 89 });
    recovery.painted(1, owner, look);
    await stall(false);
  }
});

test('a Forge base with Ocean on the first three strips checks the collector’s exact source order', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const look = { patternId: 'lw2-forge', strips: Array.from({ length: 12 }, (_, i) => ({
    id: 'strip' + i, patternId: i < 3 ? 'ocean' : 'lw2-forge',
    pts: Array.from({ length: i ? 46 : 47 }, (_, x) => ({ x, y: i, p: x / 46 })),
  })) };
  const owner = {}, frame = { owner, currentOwner: owner, hidden: false };
  let now = 0, job;
  const isolated = { render(request) { job = request; return new Uint8Array(request.samples.length * 3); } };
  await renderIsolatedPixelFrame({ ...look, t: 0 }, isolated);
  assert.equal(job.samples.length, 553);
  assert.deepEqual(job.descriptors, [['ocean', 0], ['lw2-forge', 1]]);
  const timeout = (changes = {}) => {
    let error;
    const budget = frameBudget({ ...plasma, ...job, ...changes });
    startFrameDeadline(budget, reason => { error = reason; }, null, () => true);
    t.mock.timers.tick(2200);
    return error;
  };
  const started = () => {
    const recovery = createPreviewRecovery({ now: () => now });
    recovery.painted(1, owner, look);
    assert.equal(recovery.takeRetry(1, timeout(), look, frame), true);
    return recovery;
  };
  const recovery = started();
  assert.equal(recovery.takeRetry(1, timeout(), look, frame), true, 'the first strip overrides the base');
  assert.equal(recovery.readyToSample(1), false);
  now += 1100;
  assert.equal(recovery.readyToSample(1), true);
  assert.equal(recovery.rendererFor(1, isolated, owner), isolated);
  assert.equal(recovery.fresh(1, { ...frame, hidden: true }), false);
  assert.equal(recovery.fresh(1, frame), true);
  recovery.painted(1, owner, look);
  assert.equal(recovery.takeRetry(1, timeout(), look, frame), false, 'a third stall stops');
  assert.equal(started().takeRetry(1, timeout(), look, { ...frame, hidden: true }), false);
  const [ocean, forge] = job.descriptors;
  const switched = { ...look, strips: [...look.strips].reverse() };
  assert.equal(started().takeRetry(1, timeout({ descriptors: [forge, ocean] }), switched, frame), false,
    'a different strip order cannot inherit the first timeout');
  for (const changes of [
    { descriptors: [forge, ocean] }, { descriptors: [ocean, ocean, forge] },
    { descriptors: [ocean], sources: [job.sources[0]] }, { descriptors: [ocean] },
    { sources: [job.sources[0], 'return [1,2,3]'] },
  ]) assert.equal(started().takeRetry(1, timeout(changes), look, frame), false);
});

test('signature backoff requires two distinct trusted deadlines for the same visible, attached and painted sources', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const owner = {}, visible = { owner, currentOwner: owner, hidden: false };
  const forge = 'lw2-forge';
  const deadline = (ids, attached = true) => {
    let error;
    const budget = frameBudget({ ...plasma, sources: ids.map(id => getPatternById(id).code),
      descriptors: ids.map((id, i) => [id, i]) });
    startFrameDeadline(budget, reason => { error = reason; }, null, () => attached);
    t.mock.timers.tick(2200);
    return error;
  };
  for (const change of ['detached', 'unattached-first', 'replayed', 'forged', 'forged-first', 'hidden', 'owner',
    'layout', 'alias', 'changed', 'other', 'edited', 'other-first']) {
    const recovery = createPreviewRecovery();
    const ids = [change === 'alias' ? forge + '--abcdef' : forge, 'ocean'];
    const look = { patternId: ids[0], strips: ids.map(patternId => ({ patternId })) };
    const first = deadline(change === 'other-first' ? ['ocean'] : ids, change !== 'unattached-first');
    const second = deadline(change === 'other' ? [forge] : ids, change !== 'detached');
    recovery.painted(3, owner, look);
    assert.equal(recovery.takeRetry(3, change === 'forged-first' ? new Error(first.message) : first, look, visible), true);
    const entry = getPatternById(forge), original = Object.getOwnPropertyDescriptor(entry, 'code');
    try {
      if (change === 'edited') Object.defineProperty(entry, 'code', { value: 'return [1,0,0]' });
      const reason = change === 'replayed' ? first : change === 'forged' ? new Error(second.message) : second;
      const frame = { ...visible, currentOwner: change === 'owner' ? {} : owner,
        hidden: change === 'hidden', layoutPreview: change === 'layout' };
      const current = change === 'changed' ? { ...look, blendPatternId: 'fire' } : look;
      assert.equal(recovery.takeRetry(3, reason, current, frame), false, change);
      assert.equal(recovery.rendererFor(3, null), null);
    } finally { Object.defineProperty(entry, 'code', original); }
  }
});

test('a second timeout cannot escape isolation through an altered, mixed, inherited or detached input', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const service = {};
  const entry = getPatternById('plasma');
  const original = entry.code;
  let error, detached;
  startFrameDeadline(frameBudget(plasma), value => { error = value; }, null, () => true);
  startFrameDeadline(frameBudget(plasma), value => { detached = value; }, null, () => false);
  t.mock.timers.tick(2200);
  for (const [reason, options] of [
    [detached, {}], [new Error('Pattern execution deadline exceeded.'), {}],
    [error, { patternId: 'ocean' }], [error, { blendPatternId: 'fire' }],
    [error, { patternId: 'constructor' }], [error, { patternId: 'toString' }],
    [error, { strips: [{ patternId: 'custom' }] }], [error, { blendPatternId: 'custom' }],
    [error, { blendSourcePatternId: 'custom' }], [error, { strips: [{ patternId: 'lw2-forge' }] }],
  ]) {
    const recovery = createPreviewRecovery();
    const pattern = { patternId: 'plasma' };
    assert.equal(recovery.takeRetry(2, error, pattern), false);
    recovery.painted(2);
    assert.equal(recovery.takeRetry(2, error, pattern), true);
    assert.equal(recovery.takeRetry(2, reason, { ...pattern, ...options }), false);
    assert.equal(recovery.rendererFor(2, service), service);
  }
  const recovery = createPreviewRecovery();
  recovery.painted(5);
  assert.equal(recovery.takeRetry(5, error, { patternId: 'plasma' }), true);
  assert.equal(recovery.takeRetry(5, error, { patternId: 'plasma' }), true);
  const fixed = recovery.rendererFor(5, service);
  assert.equal(recovery.takeRetry(5, error, { patternId: 'plasma' }), false);
  const changed = 'return [1, 0, 0]';
  const job = { sources: [original], samples: [], descriptors: [['plasma', 0]] };
  assert.throws(() => fixed.render({ ...job, sources: [changed] }), /source/i);
  assert.throws(() => fixed.render({ ...job, descriptors: [['constructor', 0]] }), /source/i);
  assert.throws(() => fixed.render({ ...job, sources: [original, changed] }), /source/i);
  try {
    entry.code = changed;
    assert.throws(() => fixed.render(job), /source/i);
    assert.throws(() => fixed.render({ ...job, sources: [changed] }), /source/i);
  } finally { entry.code = original; }
});

test('only an attached replacement startup deadline for that same successful look may use fixed pixels', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const pattern = { patternId: 'plasma' };
  const first = new Error('Pattern execution deadline exceeded.');
  const fixture = (attached, change = {}) => {
    let timeout;
    const stop = startFrameDeadline({ ...frameBudget({ ...plasma, ...change }), startupMs: 3000 },
      error => { timeout = error; }, null, () => attached);
    t.mock.timers.tick(2999);
    assert.equal(timeout, undefined);
    t.mock.timers.tick(1);
    stop();
    assert.equal(timeout.message, 'Pattern isolation startup deadline.');
    return timeout;
  };
  const startup = fixture(true);
  const setup = () => {
    const recovery = createPreviewRecovery();
    assert.equal(recovery.takeRetry(6, startup, pattern), false);
    recovery.painted(6);
    assert.equal(recovery.takeRetry(6, startup, pattern), false);
    assert.equal(recovery.takeRetry(6, first, pattern), true);
    return recovery;
  };
  for (const reason of [fixture(false), fixture(true, { dialect: 'mapper' }), fixture(true, { animatedPreview: false }),
    fixture(true, { sources: ['return 0'] }), new Error('Pattern isolation startup deadline.'),
    new Error('Invalid pattern frame reply.'), new Error('Pattern service disposed.')]) {
    assert.equal(setup().takeRetry(6, reason, pattern), false);
  }
  assert.equal(setup().takeRetry(6, startup, { patternId: 'ocean' }), false);
  assert.equal(setup().takeRetry(7, startup, pattern), false);
  const recovery = setup();
  assert.equal(recovery.takeRetry(6, startup, pattern), true);
  assert.ok(recovery.rendererFor(6, null));
  assert.equal(recovery.takeRetry(6, startup, pattern), false);
});

test('all fixed preview colors match the isolated compiler for exact stock patterns and numeric tuners', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ids = ['plasma', 'ripple', 'ocean', 'rainbow', 'fire', 'aurora', 'lava', 'meteor', 'pulse-ring', 'sunset'];
  const sources = ids.map(id => getPatternById(id).code);
  const descriptors = ids.map((id, index) => [id, index]);
  const options = { patternId: ids[0], strips: ids.map(patternId => ({ patternId })) };
  const recovery = createPreviewRecovery();
  recovery.painted(8);
  for (let stall = 0; stall < 2; stall++) {
    startFrameDeadline(frameBudget({ ...plasma, descriptors, sources }), reason => {
      assert.equal(recovery.takeRetry(8, reason, options), true);
    }, null, () => true);
    t.mock.timers.tick(2200);
  }
  const renderer = recovery.rendererFor(8, null);
  const samples = [], expected = [];
  for (const [id, source] of descriptors) {
    const reference = compile(sources[source]).fn;
    assert.ok(reference, id);
    for (let i = 0; i < 240; i++) {
      const t = i * 0.613;
      const params = { speed: 0.1 + i / 100, freq: 2 + i % 18, rise: 0.2 + i / 50, scale: 1 + i % 9,
        tailLen: 0.02 + (i % 38) / 100, ringWidth: 0.01 + (i % 19) / 100 };
      const args = [i, i % 13 / 12, i % 7 / 6, t, t / 65.536 % 1, 240, [], i % 29 / 29, 0, params, 'layer', i / 239];
      samples.push({ source, args });
      const { r, g, b } = evalPixel(reference, ...args);
      expected.push(r, g, b);
    }
  }
  assert.deepEqual(renderer.render({ sources, descriptors, samples }), Uint8Array.from(expected));
  const source = 1;
  for (const speed of ['1', null, Infinity, {}, { valueOf() { assert.fail('never coerce objects'); } }]) {
    const args = [1, 0, 0, 0, 0, 1, [], 0, 0, { speed, freq: 1 }];
    assert.throws(() => renderer.render({ sources, descriptors, samples: [{ source, args }] }), /numeric/);
  }
});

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

test('three late Aurora replies are discarded before the same visible owner takes a fresh fixed sample', async () => {
  const owner = {};
  const recovery = createPreviewRecovery();
  const look = { patternId: 'aurora', strips: [{ id: 'whole', patternId: 'aurora', pts: [{ x: 1, y: 0 }] }] };
  recovery.painted(9, owner, look);
  let retired = 0;
  const late = { owner, currentOwner: owner, hidden: false, delayed: true, look,
    retire: () => { retired++; return true; } };
  for (let n = 1; n <= 3; n++) {
    assert.equal(recovery.fresh(9, late), false);
    assert.equal(retired, n === 3 ? 1 : 0);
  }
  const frame = await renderIsolatedPixelFrame({ ...look, t: 26 }, recovery.rendererFor(9, null));
  assert.deepEqual(frame, renderPixelFrame({ ...look, t: 26 }));
  assert.equal(recovery.fresh(9, { ...late, delayed: false }), true);
  assert.equal(recovery.fresh(9, { ...late, delayed: false, hidden: true }), false);
  assert.equal(recovery.fresh(9, { ...late, delayed: false, currentOwner: {} }), false);
  assert.equal(recovery.rendererFor(10, null), null);
});

for (const sun of ['sunset', 'lw2-golden-hour', 'lw2-raking-light']) {
  test(`three late replies on a 708-light stock comp with ${sun} recover only fresh pixels`, async () => {
    const owner = {}, recovery = createPreviewRecovery(), isolated = {};
    const strips = ['lava', 'meteor', 'pulse-ring', sun].map((patternId, i) => ({
      id: 'layer-' + i, patternId, brightness: i ? 1 : 0,
      pts: Array.from({ length: 177 }, (_, x) => ({ x, y: i, p: x / 176 })),
    }));
    const look = { patternId: 'lava', strips };
    recovery.painted(2, owner, look);
    let retired = 0;
    const late = { owner, currentOwner: owner, hidden: false, delayed: true, look,
      retire: () => { retired++; return true; } };
    for (let i = 1; i <= 3; i++) {
      assert.equal(recovery.fresh(2, late), false);
      assert.equal(retired, i === 3 ? 1 : 0);
    }
    const renderer = recovery.rendererFor(2, isolated, owner);
    const options = { ...look, t: 91.25, bpm: 93 };
    if (sun === 'sunset') {
      const perStripFns = new Map(strips.map(({ patternId }) => [patternId, compile(getPatternById(patternId).code).fn]));
      assert.deepEqual(await renderIsolatedPixelFrame(options, renderer), renderPixelFrame({ ...options, perStripFns }));
    } else {
      assert.equal(renderer, isolated, 'a signature always stays in the sandbox');
      let requests = 0;
      isolated.render = ({ samples, descriptors, sources }) => {
        requests++;
        assert.equal(samples.length, 708);
        assert.equal(samples.at(-1).args[3], options.t);
        assert.equal(descriptors.at(-1)[0], sun);
        assert.equal(sources.at(-1), getPatternById(sun).code);
        return new Uint8Array(samples.length * 3);
      };
      await renderIsolatedPixelFrame(options, renderer);
      assert.equal(requests, 1);
      assert.equal(recovery.fresh(2, { ...late, delayed: false }), true);
      recovery.painted(2, owner, look);
      assert.equal(recovery.takeRetry(2, new Error('Pattern execution deadline exceeded.'), look, late), false);
      for (let i = 0; i < 2; i++) assert.equal(recovery.fresh(2, late), false);
      assert.throws(() => recovery.fresh(2, late), /keep up/);
      assert.equal(retired, 1);
    }
  });
}

test('the first slow Low sun sample from a replacement worker does not inherit the retired worker’s misses', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ids = ['lava', 'meteor', 'pulse-ring', 'lw2-raking-light'];
  const look = { patternId: ids[0], strips: ids.map(patternId => ({ patternId })) };
  const budget = frameBudget({ ...plasma, sources: ids.map(id => getPatternById(id).code),
    descriptors: ids.map((id, index) => [id, index]) });
  for (const timeout of [false, true]) {
    const recovery = createPreviewRecovery(), owner = {}, sandbox = {};
    let retired = 0;
    const frame = { owner, currentOwner: owner, hidden: false, look, retire: () => { retired++; return true; } };
    recovery.painted(1, owner, look);
    function sample(ms) {
      let delayed = false, error;
      const stop = startFrameDeadline(budget, reason => { error = reason; }, () => { delayed = true; }, () => true);
      t.mock.timers.tick(ms);
      stop();
      if (error) {
        assert.equal(recovery.takeRetry(1, error, look, frame), true);
        return false;
      }
      return recovery.fresh(1, { ...frame, delayed });
    }
    assert.equal(sample(700), false);
    assert.equal(sample(700), false);
    assert.equal(sample(timeout ? 2200 : 700), false);
    assert.equal(retired, timeout ? 0 : 1);
    assert.equal(recovery.rendererFor(1, sandbox, owner), sandbox);
    assert.equal(sample(700), false, 'discard a slow replacement sample and wait for a fresh one');
    assert.equal(sample(40), true);
    recovery.painted(1, owner, look);
    assert.equal(sample(700), false);
    assert.equal(sample(700), false);
    assert.throws(() => sample(700), /keep up/);
    assert.equal(retired, timeout ? 0 : 1, 'no third worker');
  }
});

test('a delayed signature cannot bypass the shared retry limit, changed source or attachment checks', () => {
  const id = 'lw2-raking-light';
  for (const reason of ['retried', 'custom', 'edited', 'detached', 'owner', 'alias']) {
    const recovery = createPreviewRecovery(), owner = {};
    const look = { patternId: reason === 'alias' ? id + '--abcdef' : id,
      strips: [{ patternId: reason === 'custom' ? 'custom-local' : 'meteor' }] };
    recovery.painted(3, owner, look);
    if (reason === 'retried') assert.equal(recovery.takeRetry(3, new Error('Pattern execution deadline exceeded.'), look), true);
    const entry = getPatternById(id), original = Object.getOwnPropertyDescriptor(entry, 'code');
    try {
      if (reason === 'edited') Object.defineProperty(entry, 'code', { value: 'return [1,0,0]' });
      const active = reason === 'owner' ? {} : owner;
      const late = { owner: active, currentOwner: active, hidden: false, delayed: true, look,
        retire: () => { assert.equal(reason, 'detached'); return false; } };
      for (let i = 0; i < 2; i++) assert.equal(recovery.fresh(3, late), false);
      assert.throws(() => recovery.fresh(3, late), /keep up/);
      assert.equal(recovery.rendererFor(3, null), null);
    } finally { Object.defineProperty(entry, 'code', original); }
  }
});

test('three spaced Ripple delays retire the late worker despite healthy frames between them', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0, retired = 0;
  const owner = {}, recovery = createPreviewRecovery({ now: () => now });
  const look = { patternId: 'ripple', strips: [{ id: 'whole', patternId: 'ripple',
    pts: Array.from({ length: 12 }, (_, i) => ({ x: i, y: i % 3, p: i / 11 })) }] };
  const frame = { owner, currentOwner: owner, look, retire: () => { retired++; return true; } };
  recovery.painted(9, owner, look);
  for (const time of [114000, 123000, 135000]) {
    now = time;
    let delayed = false;
    const stop = startFrameDeadline(frameBudget({ ...plasma, descriptors: [['ripple', 0]],
      sources: [getPatternById('ripple').code] }), () => assert.fail('early timeout'), () => { delayed = true; }, () => true);
    t.mock.timers.tick(549);
    assert.equal(delayed, false);
    t.mock.timers.tick(1);
    assert.equal(delayed, true);
    t.mock.timers.tick(250);
    stop();
    assert.equal(recovery.fresh(9, { ...frame, delayed }), false, 'never use the late pixels');
    if (time === 135000) break;
    assert.equal(retired, 0);
    for (let i = 0; i < 210; i++) {
      assert.equal(recovery.fresh(9, frame), true);
      recovery.painted(9, owner, look);
    }
  }
  assert.equal(retired, 1);
  const fixed = recovery.rendererFor(9, null);
  const first = await renderIsolatedPixelFrame({ ...look, t: 136 }, fixed);
  const second = await renderIsolatedPixelFrame({ ...look, t: 136.2 }, fixed);
  assert.deepEqual(second, renderPixelFrame({ ...look, t: 136.2 }));
  assert.notDeepEqual(second, first);
});

test('intermittent delays cannot retire an unrelated, detached, unknown or long-recovered preview', () => {
  for (const changed of ['owner', 'generation', 'hidden', 'age', 'unsupported', 'detached', 'custom', 'look']) {
    let now = 0, owner = {}, generation = 1;
    const recovery = createPreviewRecovery({ now: () => now });
    const look = { patternId: changed === 'unsupported' ? 'lw2-forge' : changed === 'custom' ? 'custom-test' : 'ripple' };
    const retire = () => { assert.equal(changed, 'detached'); return false; };
    for (let i = 0; i < 3; i++) {
      if (i === 2 && changed === 'owner') owner = {};
      if (i === 2 && changed === 'generation') generation++;
      now += changed === 'age' ? 150000 : 8000;
      recovery.painted(generation, owner, look);
      const sampled = changed === 'look' && i === 1 ? { patternId: 'fire' } : look;
      assert.equal(recovery.fresh(generation, { owner, currentOwner: owner, look: sampled, retire,
        delayed: true, hidden: changed === 'hidden' && i === 1 }), false);
    }
    assert.equal(recovery.rendererFor(generation, null), null);
  }
});

test('a late worker can never authorize a new owner, unseen source, or detached renderer', () => {
  const owner = {};
  const look = { patternId: 'aurora' };
  for (const change of [
    { painted: false }, { previous: {} }, { generation: 2 }, { retire: () => false },
    { look: { patternId: 'plasma' } }, { look: { ...look, strips: [{ patternId: 'custom' }] } },
    { look: { ...look, blendPatternId: 'lw2-forge' } },
  ]) {
    const recovery = createPreviewRecovery();
    if (change.painted !== false) recovery.painted(change.generation || 1, change.previous || owner, look);
    const late = { owner, currentOwner: owner, hidden: false, delayed: true, look,
      retire: () => assert.fail('must not retire this worker'), ...change };
    assert.equal(recovery.fresh(1, late), false);
    assert.equal(recovery.fresh(1, late), false);
    assert.throws(() => recovery.fresh(1, late), /keep up/);
    assert.equal(recovery.rendererFor(1, null), null);
  }
});

test('only well-formed descriptors with exact numeric source indices get the stock budget', () => {
  for (const descriptors of [[['plasma', '0']], [['plasma', 0, 'custom']], [[null, 0]], [['constructor', 0]]]) {
    assert.deepEqual(frameBudget({ ...plasma, descriptors }), { waitMs: 500, shipped: false });
  }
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
