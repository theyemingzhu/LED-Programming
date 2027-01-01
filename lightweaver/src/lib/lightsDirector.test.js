import test from 'node:test';
import assert from 'node:assert/strict';
import { createLightsDirector, LIGHTS_LEVEL, lightsHeld } from './lightsDirector.js';
import { createLeanLightsSession } from './lightsDirectorSession.js';
import { createCardFrameStream } from './cardFrameStream.js';
import { suspendLights } from './lightsHold.js';
import { beginCompAction } from './editorTrail.js';
import { clearCardActionTrail, createFrameCountSnapshot, frameCountDelta, readCardActionTrail, startPreviewCounts } from './cardActionTrail.js';
import { nextKeepQuietTime, quietTimerReason } from './keepQuietTime.js';

// A clock and timers the test advances by hand.
function makeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setIntervalImpl: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms, at: time + ms, repeat: true }); return id; },
    setTimeoutImpl: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms, at: time + ms, repeat: false }); return id; },
    clearIntervalImpl: id => { timers.delete(id); },
    clearTimeoutImpl: id => { timers.delete(id); },
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        time = timer.at;
        if (timer.repeat) timer.at += timer.ms; else timers.delete(id);
        timer.fn();
        await settleMicrotasks();
      }
      time = end;
      await settleMicrotasks();
    },
  };
}
const settleMicrotasks = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

function setup(overrides = {}) {
  const clock = makeClock();
  const log = [];
  const sessions = [];
  const director = createLightsDirector({
    createSession: options => {
      const session = {
        options, pushed: [], state: 'idle',
        emit(next) { session.state = next.state; options.onStateChange?.({ error: null, restored: null, delivered: false, ...next }); },
        async start(frame, tag) {
          session.tag = tag;
          log.push('create-start');
          session.emit({ state: 'starting' });
          if (overrides.failStart) { session.emit({ state: 'error', error: overrides.failStart }); throw overrides.failStart; }
          session.emit({ state: 'live', delivered: overrides.undelivered !== true });
          if (frame) session.pushed.push(frame);
        },
        push(frame, tag) { session.tag = tag; if (session.state === 'live') session.pushed.push(frame); return true; },
        async stop(reason) {
          log.push(`stop:${reason}`);
          session.emit({ state: 'stopping' });
          if (overrides.failStop) { session.emit({ state: 'error', error: overrides.failStop }); throw overrides.failStop; }
          session.emit({ state: 'restored', restored: true });
        },
        status: () => ({ state: session.state, delivered: overrides.undelivered !== true, restored: session.state === 'restored' ? true : null, error: null }),
      };
      log.push('create');
      sessions.push(session);
      return session;
    },
    ensurePermission: async host => { log.push(`permission:${host}`); },
    reclaim: async host => { log.push(`reclaim:${host}`); },
    ...clock,
    ...overrides.director,
  });
  return { director, clock, log, sessions };
}
const claimOf = (director, id, frame, extra = {}) => director.claim({
  id, getFrame: () => [frame], host: 'card.local', cardId: 'c1', projectId: 'p1', ...extra,
});

const editorTarget = { host: 'card.local', cardId: 'c1', projectId: 'p1', bootId: 'boot-1' };
const editorClaim = { ...editorTarget, livePreview: true, editorFollow: true };

for (const screen of ['pattern', 'layout']) test('only an accepted, exact ' + screen + ' session can prove a short gap and its return', async () => {
  const { director, sessions, clock } = setup({ undelivered: true });
  let allowed = true;
  director.setFrontScreen(screen);
  const target = { ...editorTarget, controllerGeneration: 8 };
  const claim = claimOf(director, 'editor', '#abba11', { ...editorClaim, ...target,
    screen, source: 'By GPIO · Aurora', validate: () => allowed });
  await director.whenSettled();
  const proof = (patch = {}) => director.patternDelivery({ ...target, ...patch }, screen);
  assert.equal(proof(), null);
  const ack = session => session.emit({ state: 'live', delivered: true, frameTag: session.tag });
  ack(sessions[0]);
  const first = proof();
  assert.equal(director.patternDelivery(target, screen === 'pattern' ? 'layout' : 'pattern'), null);
  if (screen === 'layout') assert.equal(director.patternDelivery(target), null, 'Patterns-only callers require Patterns');
  assert.ok(first.stream && first.delivered);
  for (const changed of [{ host: 'else.local' }, { bootId: 'b2' }, { cardId: 'c2' },
    { projectId: 'p2' }, { controllerGeneration: 9 }]) assert.equal(proof(changed), null);
  allowed = false;
  assert.equal(proof(), null);
  allowed = true;
  await clock.advance(1600);
  assert.equal(proof(), null, 'old receipt before the stall callback');
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 1600 });
  assert.deepEqual(proof(), { stream: first.stream, delivered: false, ageMs: 1600, ackAt: 0 });
  ack(sessions[0]);
  assert.equal(proof().stream, first.stream);
  assert.equal(proof().ackAt, 1600);
  claim.setSource('Another look');
  claim.setSource('By GPIO · Aurora');
  assert.equal(proof(), null, 'round trip through another source');
  await clock.advance(60);
  ack(sessions[0]);
  const second = proof();
  assert.notEqual(second.stream, first.stream);
  sessions[0].emit({ state: 'error', error: new Error('lost'), permissionRefused: true });
  assert.equal(proof(), null);
  await clock.advance(100);
  ack(sessions[1]);
  assert.notEqual(proof().stream, second.stream, 'same claim after reopening the stream');
  claim.release();
  assert.equal(proof(), null);
});

test('a brief release for the same editor keeps a separate measurement ending before its next confirmation', async () => {
  const { director, sessions } = setup({ undelivered: true });
  director.setFrontScreen('pattern');
  const target = { ...editorTarget, controllerGeneration: 8 };
  const claim = () => claimOf(director, 'editor', '#abba11', { ...editorClaim, ...target,
    screen: 'pattern', source: 'By GPIO · Aurora', validate: () => true });
  const first = claim();
  await director.whenSettled();
  const session = sessions[0];
  const snapshot = createFrameCountSnapshot();
  let accepted = 1, missed = 0;
  session.deliveryStats = () => snapshot({ accepted, missed, timeouts: 0, httpErrors: 0, gaps: 0,
    beforeReplyErrors: missed / 2, unreadableReplies: missed / 2 }, 0);
  const confirm = () => {
    session.emit({ state: 'live', delivered: true, frameTag: session.tag });
    return director.patternDelivery(target);
  };
  const start = confirm();
  const receipt = {}, selection = {};
  startPreviewCounts(receipt, { head: 'initial' }, start, selection);
  accepted = 20;
  missed = 2;
  // A layout commit changes the clock scope. The same editor returns
  // before its queued Stop begins, so this is still one measured session.
  first.release({ immediate: true });
  const second = claim();
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  assert.equal(director.patternDelivery(target), null);
  accepted++;
  const resumed = confirm();
  assert.notEqual(start.stream, resumed.stream);
  startPreviewCounts(receipt, { head: 'after-backup' }, resumed, selection);
  assert.deepEqual(receipt.earlierCounts, {
    accepted: 19, missed: 2, timeouts: 0, httpErrors: 0, gaps: 0, beforeReplyErrors: 1, unreadableReplies: 1,
  });
  accepted += 48;
  assert.deepEqual(frameCountDelta(receipt.startCounts, confirm().counts),
    { accepted: 48, missed: 0, timeouts: 0, httpErrors: 0, gaps: 0 });
  second.release({ immediate: true });
  await director.whenSettled();
});

test('a changed driver, source, boot, grant or competing claim cannot carry earlier counts', async () => {
  for (const change of ['driver', 'source', 'boot', 'generation', 'test', 'round-trip']) {
    const { director, sessions, clock } = setup({ undelivered: true });
    director.setFrontScreen('pattern');
    const target = { ...editorClaim, controllerGeneration: 8, screen: 'pattern', source: 'Aurora', validate: () => true };
    const first = claimOf(director, 'editor', '#010101', target);
    await director.whenSettled();
    const confirm = () => {
      const session = sessions.at(-1);
      session.emit({ state: 'live', delivered: true, frameTag: session.tag });
      return director.patternDelivery(target);
    };
    sessions[0].deliveryStats = () => ({ accepted: 20, missed: 2 });
    assert.ok(confirm()?.delivered);
    if (change === 'test') {
      const test = claimOf(director, 'test', '#010101', { ...target, level: 'test' });
      test.release();
    } else if (change === 'round-trip') {
      first.setSource('Plasma');
      first.setSource('Aurora');
    } else {
      first.release({ immediate: true });
      if (change === 'boot') target.bootId = 'boot-2';
      if (change === 'generation') target.controllerGeneration++;
      if (change === 'source') target.source = 'Plasma';
      claimOf(director, change === 'driver' ? 'other' : 'editor', '#010101', target);
    }
    await director.whenSettled();
    await clock.advance(70);
    assert.equal(confirm().stream.earlier, undefined, change);
  }
});

