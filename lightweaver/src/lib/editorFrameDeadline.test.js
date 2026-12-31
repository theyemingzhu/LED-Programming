import assert from 'node:assert/strict';
import test from 'node:test';
import { createTransportAuthority } from './cardTransport.js';
import { createCardFrameStream } from './cardFrameStream.js';
import { beginCompAction } from './editorTrail.js';
import { createLightsDirector } from './lightsDirector.js';
import { frameTimeoutDetails, interruptedFrameReply, readFrameReply } from './previewRequestTiming.js';
import { createLeanLightsSession, LEAN_STALL_MS } from './lightsDirectorSession.js';

// Run the actual director, pump, lease and exact-write path against a local
// double. Losing a reply need not mean the card lost that picture.
async function preview(t, { screen = 'pattern', applied = false, count = 12, level = 'screen',
  at = 9, priorReplies = {}, body = false, interruption = '', moving = true, pauseAfter = Infinity, priority = true, editorFollow = true,
  render, getColorProfile, fps = 18, canRelease,
  conflict = 'sequence is not nextSequence', refusal = null, takeAfterStatus = '', repeatRefusal = false } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 10000 });
  const tick = async ms => {
    for (let n = 0; n < ms; n += 10) {
      t.mock.timers.tick(Math.min(ms - n, 10));
      await new Promise(resolve => setImmediate(resolve));
    }
  };
  const host = 'card.local', id = 'lw-000000000001', bootId = 'start';
  globalThis.location = { hash: '#screen=' + screen };
  t.after(() => { delete globalThis.location; });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const pairing = JSON.stringify({ version: 1, id, address: host, exactWritesRequired: true });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: key => key === 'lw_card_identity_v1' ? pairing : null } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  const status = { cardId: id, bootId, capabilities: { exactWrites: { version: 1 },
    physicalFrameOrder: { version: 1 }, studioStreamPriority: priority ? 1 : 0 } };
  const calls = [], frames = [], states = [], policies = [];
  let replacement = false, tookAt = 0;
  let leases = 0, next = 1, waiting, session, stream, ready = true, value = 0, samples = 0;
  const fetchImpl = async (url, { body: data, headers, signal, cache, method, credentials, redirect }) => {
    const path = new URL(url).pathname;
    calls.push(path);
    policies.push({ path, cache, method, credentials, redirect });
    if (path === '/api/status') {
      const reply = Response.json(status);
      if (takeAfterStatus && !tookAt && frames.length === at + 1) {
        // The answer is already on its way. A new editor takes the
        // preview before the old one can act on that answer.
        tookAt = frames.length;
        replacement = true;
        if (takeAfterStatus === 'different') status.streamWindow = 'another';
      }
      return reply;
    }
    assert.equal(headers.get('X-Lightweaver-Card-Id'), id);
    assert.equal(headers.get('X-Lightweaver-Boot-Id'), bootId);
    const payload = JSON.parse(data);
    if (path === '/api/exact/v1/owner/capability') return Response.json({ cardId: id, bootId, capability: 'practice' });
    if (path === '/api/exact/v1/stream/lease') {
      replacement = false;
      next = 1;
      status.streamWindow = payload.windowId;
      status.streamScreen = payload.screen;
      return Response.json({ leaseId: 'l' + ++leases, nextSequence: next, maxRgbBase64Pixels: 640, expiresInMs: 6000 });
    }
    if (path === '/api/exact/v1/stream/stop') return Response.json({ ok: true });
    assert.equal(path, '/api/exact/v1/stream/frame');
    if (replacement) return Response.json({ error: 'stream lease binding changed' }, { status: 409 });
    assert.equal(payload.leaseId, 'l' + leases);
    assert.equal(payload.lwPhysical, 1);
    const frame = { value: atob(payload.rgbBase64).charCodeAt(2), seq: payload.sequence, start: payload.start, time: Date.now() };
    frames.push(frame);
    if (frame.seq !== next || (repeatRefusal && frames.length > at)) {
      return Response.json({ error: conflict }, { status: 409 });
    }
    const success = () => ({ ok: true, nextSequence: ++next, expiresInMs: 6000 });
    if (frames.length !== at) {
      // Before the unanswered request, model a delayed acceptance or a
      // particular reply on this same stream, using the simulated clock.
      const reply = priorReplies[frames.length];
      if (typeof reply === 'function') return reply({ status, claim, success });
      if (reply) await new Promise(resolve => setTimeout(resolve, reply));
      return Response.json(success());
    }
    if (refusal) {
      Object.assign(status, refusal.change);
      return Response.json({ error: refusal.error }, { status: 409 });
    }
    const result = applied ? success() : null;
    if (interruption) {
      // A cut after HTTP 200 rejects the body with TypeError. This is not
      // a deadline. The stored frame may have advanced the sequence.
      if (interruption === 'before') {
        return new Promise((_, reject) => { waiting = { signal, cut: () => reject(new TypeError('Failed to fetch')) }; });
      }
      return new Response(new ReadableStream({
        start(reader) {
          reader.enqueue(new TextEncoder().encode('{"ok":'));
          waiting = { signal, cut: () => {
            if (interruption === 'invalid') reader.close();
            else reader.error(interruption === 'cancel' ? new DOMException('Cancelled', 'AbortError') : new TypeError('Failed to fetch'));
          } };
        },
      }), { status: interruption === 'refused' ? 503 : 200 });
    }
    const hold = () => new Promise((resolve, reject) => {
      waiting = { signal, finish: () => {
        const response = result || success();
        resolve(body ? response : Response.json(response));
      } };
      if (!body) waiting.headers = () => { body = true; resolve({ ok: true, json: hold }); };
      signal.addEventListener('abort', () => reject(body
        ? new DOMException('Reading the response was aborted', 'AbortError') : signal.reason), { once: true });
    });
    return body ? { ok: true, json: hold } : hold();
  };
  const authority = createTransportAuthority({ host, transport: 'direct-lna', card: { id }, status, fetchImpl });
  await authority.issueOwnerCapability({ commissioningProof: 'practice' });
  const target = { host, cardId: id, bootId, projectId: 'example', controllerGeneration: 1 };
  const director = createLightsDirector({
    fps,
    createSession: options => (session = createLeanLightsSession({ ...options, authority, getColorProfile,
      canRelease: canRelease ?? options.canRelease,
      createStream: opts => (stream = createCardFrameStream({ ...opts, ownershipCoordinator: null })) })),
  });
  director.setFrontScreen(screen);
  director.subscribe(() => states.push(director.getState()));
  const claim = director.claim({ ...target, screen, id: 'edit', source: 'example', level, livePreview: true,
    editorFollow, validate: () => ready,
    getFrame: () => ++samples > pauseAfter ? null : render ? render(samples)
      : Array(count).fill((moving ? ++value : 1).toString(16).padStart(6, '0')) });
  await director.whenSettled();
  const delays = Object.values(priorReplies).reduce((sum, ms) => sum + (Number.isFinite(ms) ? ms : 0), 0);
  for (let ms = 0; frames.length < at && ms < 1000 + delays; ms += 10) await tick(10);
  if (at !== null) assert.ok(refusal ? frames.length >= at : waiting, 'reached the deliberately interrupted frame');
  return { tick, frames, calls, states, waiting, status, claim, session, director, stream, policies,
    resumeMotion: () => { value = 1; moving = true; },
    tookAt: () => tookAt, invalidate: () => { ready = false; }, leases: () => leases };
}

