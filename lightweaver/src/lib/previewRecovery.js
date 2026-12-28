import { isShippedPreviewSource } from './patternRegistry.js';

const FRAMES_TO_REARM_RECOVERY = 300;

// Even when a different mix requires a fresh worker, a healthy shipped
// preview can tolerate a delayed reply. Both sides must be exact shipped
// code. A cold start, failure, custom source or mapper keeps its own limit.
export function frameBudget({ deadlineMs, warmed, dialect, sources, descriptors }) {
  const ordinary = { shipped: false, waitMs: deadlineMs };
  if (dialect !== 'modern' || deadlineMs !== 500 || !descriptors?.length) return ordinary;
  const checked = new Set();
  for (const [id, index] of descriptors) {
    if (!sources[index] || !isShippedPreviewSource(id, sources[index])) return ordinary;
    checked.add(index);
  }
  return checked.size === sources.length ? { shipped: true, waitMs: warmed ? 1100 : deadlineMs } : ordinary;
}

// A lost worker can interrupt a healthy show. A source that never worked,
// repeated stalls or any unrecognized source still stop the preview.
export function createPreviewRecovery() {
  let paintedGeneration = null, retriedGeneration = null, recoveredFrames = 0;
  return {
    painted(generation) {
      paintedGeneration = generation;
      if (retriedGeneration === generation && ++recoveredFrames >= FRAMES_TO_REARM_RECOVERY) {
        retriedGeneration = null;
      }
    },
    takeRetry(generation, error, options) {
      if (error?.message !== 'Pattern execution deadline exceeded.'
        || paintedGeneration !== generation || retriedGeneration === generation
        || !options?.patternId) return false;
      const ids = new Set([options.patternId, options.blendPatternId, options.blendSourcePatternId,
        ...(options.strips || []).map(strip => strip?.patternId)].filter(Boolean));
      if (![...ids].every(id => isShippedPreviewSource(id))) return false;
      retriedGeneration = generation;
      recoveredFrames = 0;
      return true;
    },
  };
}