test('quiet saves need a frame prepared after their wait, even if an older reply arrives late', async () => {
  const { director, sessions, clock } = setup({ undelivered: true });
  director.setFrontScreen('layout');
  const target = { ...editorTarget, controllerGeneration: 8 };
  const claim = claimOf(director, 'editor', '#abba11', { ...editorClaim, ...target,
    screen: 'layout', source: 'Layout', validate: () => true });
  await director.whenSettled();
  const session = sessions[0];
  const ack = tag => session.emit({ state: 'live', delivered: true, frameTag: tag });
  ack(session.tag);
  await clock.advance(60);
  const inFlight = session.tag;
  let confirmed = 0;
  const count = () => { confirmed++; };
  director.afterNextEditorFrame(count);
  ack(inFlight);
  await settleMicrotasks();
  assert.equal(confirmed, 0, 'reply after the deadline to a frame prepared before it');
  await clock.advance(60);
  const fresh = session.tag;
  ack(fresh);
  ack(fresh);
  await settleMicrotasks();
  assert.equal(confirmed, 1);
  const cancel = director.afterNextEditorFrame(count);
  await clock.advance(60);
  ack(session.tag);
  cancel();
  await settleMicrotasks();
  assert.equal(confirmed, 1, 'cleaned up before the callback');
  claim.release();
});

test('losing the foreground grant during handoff never asks for new frame permission', async () => {
  let current = true;
  const { director, sessions, log } = setup({ director: {
    reclaim: async () => { current = false; },
  } });
  claimOf(director, 'editor', '#aaaaaa', { ...editorClaim, validate: () => current });
  await director.whenSettled();
  assert.deepEqual(log, []);
  assert.equal(sessions.length, 0);
  assert.equal(director.isFollowing('c1'), false);
});

test('one press records just the first accepted frame for that exact comp and card', async () => {
  clearCardActionTrail();
  const { director, sessions, clock } = setup({ undelivered: true });
  const events = () => readCardActionTrail().recent;
  const old = [{ sourcePatternId: 'ripple' }], next = [{ sourcePatternId: 'ripple' }];
  const press = beginCompAction({ cardId: 'c1', bootId: 'boot-1' }, 'p1', 'ripple', old, true);
  let segments = old;
  director.setFrontScreen('pattern');
  const claim = claimOf(director, 'art', '', { ...editorClaim, screen: 'pattern', bootId: 'boot-1',
    getFrame: () => {
      const pixels = ['#111111'];
      press.tag(pixels, segments);
      return pixels;
    } });
  await director.whenSettled();
  const session = sessions[0];
  const ack = tag => session.emit({ state: 'live', delivered: true, frameTag: tag });
  ack(session.tag);
  assert.deepEqual(events().map(e => e.step), ['start']);
  segments = next;
  await clock.advance(70);
  const delayed = session.tag;
  claim.setSource('changed');
  ack(delayed);
  assert.deepEqual(events().map(e => e.step), ['start', 'preview']);
  await clock.advance(70);
  ack(session.tag);
  for (let i = 0; i < 20; i++) { await clock.advance(70); ack(session.tag); }
  assert.deepEqual(events().map(e => e.step), ['start', 'preview', 'reply', 'ok']);
  assert.equal(events().at(-1).code, 'preview-only');
  assert.deepEqual(readCardActionTrail().frozen, []);
  claim.release();
  await director.whenSettled();
});

// Exercise both 18 fps clocks together. The card has the sole outstanding
// frame until the test acknowledges it, even if another edit has painted.
function patternClock(validate = () => true) {
  const clock = makeClock();
  const sends = [];
  let reply, press, pixels, segments;
  const transport = {
    kind: 'http',
    sendFrame(frame) {
      sends.push([clock.now(), frame[0]]);
      return new Promise(resolve => { reply = resolve; });
    },
    sendCancel: async () => ({ ok: true }),
  };
  const director = createLightsDirector({ ...clock,
    createSession: options => createLeanLightsSession({ ...options, ...clock, authority: null,
      createStream: settings => createCardFrameStream({ ...settings, ...clock, transport, ownershipCoordinator: null }),
    }),
  });
  director.setFrontScreen('pattern');
  const claim = director.claim({ ...editorClaim, screen: 'pattern', id: 'art', controllerGeneration: 1,
    validate,
    getFrame() {
      const frame = pixels?.slice();
      press?.tag(frame, segments);
      return frame;
    },
  });
  const choose = (id, hex) => {
    press?.finish('cancelled', 'superseded');
    press = beginCompAction(editorTarget, editorTarget.projectId, id, segments, false);
    segments = [{ sourcePatternId: id }];
    pixels = [hex];
    claim.setSource(id);
    const selected = press;
    return () => director.patternFrameReady(selected, id);
  };
  return { director, clock, choose, sends, claim, cancel: () => press.finish('cancelled', 'superseded'),
    acknowledge: async () => { reply({ ok: true }); await settleMicrotasks(); } };
}

test('a ready Pattern press starts on the first eligible send slot, without waiting one extra frame', async () => {
  const { director, clock, choose, sends, acknowledge, claim } = patternClock();
  choose('ocean', '#001122');
  await director.whenSettled();
  assert.deepEqual(sends, [[0, '#001122']]);
  assert.equal(director.frameEvidence('c1'), null);
  await acknowledge();
  assert.equal(director.frameEvidence('c1').source, 'ocean');
  await clock.advance(10);
  choose('fire', '#ff3300')();
  await clock.advance(45);
  assert.equal(sends.length, 1, 'keep the configured frame rate');
  await clock.advance(1);
  assert.deepEqual(sends[1], [56, '#ff3300']);
  await acknowledge();
  claim.release({ immediate: true });
  await director.whenSettled();
});

test('a live Pattern press wakes an idle stream, coalesces behind one send and cannot credit an older reply', async () => {
  const { director, clock, choose, sends, acknowledge, claim } = patternClock();
  await director.whenSettled();
  await clock.advance(8);
  choose('ocean', '#001122')();
  assert.deepEqual(sends, [[8, '#001122']]);
  await clock.advance(30);
  choose('fire', '#ff3300')();
  await clock.advance(36);
  choose('plasma', '#dd00cc')();
  assert.equal(sends.length, 1);
  await acknowledge();
  assert.equal(director.frameEvidence('c1'), null);
  assert.deepEqual(sends[1], [74, '#dd00cc']);
  await acknowledge();
  assert.equal(director.frameEvidence('c1').source, 'plasma');
  claim.release({ immediate: true });
  await director.whenSettled();
});

test('a Pattern press cannot wake a hidden, superseded, test or stopped editor', async () => {
  let allowed = true;
  const { director, choose, sends, acknowledge, claim } = patternClock(() => allowed);
  await director.whenSettled();
  const old = choose('fire', '#dd0000');
  const ready = choose('fire', '#ff3300');
  old();
  allowed = false;
  ready();
  allowed = true;
  claim.setSource('ocean');
  ready();
  claim.setSource('fire');
  claim.setLevel('test');
  ready();
  assert.deepEqual(sends, []);
  claim.setLevel('screen');
  ready();
  assert.deepEqual(sends, [[0, '#ff3300']]);
  await acknowledge();
  const late = choose('plasma', '#aa00aa');
  claim.release({ immediate: true });
  late();
  await director.whenSettled();
  late();
  assert.equal(sends.length, 1);
});

test('a cancelled Pattern press gets no early slot behind a previous send', async () => {
  const { director, clock, choose, sends, acknowledge, claim, cancel } = patternClock();
  await director.whenSettled();
  choose('fire', '#ff3300')();
  await clock.advance(70);
  choose('ocean', '#001122')();
  cancel();
  await acknowledge();
  assert.deepEqual(sends, [[0, '#ff3300']]);
  choose('plasma', '#dd00cc')();
  assert.deepEqual(sends[1], [70, '#dd00cc']);
  await acknowledge();
  claim.release({ immediate: true });
  await director.whenSettled();
});

test('an earlier frame cannot establish the source after a comp or Timeline change', async () => {
  const { director, clock, sessions } = setup({ undelivered: true });
  director.setFrontScreen('layout');
  const claim = claimOf(director, 'art', '#111111', { ...editorClaim, screen: 'layout', source: 'TEST · Fire' });
  await director.whenSettled();
  const session = sessions[0];
  const old = session.tag;
  const ack = tag => session.emit({ state: 'live', delivered: true, frameTag: tag });
  ack(old);
  assert.equal(director.frameEvidence('c1').source, 'TEST · Fire');
  claim.setSource('Timeline · Aurora');
  assert.equal(director.isFollowing('c1'), false);
  ack(old);
  assert.equal(director.isFollowing('c1'), false);
  assert.equal(director.frameEvidence('c1').source, 'TEST · Fire');
  await clock.advance(70);
  ack(session.tag);
  assert.equal(director.frameEvidence('c1').source, 'Timeline · Aurora');
  assert.equal(director.isFollowing('c1'), true);
  claim.setSource('Timeline · Aurora');
  assert.equal(director.isFollowing('c1'), true);
  assert.equal(sessions.length, 1);
});

