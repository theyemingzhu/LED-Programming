import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeanLightsSession } from './lightsDirectorSession.js';
import { createCardLink } from './cardLink.js';
import { createTransportAuthority, CARD_TRANSPORTS } from './cardTransport.js';
import { observePreviewRequest, waitForFrameHeaders } from './previewRequestTiming.js';
import { frameCountDelta, frameTimeoutText } from './cardActionTrail.js';

// A frame stream the test drives by hand.
function fakeStream(options, extras = {}) {
  const stream = {
    options, pushed: [], started: false, stops: [], stats: { consecutiveFailures: 0, failingForMs: 0, lastError: null },
    start() { stream.started = true; return true; },
    push(frame) { stream.pushed.push(frame); return true; },
    async stop(args) {
      stream.stops.push(args || null);
      if (extras.failRelease) stream.stats = { ...stream.stats, lastError: extras.failRelease };
    },
    getStats: () => stream.stats,
  };
  return stream;
}

function setup(extras = {}) {
  const clock = { time: 0, timers: [], tick(ms) { clock.time += ms; clock.timers.forEach(t => t?.fn()); } };
  const calls = [];
  const states = [];
  const streams = [];
  const session = createLeanLightsSession({
    host: 'card.local', fps: 18, authority: { transport: 'local-origin' },
    validateCurrent: () => true,
    onStateChange: next => states.push(next),
    createStream: options => { calls.push('createStream'); const s = fakeStream(options, extras); streams.push(s); return s; },
    getColorProfile: () => null,
    failureGraceMs: 5000,
    now: () => clock.time,
    setIntervalImpl: (fn, ms) => { clock.timers.push({ fn, ms }); return clock.timers.length; },
    clearIntervalImpl: id => { clock.timers[id - 1] = null; },
  });
  return { session, calls, states, streams, clock };
}

test('start makes the stream, goes live and sends the first frame, with nothing read first', async () => {
  const { session, calls, streams } = setup();
  await session.start(['#111111']);
  assert.deepEqual(calls, ['createStream']);
  assert.equal(streams[0].started, true);
  assert.deepEqual(streams[0].pushed, [['#111111']]);
  assert.equal(session.status().state, 'live');
  assert.equal(streams[0].options.host, 'card.local');
  assert.deepEqual(streams[0].options.authority, { transport: 'local-origin' });
  assert.equal(typeof streams[0].options.canSendFrame, 'function');
  assert.equal(typeof streams[0].options.onHealth, 'function');
});

test('a card that already reports streaming is not refused (nothing is read)', async () => {
  const { session } = setup();
  await assert.doesNotReject(() => session.start(['#111111']));
});

test('frame timeouts distinguish missing headers, slow bodies and overlapping checks on this boot only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, streams } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  onHealth({ delivered: true });
  const host = 'card.local';
  const card = { id: 'lw-123412341234' };
  const status = { app: 'Lightweaver', provisioningContractVersion: 1, cardId: card.id, bootId: 'now',
    firmwareVersion: '1.9.1', buildId: 'a'.repeat(40),
    runtimePhase: 'ready', commandReady: true, playbackReady: true, outputReady: true, knownGoodProject: true };
  const calls = [];
  let endPoll, endPermission, miss;
  const fetchImpl = async (url, { signal }) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/api/status') return new Promise(resolve => { endPoll = () => resolve({ ok: true, json: async () => status }); });
    if (path === '/api/owner/capability') return new Promise(resolve => { endPermission = () => resolve({ ok: true, json: async () => ({}) }); });
    const body = !!signal;
    const wait = () => new Promise((_, reject) => { miss = () =>
      reject(new DOMException('private', body ? 'AbortError' : 'TimeoutError')); });
    return body ? { ok: true, json: wait } : wait();
  };
  const link = createCardLink({ host, fetchImpl, directPingIntervalMs: 1000 });
  t.after(() => link.destroy());
  link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness: status });
  const authority = createTransportAuthority({ transport: CARD_TRANSPORTS.DIRECT, host, status, link, fetchImpl });
  const frame = signal => authority.request('/api/stream/frame', { method: 'POST', signal })
    .catch(lastError => {
      assert.equal(lastError.name, signal ? 'AbortError' : 'TimeoutError');
      onHealth({ delivered: false, lastError });
    });
  const deadline = new AbortController();
  const pending = frame(deadline.signal);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1000);
  endPoll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(link.getState().state, 'connected-direct');
  assert.equal(link.getState().operationGeneration, authority.operationGeneration);
  // Chromium rejects a stalled response.json() with AbortError even when
  // the reason on this request's signal is a timeout.
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  miss();
  await pending;
  const permission = authority.request('/api/owner/capability', { method: 'POST' });
  const second = frame();
  miss();
  await second;
  endPermission();
  await permission;
  const old = createTransportAuthority({ transport: CARD_TRANSPORTS.DIRECT, host, status: { ...status, bootId: 'old' }, fetchImpl });
  const oldPermission = old.request('/api/owner/capability', { method: 'POST' });
  const third = frame();
  miss();
  await third;
  endPermission();
  await oldPermission;
  const stop = new AbortController();
  const cancelled = frame(stop.signal);
  await new Promise(resolve => setImmediate(resolve));
  stop.abort();
  miss();
  await cancelled;
  const { frameTimeouts, afterHeaders, withStatus, withPermission, timeouts } = session.deliveryStats();
  assert.deepEqual({ frameTimeouts, afterHeaders, withStatus, withPermission, timeouts },
    { frameTimeouts: 3, afterHeaders: 1, withStatus: 1, withPermission: 1, timeouts: 3 });
  assert.equal(session.deliveryStats().missed, 4);
  assert.equal(calls.length, 7);
  await session.stop();
});

