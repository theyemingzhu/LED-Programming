import assert from 'node:assert/strict';
import test from 'node:test';
import { KEEP_QUIET_MS, keepIsDue } from './keepOnPiece.js';
import { keepQuietTarget, nextKeepQuietTime, quietDeliveryCurrent, quietTimerReason } from './keepQuietTime.js';

const cardId = 'lw-001122334455';
const projectId = 'mandala';
const link = {
  card: { id: cardId }, state: 'connected-direct', host: 'lightweaver.local', transport: 'direct',
  operationGeneration: 2, disconnectGeneration: 0, validatedBootId: 'boot1',
  expectedCard: { id: cardId, pickerSelectionId: 'pick1' },
  readiness: { cardId, bootId: 'boot1', projectId, projectRevision: 1, projectFingerprint: 'a'.repeat(16), projectHead: 'head1' },
};
const scope = { screen: 'pattern' };
const sendable = { pending: true, owed: [projectId], projectId, tries: 0, generation: 4, editGeneration: 4 };
function clock() {
  let previous;
  return (second, state = 'follows', { owner = scope, who = 'patterns', waiting = false, ...props } = {}) => {
    const mayKeep = keepIsDue({ ...sendable, ...props });
    previous = nextKeepQuietTime(previous, {
      scope: mayKeep ? owner : null, who, state, waiting,
      delivery: props.delivery,
      due: !waiting && keepIsDue({ ...sendable, ...props, follow: state }),
      now: second * 1000, quietMs: KEEP_QUIET_MS,
    });
    return previous?.deadline == null ? null : previous.deadline / 1000;
  };
}

const receipt = (stream, ackAt, ageMs = 0) => ({ stream, ackAt, ageMs, delivered: ageMs === 0 });
test('Recent check distinguishes a frame delay, a new stream, a renderer wait and no deadline', () => {
  const stream = {};
  let clock;
  function step(now, state, delivery, due = true) {
    const before = clock;
    clock = nextKeepQuietTime(clock, { scope, who: 'patterns', now, state, delivery, due, quietMs: KEEP_QUIET_MS });
    return quietTimerReason(before, clock, state, due, delivery);
  }
  assert.equal(step(0, 'follows', receipt(stream, 0)), 'timer-set');
  assert.equal(step(100, 'follows', receipt(stream, 100)), '');
  assert.equal(step(2100, 'reconnecting', receipt(stream, 100, 2000)), 'frame-wait');
  assert.equal(step(3100, 'follows', receipt(stream, 3100)), 'frame-resume');
  assert.equal(step(5200, 'reconnecting', receipt(stream, 3100, 2100)), 'frame-wait');
  assert.equal(step(6200, 'follows', receipt({}, 6200)), 'new-stream');
  assert.equal(step(7100, 'preview-waiting', null, false), 'renderer-wait');
  assert.equal(step(7900, 'starting', null), '');
  assert.equal(step(8000, 'follows', receipt({}, 8000)), 'renderer-resume');
  assert.equal(step(8800, 'reconnecting', null), 'stream-reset');
  assert.equal(step(9100, 'reconnecting', null), 'no-deadline');
  assert.equal(step(10300, 'follows', receipt(stream, 10300)), 'timer-set');
  assert.equal(step(12300, 'reconnecting', receipt(stream, 10300, 2000)), 'frame-wait');
  assert.equal(step(16800, 'follows', receipt(stream, 16800)), 'frame-limit');
  assert.equal(step(23000, 'reconnecting', receipt(stream, 16800, 6200)), 'frame-limit');
  assert.equal(step(24000, 'starting', null), 'timer-set');
  assert.equal(step(24500, 'follows', receipt(stream, 24500)), 'preview-ready');
  assert.equal(step(25500, 'preview-waiting', null, false), 'renderer-wait');
  assert.equal(step(35501, 'follows', receipt(stream, 35501)), 'renderer-limit');
  for (let i = 0; i <= 6; i++) {
    const now = 37000 + 6000 * i;
    assert.equal(step(now + 2000, 'reconnecting', receipt(stream, now, 2000)), 'frame-wait');
    assert.equal(step(now + 5000, 'follows', receipt(stream, now + 5000)), i < 6 ? 'frame-resume' : 'pause-limit');
  }
});
test('a brief gap in the same accepted Patterns stream pauses the quiet save from the last frame', () => {
  const check = clock(), stream = {};
  assert.equal(check(3, 'follows', { delivery: receipt(stream, 3000) }), 123);
  assert.equal(check(113, 'reconnecting', { delivery: receipt(stream, 111400, 1600) }), null);
  assert.equal(check(115, 'follows', { delivery: receipt(stream, 115000) }), 126.6);
  assert.equal(check(125, 'reconnecting', { delivery: receipt(stream, 123000, 2000) }), null);
  assert.equal(check(127, 'follows', { delivery: receipt(stream, 127000) }), 130.6);
  assert.equal(check(130, 'reconnecting', { delivery: receipt(stream, 128400, 1600) }), null);
  assert.equal(check(131, 'follows', { delivery: receipt(stream, 131000) }), 134, 'three fresh seconds');
});