test('foreground acknowledgements, distinct pictures and a temporary test have separate evidence', async () => {
  const { director, clock, sessions } = setup({ undelivered: true });
  director.setFrontScreen('layout');
  let colour = 'ffeeee';
  claimOf(director, 'art', '', { ...editorClaim, screen: 'layout', getFrame: () => [colour] });
  await director.whenSettled();
  const session = sessions[0];
  const ack = () => session.emit({ state: 'live', delivered: true, frameTag: session.tag });
  ack();
  const initial = director.frameEvidence('c1');
  assert.equal(initial.screen, 'layout');
  assert.equal(initial.bootId, 'boot-1');
  assert.equal(director.frameEvidence('c2'), null);
  await clock.advance(70);
  ack();
  assert.ok(director.frameEvidence('c1').ackAt > initial.ackAt);
  assert.equal(director.frameEvidence('c1').changedAt, initial.changedAt);
  colour = '001100';
  await clock.advance(70);
  ack();
  assert.ok(director.frameEvidence('c1').changedAt > initial.changedAt);
  const retired = session.tag;
  const probe = claimOf(director, 'test', 'ffffff', { ...editorTarget, level: 'test', screen: 'layout' });
  assert.equal(retired.valid(), false);
  session.emit({ state: 'live', delivered: true, frameTag: retired });
  assert.equal(director.statusFor('test').delivered, false);
  ack();
  assert.equal(director.frameEvidence('c1').level, 'test');
  const old = session.tag;
  probe.release();
  assert.equal(old.valid(), false);
  assert.equal(retired.valid(), false, 'a new turn in front must not revive a stale packet');
  ack();
  assert.equal(director.frameEvidence('c1').level, 'screen');
});

test('an installed look releases just its own editor, and waits for the stop acknowledgement', async () => {
  const { director, sessions, log, clock } = setup();
  const claim = claimOf(director, 'editor', '#111111', editorClaim);
  await director.whenSettled();
  assert.equal(director.releaseEditorForLook({ ...editorTarget, host: 'other.local', cardId: 'c2' }), null);
  for (const different of [{ bootId: '' }, { bootId: 'new' }, { host: 'other.local' }, { projectId: 'p2' }]) {
    assert.throws(() => director.releaseEditorForLook({ ...editorTarget, ...different }), /changed/i);
  }
  assert.equal(director.isFollowing('c1'), true);
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const stop = sessions[0].stop;
  sessions[0].stop = async reason => { await pending; return stop(reason); };
  const release = director.releaseEditorForLook(editorTarget);
  let released = false;
  release.then(() => { released = true; });
  claim.release({ immediate: true });
  await clock.advance(500);
  assert.equal(released, false);
  assert.equal(director.isFollowing('c1'), false);
  finish();
  await release;
  await director.whenSettled();
  assert.deepEqual(log.filter(entry => entry.startsWith('stop')), ['stop:user']);
  assert.equal(director.getState().state, 'idle');
});

test('an installed look cannot stop Test lights, another tool or a refused preview', async () => {
  for (const role of [{ level: 'test' }, { editorFollow: false }]) {
    const { director, log } = setup();
    claimOf(director, 'other tool', '#111111', { ...editorClaim, ...role });
    await director.whenSettled();
    assert.throws(() => director.releaseEditorForLook(editorTarget), /light test|wiring/i);
    assert.equal(director.isFollowing('c1'), true);
    assert.ok(!log.includes('stop:user'));
  }
  const { director, log } = setup({ failStop: new Error('refused') });
  claimOf(director, 'editor', '#111111', editorClaim);
  await director.whenSettled();
  await assert.rejects(director.releaseEditorForLook(editorTarget), /stop.*preview/i);
  assert.deepEqual(log.filter(entry => entry.startsWith('stop')), ['stop:user']);
});

const missedReleaseProbe = () => Object.assign(new Error('no answer'), {
  reason: 'stream-release-probe-unavailable', delivery: 'not-sent',
});
for (const error of [new DOMException('timeout', 'TimeoutError'), new DOMException('timeout', 'AbortError'), missedReleaseProbe()]) test(`reconnect to the same card and project after ${error.reason || error.name} on the old address`, async () => {
  const { director, sessions, clock, log } = setup({ failStop: error });
  const old = claimOf(director, 'lab', '#111111');
  await director.whenSettled();
  if (!error.reason) sessions[0].emit({ state: 'live', delivered: false, stalledMs: 2000 });
  old.release();
  claimOf(director, 'lab-again', '#222222', { host: '192.168.4.1' });
  await director.whenSettled();
  assert.equal(director.getState().state, 'reconnecting');
  assert.equal(director.getState().restored, false);
  assert.deepEqual(sessions[0].pushed, [['#111111']]);
  await clock.advance(1100);
  await director.whenSettled();
  assert.equal(director.getState().state, 'live');
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[1].pushed[0], ['#222222']);
  assert.ok(log.includes('permission:192.168.4.1'));
});

test('an old stop failure still blocks a different project or card, an invalid claim, or a refused stop', async () => {
  for (const { error, ...change } of [
    { projectId: 'elsewhere', error: new DOMException('signal timed out', 'TimeoutError') },
    { cardId: 'elsewhere', error: new DOMException('signal timed out', 'TimeoutError') },
    { validate: () => false, error: new DOMException('signal timed out', 'TimeoutError') },
    { projectId: 'elsewhere', error: missedReleaseProbe() },
    { cardId: 'elsewhere', error: missedReleaseProbe() },
    { validate: () => false, error: missedReleaseProbe() },
    { error: Object.assign(new Error('refused'), { status: 403 }) },
    { error: Object.assign(missedReleaseProbe(), { status: 403 }) },
    { error: Object.assign(missedReleaseProbe(), { delivery: 'unknown' }) },
    { error: new TypeError('Failed to fetch') },
  ]) {
    const { director, sessions, clock } = setup({ failStop: error });
    const old = claimOf(director, 'lab', '#111111');
    await director.whenSettled();
    sessions[0].emit({ state: 'live', delivered: false, stalledMs: 2000 });
    old.release();
    claimOf(director, 'new', '#222222', { host: '192.168.4.1', ...change });
    await director.whenSettled();
    await clock.advance(5000);
    assert.equal(sessions.length, 1);
    assert.deepEqual(sessions[0].pushed, [['#111111']]);
    if (!change.validate) assert.equal(director.getState().error, error);
  }
});

for (const error of [new DOMException('signal timed out', 'AbortError'), missedReleaseProbe()]) test(`an explicit stop with ${error.reason || error.name} is never treated as a route change`, async () => {
  const { director, sessions, clock } = setup({ failStop: error });
  const claim = claimOf(director, 'lab', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 2000 });
  claim.release({ immediate: true });
  await director.whenSettled();
  await clock.advance(5000);
  assert.equal(sessions.length, 1);
  assert.equal(director.getState().error, error);
});