test('only a measured full wait before frame headers counts a last check, once per final attempt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, streams } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  const target = { host: 'private.local', cardId: 'private-card', bootId: 'private-boot', operationGeneration: 4 };
  const timeout = (reason, afterHeaders = false) => {
    const observe = observePreviewRequest('frame', target);
    const init = { signal: new AbortController().signal };
    if (reason) {
      const clear = waitForFrameHeaders(init, record => {
        if (reason === 'advance') return true;
        record?.(reason);
        return false;
      });
      t.mock.timers.tick(1000);
      t.mock.timers.tick(250);
      clear();
    }
    const lastError = new DOMException('private', 'TimeoutError');
    observe(lastError, afterHeaders, init.signal);
    onHealth({ delivered: false, lastError });
  };
  const start = session.deliveryStats();
  timeout('same-picture');
  timeout('not-queued');
  timeout('changed-owner');
  timeout('link-not-warm');
  timeout(); // No early check was available.
  timeout('same-picture', true);
  timeout('advance');
  onHealth({ delivered: false, lastError: { name: 'TimeoutError', waitReason: 'same-picture' } });
  const stats = session.deliveryStats();
  const reasons = s => [s.samePictureTimeouts, s.noQueuedPictureTimeouts, s.changedOwnerTimeouts, s.linkNotWarmTimeouts, s.ineligibleTimeouts];
  assert.deepEqual(reasons(start), [0, 0, 0, 0, 0]);
  assert.deepEqual(reasons(stats), [1, 1, 1, 1, 1]);
  assert.deepEqual([stats.missed, stats.timeouts, stats.frameTimeouts, stats.afterHeaders, stats.newerFrameTimeouts],
    [8, 8, 7, 1, 1]);
  assert.doesNotMatch(JSON.stringify(stats), /private|waitReason|same-picture|#111111/);
  await session.stop();
});

test('frame counters separate long replies, unanswered requests, timeouts and HTTP errors without recording payloads', async () => {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  onHealth({ delivered: true });
  const before = session.deliveryStats();
  clock.tick(1800);
  onHealth({ delivered: true });
  onHealth({ delivered: false, lastError: Object.assign(new Error('private detail'), { name: 'TimeoutError' }) });
  onHealth({ delivered: false, lastError: { reason: 'http-frame-failed', status: 503 } });
  onHealth({ delivered: false, lastError: new TypeError('private address') });
  clock.tick(2200);
  onHealth({ delivered: true });
  assert.deepEqual(session.deliveryStats(), { accepted: 3, missed: 3, timeouts: 1, httpErrors: 1, gaps: 2,
    slowSends: 0, lateStarts: 0, timeoutGaps: 1, recentGaps: [1800, 2200],
    frameTimeouts: 0, afterHeaders: 0, withStatus: 0, withPermission: 0, newerFrameTimeouts: 0,
    samePictureTimeouts: 0, noQueuedPictureTimeouts: 0, changedOwnerTimeouts: 0, linkNotWarmTimeouts: 0, ineligibleTimeouts: 0,
    interruptedReplies: 0, sequenceRecoveries: 0, beforeReplyErrors: 0, unreadableReplies: 0 });
  assert.equal(before.accepted, 1);
  assert.deepEqual(before.recentGaps, []);
  await session.stop();
  onHealth({ delivered: true });
  assert.equal(session.deliveryStats().accepted, 3);
});

