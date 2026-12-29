import assert from 'node:assert/strict';
import test from 'node:test';
import { KEEP_QUIET_MS, keepIsDue } from './keepOnPiece.js';
import { keepQuietTarget, nextKeepQuietTime } from './keepQuietTime.js';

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
      due: !waiting && keepIsDue({ ...sendable, ...props, follow: state }),
      now: second * 1000, quietMs: KEEP_QUIET_MS,
    });
    return previous?.deadline == null ? null : previous.deadline / 1000;
  };
}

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