test('a single claim starts one session and pumps its frames', async () => {
  const { director, clock, log, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  assert.equal(director.getState().state, 'live');
  assert.equal(director.getState().driver, 'arrange');
  await clock.advance(Math.round(1000 / 18) * 3);
  assert.ok(sessions[0].pushed.length >= 3);
  assert.deepEqual(sessions[0].pushed.at(-1), ['#111111']);
  assert.equal(log.filter(entry => entry === 'create-start').length, 1);
});

test('reclaim and permission run once per session start, before the session is made', async () => {
  const { director, log } = setup();
  claimOf(director, 'a', '#111111');
  claimOf(director, 'b', '#222222');
  await director.whenSettled();
  assert.deepEqual(log.slice(0, 4), ['reclaim:card.local', 'permission:card.local', 'create', 'create-start']);
  assert.equal(log.filter(entry => entry.startsWith('reclaim')).length, 1);
  assert.equal(log.filter(entry => entry.startsWith('permission')).length, 1);
});

test('a second claim of the same key takes over without a stop or a second start', async () => {
  const { director, clock, log, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  const before = sessions[0].pushed.length;
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
  assert.equal(director.getState().driver, 'wiring');
  assert.deepEqual(sessions[0].pushed[before], ['#222222']);
  await clock.advance(100);
  assert.deepEqual(sessions[0].pushed.at(-1), ['#222222']);
});

test('releasing the second hands back to the first with no stop or start', async () => {
  const { director, clock, log, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  const second = claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  second.release();
  await director.whenSettled();
  assert.equal(director.getState().driver, 'arrange');
  assert.deepEqual(sessions[0].pushed.at(-1), ['#111111']);
  await clock.advance(500);
  assert.equal(sessions.length, 1);
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
});

test('a test level claim beats a later screen claim, and the screen claim drives when it leaves', async () => {
  const { director, sessions } = setup();
  const test1 = claimOf(director, 'wiring', '#aaaaaa', { level: LIGHTS_LEVEL.test });
  await director.whenSettled();
  claimOf(director, 'arrange', '#bbbbbb');
  await director.whenSettled();
  assert.equal(director.getState().driver, 'wiring');
  assert.equal(test1.isDriving(), true);
  assert.deepEqual(director.statusFor('arrange'), { state: 'waiting', active: false });
  test1.release();
  assert.equal(director.getState().driver, 'arrange');
  assert.deepEqual(sessions[0].pushed.at(-1), ['#bbbbbb']);
});

test('the last release stops the session only after the grace', async () => {
  const { director, clock, log } = setup();
  const handle = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  handle.release();
  await clock.advance(399);
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
  await clock.advance(2);
  await director.whenSettled();
  assert.deepEqual(log.filter(entry => entry.startsWith('stop')), ['stop:user']);
  assert.equal(director.getState().state, 'idle');
  assert.equal(director.getState().restored, true);
});

test('Stop preview releases the last claim immediately and still waits for the card to reply', async () => {
  let confirm;
  const arrived = new Promise(resolve => { confirm = resolve; });
  const { director, sessions } = setup();
  const handle = claimOf(director, 'patterns', '#111111');
  await director.whenSettled();
  const stop = sessions[0].stop;
  let calls = 0;
  sessions[0].stop = async reason => { calls++; await arrived; return stop(reason); };
  handle.release({ immediate: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 1, 'no handoff timer for an explicit Stop');
  assert.equal(director.statusFor('patterns').state, 'stopping');
  confirm();
  await director.whenSettled();
  assert.equal(director.statusFor('patterns').state, 'restored');
});

test('an explicit Stop leaves the stream alone when another control is using it', async () => {
  const { director, clock, log } = setup();
  claimOf(director, 'arrange', '#222222');
  const preview = claimOf(director, 'patterns', '#111111');
  await director.whenSettled();
  preview.release({ immediate: true });
  await clock.advance(500);
  await director.whenSettled();
  assert.equal(director.getState().driver, 'arrange');
  assert.equal(director.statusFor('patterns').state, 'handed-over');
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
});

test('a claim inside the grace window reuses the session', async () => {
  const { director, clock, log, sessions } = setup();
  const handle = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  handle.release();
  await clock.advance(200);
  claimOf(director, 'wiring', '#222222');
  await clock.advance(1000);
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
  assert.equal(director.getState().state, 'live');
});

test('a claim for a different card stops the old session, then starts a new one', async () => {
  const { director, log, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  claimOf(director, 'placed', '#333333', { cardId: 'c2' });
  await director.whenSettled();
  assert.equal(sessions.length, 2);
  const stop = log.indexOf('stop:user');
  const secondStart = log.lastIndexOf('create-start');
  assert.ok(stop > -1 && secondStart > stop);
  assert.equal(director.getState().state, 'live');
  assert.deepEqual(sessions[1].pushed[0], ['#333333']);
});

test('a superseded session stands down, does not restart itself, and takeBack restarts', async () => {
  const { director, clock, log, sessions } = setup();
  const handle = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'superseded', otherWindow: true });
  await director.whenSettled();
  await clock.advance(2000);
  assert.equal(director.getState().state, 'stood-down');
  assert.equal(sessions.length, 1);
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
  const status = director.statusFor('arrange');
  assert.equal(status.state, 'superseded');
  assert.match(status.error.message, /another studio window/i);
  assert.equal(status.otherWindow, true);
  await director.takeBack();
  assert.equal(sessions.length, 2);
  assert.equal(director.getState().state, 'live');
  handle.release();
});

test('a new claim after standing down starts again', async () => {
  const { director, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'superseded' });
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(sessions.length, 2);
  assert.equal(director.getState().state, 'live');
});

test('a start failure while the lights are wanted reconnects by itself, and releasing clears it', async () => {
  const failure = new Error('card refused');
  const { director, clock, sessions } = setup({ failStart: failure });
  const handle = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(director.getState().state, 'reconnecting');
  assert.equal(director.getState().error, failure);
  assert.equal(sessions.length, 1);
  const status = director.statusFor('arrange');
  assert.deepEqual({ ...status, error: null }, { state: 'reconnecting', active: false, delivered: false, error: null, restored: null, stalledMs: 0 });
  assert.equal(status.error, failure);
  await clock.advance(1000);
  assert.equal(sessions.length, 2, 'first retry after 1 s');
  assert.equal(director.getState().state, 'reconnecting');
  handle.release();
  assert.equal(director.getState().state, 'idle');
  assert.equal(director.getState().error, null);
  await clock.advance(10_000);
  assert.equal(sessions.length, 2, 'nothing retries once the claim is gone');
});

test('retries wait 1 s, then 2 s, then every 4 s', async () => {
  const { director, clock, sessions } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  await clock.advance(999);
  assert.equal(sessions.length, 1);
  await clock.advance(1);
  assert.equal(sessions.length, 2);
  await clock.advance(1999);
  assert.equal(sessions.length, 2);
  await clock.advance(1);
  assert.equal(sessions.length, 3);
  await clock.advance(3999);
  assert.equal(sessions.length, 3);
  await clock.advance(1);
  assert.equal(sessions.length, 4);
  await clock.advance(4000);
  assert.equal(sessions.length, 5);
  await clock.advance(4000);
  assert.equal(sessions.length, 6);
});

test('a session that dies after it was live reconnects, and the first delivered frame returns it to live', async () => {
  const { director, clock, sessions, log } = setup();
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(director.getState().state, 'live');
  sessions[0].emit({ state: 'error', error: new Error('The card did not take the live frames') });
  await director.whenSettled();
  assert.equal(director.getState().state, 'reconnecting');
  assert.equal(director.statusFor('wiring').state, 'reconnecting');
  assert.equal(director.statusFor('wiring').active, false);
  await clock.advance(1000);
  assert.equal(sessions.length, 2);
  // The new session started, but nothing is delivered until it says so.
  assert.ok(log.includes('create-start'));
  assert.equal(director.getState().state, 'live', 'the test session reports delivered at once');
  assert.equal(director.statusFor('wiring').state, 'live');
});

test('a retry that has started but not delivered still reads reconnecting, then live on the first delivered frame', async () => {
  const { director, clock, sessions } = setup({ undelivered: true });
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  sessions[0].emit({ state: 'live', delivered: true });
  sessions[0].emit({ state: 'error', error: new Error('gone') });
  await director.whenSettled();
  await clock.advance(1000);
  assert.equal(sessions.length, 2);
  assert.equal(director.getState().state, 'reconnecting');
  assert.equal(director.statusFor('wiring').state, 'reconnecting');
  sessions[1].emit({ state: 'live', delivered: true });
  assert.equal(director.getState().state, 'live');
  assert.equal(director.getState().delivered, true);
  assert.equal(director.getState().error, null);
  assert.equal(director.statusFor('wiring').state, 'live');
  // The count starts over: the next loss waits 1 s again.
  sessions[1].emit({ state: 'error', error: new Error('gone again') });
  await clock.advance(1000);
  assert.equal(sessions.length, 3);
});

test('frames keep being pushed to a retry session so it can deliver', async () => {
  const { director, clock, sessions } = setup({ undelivered: true });
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  sessions[0].emit({ state: 'live', delivered: true });
  sessions[0].emit({ state: 'error', error: new Error('gone') });
  await clock.advance(1000);
  const before = sessions[1].pushed.length;
  await clock.advance(500);
  assert.ok(sessions[1].pushed.length > before);
});

test('a new claim while reconnecting retries at once', async () => {
  const { director, clock, sessions } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(sessions.length, 2, 'no wait for the timer');
  assert.equal(director.getState().state, 'reconnecting');
  await clock.advance(0);
});

test('takeBack while reconnecting retries at once', async () => {
  const { director, sessions } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  await director.takeBack();
  assert.equal(sessions.length, 2);
});

test('every retry fetches a fresh owner permission', async () => {
  const { director, clock, log } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 1);
  await clock.advance(1000);
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 2, 'well inside the 30 s the cache would reuse');
  await clock.advance(2000);
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 3);
});

test('a session that ends in error drops the cached permission', async () => {
  const { director, sessions, log } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 1);
  sessions[0].emit({ state: 'error', error: new Error('gone') });
  await director.whenSettled();
  const handle = claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 2);
  handle.release();
});

test('a stood-down director never retries by itself', async () => {
  const { director, clock, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'superseded' });
  await clock.advance(20_000);
  assert.equal(director.getState().state, 'stood-down');
  assert.equal(sessions.length, 1);
});

test('a suspended director never retries by itself, and a new claim starts again', async () => {
  const { director, clock, sessions } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(director.getState().state, 'reconnecting');
  await director.suspend('hidden');
  await clock.advance(20_000);
  assert.equal(sessions.length, 1);
  assert.equal(director.getState().state, 'idle');
  assert.equal(director.statusFor('arrange').state, 'superseded');
});

test('a reconnecting director counts as holding the lights', async () => {
  const { director } = setup({ failStart: new Error('down') });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(lightsHeld(), true);
});

test('getState and statusFor keep their reference while nothing changes', async () => {
  const { director, clock } = setup();
  claimOf(director, 'arrange', '#111111');
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  const state = director.getState();
  const driver = director.statusFor('wiring');
  const waiting = director.statusFor('arrange');
  await clock.advance(300);
  assert.equal(director.getState(), state);
  assert.equal(director.statusFor('wiring'), driver);
  assert.equal(director.statusFor('arrange'), waiting);
  assert.equal(director.statusFor('nobody'), null);
  assert.equal(driver.state, 'live');
  assert.equal(driver.delivered, true);
});

test('subscribers hear changes and can unsubscribe', async () => {
  const { director } = setup();
  let heard = 0;
  const off = director.subscribe(() => { heard += 1; });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.ok(heard > 0);
  off();
  const seen = heard;
  claimOf(director, 'wiring', '#222222');
  assert.equal(heard, seen);
});