test('only a pending exact frame fetch or its fresh HTTP 200 JSON can identify an unconfirmed delivery', async t => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  t.after(() => session.stop());
  const { onHealth } = streams[0].options;
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  const id = 'lw-123412341235', host = 'card.local';
  const status = { cardId: id, bootId: 'current', capabilities: { exactWrites: { version: 1 } } };
  const frame = '/api/stream/frame';
  const failures = [
    ['local throw', () => { throw new TypeError('private'); }],
    ['cancelled fetch', async cancel => { cancel(); throw new TypeError('private'); }],
    ['cancelled body', async cancel => { cancel(); return new Response('{'); }],
    ['not HTTP 200', async () => new Response('{', { status: 202 })],
    ['permission', async () => { throw new TypeError('private'); }, '/api/owner/capability'],
    ['legacy', async () => { throw new TypeError('private'); }],
  ];
  for (const [kind, fail, path = frame] of failures) {
    const exact = kind !== 'legacy';
    const pairing = JSON.stringify({ version: 1, id, address: host, exactWritesRequired: exact });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true,
      value: { getItem: key => key === 'lw_card_identity_v1' ? pairing : null } });
    const controller = new AbortController();
    const calls = [];
    const transport = createTransportAuthority({ host, transport: CARD_TRANSPORTS.DIRECT, status, card: { id },
      fetchImpl: url => { calls.push(new URL(url).pathname); return fail(() => controller.abort()); } });
    await assert.rejects(transport.request(path, { method: 'POST', signal: controller.signal }), error => {
      assert.ok(error instanceof TypeError || error instanceof SyntaxError, kind);
      onHealth({ delivered: false, lastError: error });
      return true;
    });
    assert.deepEqual(calls, [exact ? path.replace('/api/', '/api/exact/v1/') : path], kind);
  }
  const stats = session.deliveryStats();
  assert.equal(stats.missed, failures.length);
  assert.deepEqual([stats.timeouts, stats.interruptedReplies, stats.beforeReplyErrors, stats.unreadableReplies], [0, 0, 0, 0]);
  assert.doesNotMatch(JSON.stringify(stats), /private|card\.local|lw-1234/);
});

test('multiple timeouts count once per long gap and are cleared even by a quick confirmation', async () => {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  const timeout = () => onHealth({ delivered: false, lastError: { name: 'TimeoutError' } });
  timeout();
  onHealth({ delivered: true });
  timeout();
  timeout();
  clock.tick(4800);
  onHealth({ delivered: true, sendMs: 1800 });
  timeout();
  clock.tick(1000);
  onHealth({ delivered: true });
  clock.tick(1620);
  onHealth({ delivered: true, sendMs: 10 });
  const { gaps, timeoutGaps, timeouts, slowSends, recentGaps } = session.deliveryStats();
  assert.deepEqual({ gaps, timeoutGaps, timeouts, slowSends, recentGaps },
    { gaps: 2, timeoutGaps: 1, timeouts: 4, slowSends: 1, recentGaps: [4800, 1620] });
  await session.stop();
});

async function measuredPreview(t) {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  t.after(() => session.stop());
  const { onHealth } = streams[0].options;
  const timeout = () => {
    const lastError = new DOMException('private request', 'TimeoutError');
    observePreviewRequest('frame', { host: 'private.local', cardId: 'private-card', bootId: 'private-boot',
      operationGeneration: 1 })(lastError, false, new AbortController().signal);
    onHealth({ delivered: false, lastError });
  };
  return { clock, timeout, onHealth, confirm: () => onHealth({ delivered: true }), counts: session.deliveryStats };
}

