import { createPreviewRecovery } from '../../../lib/previewRecovery.js';

// A worker can return arbitrary text. Display only known local failure
// categories, also on devices where the title is never shown.
export function layoutPreviewNotice(error) {
  if (error?.message === 'Pattern execution deadline exceeded.') {
    return { title: 'Pattern execution deadline exceeded.', detail: 'The picture took too long.' };
  }
  if (error?.message === 'Pattern isolation startup deadline.') {
    return { title: 'Pattern isolation startup deadline.', detail: 'The preview did not start in time.' };
  }
  if (error?.name === 'DataCloneError') return { detail: 'Studio could not prepare this layout.' };
  return { detail: 'Studio could not draw this pattern.' };
}

/** One running frame and one replaceable animation request. A changed input
 * identity owns a fresh isolated service; late promises can never publish.
 * Failures leave the consumer's last valid frame intact until retry/change.
 */
export function createLayoutFrameOwner({ createService, renderFrame, onFrame, onError, onWaiting }) {
  const recovery = createPreviewRecovery();
  let disposed = false, generation = 0, identity, service = null;
  let running = false, stopped = false, latest = null, queued = false;
  let waiting = false;
  function ready() {
    if (waiting) { waiting = false; onWaiting?.(false); }
  }
  function reset() {
    generation += 1;
    service?.dispose(); service = null;
    running = false; stopped = false; queued = false;
    ready();
    onError(null);
  }
  function drain() {
    if (disposed || running || stopped || !queued) return;
    queued = false; running = true;
    const currentGeneration = generation, input = latest;
    // Include preparation failures in the same fail-closed path as worker errors.
    let result;
    try {
      service ||= createService({ layoutPreview: true, onWaiting: () => {
        if (disposed || currentGeneration !== generation) return;
        waiting = true;
        onWaiting?.(true);
      } });
      result = renderFrame(input, service);
    }
    catch (error) { result = Promise.reject(error); }
    Promise.resolve(result).then(frame => {
      if (disposed || currentGeneration !== generation) return;
      recovery.painted(currentGeneration);
      running = false; onFrame(frame); ready(); drain();
    }, error => {
      if (disposed || currentGeneration !== generation) return;
      running = false;
      service?.dispose(); service = null;
      if (recovery.takeRetry(currentGeneration, error, input?.inputs?.options)) {
        // Only the newest picture matters after a stall. Start it in a new
        // sandbox, without changing generation or resetting the retry budget.
        queued = true; drain(); return;
      }
      stopped = true; queued = false;
      onError(error instanceof Error ? error : new Error('Light preview unavailable.'));
    });
  }
  return {
    request(input, nextIdentity) {
      if (disposed) return;
      latest = input;
      if (identity !== nextIdentity) { identity = nextIdentity; reset(); }
      queued = true; drain();
    },
    retry() { if (!disposed && latest) { reset(); queued = true; drain(); } },
    dispose() { disposed = true; generation += 1; service?.dispose(); service = null; latest = null; queued = false; },
  };
}