test('prewarm fetches the permission once, and the session start does not repeat it', async () => {
  const { director, clock, log } = setup();
  await director.prewarm({ host: 'card.local' });
  await director.prewarm({ host: 'card.local' });
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 1);
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 1, 'a permission fetched under 30 s ago is reused');
  assert.ok(log.indexOf('create') > -1);
  // Past 30 s a new start asks again.
  await clock.advance(31_000);
  const second = setup();
  await second.director.prewarm({ host: 'a.local' });
  await second.clock.advance(31_000);
  claimOf(second.director, 'x', '#222222', { host: 'a.local' });
  await second.director.whenSettled();
  assert.equal(second.log.filter(entry => entry === 'permission:a.local').length, 2);
});

test('a new boot at the same address does not reuse the previous permission timestamp', async () => {
  let valid = true;
  const { director, log } = setup({ director: { permissionCurrent: () => valid } });
  await director.prewarm({ host: 'card.local' });
  valid = false;
  claimOf(director, 'patterns', '#111111');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 2);
});

test('a prewarm that fails is swallowed and the start asks again', async () => {
  let asks = 0;
  const { director, log } = setup({ director: { ensurePermission: async () => { asks += 1; if (asks === 1) throw new Error('slow card'); } } });
  await director.prewarm({ host: 'card.local' });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(asks, 2);
  assert.equal(director.getState().state, 'live');
  assert.ok(log.includes('create'));
});

test('a prewarm in flight is shared by the session start', async () => {
  let release;
  let asks = 0;
  const { director } = setup({ director: { ensurePermission: () => { asks += 1; return new Promise(resolve => { release = resolve; }); } } });
  const warming = director.prewarm({ host: 'card.local' });
  claimOf(director, 'arrange', '#111111');
  await settleMicrotasks();
  release();
  await warming;
  await director.whenSettled();
  assert.equal(asks, 1);
  assert.equal(director.getState().state, 'live');
});

test('setLevel lets a claim win or lose without being made again', async () => {
  const { director, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  const wiring = claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(director.getState().driver, 'wiring', 'the later claim of the same level drives');
  const arrange = claimOf(director, 'arrange', '#111111', { level: 'test' });
  await director.whenSettled();
  assert.equal(director.getState().driver, 'arrange');
  arrange.setLevel('screen');
  assert.equal(director.getState().driver, 'arrange', 'same level again, and it is the newest claim');
  wiring.setLevel('test');
  assert.equal(director.getState().driver, 'wiring');
  assert.deepEqual(sessions[0].pushed.at(-1), ['#222222']);
  assert.equal(sessions.length, 1);
});

test('suspend stops the session, parks the claims, and only a new claim or takeBack brings the lights back', async () => {
  const { director, clock, log, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  await director.suspend('stop');
  assert.deepEqual(log.filter(entry => entry.startsWith('stop')), ['stop:user']);
  assert.equal(director.getState().state, 'idle');
  assert.equal(director.getState().driver, null);
  const parked = director.statusFor('arrange');
  assert.equal(parked.state, 'superseded');
  assert.equal(parked.active, false);
  await clock.advance(5000);
  await director.whenSettled();
  assert.equal(sessions.length, 1, 'nothing restarts by itself');
  await director.takeBack();
  assert.equal(sessions.length, 2);
  assert.equal(director.getState().state, 'live');
  assert.equal(director.statusFor('arrange').state, 'live');
  await director.suspend('stop');
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(sessions.length, 3);
  assert.equal(director.getState().driver, 'wiring');
});

test('lightsHeld is true while starting or live, and false once let go', async () => {
  const { director } = setup();
  assert.equal(lightsHeld(), false);
  const handle = claimOf(director, 'arrange', '#111111');
  assert.equal(lightsHeld(), true, 'starting counts');
  await director.whenSettled();
  assert.equal(lightsHeld(), true);
  await suspendLights('stop');
  assert.equal(lightsHeld(), false);
  assert.equal(director.getState().state, 'idle');
  handle.release();
});

function makeVisibility(initiallyHidden = false) {
  let hidden = initiallyHidden;
  const listeners = new Set();
  return {
    isHidden: () => hidden,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(next) { hidden = next; for (const listener of [...listeners]) listener(); },
  };
}

test('three minutes hidden lets go of the lights, and coming back does not restart them', async () => {
  const visibility = makeVisibility();
  const { director, clock, log, sessions } = setup({ director: { visibility } });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  visibility.set(true);
  await clock.advance(3 * 60_000 - 1000);
  assert.equal(director.getState().state, 'live');
  await clock.advance(2000);
  await director.whenSettled();
  assert.equal(director.getState().state, 'idle');
  assert.deepEqual(log.filter(entry => entry.startsWith('stop')), ['stop:user']);
  visibility.set(false);
  await clock.advance(5000);
  await director.whenSettled();
  assert.equal(sessions.length, 1);
  const status = director.statusFor('arrange');
  assert.equal(status.state, 'superseded');
  assert.equal(status.error.message, 'Studio let go of the lights while this window was hidden');
  await director.takeBack();
  assert.equal(director.getState().state, 'live');
});

test('a window that comes back inside the three minutes keeps the lights', async () => {
  const visibility = makeVisibility();
  const { director, clock, log } = setup({ director: { visibility } });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  visibility.set(true);
  await clock.advance(2 * 60_000);
  visibility.set(false);
  await clock.advance(5 * 60_000);
  await director.whenSettled();
  assert.equal(director.getState().state, 'live');
  assert.equal(log.filter(entry => entry.startsWith('stop')).length, 0);
});

test('a window hidden with no lights on does nothing when the time passes', async () => {
  const visibility = makeVisibility(true);
  const { director, clock, log } = setup({ director: { visibility } });
  await clock.advance(10 * 60_000);
  assert.equal(director.getState().state, 'idle');
  assert.equal(log.length, 0);
});

test('lights that start while the window is hidden are let go after the same wait', async () => {
  const visibility = makeVisibility(true);
  const { director, clock } = setup({ director: { visibility } });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(director.getState().state, 'live');
  await clock.advance(3 * 60_000 + 10);
  await director.whenSettled();
  assert.equal(director.getState().state, 'idle');
});

test('a released claim reports stopping until the lights are let go, then restored, until it claims again', async () => {
  const { director, clock } = setup();
  const claim = claimOf(director, 'placed', '#111111');
  await director.whenSettled();
  assert.equal(director.statusFor('placed').state, 'live');
  const states = [];
  const unsubscribe = director.subscribe(() => states.push(director.statusFor('placed')?.state));
  claim.release();
  assert.equal(director.statusFor('placed').state, 'stopping');
  await clock.advance(450);
  await director.whenSettled();
  unsubscribe();
  assert.equal(states.at(-1), 'restored', 'the control must update without an unrelated render');
  const ended = director.statusFor('placed');
  assert.equal(ended.state, 'restored');
  assert.equal(ended.restored, true);
  assert.equal(ended.released, true);
  claimOf(director, 'placed', '#111111');
  assert.equal(director.statusFor('placed').released, undefined, 'a new run never inherits the last ending');
  director.forget('placed');
});

test('a released claim whose session another claim keeps alive says handed-over, never restored', async () => {
  const { director, clock } = setup();
  const first = claimOf(director, 'placed', '#111111');
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  first.release();
  await clock.advance(450);
  await director.whenSettled();
  assert.deepEqual(
    { state: director.statusFor('placed').state, restored: director.statusFor('placed').restored },
    { state: 'handed-over', restored: false },
  );
});

test('a release the card refused ends in error, not restored', async () => {
  const boom = new Error('card said no');
  const { director, clock } = setup({ failStop: boom });
  const claim = claimOf(director, 'placed', '#111111');
  await director.whenSettled();
  claim.release();
  await clock.advance(450);
  await director.whenSettled();
  const ended = director.statusFor('placed');
  assert.equal(ended.state, 'error');
  assert.equal(ended.error, boom);
  assert.equal(ended.restored, false);
});

test('a live session that stops taking frames shows delivered false with stalledMs, and the next delivered frame clears it', async () => {
  const { director, sessions } = setup();
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  assert.equal(director.statusFor('wiring').delivered, true);
  assert.equal(director.statusFor('wiring').stalledMs, 0);
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 1800 });
  const status = director.statusFor('wiring');
  assert.equal(status.state, 'live');
  assert.equal(status.delivered, false);
  assert.equal(status.stalledMs, 1800);
  assert.equal(director.getState().stalledMs, 1800);
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 2400 });
  assert.equal(director.statusFor('wiring').stalledMs, 2400, 'the figure follows the session');
  sessions[0].emit({ state: 'live', delivered: true, stalledMs: 0 });
  assert.equal(director.statusFor('wiring').delivered, true);
  assert.equal(director.statusFor('wiring').stalledMs, 0);
});

test('a status object is reused while nothing about the stall changes', async () => {
  const { director, sessions } = setup();
  claimOf(director, 'wiring', '#222222');
  await director.whenSettled();
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 1800 });
  const first = director.statusFor('wiring');
  assert.equal(director.statusFor('wiring'), first);
});

test('a stream taken by a screen of this window is not another window, and reads differently', async () => {
  const { director, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'superseded', otherWindow: false });
  const status = director.statusFor('arrange');
  assert.equal(status.state, 'superseded');
  assert.equal('otherWindow' in status, false);
  assert.match(status.error.message, /another screen/i);
  assert.equal(director.getState().otherWindow, false);
});