test('a stalled stream cannot lend time across a restart, new source, stale reply, lost control or renderer wait', () => {
  const stream = {};
  for (const change of [
    [113, 'reconnecting', {}], // identical words, but the session ended
    [113, 'preview-waiting', { waiting: true }],
    [113, 'starting', {}], [113, 'window', {}],
    [113, 'follows', { delivery: receipt({}, 113000) }],
    [113, 'follows', { delivery: receipt(stream, 110000) }],
    [113, 'follows', { delivery: receipt(stream, 113000), owner: { ...scope } }],
    ...[{ pending: false }, { generation: 6 }, { owner: null }, { saving: true }, { held: true }, { who: 'arrange' }]
      .map(props => [113, 'reconnecting', { delivery: receipt(stream, 110000, 3000), ...props }]),
  ]) {
    const check = clock();
    check(0, 'follows', { delivery: receipt(stream, 0) });
    check(112, 'reconnecting', { delivery: receipt(stream, 110000, 2000) });
    check(...change);
    assert.ok(check(114, 'follows', { delivery: receipt(stream, 114000) }) >= 233, JSON.stringify(change));
  }
});

test('a session has five seconds per delivery gap and thirty paused seconds in total', () => {
  const stream = {}, check = clock();
  const follow = second => check(second, 'follows', { delivery: receipt(stream, 1000 * second) });
  const stall = second => check(second + 2, 'reconnecting', { delivery: receipt(stream, 1000 * second, 2000) });
  follow(0);
  stall(10);
  assert.equal(follow(15.1), 135.1);
  for (let i = 0; i < 6; i++) {
    stall(25 + i * 10);
    assert.equal(follow(30 + i * 10), 140.1 + i * 5);
  }
  stall(85);
  assert.equal(follow(88), 208);
});

test('a quiet deadline without a prior stall still belongs to its original editor stream', () => {
  const stream = {};
  const due = { stream, resumedAt: null };
  assert.equal(quietDeliveryCurrent(due, receipt(stream, 120045)), true);
  for (const stale of [null, receipt({}, 120045), receipt(stream, 119000, 2000)]) {
    assert.equal(quietDeliveryCurrent(due, stale), false);
  }
  // The edit can render before the first receipt from its new source.
  const opening = nextKeepQuietTime(null, { scope, who: 'patterns', state: 'follows',
    due: true, now: 0, quietMs: KEEP_QUIET_MS, delivery: null });
  assert.equal(quietDeliveryCurrent(opening, null), false);
  assert.equal(quietDeliveryCurrent(opening, receipt(stream, 120045)), true);
  assert.equal(quietDeliveryCurrent({ stream: null }, null), true, 'ordinary saves without a live stream');
});

test('a resumed deadline needs another fresh acceptance from the same stream', () => {
  const stream = {};
  const next = (prev, now, delivery) => nextKeepQuietTime(prev, {
    scope, who: 'patterns', state: delivery.delivered ? 'follows' : 'reconnecting',
    now, delivery, quietMs: KEEP_QUIET_MS, due: true,
  });
  const first = next(null, 0, receipt(stream, 0));
  const gap = next(first, 121000, receipt(stream, 119000, 2000));
  const resumed = next(gap, 122000, receipt(stream, 122000));
  assert.equal(resumed.deadline, 125000);
  assert.equal(quietDeliveryCurrent(resumed, receipt(stream, 124900)), true);
  for (const stale of [null, receipt(stream, 122000), receipt({}, 124900), receipt(stream, 122500, 2500)]) {
    assert.equal(quietDeliveryCurrent(resumed, stale), false);
  }
  assert.equal(next(gap, 122000, receipt(stream, 125000)).deadline, 242000,
    'wall time can advance while the monotonic clock is paused');
});

test('the same Ripple edit still stores after 120 quiet seconds with two short renderer waits', () => {
  const check = clock();
  assert.equal(check(4), 124);
  assert.equal(check(114, 'follows', { waiting: true }), null, 'renderer is ahead of its follow message');
  assert.equal(check(114, 'preview-waiting'), null);
  assert.equal(check(116, ''), null, 'stream standing up');
  assert.equal(check(117, 'starting'), null);
  assert.equal(check(118), 128);
  assert.equal(check(123, 'preview-waiting'), null);
  assert.equal(check(128, 'starting'), null, 'past the old deadline');
  assert.equal(check(129), 134);
  assert.equal(check(132), 134, 'ordinary re-render');
});

