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
const MAX_PAUSED_MS = 30_000;
const FRESH_MS = 3_000;

// One clock per mounted editor. A scope belongs to a single authorized
// edit and attempt. Only a renderer waiting for the next picture can pause
// it. A paused clock has no deadline and must never schedule a write.
export function nextKeepQuietTime(previous, { scope, who, state, waiting, due, now, quietMs }) {
  if (!scope) return null;
  const source = scope.screen === 'pattern' ? 'patterns' : 'arrange';
  const same = previous?.scope === scope ? previous : null;
  const following = who === source && state === 'follows';
  const warming = who === source && (state === '' || state === 'starting');
  const stalled = who === source && (state === 'preview-waiting' || (waiting && (following || warming)));

  // The renderer releases its stream, then starts a new one. Count neither
  // the interruption nor its warmup as quiet time.
  const paused = same?.pausedAt != null;
  if (stalled || (paused && warming)) {
    if (!same?.following) return null;
    return paused ? same : { scope, following: true, pausedAt: now, spent: same.spent, remaining: same.deadline - now };
  }
  // Wiring edits can already save through Layout. They have their own
  // ordinary clock and never inherit a paused artwork preview.
  const ordinary = (!who && !state) || (scope.screen === 'layout' && who === 'wiring'
    && (state === '' || state === 'starting' || state === 'follows'));
  if (!due || waiting || (!following && !warming && !ordinary)) return null;
  if (paused && following) {
    const elapsed = now - same.pausedAt;
    const spent = same.spent + elapsed;
    if (elapsed >= 0 && elapsed <= MAX_WAIT_MS && spent <= MAX_PAUSED_MS) {
      const remaining = Math.max(same.remaining, Math.min(quietMs, FRESH_MS));
      return { scope, following, spent, deadline: now + remaining };
    }
  }
  if (!paused && same?.following === following) return same;
  return { scope, following, spent: 0, deadline: now + quietMs };
}
