// The card handles one HTTP client at a time. Observe the overlap, never
// delay a request or infer that another request caused the timeout.
const pending = new Set();
const timeouts = new WeakMap();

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
        withStatus: !!current.withStatus, withPermission: !!current.withPermission });
    }
  };
}

export const frameTimeoutDetails = error => timeouts.get(error);