for (const separated of [false, true]) {
  test(`two measured frame timeouts ${separated ? 'with' : 'without'} an intervening confirmation can have one long gap`, async t => {
    const { confirm, timeout, counts, clock, onHealth } = await measuredPreview(t);
    confirm();
    timeout();
    confirm(); // Earlier edit on the same session.
    const start = counts();
    timeout();
    onHealth({ delivered: false, lastError: { reason: 'http-frame-failed', status: 503 } });
    onHealth({ delivered: true, truncated: true });
    if (separated) confirm();
    timeout();
    clock.tick(2300);
    confirm();
    if (!separated) confirm();
    const end = counts();
    const delta = frameCountDelta(start, end);
    assert.deepEqual([delta.accepted, delta.frameTimeouts, delta.gaps, delta.timeoutGaps, delta.httpErrors], [2, 2, 1, 1, 1]);
    assert.equal(delta.frameTimeoutIntervals, separated ? 2 : 1);
    assert.match(frameTimeoutText(delta), separated ? /At least one frame was confirmed between/ : /No frame was confirmed between/);
    timeout();
    confirm();
    assert.deepEqual(frameCountDelta(start, end), delta, 'later replies cannot change a saved measurement');
    assert.doesNotMatch(JSON.stringify([start, end, delta]), /private|#111111/);
  });
}

test('never combine sessions or assign frame timeouts outside complete confirmation intervals', async t => {
  const { confirm, timeout, counts } = await measuredPreview(t);
  const opening = counts();
  timeout();
  confirm();
  const before = counts();
  timeout();
  const partial = counts();
  timeout();
  const pending = counts();
  confirm();
  timeout();
  confirm();
  const end = counts();
  for (const [a, b] of [[opening, end], [before, pending], [partial, end], [structuredClone(before), structuredClone(end)]]) {
    assert.equal(frameCountDelta(a, b).frameTimeoutIntervals, undefined);
  }
  assert.equal(frameCountDelta(before, end).frameTimeoutIntervals, 2);
  assert.equal(frameCountDelta(before, structuredClone(end)), undefined);
  assert.equal(frameCountDelta({ ...before, frameTimeoutIntervals: 0 }, { ...end, frameTimeoutIntervals: 2 })
    .frameTimeoutIntervals, undefined, 'a pair of aggregate totals cannot establish ordering');
  const other = await measuredPreview(t);
  other.confirm();
  assert.equal(frameCountDelta(other.counts(), end), undefined, 'a replacement stream can have larger totals');
});

test('the numeric gap history is bounded and cannot be changed through an old receipt', async () => {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  onHealth({ delivered: true });
  for (let i = 0; i < 129; i++) {
    clock.tick(1800 + i);
    onHealth({ delivered: true });
  }
  const { recentGaps } = session.deliveryStats();
  assert.equal(recentGaps.length, 128);
  assert.equal(recentGaps[0], 1801);
  assert.equal(recentGaps.at(-1), 1928);
  assert.ok(Object.isFrozen(recentGaps));
  await session.stop();
});

test('separate a long send from a late start without blaming the network for a gap', async () => {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  const { onHealth } = streams[0].options;
  onHealth({ delivered: true, sendMs: 20 });
  const first = session.deliveryStats();
  for (const duration of [1800, 50, 1000]) {
    clock.tick(2000);
    onHealth({ delivered: true, sendMs: duration });
  }
  // A fast reply after a failed send does not prove the pump was idle.
  onHealth({ delivered: false, lastError: new TypeError('private') });
  clock.tick(2000);
  onHealth({ delivered: true, sendMs: 10 });
  assert.deepEqual([first.slowSends, first.lateStarts], [0, 0]);
  const { gaps, slowSends, lateStarts } = session.deliveryStats();
  assert.deepEqual({ gaps, slowSends, lateStarts }, { gaps: 4, slowSends: 1, lateStarts: 1 });
  await session.stop();
});

test('a delivered report sets delivered', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  assert.equal(session.status().delivered, false);
  streams[0].options.onHealth({ delivered: true });
  assert.equal(session.status().delivered, true);
});

test('another window taking the stream reports superseded and sends no cancel', async () => {
  const { session, states, streams } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: false, reason: 'stream-superseded', consecutiveFailures: 1, failingForMs: 0 });
  await session.stop('user').catch(() => {});
  assert.equal(states.at(-1).state, 'superseded');
  assert.equal(states.at(-1).restored, false);
  // The stream was stopped with no custom cancel; its own yielded state sends none.
  assert.deepEqual(streams[0].stops, [null]);
});

