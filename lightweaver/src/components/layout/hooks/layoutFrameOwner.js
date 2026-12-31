import { createPreviewRecovery } from '../../../lib/previewRecovery.js';

const interruptedOpening = new Error('The preview was interrupted.');

// Project restoration can rebuild the unlit canvas's immutable input objects
// after its first picture. Compare only that still, never animation ticks.
// JSON alone would lose per-strip palettes, typed gamma values and undefined.
function sameStillData(a, b, depth = 0) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth > 32
    || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [key, value] of a) {
      if (!b.has(key) || !sameStillData(value, b.get(key), depth + 1)) return false;
    }
    return true;
  }
  if (Array.isArray(a) || a instanceof Uint8Array) {
    if (a.length !== b.length) return false;
  } else if (Object.getPrototypeOf(a) !== Object.prototype) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && sameStillData(a[key], b[key], depth + 1));
}

export function sameOpeningStill(first, { inputs, sourceRevision, projectId }) {
  return first?.openingStill === true && first.projectId === projectId && first.sourceRevision === sourceRevision
    && sameStillData(first.inputs, inputs);
}

// A worker can return arbitrary text. Display only known local failure
// categories, also on devices where the title is never shown.
export function layoutPreviewNotice(error) {
  if (error === interruptedOpening) return { detail: interruptedOpening.message };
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
export function createLayoutFrameOwner({ createService, renderFrame, onFrame, onError, onWaiting, isPreviewCurrent, onOpeningDiscarded }) {
  const recovery = createPreviewRecovery();
  let disposed = false, generation = 0, identity, service = null;
  let running = false, stopped = false, latest = null, queued = false;
  let waiting = false, delayed = false;
  function ready() {
    if (waiting) { waiting = false; onWaiting?.(false); }
  }
  function cancel() {
    generation += 1;
    service?.dispose(); service = null;
    running = false; stopped = false; queued = false;
  }
  function reset() {
    cancel();
    ready();
    onError(null);
  }
  function drain() {
    if (disposed || running || stopped || !queued) return;
    queued = false;
    const currentGeneration = generation, input = latest;
    const openingStill = identity?.openingStill === true;
    const owner = identity?.animated || openingStill ? identity : null;
    const visible = () => !owner || isPreviewCurrent?.(owner, input) === true;
    if (!visible()) return;
    running = true; delayed = false;
    const look = input?.inputs?.options;
    const context = () => owner && ({ owner, currentOwner: identity, hidden: !visible(), layoutPreview: true });
    // Include preparation failures in the same fail-closed path as worker errors.
    let result;
    try {
      const renderer = recovery.rendererFor(currentGeneration, service, owner);
      if (!renderer) {
        service = createService({ layoutPreview: true, animatedPreview: Boolean(owner?.animated), openingStill, onWaiting: () => {
          if (disposed || currentGeneration !== generation) return;
          delayed = true;
          if (!waiting) { waiting = true; onWaiting?.(true); }
        } });
      }
      result = renderFrame(input, renderer || service);
    }
    catch (error) { result = Promise.reject(error); }
    function fail(error) {
      if (disposed || currentGeneration !== generation) return;
      running = false;
      service?.dispose(); service = null;
      if (visible() && recovery.takeRetry(currentGeneration, error, look, context())) {
        // Resample a running animation at its next tick. Only a still needs
        // the previous request, since no more clock ticks are expected.
        queued = !owner?.animated; drain(); return;
      }
      stopped = true; queued = false;
      onError(error instanceof Error ? error : new Error('Light preview unavailable.'));
    }
    Promise.resolve(result).then(frame => {
      if (disposed || currentGeneration !== generation) return;
      running = false;
      if (!visible()) {
        ready();
        // An opening still has no next tick. Never publish these pixels.
        // Only a current opening that cannot defer needs a manual Retry.
        if (openingStill && onOpeningDiscarded?.(owner, service?.canDeferOpening?.()) === false) {
          fail(interruptedOpening);
          return;
        }
        drain(); return;
      }
      try {
        if (owner?.animated && !recovery.fresh(currentGeneration, { ...context(), delayed, look, retire: service?.retirePreview })) {
          queued = false; return;
        }
      } catch (error) { fail(error); return; }
      recovery.painted(currentGeneration, owner, look);
      onFrame(frame, owner); ready(); drain();
    }, fail);
  }
  return {
    deferOpening(target) {
      if (disposed || !running || identity !== target || !identity?.openingStill || !service?.canDeferOpening?.()) return false;
      cancel();
      return true;
    },
    request(input, nextIdentity) {
      if (disposed) return;
      latest = input;
      if (identity !== nextIdentity) { identity = nextIdentity; reset(); }
      queued = true; drain();
    },
    retry(target, visibility) {
      if (disposed || !latest) return;
      if (target) {
        // A manual retry belongs to the current visible canvas, even if
        // the failed request began before a tab switch.
        const request = { ...latest, visibility };
        if (!stopped || identity !== target || !isPreviewCurrent?.(target, request)) return;
        latest = request;
      }
      reset(); queued = true; drain();
    },
    dispose() { disposed = true; generation += 1; service?.dispose(); service = null; latest = null; queued = false; },
  };
}