function repeatingEditor(t, options = {}) {
  useFrameDeadlines(t);
  return preview(t, { at: null, moving: false, ...options });
}

test('only replaceable direct editor frames allow normal preflight reuse, never a sequence retry', async t => {
  const { tick, frames, policies } = await preview(t, { refusal: { error: 'sequence is not nextSequence' } });
  await tick(250);
  const posts = policies.filter(call => call.path === '/api/exact/v1/stream/frame');
  assert.ok(posts.length >= 11);
  assert.equal(posts.length, frames.length);
  assert.deepEqual(frames.slice(7, 11).map(frame => frame.seq), [8, 9, 9, 10]);
  assert.ok(posts.every(call => call.method === 'POST' && call.credentials === 'omit' && call.redirect === 'error'));
  assert.ok(policies.filter(call => !posts.includes(call)).every(call => call.cache === 'no-store'));
  assert.equal(posts[9].cache, 'no-store');
  assert.equal(posts[7].cache, 'default');
  assert.equal(posts[10].cache, 'default');
});

for (const [label, options] of [
  ['multi-part picture', { count: 702 }], ['strip test', { level: 'test' }],
  ['non-editor', { editorFollow: false }], ['card without studio priority', { priority: false }],
]) {
  test('preflight policy keeps no-store for a ' + label, async t => {
    const { policies, frames } = await preview(t, options);
    assert.equal(frames.length, 9);
    assert.ok(policies.every(call => call.cache === 'no-store'));
  });
}

for (const count of [12, 553]) {
  test('confirmed repeats keep real progress without extra requests or synthetic acknowledgements: ' + count, async t => {
    const { tick, frames, stream, session, states, leases } = await repeatingEditor(t, { count });
    await tick(450);
    assert.equal(frames.length, 8);
    const before = stream.getStats();
    await tick(60);
    const ninth = { sent: frames.length, stats: stream.getStats(), accepted: session.deliveryStats().accepted };
    await tick(7490);
    assert.equal(frames.length, 75, '8 quick confirmations then every second 56 ms tick');
    assert.deepEqual(ninth, { sent: 8, stats: before, accepted: 8 });
    assert.ok(frames.slice(1).every((frame, i) => frame.time - frames[i].time <= 125));
    assert.ok(frames.every((frame, i) => frame.seq === i + 1));
    assert.ok(states.every(state => !state.stalledMs));
    assert.equal(leases(), 1);
    const stats = stream.getStats();
    assert.deepEqual([stats.sentFrames, stats.droppedFrames, stats.undeliveredFrames], [frames.length, 0, 0]);
    assert.equal(session.deliveryStats().accepted, frames.length);
    assert.equal(session.deliveryStats().missed, 0);
  });
}

test('confirmed repeats leave all changed samples on their original pump tick', async t => {
  // Every seventh picture matches its predecessor. The first such pair
  // arrives before the eight confirmed pictures and still goes in full.
  const { tick, frames, session } = await repeatingEditor(t, {
    render: n => Array(12).fill((n % 7 ? n : n - 1).toString(16).padStart(6, '0')),
  });
  await tick(7900);
  assert.equal(frames.length, 122);
  assert.equal(session.deliveryStats().accepted, frames.length);
  for (let n = 1; n <= 141; n++) {
    if (n % 7) assert.equal(frames.find(f => f.value === n)?.time, 10000 + Math.ceil(n * 56 / 10) * 10);
  }
});