test('a reclaim by Recover lights is also superseded', async () => {
  const { session, states, streams } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: false, reason: 'stream-reclaimed' });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(states.at(-1).state, 'superseded');
});

test('failing delivery stays live for 5 seconds, then reports the last error and stops', async () => {
  const { session, states, streams } = setup();
  await session.start(['#111111']);
  const boom = new Error('card unreachable');
  streams[0].stats = { consecutiveFailures: 3, failingForMs: 4900, lastError: boom };
  streams[0].options.onHealth({ delivered: false, lastError: boom });
  assert.equal(session.status().state, 'live');
  assert.equal(session.status().delivered, false);
  streams[0].stats = { consecutiveFailures: 90, failingForMs: 5100, lastError: boom };
  streams[0].options.onHealth({ delivered: false, lastError: boom });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).error, boom);
  assert.equal(streams[0].stops.length, 1);
});

test('a failure that clears again keeps the session live and delivered', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: true });
  streams[0].stats = { consecutiveFailures: 2, failingForMs: 300, lastError: new Error('blip') };
  streams[0].options.onHealth({ delivered: false });
  assert.equal(session.status().delivered, true, 'a brief miss stays on the lights until the stall watch says otherwise');
  streams[0].options.onHealth({ delivered: true });
  assert.equal(session.status().state, 'live');
  assert.equal(session.status().delivered, true);
});

test('stop releases the stream with the default cancel and reports restored', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  const result = await session.stop('user');
  assert.deepEqual(streams[0].stops, [null], 'no custom cancel is passed, so the stream sends its own release');
  assert.equal(result.restored, true);
  assert.equal(session.status().state, 'restored');
  assert.equal(session.status().restored, true);
});

test('a release that could not be sent is an error', async () => {
  const failure = new Error('release not delivered');
  const { session } = setup({ failRelease: failure });
  await session.start(['#111111']);
  await assert.rejects(() => session.stop('user'), /release not delivered/);
  assert.equal(session.status().state, 'error');
  assert.equal(session.status().error, failure);
});

test('with the real frame stream, losing the card to another window sends no cancel, and a normal stop sends one', async () => {
  const { createCardFrameStream } = await import('./cardFrameStream.js');
  async function run(supersede) {
    let cancels = 0;
    let onSuperseded = null;
    const wire = { kind: 'custom', sendFrame: async () => ({ ok: true }), sendCancel: async () => { cancels += 1; }, close() {} };
    const coordinator = { claim: ({ onSuperseded: cb }) => { onSuperseded = cb; return { isOwner: () => true, release() {} }; } };
    const states = [];
    const session = createLeanLightsSession({
      host: 'card.local', authority: { transport: 'local-origin' }, onStateChange: next => states.push(next.state),
      createStream: options => createCardFrameStream({
        ...options, transport: wire, ownershipCoordinator: coordinator,
        setIntervalImpl: () => 1, clearIntervalImpl: () => {},
      }),
      getColorProfile: () => null,
    });
    await session.start(['#111111']);
    if (supersede) {
      onSuperseded({ type: 'claim' });
      await new Promise(resolve => setTimeout(resolve, 0));
      await session.stop('user').catch(() => {});
    } else {
      await session.stop('user');
    }
    return { cancels, last: states.at(-1) };
  }
  assert.deepEqual(await run(true), { cancels: 0, last: 'superseded' });
  assert.deepEqual(await run(false), { cancels: 1, last: 'restored' });
});

test('with the real frame stream, a release the card refuses is an error and never restored', async () => {
  const { createCardFrameStream } = await import('./cardFrameStream.js');
  const wire = { kind: 'custom', sendFrame: async () => ({ ok: true }), sendCancel: async () => ({ ok: false, status: 423 }), close() {} };
  const coordinator = { claim: () => ({ isOwner: () => true, release() {} }) };
  const session = createLeanLightsSession({
    host: 'card.local', authority: { transport: 'local-origin' },
    createStream: options => createCardFrameStream({
      ...options, transport: wire, ownershipCoordinator: coordinator,
      setIntervalImpl: () => 1, clearIntervalImpl: () => {},
    }),
    getColorProfile: () => null,
  });
  await session.start(['#111111']);
  await assert.rejects(() => session.stop('user'), /did not accept the release/);
  assert.equal(session.status().state, 'error');
  assert.equal(session.status().restored, false);
});