test('a claim for a screen that is not in front does not drive, and lightsHeld says so', async () => {
  const { director, sessions } = setup();
  director.setFrontScreen('layout');
  claimOf(director, 'layout-test', '#111111', { screen: 'layout' });
  await director.whenSettled();
  assert.equal(director.getState().driver, 'layout-test');
  assert.equal(lightsHeld(), true);
  director.setFrontScreen('pattern');
  assert.equal(lightsHeld(), false, 'false at once, before the session has even stopped');
  assert.equal(director.getState().driver, null);
  assert.equal(director.statusFor('layout-test').state, 'waiting');
  await director.whenSettled();
  assert.equal(director.getState().state, 'idle');
  assert.equal(sessions.length, 1);
  assert.equal(lightsHeld(), false);
});

test('a parked claim resumes by itself when its screen is in front again', async () => {
  const { director, sessions, log } = setup();
  director.setFrontScreen('layout');
  claimOf(director, 'layout-test', '#111111', { screen: 'layout' });
  await director.whenSettled();
  director.setFrontScreen('pattern');
  await director.whenSettled();
  assert.ok(log.includes('stop:user'));
  director.setFrontScreen('layout');
  await director.whenSettled();
  assert.equal(sessions.length, 2, 'a fresh session starts');
  assert.equal(director.getState().state, 'live');
  assert.equal(director.getState().driver, 'layout-test');
  assert.equal(lightsHeld(), true);
});

test('only claims of the front screen compete, and a claim naming several screens drives on any of them', async () => {
  const { director } = setup();
  claimOf(director, 'layout-arrange', '#111111', { screen: 'layout' });
  claimOf(director, 'lab', '#222222', { screen: ['pattern-lab', 'show'], level: 'test' });
  await director.whenSettled();
  director.setFrontScreen('layout');
  assert.equal(director.getState().driver, 'layout-arrange', 'the test level claim sits out while its screens are behind');
  director.setFrontScreen('show');
  assert.equal(director.getState().driver, 'lab');
  director.setFrontScreen(null);
  assert.equal(director.getState().driver, 'lab', 'with no front screen named everything may drive, best claim first');
});

test('a claim that names no screen drives whatever is in front', async () => {
  const { director } = setup();
  director.setFrontScreen('pattern');
  claimOf(director, 'anywhere', '#111111');
  await director.whenSettled();
  assert.equal(director.getState().state, 'live');
  assert.equal(lightsHeld(), true);
});

test('a claim made for a screen that is behind never opens a session', async () => {
  const { director, sessions } = setup();
  director.setFrontScreen('pattern');
  claimOf(director, 'layout-test', '#111111', { screen: 'layout' });
  await director.whenSettled();
  assert.equal(sessions.length, 0);
  assert.equal(director.getState().state, 'idle');
  assert.equal(lightsHeld(), false);
});

test('a reconnecting claim does not retry while its screen is behind, and retries at once when it returns', async () => {
  const { director, clock, sessions } = setup({ failStart: new Error('down') });
  director.setFrontScreen('layout');
  claimOf(director, 'layout-test', '#111111', { screen: 'layout' });
  await director.whenSettled();
  assert.equal(director.getState().state, 'reconnecting');
  director.setFrontScreen('pattern');
  await clock.advance(20_000);
  assert.equal(sessions.length, 1);
  director.setFrontScreen('layout');
  await director.whenSettled();
  assert.equal(sessions.length, 2, 'back in front, the retry does not wait for its timer');
});

// ---- reconnect after the card restarted, and a refused permission ----
import { ensureLiveStreamPermission } from './lightsDirector.js';

// One exact editor stream. A lost permission response does not take down
// its existing frame lease. Only the browser's 60 s permission expires.
async function runningCompRenewal({ failure = new DOMException('late', 'TimeoutError'), again = false,
  screen = 'pattern', missedCheck = 2 } = {}) {
  const cardId = 'lw-001122334455';
  const link = { host: 'card.local', transport: 'direct', state: 'connected-direct', card: { id: cardId },
    expectedCard: { id: cardId, pickerSelectionId: 'one' }, validatedBootId: 'boot-1', operationGeneration: 1, disconnectGeneration: 0,
    readiness: { cardId, bootId: 'boot-1', projectId: 'p1', projectRevision: 0, projectHead: 'head',
      projectFingerprint: 'f'.repeat(32), capabilities: { exactWrites: { version: 1 } } } };
  const calls = [];
  const state = { link, allowed: true, frames: true, expires: 0, grant: '' };
  state.authority = {
    transport: 'direct-lna', exactWritesRequired: true, cardId, bootId: 'boot-1', operationGeneration: 1,
    ownerCapabilityExpectedHead: 'head',
    get ownerCapability() { return clock.now() < state.expires ? state.grant : ''; },
    get ownerCapabilityRemainingMs() { return Math.max(0, state.expires - clock.now()); },
    async issueOwnerCapability({ expectedProjectHead }) {
      assert.equal(expectedProjectHead, 'head');
      calls.push(clock.now());
      if (calls.length === missedCheck || (again && calls.length === missedCheck + 1)) {
        await new Promise(resolve => clock.setTimeoutImpl(resolve, 2500));
        throw failure;
      }
      state.expires = clock.now() + 60000;
      state.grant = 'permission-' + calls.length;
      return state.grant;
    },
  };
  const { director, sessions, clock } = setup({ director: {
    fps: 2,
    visibility: { isHidden: () => state.hidden, subscribe: () => {} },
    ensurePermission: (host, options) => ensureLiveStreamPermission(host, {
      ...options, getCardLink: () => state.link, getAuthority: () => state.authority,
      readCardId: () => cardId, socketOpen: false, exactWritesRequired: true,
      reacquire: () => assert.fail('a renewal must not reopen a route'),
    }),
  } });
  director.setFrontScreen(screen);
  const target = { ...editorTarget, cardId, controllerGeneration: 3 };
  const start = () => claimOf(director, 'comp', '#111111', { ...editorClaim, ...target,
    getFrame: () => Array(screen === 'layout' ? 553 : 12).fill('#111111'), screen, source: 'By GPIO · Plasma',
    validate: () => state.allowed });
  const claim = start();
  await director.whenSettled();
  const ack = () => {
    const session = sessions.at(-1);
    if (!state.frames || session.state !== 'live') return;
    if (!state.authority.ownerCapability) {
      session.emit({ state: 'error', permissionRefused: true, error: new Error('owner-capability-required') });
    } else session.emit({ state: 'live', delivered: true, frameTag: session.tag });
  };
  ack();
  clock.setIntervalImpl(ack, 500);
  const proof = () => director.patternDelivery(target, screen);
  const first = proof().stream;
  await clock.advance(40000);
  assert.deepEqual(calls, [0, 40000]);
  return { state, link, claim, calls, clock, sessions, director, proof, first, start, ack };
}

for (const screen of ['layout', 'pattern']) test(screen + ' reuses a 28.89 s old grant without moving its renewal past expiry', async () => {
  const run = await runningCompRenewal({ screen, missedCheck: 0 });
  const { clock, director, calls, proof } = run;
  // The first preview opened 17.557 s after the edit in this example.
  // A short drawing pause ends at +86.447. The latest grant is from +57.557.
  await clock.advance(28_000);
  run.claim.release({ immediate: true });
  await director.whenSettled();
  await clock.advance(890);
  const next = run.start();
  await director.whenSettled();
  run.ack();
  const resumed = proof().stream;
  assert.notEqual(resumed, run.first);
  assert.deepEqual(calls, [0, 40_000], 'reuse the current permission without another request');
  await clock.advance(31_110);
  assert.equal(proof()?.stream, resumed, 'the same preview must still be live at +117.557 s');
  assert.deepEqual(calls, [0, 40_000, 80_000]);
  await clock.advance(20_000);
  assert.deepEqual(calls, [0, 40_000, 80_000, 120_000]);
  assert.equal(run.sessions.length, 2);
  next.release({ immediate: true });
  await director.whenSettled();
  await clock.advance(80_000);
  assert.equal(calls.length, 4, 'a stopped editor must not renew');
});

test('permission age includes the response time and a stopped preview leaves no early renewal', async () => {
  const calls = [];
  const { director, clock } = setup({ director: {
    ensurePermission: async () => {
      calls.push(clock.now());
      await new Promise(resolve => clock.setTimeoutImpl(resolve, 1500));
      return true;
    },
  } });
  const warming = director.prewarm({ host: 'card.local' });
  await clock.advance(0);
  await clock.advance(29_000);
  await warming;
  const claim = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.deepEqual(calls, [0]);
  await clock.advance(11_000);
  assert.deepEqual(calls, [0, 40_000], 'do not add the network wait to the grant lifetime');
  claim.release({ immediate: true });
  await director.whenSettled();
  await clock.advance(70_000);
  assert.deepEqual(calls, [0, 40_000]);
  claimOf(director, 'arrange', '#111111');
  await clock.advance(0);
  await clock.advance(1500);
  await director.whenSettled();
  assert.deepEqual(calls, [0, 40_000, 110_000]);
});

