import { cardControlBinding } from './cardController.js';

// The controller binding includes the boot, installed revision, fingerprint
// and layout backup. Two visits to the same card are still different routes.
export function keepQuietTarget(link, cardId, projectId) {
  const binding = cardControlBinding(link);
  if (!binding || !link.validatedBootId || link.card?.id !== cardId || link.readiness.projectId !== projectId) return '';
  return JSON.stringify([binding, link.host, link.transport, link.operationGeneration,
    link.disconnectGeneration, link.expectedCard?.pickerSelectionId]);
}

const MAX_WAIT_MS = 10_000;
const MAX_FRAME_GAP_MS = 5_000;
const MAX_PAUSED_MS = 30_000;
const FRESH_MS = 3_000;

// A live clock always belongs to one stream. An ordinary save (e.g.
// wiring) has no such receipt. A resumed clock also needs an acceptance
// later than the one that ended its gap.
export function quietDeliveryCurrent(clock, delivery) {
  if (!clock.stream && !clock.following) return clock.resumedAt == null;
  return Boolean(delivery?.delivered && delivery.stream && (!clock.stream || delivery.stream === clock.stream)
    && (clock.resumedAt == null || delivery.ackAt > clock.resumedAt));
}

// Describe the clock's actual transition, separate from eligibility or the
// visible follow label. Unchanged publications produce no log traffic.
export function quietTimerReason(previous, next, state, due, delivery) {
  if (!next) {
    if (state === 'reconnecting' && previous?.stream && previous.stream === delivery?.stream
      && delivery.delivered === false && delivery.ageMs > MAX_FRAME_GAP_MS) return 'frame-limit';
    if (previous && state === 'reconnecting') return previous.stream?.permissionLost ? 'preview-permission' : 'stream-reset';
    return due ? 'no-deadline' : previous ? 'timer-ended' : '';
  }
  if (previous === next) return '';
  if (next.pausedAt != null) return next.lastFrameAt != null ? 'frame-wait' : 'renderer-wait';
  if (!previous) return 'timer-set';
  if (next.restartReason) return next.restartReason;
  if (next.scope === previous.scope && !previous.following && previous.pausedAt == null && next.following) return 'preview-ready';
  if (previous.scope === next.scope && previous.pausedAt != null && next.spent > 0) {
    return previous.lastFrameAt != null ? 'frame-resume' : 'renderer-resume';
  }
  return previous.stream && next.stream && previous.stream !== next.stream ? 'new-stream' : 'timer-restart';
}

// One clock per mounted editor. A scope belongs to a single authorized
// edit and attempt. A paused clock has no deadline and cannot write.
export function nextKeepQuietTime(previous, { scope, who, state, waiting, due, now, quietMs, delivery }) {
  if (!scope) return null;
  const source = scope.screen === 'pattern' ? 'patterns' : 'arrange';
  const same = previous?.scope === scope ? previous : null;
  const following = who === source && state === 'follows';
  const warming = who === source && (state === '' || state === 'starting');
  const stalled = who === source && (state === 'preview-waiting' || (waiting && (following || warming)));
  const stream = following && delivery?.delivered ? delivery.stream : null;
  const paused = same?.pausedAt != null;
  const gap = same?.lastFrameAt != null;

  // 'Reconnecting' also describes a closed connection. Only an exact
  // live session can prove this is a short delay after a confirmed frame.
  // Exclude the entire gap, including time before the warning appeared.
  if (state === 'reconnecting') {
    if (!due || waiting || (scope.screen !== 'pattern' && scope.screen !== 'layout') || who !== source || !same?.stream
      || delivery?.stream !== same.stream || delivery.delivered !== false
      || !(delivery.ageMs > 0 && delivery.ageMs <= MAX_FRAME_GAP_MS)) return null;
    if (paused) return gap && same.lastFrameAt === delivery.ackAt ? same : null;
    const pausedAt = now - delivery.ageMs;
    return { scope, following, stream: same.stream, lastFrameAt: delivery.ackAt, pausedAt,
      spent: same.spent, remaining: Math.min(quietMs, same.deadline - pausedAt) };
  }

  // The renderer releases its stream, then starts a new one. Count neither
  // the interruption nor its warmup as quiet time.
  if (stalled || (paused && warming)) {
    if (gap || !same?.following) return null;
    return paused ? same : { scope, following: true, pausedAt: now, spent: same.spent, remaining: same.deadline - now };
  }
  // Wiring edits can already save through Layout. They have their own
  // ordinary clock and never inherit a paused artwork preview.
  const ordinary = (!who && !state) || (scope.screen === 'layout' && who === 'wiring'
    && (state === '' || state === 'starting' || state === 'follows'));
  if (!due || waiting || (!following && !warming && !ordinary)) return null;
  let restartReason;
  if (paused && following) {
    // A sleeping computer may suspend the timer clock. Check the actual
    // acknowledgement timestamps as well before inheriting a deadline.
    const frameGap = gap ? delivery?.ackAt - same.lastFrameAt : 0;
    const elapsed = Math.max(now - same.pausedAt, frameGap);
    const spent = same.spent + elapsed;
    const resumed = !gap || (stream === same.stream && frameGap > 0);
    if (resumed && now >= same.pausedAt && elapsed <= (gap ? MAX_FRAME_GAP_MS : MAX_WAIT_MS) && spent <= MAX_PAUSED_MS) {
      const remaining = Math.max(same.remaining, gap ? FRESH_MS : Math.min(quietMs, FRESH_MS));
      return { scope, following, spent, stream, resumedAt: gap ? delivery.ackAt : null, deadline: now + remaining };
    }
    // Explain a real reset, never infer a timeout across two sessions.
    if (resumed && now >= same.pausedAt) {
      if (elapsed > (gap ? MAX_FRAME_GAP_MS : MAX_WAIT_MS)) restartReason = gap ? 'frame-limit' : 'renderer-limit';
      else if (spent > MAX_PAUSED_MS) restartReason = 'pause-limit';
    }
  }
  if (!paused && same?.following === following && same.stream === stream) return same;
  return { scope, following, stream, spent: 0, deadline: now + quietMs, ...(restartReason && { restartReason }) };
}