test('a hanging request counts as not delivered: after 1.5 s without a frame the session says stalled, and the next frame clears it', async () => {
  const { session, states, streams, clock } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: true });
  assert.equal(session.status().stalledMs, 0);
  // No health report at all: the request is hanging, not failing.
  clock.tick(1400);
  assert.equal(session.status().delivered, true, 'not yet past 1.5 s');
  clock.tick(300);
  assert.equal(session.status().delivered, false);
  assert.equal(session.status().state, 'live');
  assert.ok(session.status().stalledMs > 1500, 'stalledMs says how long');
  assert.equal(states.at(-1).delivered, false);
  assert.ok(states.at(-1).stalledMs > 1500);
  streams[0].options.onHealth({ delivered: true });
  assert.equal(session.status().delivered, true);
  assert.equal(session.status().stalledMs, 0);
  assert.equal(states.at(-1).stalledMs, 0);
});

test('a stream that has not yet delivered its first frame is starting, never stalled', async () => {
  const { session, clock } = setup();
  await session.start(['#111111']);
  clock.tick(4000);
  assert.equal(session.status().stalledMs, 0);
  assert.equal(session.status().delivered, false);
});

test('a stall reports once a second, not on every check, and stops when the session ends', async () => {
  const { session, states, streams, clock } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: true });
  clock.tick(1750);
  const reports = states.length;
  clock.tick(100);
  assert.equal(states.length, reports, 'no new report inside the same second');
  clock.tick(250);
  assert.equal(states.length, reports + 1);
  await session.stop('user');
  assert.ok(clock.timers.every(timer => timer === null), 'the watch is cleared');
});

test('a rejected frame after delivery reports delivered false with the time since the last frame', async () => {
  const { session, streams, clock } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: true });
  clock.time += 2000;
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 10, lastError: new Error('refused') };
  streams[0].options.onHealth({ delivered: false });
  assert.equal(session.status().delivered, false);
  assert.ok(session.status().stalledMs >= 2000);
});

test('a stream taken by another window says so, and one taken by a screen of this window does not', async () => {
  const { createCardFrameStream, createFrameOwnershipCoordinator } = await import('./cardFrameStream.js');
  async function run(makeRival) {
    const channels = new Set();
    class FakeChannel {
      constructor() { channels.add(this); }
      postMessage(message) { for (const other of channels) if (other !== this) other.onmessage?.({ data: message }); }
      close() { channels.delete(this); }
    }
    const mine = createFrameOwnershipCoordinator({ BroadcastChannelImpl: FakeChannel, instanceId: 'window-a' });
    const wire = { kind: 'custom', sendFrame: async () => ({ ok: true }), sendCancel: async () => {}, close() {} };
    const states = [];
    const session = createLeanLightsSession({
      host: 'card.local', authority: { transport: 'local-origin' }, onStateChange: next => states.push(next),
      createStream: options => createCardFrameStream({
        ...options, transport: wire, ownershipCoordinator: mine, setIntervalImpl: () => 1, clearIntervalImpl: () => {},
      }),
      getColorProfile: () => null,
    });
    await session.start(['#111111']);
    makeRival(mine, FakeChannel);
    await new Promise(resolve => setTimeout(resolve, 0));
    return states.at(-1);
  }
  const fromAnotherWindow = await run((_mine, Channel) => {
    const other = createFrameOwnershipCoordinator({ BroadcastChannelImpl: Channel, instanceId: 'window-b' });
    other.claim({ host: 'card.local', startedAt: Date.now() + 10_000 });
  });
  assert.equal(fromAnotherWindow.state, 'superseded');
  assert.equal(fromAnotherWindow.otherWindow, true);
  const fromThisWindow = await run(mine => { mine.claim({ host: 'card.local', startedAt: Date.now() + 10_000 }); });
  assert.equal(fromThisWindow.state, 'superseded');
  assert.equal(fromThisWindow.otherWindow, false);
});

test('a refused owner permission ends the session on the first refusal and says why', async () => {
  const { session, states, streams } = setup();
  await session.start(['#111111']);
  const refusal = Object.assign(new Error('The card refused the live frame: owner capability rejected for stream lease.'), { reason: 'http-frame-failed', status: 403, cardSaid: 'owner capability rejected for stream lease' });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 0, lastError: refusal };
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 0, lastError: refusal, reason: 'http-frame-failed' });
  await session.stop('user').catch(() => {});
  const last = states.at(-1);
  assert.equal(last.state, 'error');
  assert.equal(last.permissionRefused, true);
  assert.equal(last.error, refusal);
});

