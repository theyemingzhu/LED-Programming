import { isShippedPreviewSource } from './patternRegistry.js';

const FRAMES_TO_REARM_RECOVERY = 300;

// Only exact bundled bytes can earn scheduling tolerance, including every
// strip and blend. Mapper, custom code and caller-supplied limits stay put.
export function frameBudget({ deadlineMs, warmed, dialect, sources, descriptors, animatedPreview = false }) {
  const ordinary = { shipped: false, waitMs: deadlineMs };
  if (dialect !== 'modern' || deadlineMs !== 500 || !descriptors?.length) return ordinary;
  const checked = new Set();
  for (const [id, index] of descriptors) {
    if (!sources[index] || !isShippedPreviewSource(id, sources[index])) return ordinary;
    checked.add(index);
  }
  if (checked.size !== sources.length) return ordinary;
  // Patterns can open with the same busy browser that just lost a worker.
  // Keep its usual 550 ms warning even on a fresh or replacement sandbox.
  if (animatedPreview) return { shipped: true, waitMs: 1100, extraWindow: true };
  return { shipped: true, waitMs: warmed ? 1100 : deadlineMs };
}

// Count turns the page actually had to receive a reply. A shipped preview
// with its sandbox still attached can use one more window. No repost, reset
// or open-ended wait. A detached sandbox cannot possibly reply.
const DEADLINE_TURNS = 10;
export function startFrameDeadline({ waitMs, extraWindow }, onExpired, onWaiting, attached) {
  let turns = 0;
  const timer = setInterval(() => {
    turns += 1;
    if (turns === DEADLINE_TURNS / 2) onWaiting?.();
    if (turns < DEADLINE_TURNS || (extraWindow && turns < 2 * DEADLINE_TURNS && attached())) return;
    clearInterval(timer);
    onExpired();
  }, waitMs / DEADLINE_TURNS);
  return () => clearInterval(timer);
}

function shippedPreview(options) {
  if (!options?.patternId) return false;
  const ids = new Set([options.patternId, options.blendPatternId, options.blendSourcePatternId,
    ...(options.strips || []).map(strip => strip?.patternId)].filter(Boolean));
  return [...ids].every(id => isShippedPreviewSource(id));
}

export function canRetryPreviewTile({ trusted, error, selected, id, strips }) {
  return trusted === true && typeof error === 'string' && !!error && !!id && selected === id
    && shippedPreview({ patternId: strips?.[0]?.patternId, strips });
}

// A lost worker can interrupt a healthy show. A source that never worked,
// repeated stalls or any unrecognized source still stop the preview.
export function createPreviewRecovery() {
  let paintedGeneration = null, retriedGeneration = null, recoveredFrames = 0;
  let lateGeneration = null, lateReplies = 0;
  return {
    fresh(generation, { owner, currentOwner, hidden, delayed }) {
      if (hidden || owner !== currentOwner) return false;
      if (!delayed) return true;
      // The stream has already paused. Sample the current look and clock
      // before resuming. A worker that only ever replies late must stop.
      if (generation !== lateGeneration) { lateGeneration = generation; lateReplies = 0; }
      if (++lateReplies >= 3) throw new Error('The preview could not keep up.');
      return false;
    },
    painted(generation) {
      paintedGeneration = generation;
      lateReplies = 0;
      if (retriedGeneration === generation && ++recoveredFrames >= FRAMES_TO_REARM_RECOVERY) {
        retriedGeneration = null;
      }
    },
    takeRetry(generation, error, options) {
      if (error?.message !== 'Pattern execution deadline exceeded.'
        || paintedGeneration !== generation || retriedGeneration === generation
        || !shippedPreview(options)) return false;
      retriedGeneration = generation;
      recoveredFrames = 0;
      return true;
    },
  };
}