test('confirmed repeats never delay a changed pixel and compare the calibrated picture', async t => {
  const { tick, frames } = await repeatingEditor(t, {
    getColorProfile: () => ({ blue: 0.5 }),
    render: n => Array(12).fill(n <= 8 ? '000001' : n === 9 ? '000003' : n === 10 ? '000004' : '000005'),
  });
  await tick(620);
  assert.deepEqual(frames.slice(7).map(f => [f.time, f.value]), [[10450, 1], [10510, 2], [10620, 3]]);
});

test('confirmed repeats use the actual send clock rather than a late reply', async t => {
  const { tick, frames } = await repeatingEditor(t, { priorReplies: { 8: 90 } });
  await tick(570);
  assert.equal(frames[8].time, 10560);
  assert.ok(frames[8].time - frames[7].time <= 125);
});

test('confirmed repeats keep the original tick when waiting one more would reach 125 ms', async t => {
  const { tick, frames } = await repeatingEditor(t);
  await tick(450);
  t.mock.timers.tick(69); // A late pump plus the next 56 ms interval.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(frames[8].time - frames[7].time, 69);
});

test('confirmed repeats never defer the frame awaited by a quiet save', async t => {
  const { tick, frames, director } = await repeatingEditor(t, { priorReplies: { 9: 90 } });
  await tick(400);
  const callbacks = [];
  director.afterNextEditorFrame(() => callbacks.push(frames.length));
  await tick(110);
  assert.equal(frames.length, 9);
  assert.deepEqual(callbacks, []);
  await tick(90);
  assert.deepEqual(callbacks, [9]);
});

test('confirmed repeats send even a change at the last physical light immediately', async t => {
  const { tick, frames } = await repeatingEditor(t, { render(n) {
    const picture = Array(553).fill('000001');
    if (n === 9) picture[552] = '000002';
    return picture;
  } });
  await tick(560);
  assert.deepEqual(frames.slice(7).map(f => f.time), [10450, 10510, 10560]);
});

test('confirmed repeats resume only after eight fresh confirmations following a failure', async t => {
  const { tick, frames, session } = await repeatingEditor(t, {
    priorReplies: { 8() { throw new TypeError('Unconfirmed'); } },
  });
  await tick(900);
  assert.equal(frames.length, 16);
  assert.equal(session.deliveryStats().missed, 1);
  assert.equal(session.deliveryStats().accepted, 15);
  await tick(60);
  assert.equal(frames.length, 16);
  await tick(50);
  assert.equal(frames.length, 17);
  assert.equal(session.deliveryStats().accepted, 16);
});

test('confirmed repeats do not drain a deferred picture after Stop', async t => {
  const { tick, frames, session, stream, calls } = await repeatingEditor(t, { pauseAfter: 9, canRelease: () => true });
  await tick(510);
  assert.equal(frames.length, 8);
  await session.stop();
  await tick(250);
  assert.equal(stream.isActive(), false);
  assert.equal(calls.at(-1), '/api/exact/v1/stream/stop');
  assert.equal(stream.start(), true);
  await tick(200);
  assert.equal(frames.length, 8);
  const stats = stream.getStats();
  assert.deepEqual([stats.sentFrames, stats.droppedFrames, stats.undeliveredFrames], [8, 0, 0]);
});

test('confirmed repeats never defer a new press with identical pixels', async t => {
  const { tick, frames } = await repeatingEditor(t, { render(n) {
    const pixels = Array(12).fill('000001');
    if (n === 9) {
      const press = beginCompAction({ cardId: 'lw-000000000001', bootId: 'start' }, 'example', 'forge', [], true);
      press.tag(pixels, [{ sourcePatternId: 'forge' }]);
    }
    return pixels;
  } });
  await tick(510);
  assert.equal(frames.length, 9);
});

for (const [why, options] of [
  ['a test', { level: 'test' }], ['non-editor', { editorFollow: false }],
  ['no priority', { priority: false }], ['a slower pump', { fps: 14 }],
  ['a failed frame', { priorReplies: { 8() { throw new TypeError('Unconfirmed'); } } }],
  ['a partial frame', { priorReplies: { 8: ({ success }) => Response.json({ ...success(), truncated: true }) } }],
  ['a lease about to expire', { priorReplies: { 8: ({ success }) => Response.json({ ...success(), expiresInMs: 90 }) } }],
]) {
  test('confirmed repeats leave the original cadence for ' + why, async t => {
    const { tick, frames } = await repeatingEditor(t, options);
    await tick(Math.round(1000 / (options.fps || 18)) * 11);
    assert.equal(frames.length, 11);
  });
}

test('confirmed repeats never carry over a released turn or send after invalidation', async t => {
  const { tick, frames, claim, invalidate } = await repeatingEditor(t);
  await tick(450);
  claim.setSource('replacement');
  claim.setSource('example');
  await tick(170);
  assert.ok(frames.length >= 10);
  const before = frames.length;
  invalidate();
  await tick(250);
  assert.equal(frames.length, before);
});