test('an ordinary failed frame is still given the grace and is not a permission refusal', async () => {
  const { session, states, streams } = setup();
  await session.start(['#111111']);
  const lost = Object.assign(new Error('timeout'), { reason: 'http-frame-failed', status: 500 });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 100, lastError: lost };
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 100, lastError: lost });
  assert.equal(session.status().state, 'live');
  assert.equal(states.some(entry => entry.permissionRefused === true), false);
});

test('a refused frame on a card that names another window ends the stream as another Studio window', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  streams[0].studioOwner = async () => ({ otherWindow: true, streamWindow: 'elsewhere' });
  const lastError = Object.assign(new Error('refused'), { reason: 'http-frame-failed', status: 409 });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 10, lastError };
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 10, lastError, reason: 'http-frame-failed' });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.status().state, 'superseded');
  assert.equal(session.status().otherWindow, true);
});

test('a card that does not name another window leaves a failing stream to the ordinary grace', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  streams[0].studioOwner = async () => null;
  const lastError = Object.assign(new Error('refused'), { reason: 'http-frame-failed', status: 409 });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 10, lastError };
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 10, lastError, reason: 'http-frame-failed' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.status().state, 'live');
  assert.equal(session.status().otherWindow, false);
});

test('a delayed owner read cannot stand down a stream after a newer accepted frame', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  let reply;
  streams[0].studioOwner = () => new Promise(resolve => { reply = resolve; });
  const lastError = Object.assign(new Error('refused'), { reason: 'http-frame-failed', status: 500 });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 10, lastError };
  streams[0].options.onHealth({ delivered: false, lastError });
  streams[0].options.onHealth({ delivered: true });
  reply({ otherWindow: true, streamWindow: 'old-report' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.status().state, 'live');
  assert.equal(session.status().delivered, true);
  assert.equal(streams[0].stops.length, 0);
  await session.stop();
});

test('a refusal the transport already traced to another window ends the stream at once', async () => {
  const { session, streams } = setup();
  await session.start(['#111111']);
  const lastError = Object.assign(new Error('refused'), { reason: 'http-frame-failed', status: 409, cardNamesOtherWindow: true });
  streams[0].stats = { consecutiveFailures: 1, failingForMs: 10, lastError };
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 10, lastError, reason: 'http-frame-failed' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.status().state, 'superseded');
  assert.equal(session.status().otherWindow, true);
});

test('a brief miss on a stream that was on the lights never reads as starting: it stays on until 1.5 s, then says stalled', async () => {
  const { session, states, streams, clock } = setup();
  await session.start(['#111111']);
  streams[0].options.onHealth({ delivered: true });
  clock.tick(400);
  streams[0].options.onHealth({ delivered: false, consecutiveFailures: 1, failingForMs: 0 });
  assert.equal(session.status().delivered, true, 'one missed frame does not take the stream off the lights');
  assert.equal(states.at(-1).delivered, true);
  clock.tick(1200);
  assert.equal(session.status().delivered, false);
  assert.ok(session.status().stalledMs > 1500, 'past 1.5 s it says stalled, so the line says Reconnecting');
});

// The piece must show the artwork's own colours. A browser-wide tint used to be
// multiplied in here, so orange turned red on the wall and Live differed from
// the saved look (2026-12-26). The card's saved strip colour is the only one.
test('Live sends the artwork colours untouched, whatever Pattern Lab has stored', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map([['lw_studio_strip_profile_v1', JSON.stringify({ red: 1, green: 0.62, blue: 0.65 })]]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => values.get(key) ?? null, setItem() {}, removeItem() {} } });
  try {
    let options = null;
    const session = createLeanLightsSession({
      host: '192.168.4.1', authority: null,
      setIntervalImpl: () => 1, clearIntervalImpl: () => {},
      createStream: given => { options = given; return { start: () => true, push: () => true, stop: async () => {}, getStats: () => ({}) }; },
    });
    await session.start(['ff8c28']);
    assert.equal(typeof options.getColorProfile === 'function' ? options.getColorProfile() : options.getColorProfile, null);
    await session.stop();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved); else delete globalThis.localStorage;
  }
});