test('a false permission result cannot warm a new preview or extend the original grant', async () => {
  for (const skipped of [0, 40_000]) {
    const calls = [];
    const { director, clock } = setup({ director: {
      ensurePermission: async () => { calls.push(clock.now()); return clock.now() !== skipped; },
    } });
    if (skipped === 0) await director.prewarm({ host: 'card.local' });
    else {
      const old = claimOf(director, 'old', '#111111');
      await director.whenSettled();
      await clock.advance(skipped);
      old.release({ immediate: true });
      await director.whenSettled();
    }
    await clock.advance(1000);
    claimOf(director, 'new', '#222222');
    await director.whenSettled();
    assert.deepEqual(calls, skipped === 0 ? [0, 1000] : [0, 40_000, 41_000]);
  }
});

test('retiring a cached grant before its early renewal cannot reissue permission', async () => {
  let current = true, checks = 0;
  const { director, clock } = setup({ director: {
    permissionCurrent: () => current,
    ensurePermission: async () => { checks++; return true; },
  } });
  await director.prewarm({ host: 'card.local' });
  await clock.advance(28_890);
  const claim = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  current = false;
  await clock.advance(80_000);
  assert.equal(checks, 1, 'no catch-up requests from an invalid session');
  claim.release({ immediate: true });
});

test('missing transport at renewal cannot mark a different transport as fresh', async () => {
  let available = true;
  const calls = [];
  const { director, clock } = setup({ director: {
    permissionCurrent: () => available,
    ensurePermission: async () => { calls.push(clock.now()); return true; },
  } });
  const first = claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  available = undefined;
  await clock.advance(40_000);
  first.release({ immediate: true });
  await director.whenSettled();
  available = true;
  await clock.advance(1000);
  claimOf(director, 'arrange', '#222222');
  await director.whenSettled();
  assert.deepEqual(calls, [0, 41_000]);
});

test('one lost 40 s renewal on the same healthy comp keeps the original stream beyond 60 s', async () => {
  for (const failure of [new DOMException('late', 'TimeoutError'), new TypeError('Failed to fetch')]) {
    const run = await runningCompRenewal({ failure });
    await run.clock.advance(81000);
    assert.equal(run.sessions.length, 1, 'a permission lapse would retire the save deadline');
    assert.equal(run.proof().stream, run.first);
    assert.deepEqual(run.calls, [0, 40000, 42500, 80000, 120000]);
  }
});

test('a missed renewal at 80 s leaves the same verified Layout preview live at 120 s', async () => {
  const run = await runningCompRenewal({ screen: 'layout', missedCheck: 3 });
  await run.clock.advance(41_000);
  assert.deepEqual(run.calls, [0, 40_000, 80_000]);
  assert.equal(run.proof().stream, run.first);
  await run.clock.advance(40_000);
  assert.equal(run.sessions.length, 1, 'a lost renewal must not discard the quiet time at 100 s');
  assert.equal(run.proof().stream, run.first);
  assert.deepEqual(run.calls, [0, 40_000, 80_000, 82_500, 120_000]);
});

for (const screen of ['pattern', 'layout']) test(screen + ' missed renewal never retries across a handoff, lost proof, expiry or refusal', async () => {
  for (const interrupt of [
    ({ claim }) => claim.release({ immediate: true }),
    ({ director }) => director.suspend('save'),
    ({ claim }) => claim.setSource('By GPIO · Fire'),
    ({ director }) => director.setFrontScreen(screen === 'layout' ? 'pattern' : 'layout'),
    ({ state }) => { state.allowed = false; },
    ({ state }) => { state.hidden = true; },
    ({ state }) => { state.frames = false; },
    ({ state }) => { state.expires = 44000; },
    ({ state }) => { state.grant = 'newer'; },
    ({ state }) => { state.authority.revoked = true; },
    ({ state }) => { state.authority.readOnlyPermission = true; },
    ({ state }) => { state.authority.ownerCapabilityExpectedHead = 'earlier'; },
    ({ state }) => { state.authority = { ...state.authority }; },
    ...[{ host: 'other.local' }, { transport: 'bridge' }, { operationGeneration: 2 }, { disconnectGeneration: 1 },
      { expectedCard: { id: 'lw-001122334455', pickerSelectionId: 'two' } }].map(patch =>
      ({ state, link }) => { state.link = { ...link, ...patch }; }),
    ...[{ bootId: 'boot-2' }, { cardId: 'lw-other' }, { projectRevision: 1 }, { projectHead: 'new' }].map(patch =>
      ({ state, link }) => { state.link = { ...link, readiness: { ...link.readiness, ...patch } }; }),
  ]) {
    const run = await runningCompRenewal({ screen });
    await interrupt(run);
    const expires = run.state.expires;
    await run.clock.advance(3500); // before the short grant's ordinary expiry
    assert.deepEqual(run.calls, [0, 40000], String(interrupt));
    assert.equal(run.state.expires, expires);
  }
  for (const failure of [new DOMException('cancelled', 'AbortError'), new Error('unverified permission'),
    Object.assign(new TypeError('rejected'), { status: 403, reason: 'http' })]) {
    const run = await runningCompRenewal({ screen, failure });
    await run.clock.advance(6000);
    assert.deepEqual(run.calls, [0, 40000]);
    assert.equal(run.state.expires, 60000);
  }
});

for (const screen of ['pattern', 'layout']) test(screen + ' ends a second missed renewal at the original expiry and requires a new session', async () => {
  const run = await runningCompRenewal({ screen, again: true });
  await run.clock.advance(19999);
  assert.deepEqual(run.calls, [0, 40000, 42500]);
  assert.equal(run.state.expires, 60000);
  assert.equal(run.state.authority.ownerCapabilityRemainingMs, 1);
  const before = run.proof();
  const options = { scope: { screen }, who: screen === 'layout' ? 'arrange' : 'patterns', due: true, quietMs: 120_000 };
  const timer = nextKeepQuietTime(null, { ...options, now: run.clock.now(), state: 'follows', delivery: before });
  await run.clock.advance(1);
  assert.equal(run.director.getState().state, 'reconnecting');
  assert.equal(run.proof(), null);
  const stopped = nextKeepQuietTime(timer, { ...options, now: run.clock.now(), state: 'reconnecting', delivery: run.proof() });
  assert.equal(stopped, null);
  assert.equal(quietTimerReason(timer, stopped, 'reconnecting', true, null), 'preview-permission');
  await run.clock.advance(1001);
  assert.equal(run.sessions.length, 2);
  assert.notEqual(run.proof().stream, run.first);
  const restarted = nextKeepQuietTime(stopped, { ...options, now: run.clock.now(), state: 'follows', delivery: run.proof() });
  assert.equal(restarted.deadline, run.clock.now() + 120_000, 'a new session starts a full countdown');
});

test('a local HTTP page requests the exact owner permission before streaming to a paired card', async () => {
  const calls = [];
  const authority = { transport: 'direct-lna', readiness: { projectHead: 'head' }, issueOwnerCapability: async args => calls.push(args.expectedProjectHead) };
  const options = { socketOpen: true, getAuthority: () => authority };
  assert.equal(await ensureLiveStreamPermission('card.local', { ...options, exactWritesRequired: false }), false);
  assert.deepEqual(calls, []);
  assert.equal(await ensureLiveStreamPermission('card.local', { ...options, exactWritesRequired: true }), true);
  authority.exactWritesRequired = true;
  assert.equal(await ensureLiveStreamPermission('card.local', { ...options, exactWritesRequired: false }), true);
  assert.deepEqual(calls, ['head', 'head']);
});

test('a direct upgrade replaces a still-referenced legacy authority before asking the verified boot for owner permission', async () => {
  const current = { host: 'card.local', card: { id: 'lw-1' }, state: 'connected-direct', transport: 'direct',
    validatedBootId: 'new', operationGeneration: 4, readiness: { cardId: 'lw-1', bootId: 'new', projectHead: 'current',
      capabilities: { exactWrites: { version: 1 } } } };
  for (const late of [false, true]) {
    const calls = [];
    let link = current;
    let authority = { transport: 'direct-lna', cardId: 'lw-1', bootId: 'old', exactWritesRequired: false,
      issueOwnerCapability: async () => calls.push('old') };
    const result = await ensureLiveStreamPermission('card.local', {
      socketOpen: true, exactWritesRequired: true, readCardId: () => 'lw-1',
      getCardLink: () => link, getAuthority: () => authority,
      reacquire: async options => {
        calls.push([options.host, options.expectedCardId, options.acknowledge]);
        if (late) link = { ...current, operationGeneration: 5, validatedBootId: 'later' };
        authority = { connected: true, transport: 'direct-lna', cardId: 'lw-1', bootId: 'new',
          exactWritesRequired: true, operationGeneration: 4, readiness: current.readiness,
          issueOwnerCapability: async args => calls.push(['fresh', args.expectedProjectHead]) };
        return authority;
      },
    });
    assert.deepEqual(calls, [['card.local', 'lw-1', false], ...(late ? [] : [['fresh', 'current']])]);
    assert.equal(result, !late);
  }
});