for (const applied of [false, true]) {
  test('interrupted HTTP 200 frame body keeps the verified preview, applied=' + applied, async t => {
    const { tick, frames, leases, waiting, director, states, session } = await preview(t, {
      interruption: 'body', applied, screen: applied ? 'pattern' : 'layout', count: applied ? 12 : 553,
    });
    await tick(170);
    waiting.cut();
    await tick(1000);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(director.getState().state, 'live');
    assert.equal(leases(), 1);
    assert.deepEqual(frames.slice(8, 11).map(f => f.seq), [9, 9, 10]);
    assert.ok(frames[9].value > frames[8].value);
    assert.ok(states.every(s => !s.stalledMs));
    const stats = session.deliveryStats();
    assert.equal(stats.interruptedReplies, 1);
    assert.deepEqual([stats.beforeReplyErrors, stats.unreadableReplies], [0, 0]);
    assert.equal(stats.sequenceRecoveries, applied ? 1 : 0);
    assert.equal(stats.missed, 1);
    assert.equal(stats.timeouts, 0);
    assert.equal(stats.accepted, frames.length - (applied ? 2 : 1));
  });
}

test('frame interruption excludes a cancelled, redirected, locked or consumed reply', async () => {
  for (const kind of ['cancelled', 'redirected', 'locked', 'consumed']) {
    const controller = new AbortController();
    const response = new Response('{"ok":true}');
    const failure = new TypeError('Failed to fetch');
    if (kind === 'locked') response.body.getReader();
    if (kind === 'consumed') await response.json();
    if (kind === 'redirected') Object.defineProperty(response, 'redirected', { value: true });
    if (kind === 'cancelled' || kind === 'redirected') {
      response.json = async () => {
        await response.text();
        if (kind === 'cancelled') controller.abort();
        throw failure;
      };
    }
    await assert.rejects(readFrameReply(response, controller.signal), error => {
      assert.ok(error instanceof TypeError);
      if (kind === 'cancelled' || kind === 'redirected') assert.equal(error, failure);
      assert.equal(interruptedFrameReply(error), false, kind);
      return true;
    });
  }
});

test('an interrupted reply can resolve just one frame number on the same lease', async t => {
  const { tick, frames, leases, waiting, calls, director, session } = await preview(t, {
    interruption: 'body', applied: true, repeatRefusal: true,
  });
  waiting.cut();
  await tick(5000);
  assert.equal(leases(), 1);
  assert.equal(director.getState().state, 'stood-down');
  assert.deepEqual(frames.slice(8).map(f => f.seq), [9, 9, 10]);
  assert.equal(session.deliveryStats().sequenceRecoveries, 0);
  assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
});

for (const interruption of ['before', 'invalid']) {
  test('one unconfirmed frame followed by normal delivery: ' + interruption, async t => {
    const { tick, frames, leases, waiting, director, session } = await preview(t, { interruption });
    waiting.cut();
    await tick(1000);
    const stats = session.deliveryStats();
    assert.equal(director.getState().state, 'live');
    assert.equal(leases(), 1);
    assert.deepEqual(frames.slice(8, 11).map(f => f.seq), [9, 9, 10]);
    assert.ok(frames[9].value > frames[8].value, 'only a new picture uses the next send slot');
    assert.equal(stats.accepted, frames.length - 1);
    assert.deepEqual([stats.missed, stats.timeouts, stats.httpErrors, stats.interruptedReplies, stats.sequenceRecoveries],
      [1, 0, 0, 0, 0]);
    assert.deepEqual([stats.beforeReplyErrors, stats.unreadableReplies], interruption === 'before' ? [1, 0] : [0, 1]);
  });
}

for (const [kind, options] of [
  ['before a reply', { interruption: 'before' }],
  ['in malformed JSON', { interruption: 'invalid' }],
  ['on cancellation', { interruption: 'cancel' }],
  ['in a refused response', { interruption: 'refused' }],
]) {
  test('a failure ' + kind + ' cannot advance the last confirmed frame number', async t => {
    const { tick, frames, leases, waiting, director, session } = await preview(t, { ...options, applied: true });
    waiting.cut();
    await tick(5000);
    assert.equal(leases(), 1);
    assert.equal(director.getState().state, 'stood-down');
    assert.deepEqual(frames.slice(8).map(f => f.seq), [9, 9, 9]);
    assert.equal(session.deliveryStats().sequenceRecoveries, 0);
    assert.equal(session.deliveryStats().interruptedReplies, 0);
    assert.equal(session.deliveryStats().beforeReplyErrors, options.interruption === 'before' ? 1 : 0);
    assert.equal(session.deliveryStats().unreadableReplies, options.interruption === 'invalid' ? 1 : 0);
  });
}

for (const [label, options] of [
  ['new boot', { bootId: 'restarted' }],
  ['different card', { cardId: 'other' }],
  ['other editor', { streamWindow: 'other' }],
  ['different screen', { streamScreen: 'layout' }],
  ['unknown owner', { streamWindow: '', streamScreen: '', studioStream: false }],
  ['unlabelled active stream', { streamWindow: '', streamScreen: '', studioStream: true }],
  ['replacement on identical labels', null],
]) {
  test('a cut frame body cannot replace a preview on ' + label, async t => {
    const { tick, frames, leases, waiting, director, session, status, calls } = await preview(t, {
      interruption: 'body', applied: true, ...(options ? {} : { takeAfterStatus: 'same' }),
    });
    Object.assign(status, options);
    waiting.cut();
    await tick(5000);
    assert.equal(leases(), 1);
    assert.equal(director.getState().state, 'stood-down');
    assert.equal(frames.length, 10);
    if (!options?.streamWindow && options?.studioStream != null) {
      assert.equal(director.getState().error.streamOwner?.bindingChanged === true, options.studioStream);
    }
    assert.equal(session.deliveryStats().sequenceRecoveries, 0);
    assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
  });
}