test('a resume needs three fresh seconds even if the old deadline was almost reached', () => {
  const check = clock();
  check(0);
  assert.equal(check(119.9, 'preview-waiting'), null);
  assert.equal(check(125), 128);
  assert.equal(check(126, 'preview-waiting'), null);
  assert.equal(check(129), 132);
});

test('a long wait or a series of short waits cannot bank a stale deadline', () => {
  const check = clock();
  check(0);
  check(90, 'preview-waiting');
  assert.equal(check(100.1), 220.1);
  for (const start of [110, 130, 150]) {
    assert.equal(check(start, 'preview-waiting'), null);
    check(start + 9);
  }
  check(170, 'preview-waiting');
  assert.equal(check(174), 294);
});

test('ordinary holds, a failed preview, a switch, a test or loss of control retire paused time', () => {
  for (const state of ['preview-stopped', 'reconnecting', 'window', 'paused', 'light-test', 'viewing']) {
    const check = clock();
    check(0);
    check(111, 'preview-waiting');
    assert.equal(check(112, state), null, state);
    assert.equal(check(113), 233, state);
  }
  for (const hold of [{ held: true }, { pending: false }, { saving: true }, { generation: 5 },
    { owner: null }, { who: 'arrange' }, { who: '' }, { owed: [] }]) {
    const check = clock();
    check(0);
    check(111, 'preview-waiting');
    assert.equal(check(112, 'preview-waiting', hold), null);
    assert.equal(check(113), 233, JSON.stringify(hold));
  }
});

test('a new attempt or editor scope starts fresh and ordinary non-stream edits get the original interval', () => {
  const check = clock();
  check(0);
  check(111, 'preview-waiting');
  assert.equal(check(112, 'follows', { owner: { ...scope }, tries: 1 }), 232);
  assert.equal(check(113, '', { who: '' }), 233);
  assert.equal(check(220, 'preview-waiting'), null);
  assert.equal(check(222), 342, 'no prior confirmed stream');
});

test('a brief missed Layout picture pauses the same Undo save, without losing two minutes', () => {
  const owner = { screen: 'layout' }, stream = {};
  const arrange = { owner, who: 'arrange' };
  for (const changed of [null, { who: 'wiring' }, { owner: { ...owner } }, { delivery: receipt({}, 121000) }]) {
    const check = clock();
    assert.equal(check(0, 'follows', { ...arrange, delivery: receipt(stream, 0) }), 120);
    assert.equal(check(120, 'reconnecting', { ...arrange, delivery: receipt(stream, 118300, 1700) }), null);
    assert.equal(check(121, 'follows', { ...arrange, delivery: receipt(stream, 121000), ...changed }),
      changed ? 241 : 124, 'only the same editor, stream and edit retain time, with three fresh seconds');
  }
});

test('ordinary Layout wiring edits retain their own save, never time from an artwork pause', () => {
  const check = clock();
  const owner = { screen: 'layout' };
  assert.equal(check(0, 'follows', { owner, who: 'arrange' }), 120);
  assert.equal(check(105, 'preview-waiting', { owner, who: 'arrange' }), null);
  assert.equal(check(106, 'follows', { owner, who: 'wiring' }), 226);
  assert.equal(check(107, 'light-test', { owner, who: 'wiring' }), null);
  assert.equal(check(108, 'follows', { owner, who: 'wiring' }), 228);
});

test('only the identical verified target retains progress', () => {
  const key = next => keepQuietTarget(next, cardId, projectId);
  const original = key(link);
  assert.ok(original);
  for (const patch of [
    { cardId: 'lw-123456789abc' }, { bootId: 'boot2' }, { projectId: 'tree' },
    { projectRevision: 2 }, { projectFingerprint: 'b'.repeat(16) }, { projectHead: 'head2' },
    { wifi: { transitionPending: true } },
  ]) assert.notEqual(key({ ...link, readiness: { ...link.readiness, ...patch } }), original);
  for (const patch of [
    { host: 'another.local' }, { transport: 'bridge' }, { operationGeneration: 3 }, { disconnectGeneration: 1 },
    { expectedCard: { id: cardId, pickerSelectionId: 'pick2' } }, { state: 'disconnected' },
  ]) assert.notEqual(key({ ...link, ...patch }), original);
  assert.equal(key({ ...link, validatedBootId: '' }), '');
  assert.equal(keepQuietTarget(link, cardId, 'tree'), '');
  assert.equal(keepQuietTarget(link, 'lw-123456789abc', projectId), '');
});