test('a first install check can request frames only on its intended card and boot', async () => {
  let grants = 0;
  const authority = {
    transport: 'direct-lna', cardId: 'lw-1', bootId: 'boot-a',
    issueOwnerCapability: async ({ signal }) => { grants += 1; assert.ok(signal instanceof AbortSignal); },
  };
  const options = { socketOpen: false, getAuthority: () => authority, expectedCardId: 'lw-1', expectedBootId: 'boot-b' };
  assert.equal(await ensureLiveStreamPermission('card.local', options), false);
  authority.bootId = 'boot-b';
  authority.cardId = 'lw-2';
  assert.equal(await ensureLiveStreamPermission('card.local', options), false);
  assert.equal(grants, 0);
  authority.cardId = 'lw-1';
  assert.equal(await ensureLiveStreamPermission('card.local', options), true);
  assert.equal(grants, 1);
});

test('after a card restart the retired authority is replaced for the SAME card before the permission is asked', async () => {
  const calls = [];
  let current = null; // the old boot's authority is gone
  const fresh = { connected: true, transport: 'direct-lna', readiness: { projectHead: 'h1' }, issueOwnerCapability: async args => { calls.push(['issue', args.expectedProjectHead]); } };
  const result = await ensureLiveStreamPermission('card.local', {
    socketOpen: false,
    getAuthority: () => current,
    getCardLink: () => ({ card: { id: 'lw-1' }, host: 'card.local', transport: 'direct-lna' }),
    readCardId: () => '',
    reacquire: async options => { calls.push(['reacquire', options.host, options.expectedCardId, options.transport]); current = fresh; return fresh; },
  });
  assert.equal(result, true);
  assert.deepEqual(calls, [['reacquire', 'card.local', 'lw-1', 'direct-lna'], ['issue', 'h1']]);
});

test('with no known card id nothing is re-acquired, and a failed re-acquire asks for nothing', async () => {
  let reacquired = 0;
  const base = { socketOpen: false, getAuthority: () => null, getCardLink: () => ({}), reacquire: async () => { reacquired += 1; return { connected: false, reason: 'wrong-card' }; } };
  assert.equal(await ensureLiveStreamPermission('card.local', { ...base, readCardId: () => '' }), false);
  assert.equal(reacquired, 0, 'never adopts whatever answers');
  assert.equal(await ensureLiveStreamPermission('card.local', { ...base, readCardId: () => 'lw-1' }), false);
  assert.equal(reacquired, 1);
});

test('a session that ends because the permission was refused asks again at once, then backs off', async () => {
  const refusal = Object.assign(new Error('refused'), { reason: 'http-frame-failed', status: 403 });
  const { director, clock, sessions, log } = setup({ undelivered: true });
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 1);
  sessions[0].emit({ state: 'error', error: refusal, permissionRefused: true });
  await clock.advance(0);
  assert.equal(director.getState().state, 'reconnecting');
  await clock.advance(50);
  assert.equal(sessions.length, 2, 'first refusal: a new session and permission after 50 ms, not 1 s');
  assert.equal(log.filter(entry => entry === 'permission:card.local').length, 2);
  sessions[1].emit({ state: 'error', error: refusal, permissionRefused: true });
  await clock.advance(1999);
  assert.equal(sessions.length, 2, 'second refusal backs off (2 s)');
  await clock.advance(1);
  assert.equal(sessions.length, 3);
  // never more than a few requests a second while nothing is delivered
  sessions[2].emit({ state: 'error', error: refusal, permissionRefused: true });
  await clock.advance(3999);
  assert.equal(sessions.length, 3);
});

test('a window that was superseded stays stood down even if a refusal follows', async () => {
  const { director, clock, sessions } = setup();
  claimOf(director, 'arrange', '#111111');
  await director.whenSettled();
  sessions[0].emit({ state: 'superseded', otherWindow: true });
  await clock.advance(10_000);
  assert.equal(director.getState().state, 'stood-down');
  assert.equal(sessions.length, 1);
});

test('a claim whose validate says false is dropped on the next pump tick with preview-context-changed and sends no more frames', async () => {
  const { director, clock, sessions } = setup();
  let valid = true;
  claimOf(director, 'cal', '#aa0000', { validate: () => valid });
  await director.whenSettled();
  await clock.advance(200);
  const sent = sessions[0].pushed.length;
  assert.ok(sent > 0);
  valid = false;
  await clock.advance(200);
  const status = director.statusFor('cal');
  assert.equal(status.state, 'error');
  assert.equal(status.error.message, 'preview-context-changed');
  assert.equal(status.error.reason, 'preview-context-changed');
  // A new press waits for its own grant. The previous release must not
  // turn the switch off while that permission is being checked.
  assert.equal(director.statusFor('cal', { awaitingTest: true }), null);
  assert.equal(director.statusFor('cal'), status);
  assert.equal(director.getState().driver, null);
  const after = sessions[0].pushed.length;
  await clock.advance(100);
  assert.ok(sessions[0].pushed.slice(after - 1).every(frame => frame[0] !== '#aa0000') || sessions[0].pushed.length === after);
  assert.equal(sessions[0].pushed.length, after);
  // A new claim with the same id starts clean.
  claimOf(director, 'cal', '#aa0000');
  assert.notEqual(director.statusFor('cal').state, 'error');
});

test('a failed stop on the retired boot stays visible but cannot turn off a new press awaiting its own grant', async () => {
  const error = new Error('HTTP frame authority was revoked. Reconnect before streaming again.');
  const { director, sessions, clock } = setup({ failStop: error });
  const previous = claimOf(director, 'wiring', '#111111', { level: 'test', bootId: 'old' });
  await director.whenSettled();
  previous.release({ immediate: true });
  await director.whenSettled();
  const ending = director.statusFor('wiring');
  assert.equal(ending.released, true);
  assert.equal(ending.error, error);
  assert.equal(director.statusFor('wiring', { awaitingTest: true }), null);
  assert.equal(director.statusFor('wiring'), ending);
  await clock.advance(1000);
  assert.equal(sessions.length, 1, 'no restart on its own');
  claimOf(director, 'wiring', '#222222', { level: 'test', bootId: 'new' });
  await director.whenSettled();
  assert.equal(sessions.length, 2);
  assert.equal(director.statusFor('wiring').state, 'live');
});

test('a dropped claim hands the lights back to the claim under it', async () => {
  const { director, clock, sessions } = setup();
  let valid = true;
  claimOf(director, 'screen', '#111111');
  claimOf(director, 'test', '#222222', { level: 'test', validate: () => valid });
  await director.whenSettled();
  valid = false;
  await clock.advance(100);
  assert.equal(director.getState().driver, 'screen');
  assert.deepEqual(sessions[0].pushed.at(-1), ['#111111']);
  assert.equal(director.statusFor('cal'), null);
});

test('statusFor reports delivered and deliveredAt per claim, and only for the driver', async () => {
  const { director, clock, sessions } = setup();
  await clock.advance(1000);
  claimOf(director, 'a', '#111111');
  await director.whenSettled();
  const a = director.statusFor('a');
  assert.equal(a.delivered, true);
  assert.equal(a.deliveredAt, 1000);
  await clock.advance(500);
  claimOf(director, 'b', '#222222', { level: 'test' });
  await director.whenSettled();
  assert.equal(director.statusFor('a').delivered ?? false, false);
  assert.equal(director.statusFor('a').deliveredAt ?? null, null);
  assert.equal(director.statusFor('b').delivered, false, 'the old driver never verifies the new one');
  sessions[0].emit({ state: 'live', delivered: true, frameTag: sessions[0].tag });
  assert.equal(director.statusFor('b').delivered, true);
  assert.equal(director.statusFor('b').deliveredAt, 1500);
});

test('the card tab follows only the current preview after delivery, through stalls and a change of target', async () => {
  const { director, sessions } = setup({ undelivered: true });
  const preview = (id, options = {}) => claimOf(director, id, '#123456', { livePreview: true, ...options });
  const arrange = preview('arrange');
  assert.equal(director.isFollowing('c1'), false);
  await director.whenSettled();
  assert.equal(director.isFollowing('c1'), false);
  sessions[0].emit({ state: 'live', delivered: true });
  assert.equal(director.isFollowing('c1'), true);
  assert.equal(director.isFollowing('c2'), false);
  assert.equal(director.isFollowing(''), false);
  sessions[0].emit({ state: 'live', delivered: false, stalledMs: 1600 });
  assert.equal(director.isFollowing('c1'), false);
  sessions[0].emit({ state: 'live', delivered: true });
  assert.equal(director.isFollowing('c1'), true);

  const unrelated = claimOf(director, 'calibration', '#ffffff', { level: 'test' });
  assert.equal(director.isFollowing('c1'), false);
  unrelated.release();
  const wiring = preview('wiring', { level: 'test', cardId: 'c2' });
  assert.equal(director.isFollowing('c1'), false);
  assert.equal(director.isFollowing('c2'), false, 'the previous session was for c1');
  await director.whenSettled();
  sessions[0].emit({ state: 'live', delivered: true });
  assert.equal(director.isFollowing('c2'), false);
  sessions[1].emit({ state: 'live', delivered: true });
  assert.equal(director.isFollowing('c2'), true);
  arrange.release();
  wiring.release();
  assert.equal(director.isFollowing('c2'), false);
});

test('deliveredAt is empty while the card is not taking frames', async () => {
  const { director } = setup({ undelivered: true });
  claimOf(director, 'a', '#111111');
  await director.whenSettled();
  const status = director.statusFor('a');
  assert.equal(status.delivered, false);
  assert.equal(status.deliveredAt ?? null, null);
});