for (const takeAfterStatus of ['same', 'different']) {
  test('a late status reply cannot take a replacement preview back with ' + takeAfterStatus + ' labels', async t => {
    const { tick, frames, calls, director, session, leases, tookAt } = await preview(t, {
      screen: 'layout', applied: true, count: 553, takeAfterStatus,
    });
    await tick(5000);
    assert.equal(tookAt(), 10, 'a newer editor took over after the sequence refusal');
    assert.equal(leases(), 1, 'a status snapshot cannot authorize a new lease');
    assert.equal(frames.length, tookAt(), 'no more pictures reached the card');
    assert.equal(director.getState().state, 'stood-down');
    assert.equal(session.deliveryStats().sequenceRecoveries, 0);
    assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
  });
}

test('a second sequence refusal stops rather than advancing the picture number again', async t => {
  const { tick, frames, leases, calls, director, session } = await preview(t, { applied: true, repeatRefusal: true });
  await tick(5000);
  assert.deepEqual(frames.slice(8).map(frame => frame.seq), [9, 9, 10]);
  assert.equal(leases(), 1);
  assert.equal(director.getState().state, 'stood-down');
  assert.equal(session.deliveryStats().sequenceRecoveries, 0);
  assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
});

for (const applied of [false, true]) {
  test('a missing editor reply does not block a fresh picture past the stall threshold, applied=' + applied, async t => {
    const { tick, frames, waiting, leases, session, states } = await preview(t,
      { applied, count: applied ? 553 : 12, screen: applied ? 'layout' : 'pattern' });
    await tick(700);
    assert.equal(frames.length, 9);
    await tick(LEAN_STALL_MS - 800);
    assert.ok(waiting.signal.aborted, 'a newer picture is still queued behind the unanswered preview');
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    assert.ok(frames[9].value > frames[8].value + 1, 'only the newest picture can go next');
    assert.ok(frames[9].time - frames[7].time < LEAN_STALL_MS);
    assert.equal(frames[9].seq, frames[8].seq, 'never guess if the card advanced');
    assert.equal(leases(), 1);
    if (applied) assert.equal(frames[10].seq, frames[9].seq + 1, 'one accepted frame on the original lease');
    assert.ok(states.every(s => !s.stalledMs));
    const stats = session.deliveryStats();
    assert.equal(stats.timeouts, 1);
    assert.equal(stats.frameTimeouts, 1);
    assert.equal(stats.newerFrameTimeouts, 1);
    assert.equal(stats.sequenceRecoveries, applied ? 1 : 0);
    assert.equal(stats.missed, 1);
    assert.equal(stats.gaps, 0);
    assert.equal(stats.accepted, frames.length - (applied ? 2 : 1));
  });
}

for (const [count, applied, delay, quickAfter] of [
  [12, false, 320, 0], [12, true, 450, 0], [553, false, 450, 0], [553, true, 320, 0],
  [12, true, 320, 1], [553, false, 450, 2], [553, true, 320, 3],
]) {
  test(`one slower acceptance keeps a moving editor warm: ${count} pixels, applied=${applied}, ${quickAfter} quick after`, async t => {
    useFrameDeadlines(t);
    const at = 10 + quickAfter;
    const { tick, frames, waiting, leases, session, states } = await preview(t, {
      at, count, applied, priorReplies: { 9: delay },
    });
    assert.ok(frames[9].time - frames[8].time >= delay);
    assert.equal(session.deliveryStats().accepted, at - 1);
    await tick(990);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(frames.length, at);
    await tick(260);
    assert.equal(waiting.signal.aborted, true, 'a single confirmed delay erased the quick replies');
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    await tick(150);
    assert.equal(leases(), 1);
    assert.deepEqual(frames.slice(at - 1, at + 2).map(f => f.seq), [at, at, at + 1]);
    assert.ok(frames[at].value > frames[at - 1].value + 1, 'replace only with a newer picture');
    assert.ok(states.every(s => !s.stalledMs));
    const stats = session.deliveryStats();
    assert.equal(stats.newerFrameTimeouts, 1);
    assert.equal(stats.missed, 1);
    assert.equal(stats.sequenceRecoveries, applied ? 1 : 0);
    assert.equal(stats.accepted, frames.length - (applied ? 2 : 1));
    assert.equal(stats.gaps, 0);
  });
}

