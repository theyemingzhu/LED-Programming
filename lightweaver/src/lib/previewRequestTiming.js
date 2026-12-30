// The card handles one HTTP client at a time. Observe the overlap, never
// delay a request or infer that another request caused the timeout.
const pending = new Set();
const timeouts = new WeakMap();
const advanced = new WeakSet();
const interrupted = new WeakSet();

// A connection can break after HTTP 200 while Chromium is still reading
// the JSON. Keep that exact error distinct from a timeout, cancellation,
// malformed JSON, or a failure before any reply. Only the card can later
// confirm whether this picture advanced its sequence.
export async function readFrameReply(response, signal) {
  const fresh = response.status === 200 && response.redirected === false
    && response.bodyUsed === false && response.body?.locked === false;
  try {
    return await response.json();
  } catch (error) {
    if (fresh && response.bodyUsed && signal?.aborted === false && error instanceof TypeError) interrupted.add(error);
    throw error;
  }
}

export const interruptedFrameReply = error => interrupted.has(error);

// An unanswered request normally owns the single send slot for 2.2s.
// Give a newer live picture room to arrive before the 1.5s stall warning.
// This timer covers only the wait for headers. Once they arrive, allow
// the original deadline for reading the complete acceptance or refusal.
export function waitForFrameHeaders(init, newerFrame) {
  const deadline = new AbortController();
  init.signal = AbortSignal.any([init.signal, deadline.signal]);
  const timer = setTimeout(() => {
    if (init.signal.aborted || !newerFrame()) return;
    advanced.add(init.signal);
    deadline.abort(new DOMException('No reply to the previous preview frame.', 'TimeoutError'));
  }, 1000);
  return () => clearTimeout(timer);
}

export function observePreviewRequest(kind, { host, cardId, bootId, operationGeneration }) {
  if (!host || !cardId || !bootId || !Number.isSafeInteger(operationGeneration)) return;
  const current = { kind, host, cardId, bootId, operationGeneration };
  for (const other of pending) {
    if (other.host !== host || other.cardId !== cardId || other.bootId !== bootId
      || other.operationGeneration !== operationGeneration) continue;
    // Either request can start first, and a check can finish before the
    // frame times out. Keep only the two flags on the in-flight frame.
    const [frame, check] = kind === 'frame' ? [current, other] : [other, current];
    if (frame.kind !== 'frame') continue;
    if (check.kind === 'status') frame.withStatus = true;
    if (check.kind === 'permission') frame.withPermission = true;
  }
  pending.add(current);
  return (error, afterHeaders, signal) => {
    pending.delete(current);
    // A deadline while reading the JSON body can surface as AbortError
    // in Chromium. Consult only the exact request, without changing its
    // rejection or treating a cancellation as a missed deadline.
    const expired = error?.name === 'TimeoutError' || (error?.name === 'AbortError'
      && signal?.aborted && signal.reason?.name === 'TimeoutError');
    if (kind === 'frame' && expired) {
      timeouts.set(error, { afterHeaders: !!afterHeaders,
        ...(advanced.has(signal) ? { newerFrame: true } : {}),
        withStatus: !!current.withStatus, withPermission: !!current.withPermission });
    }
  };
}

export const frameTimeoutDetails = error => timeouts.get(error);
