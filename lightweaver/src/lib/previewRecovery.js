import { isShippedPreviewSource } from './patternRegistry.js';
import { fixedPreviewFor } from './fixedPreviewPixels.js';

const FRAMES_TO_REARM_RECOVERY = 300;

// Only exact bundled bytes can earn scheduling tolerance, including every
// strip and blend. Mapper, custom code and caller-supplied limits stay put.
export function frameBudget({ deadlineMs, warmed, dialect, sources, descriptors, animatedPreview = false, layoutPreview = false }) {
  const ordinary = { shipped: false, waitMs: deadlineMs };
  if (dialect !== 'modern' || deadlineMs !== 500 || !Array.isArray(descriptors) || !descriptors.length) return ordinary;
  const checked = new Set();
  for (const pair of descriptors) {
    if (!Array.isArray(pair) || pair.length !== 2) return ordinary;
    const [id, index] = pair;
    if (!Number.isInteger(index) || index < 0 || index >= sources.length
      || !sources[index] || !isShippedPreviewSource(id, sources[index])) return ordinary;
    checked.add(index);
  }
  if (checked.size !== sources.length) return ordinary;
  // Patterns can open with the same busy browser that just lost a worker.
  // Keep its usual 550 ms warning even on a fresh or replacement sandbox.
  if (animatedPreview) return { shipped: true, waitMs: 1100, extraWindow: true };
  // A paused Layout requests a single still on open. Give its cold worker
  // the normal running budget, without a second window or an extra retry.
  return { shipped: true, waitMs: warmed || layoutPreview ? 1100 : deadlineMs };
}

// Count turns the page actually had to receive a reply. A shipped preview
// with its sandbox still attached can use one more window. No repost, reset
// or open-ended wait. A detached sandbox cannot possibly reply.
const DEADLINE_TURNS = 10;
// Worker-supplied errors can have any message. Only the page's timer can
// establish an attached, animated preview timeout.
const attachedTimeouts = new WeakSet();
export function startFrameDeadline({ waitMs, extraWindow, startupMs }, onExpired, onWaiting, attached) {
  if (startupMs !== undefined) {
    const timer = setTimeout(() => {
      const error = new Error('Pattern isolation startup deadline.');
      if (startupMs === 3000 && extraWindow && attached()) attachedTimeouts.add(error);
      onExpired(error);
    }, startupMs);
    return () => clearTimeout(timer);
  }
  let turns = 0;
  const timer = setInterval(() => {
    turns += 1;
    if (turns === DEADLINE_TURNS / 2) onWaiting?.();
    if (turns < DEADLINE_TURNS) return;
    const stillAttached = extraWindow && attached();
    if (stillAttached && turns < 2 * DEADLINE_TURNS) return;
    clearInterval(timer);
    const error = new Error('Pattern execution deadline exceeded.');
    if (stillAttached) attachedTimeouts.add(error);
    onExpired(error);
  }, waitMs / DEADLINE_TURNS);
  return () => clearInterval(timer);
}

function previewIds(options) {
  if (!options?.patternId) return [];
  return [...new Set([options.patternId, options.blendPatternId, options.blendSourcePatternId,
    ...(options.strips || []).map(strip => strip?.patternId)].filter(Boolean))];
}

function shippedPreview(options) {
  const ids = previewIds(options);
  return ids.length > 0 && ids.every(id => isShippedPreviewSource(id));
}

export function canRetryPreviewTile({ trusted, error, selected, id, strips }) {
  return trusted === true && typeof error === 'string' && !!error && !!id && selected === id
    && shippedPreview({ patternId: strips?.[0]?.patternId, strips });
}

// Retry a lost worker once. A second attached timeout for a previously
// painted stock look can switch to fixed math instead of retrying again.
export function createPreviewRecovery() {
  let paintedGeneration = null, retriedGeneration = null, recoveredFrames = 0;
  let paintedOwner = null, paintedIds = [];
  let lateGeneration = null, lateOwner = null, lateReplies = 0;
  let fixedGeneration = null, fixed = null, retryIds = [];
  function useFixed(generation, options, expectedIds, retire) {
    const ids = previewIds(options);
    if (fixedGeneration === generation || ids.length !== expectedIds.length || ids.some((id, i) => id !== expectedIds[i])) return false;
    const next = fixedPreviewFor(ids);
    if (!next || (retire && !retire())) return false;
    fixed = next;
    fixedGeneration = generation;
    return true;
  }
  return {
    rendererFor(generation, service) {
      return fixedGeneration === generation && fixed ? fixed : service;
    },
    fresh(generation, { owner, currentOwner, hidden, delayed, look, retire }) {
      if (hidden || owner !== currentOwner) return false;
      if (!delayed) return true;
      if (generation !== lateGeneration || owner !== lateOwner) {
        lateGeneration = generation; lateOwner = owner; lateReplies = 0;
      }
      // Discard all three. If this same owner previously painted this exact
      // stock look, retire the late worker and resample on the next tick.
      if (++lateReplies >= 3 && !(owner && owner === paintedOwner && paintedGeneration === generation
        && retire && useFixed(generation, look, paintedIds, retire))) throw new Error('The preview could not keep up.');
      return false;
    },
    painted(generation, owner, look) {
      if (generation !== paintedGeneration || owner !== paintedOwner) {
        paintedOwner = owner;
        paintedIds = previewIds(look);
      }
      paintedGeneration = generation;
      lateReplies = 0;
      if (retriedGeneration === generation && ++recoveredFrames >= FRAMES_TO_REARM_RECOVERY) {
        retriedGeneration = null;
      }
    },
    takeRetry(generation, error, options) {
      if (paintedGeneration !== generation || fixedGeneration === generation || !shippedPreview(options)) return false;
      if (retriedGeneration === generation) {
        // A real deadline on the attached replacement may occur before
        // its ready message. Never start a third sandbox in either case.
        return attachedTimeouts.has(error) && useFixed(generation, options, retryIds);
      }
      if (error?.message !== 'Pattern execution deadline exceeded.') return false;
      retriedGeneration = generation;
      retryIds = previewIds(options);
      recoveredFrames = 0;
      return true;
    },
  };
}