for (const [label, at, priorReplies, moving = true] of [
  ['only seven quick replies', 9, { 8: 320 }],
  ['a slow link', 10, { 9: 500 }],
  ['two delayed acceptances', 11, { 9: 320, 10: 320 }],
  ['a second delay after two quick replies', 13, { 9: 320, 12: 450 }],
  ['history older than two seconds', 10, { 1: 240, 2: 240, 3: 240, 4: 240, 5: 240, 6: 240, 7: 240, 8: 240, 9: 320 }],
  ['unchanged pixels', 10, { 9: 320 }, false],
  ['a failed frame', 12, { 9: 320, 10() { throw new TypeError('Missed reply'); } }],
  ['a partial frame', 12, { 9: 320, 10: ({ success }) => Response.json({ ...success(), truncated: true }) }],
  ['a conflicting confirmation', 11, { 9: 320, 10: ({ success }) => Response.json({ ...success(), acceptedSequence: 9 }) }],
  ['an invalid lease duration', 11, { 9: 320, 10: ({ success }) => Response.json({ ...success(), expiresInMs: '6000' }) }],
  ['a lease expiring during the wait', 11, { 9: 320, 10: ({ success }) => Response.json({ ...success(), expiresInMs: 600 }) }],
  ['a different editor turn under the original label', 12, { 9: 320, 10({ claim, success }) {
    claim.setSource('other');
    claim.setSource('example');
    return Response.json(success());
  } }],
  ['a renewed lease after verified expiry', 12, { 9: 320, 10({ status }) {
    Object.assign(status, { studioStream: false, streamWindow: '', streamScreen: '' });
    return Response.json({ error: 'stream lease expired' }, { status: 409 });
  } }],
]) {
  test('the slower acceptance cannot shorten a full wait after ' + label, async t => {
    useFrameDeadlines(t);
    const { tick, frames, waiting, session, leases } = await preview(t, { at, priorReplies, moving });
    if (label === 'a failed frame') assert.equal(session.deliveryStats().missed, 1);
    if (label === 'a renewed lease after verified expiry') assert.equal(leases(), 2);
    await tick(2100);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(frames.length, at);
    await tick(100);
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    assert.equal(session.deliveryStats().newerFrameTimeouts, 0);
  });
}

for (const applied of [false, true]) {
  test('a warm editor can move past a held picture that changes just after one second, applied=' + applied, async t => {
    useFrameDeadlines(t);
    const { tick, frames, waiting, leases, session, states, resumeMotion } = await preview(t, { moving: false, applied });
    const delay = applied ? 1160 : 1050;
    let abortedAt;
    waiting.signal.addEventListener('abort', () => { abortedAt = Date.now() - frames[8].time; }, { once: true });
    await tick(delay);
    assert.equal(waiting.signal.aborted, false, 'the queued picture was identical at the first check');
    assert.equal(frames.length, 9);
    resumeMotion();
    await tick(1400 - delay);
    assert.equal(waiting.signal.aborted, true, 'a different picture is now queued behind the unanswered frame');
    assert.ok(abortedAt > delay && abortedAt <= 1250, 'only recheck inside the short window');
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    assert.equal(frameTimeoutDetails(waiting.signal.reason).waitReason, undefined);
    assert.ok(frames[9].value > frames[8].value);
    assert.ok(frames[9].time - frames[7].time < LEAN_STALL_MS);
    assert.equal(leases(), 1);
    assert.deepEqual(frames.slice(8, 11).map(frame => frame.seq), [9, 9, 10]);
    const stats = session.deliveryStats();
    assert.equal(stats.newerFrameTimeouts, 1);
    assert.equal(stats.sequenceRecoveries, applied ? 1 : 0);
    assert.equal(stats.missed, 1);
    assert.equal(stats.gaps, 0);
    assert.equal(stats.accepted, frames.length - (applied ? 2 : 1));
    assert.ok(states.every(state => !state.stalledMs));
  });
}

for (const late of [1, 15, 25, 26]) {
  test('the last moving-picture check tolerates timer jitter only through 1250 ms, late by ' + late, async t => {
    useFrameDeadlines(t);
    const { tick, waiting, resumeMotion, frames } = await preview(t, { moving: false });
    await tick(1160);
    resumeMotion();
    await tick(60);
    assert.equal(waiting.signal.aborted, false);
    // Let the event loop wake up late for the final check at 1225 ms.
    t.mock.timers.tick(5 + late);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(Date.now() - frames[8].time, 1225 + late);
    // A timer scheduled at the cutoff would instead run at 1250 + late.
    t.mock.timers.tick(25);
    assert.equal(waiting.signal.aborted, late <= 25);
    await tick(150);
    assert.equal(waiting.signal.aborted, late <= 25, 'no late catch-up');
  });
}

for (const [condition, reason, options] of [
  ['unchanged', 'same-picture'], ['changed too late', 'same-picture'],
  ['no further samples', 'not-queued', { pauseAfter: 9 }],
  ['cold and unchanged', 'same-picture', { at: 3 }],
  ['cold and no further samples', 'not-queued', { at: 3, pauseAfter: 3 }],
  ['cold with a newer picture', 'link-not-warm', { at: 3, moving: true }],
  ['cold and moving after one second', 'link-not-warm', { at: 3 }],
  ['first picture', 'not-eligible', { at: 1 }],
  ['strip check', 'not-eligible', { level: 'test' }], ['older firmware', 'not-eligible', { priority: false }],
]) {
  test('the full pre-header timeout records only the last bounded check for ' + condition, async t => {
    useFrameDeadlines(t);
    const { tick, frames, waiting, resumeMotion, session } = await preview(t, { moving: false, ...options });
    const sent = frames.length;
    await tick(1050);
    if (condition === 'cold and moving after one second') resumeMotion();
    await tick(250);
    if (condition === 'changed too late') resumeMotion();
    await tick(800);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(frames.length, sent);
    await tick(100);
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    assert.equal(frameTimeoutDetails(waiting.signal.reason).waitReason, reason);
    const stats = session.deliveryStats();
    assert.equal(stats.newerFrameTimeouts, 0);
    assert.equal(stats.linkNotWarmTimeouts, Number(reason === 'link-not-warm'));
    assert.equal(stats.samePictureTimeouts, Number(reason === 'same-picture'));
    assert.equal(stats.noQueuedPictureTimeouts, Number(reason === 'not-queued'));
  });
}

test('a different source after the initial wait cannot advance the old picture', async t => {
  useFrameDeadlines(t);
  const { tick, frames, waiting, resumeMotion, claim } = await preview(t, { moving: false });
  await tick(1050);
  claim.setSource('different');
  resumeMotion();
  await tick(1050);
  assert.equal(waiting.signal.aborted, false);
  assert.equal(frames.length, 9);
  await tick(100);
  assert.equal(frameTimeoutDetails(waiting.signal.reason).waitReason, 'changed-owner');
});

test('headers arriving between checks protect the entire response body', async t => {
  useFrameDeadlines(t);
  const { tick, frames, waiting, resumeMotion, session } = await preview(t, { moving: false });
  await tick(1050);
  waiting.headers();
  resumeMotion();
  await tick(1050);
  assert.equal(waiting.signal.aborted, false);
  assert.equal(frames.length, 9);
  await tick(100);
  const stats = session.deliveryStats();
  assert.equal(stats.newerFrameTimeouts, 0);
  assert.equal(stats.afterHeaders, 1);
  assert.equal(frameTimeoutDetails(session.status().error).waitReason, undefined);
});

for (const [label, options] of [
  ['first request', { at: 1 }], ['strip check', { level: 'test' }], ['other tool', { editorFollow: false }],
  ['unchanged picture', { moving: false }], ['multi-part picture', { count: 702 }],
  ['older firmware', { priority: false }], ['waiting for body', { body: true }],
]) {
  test('a slow ' + label + ' keeps the original deadline', async t => {
    const { tick, frames, waiting, session } = await preview(t, options);
    const before = frames.length;
    await tick(1300);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(frames.length, before, 'a second frame was sent before the reply');
    waiting.finish();
    await tick(160);
    assert.equal(session.deliveryStats().missed, 0);
    assert.ok(frames.length > before);
  });
}

function useFrameDeadlines(t) {
  t.mock.method(AbortSignal, 'timeout', ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Frame deadline', 'TimeoutError')), ms);
    return controller.signal;
  });
}

test('a lost reply to the second chunk keeps the last confirmed sequence and restarts the picture', async t => {
  useFrameDeadlines(t);
  const { tick, waiting, frames, leases, session } = await preview(t, {
    count: 702, screen: 'layout', applied: true, at: 10,
  });
  await tick(2100);
  assert.equal(waiting.signal.aborted, false);
  await tick(1400);
  assert.equal(waiting.signal.reason.name, 'TimeoutError');
  assert.equal(leases(), 1);
  assert.deepEqual(frames.slice(8, 13).map(f => [f.seq, f.start]), [
    [9, 0], [10, 640], [10, 0], [11, 0], [12, 640],
  ]);
  assert.equal(frames[11].value, frames[12].value);
  assert.equal(session.deliveryStats().sequenceRecoveries, 1);
});

for (const [label, options, changed, resume] of [
  ['same screen and sequence refusal', {}, {}, true],
  ['different screen in the same window', {}, { streamScreen: 'pattern' }, false],
  ['the same screen on a replacement lease', { conflict: 'stream lease binding changed' }, {}, false],
  ['a different screen before warm-up', { at: 3 }, { streamScreen: 'pattern' }, false],
]) {
  test('the full frame deadline during a response body checks ownership on ' + label, async t => {
    // The response headers arrived. Chromium rejects the body with AbortError
    // while the request's own deadline signal carries TimeoutError.
    useFrameDeadlines(t);
    const { tick, waiting, frames, leases, calls, status, director, session } = await preview(t,
      { screen: 'layout', count: 553, applied: true, body: true, ...options });
    const sent = frames.length;
    await tick(2100);
    assert.equal(waiting.signal.aborted, false);
    assert.equal(frames.length, sent);
    Object.assign(status, changed);
    await tick(9900);
    assert.equal(waiting.signal.reason.name, 'TimeoutError');
    assert.equal(session.deliveryStats().sequenceRecoveries, resume ? 1 : 0);
    assert.equal(frames[sent].seq, frames[sent - 1].seq);
    if (resume) {
      assert.equal(leases(), 1);
      assert.equal(frames[sent + 1].seq, frames[sent].seq + 1);
      assert.equal(director.getState().state, 'live');
      assert.ok(frames.length > sent + 1);
    } else {
      assert.equal(leases(), 1);
      assert.equal(frames.length, sent + 1);
      assert.equal(director.getState().state, 'stood-down');
      assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
    }
  });
}

test('a changed source during a wait cannot speed up its old frame or credit the new look', async t => {
  const { tick, claim, frames, waiting, session } = await preview(t);
  claim.setSource('different');
  await tick(1200);
  assert.equal(waiting.signal.aborted, false);
  waiting.finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.deliveryStats().accepted, 8);
  await tick(160);
  assert.ok(frames.length > 9);
});

test('stopping still drains an outstanding write without sending a replacement', async t => {
  const { tick, session, waiting, frames } = await preview(t);
  await tick(750);
  const done = session.stop();
  await tick(550);
  assert.equal(waiting.signal.aborted, false);
  assert.equal(session.status().state, 'stopping');
  waiting.finish();
  await done;
  assert.equal(frames.length, 9);
});

test('a rival that took control during a lost reply keeps the lights', async t => {
  const { tick, frames, leases, status, states, calls } = await preview(t, { applied: true });
  status.streamWindow = 'someone-else';
  await tick(1800);
  assert.equal(leases(), 1);
  assert.equal(frames.length, 10, 'the refused frame was repeated');
  assert.ok(states.some(s => s.state === 'stood-down' && s.otherWindow));
  assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
});

for (const [cause, patch] of [
  ['unconfirmed window', { streamWindow: '' }], ['different card', { cardId: 'lw-000000000002' }],
  ['different boot', { bootId: 'restarted' }],
  ['same window ID but different screen', { streamScreen: 'layout' }],
  ['another active stream without labels', { studioStream: true, streamWindow: '', streamScreen: '' }],
  ['no reported active stream', { studioStream: false, streamWindow: '', streamScreen: '' }],
]) {
  test('no new lease after a lost editor reply and ' + cause, async t => {
    const { tick, frames, leases, status, calls, director } = await preview(t, { applied: true });
    Object.assign(status, patch);
    await tick(9900);
    assert.equal(leases(), 1);
    assert.equal(frames.length, 10, 'the refused frame must be the last write');
    assert.equal(director.getState().state, 'stood-down');
    const changed = director.getState().error.streamOwner?.bindingChanged === true;
    assert.equal(changed, patch.studioStream === true || patch.streamScreen === 'layout', 'retire only on positive evidence');
    assert.match(director.getState().error.message, /verify the preview/);
    assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
  });
}

for (const [label, error, change, resume, priority = true] of [
  ['reused labels', 'stream lease binding changed', {}, false],
  ['another screen', 'stream lease binding changed', { streamScreen: 'pattern' }, false],
  ['unnamed holder', 'stream lease binding changed', { streamWindow: '' }, false],
  ['another window', 'stream lease binding changed', { streamWindow: 'another' }, false],
  ['new boot', 'stream lease is missing', { bootId: 'restart' }, false],
  ['another card', 'stream lease expired', { cardId: 'lw-000000000002' }, false],
  ['changed screen after a sequence refusal', 'sequence is not nextSequence', { streamScreen: 'pattern' }, false],
  ['new holder after expiry', 'stream lease expired', { streamScreen: 'pattern' }, false],
  ['unknown refusal', 'frame source busy or frame range invalid', {}, false],
  ['missing current status', 'stream lease is missing', { capabilities: {} }, false],
  ['no owner labels on an older card', 'stream lease binding changed', {}, false, false],
  ['same sequence holder', 'sequence is not nextSequence', {}, true],
  ['active source without an HTTP window after a sequence refusal', 'sequence is not nextSequence', { studioStream: true, streamWindow: '', streamScreen: '' }, false],
  ['active WebSocket at expiry', 'stream lease expired', { studioStream: true, streamWindow: '', streamScreen: '' }, false],
  ['active WebSocket with no lease', 'stream lease is missing', { studioStream: true, streamWindow: '', streamScreen: '' }, false],
  ['expired lease', 'stream lease expired', { studioStream: false, streamWindow: '', streamScreen: '' }, true],
  ['missing lease', 'stream lease is missing', { studioStream: false, streamWindow: '', streamScreen: '' }, true],
]) {
  test('an immediate frame refusal checks ownership on ' + label, async t => {
    const { tick, frames, leases, calls, director } = await preview(t, {
      screen: 'layout', count: 553, priority, refusal: { error, change },
    });
    await tick(9900);
    const retryCurrent = resume && error === 'sequence is not nextSequence';
    assert.equal(leases(), resume && !retryCurrent ? 2 : 1);
    if (retryCurrent) assert.equal(frames[9].seq, frames[8].seq, 'no lost reply, no advance');
    assert.equal(director.getState().state, resume ? 'live' : 'stood-down');
    if (resume) assert.ok(frames.length > 10);
    else assert.equal(frames.length, 9, 'the refused frame must be the last write');
    assert.ok(!calls.includes('/api/exact/v1/stream/stop'));
    if (change.studioStream || change.streamScreen === 'pattern') {
      assert.equal(director.getState().error.streamOwner?.bindingChanged, true, 'retire the local grant across editor changes');
    }
  });
}

test('a reused window and screen do not prove that the lease is still ours', async t => {
  const { tick, frames, leases, director } = await preview(t, { applied: true, conflict: 'stream lease binding changed' });
  await tick(9900);
  assert.equal(leases(), 1);
  assert.equal(frames.length, 10);
  assert.equal(director.getState().state, 'stood-down');
});

test('an invalid editor cannot accelerate the request or send a replacement', async t => {
  const { tick, frames, waiting, invalidate, leases } = await preview(t);
  invalidate();
  await tick(1200);
  assert.equal(waiting.signal.aborted, false);
  waiting.finish();
  await tick(180);
  assert.equal(frames.length, 9);
  assert.equal(leases(), 1);
});
