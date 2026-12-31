import { isShippedPreviewSource } from './patternRegistry.js';
import { fixedPreviewFor } from './fixedPreviewPixels.js';
import { cardBankIdFromPreviewId, cardBankPatternCode, cardBankPreviewId } from './cardBankPatterns.js';
import { isSignaturePatternId } from './signaturePatterns.js';

const FRAMES_TO_REARM_RECOVERY = 300;
const LATE_REPLY_WINDOW_MS = 30_000;
const SIGNATURE_BACKOFF_MS = 1100;

// Only exact bundled bytes can earn scheduling tolerance, including every
// strip and blend. Mapper, custom code and caller-supplied limits stay put.
export function frameBudget({ deadlineMs, warmed, dialect, sources, descriptors, animatedPreview = false, layoutPreview = false, openingStill = false }) {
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
  if (animatedPreview) return { shipped: true, waitMs: 1100, extraWindow: true, sourceIds: descriptors.map(([id]) => id) };
  // An opening still may paint the exact fixed stock picture at the ordinary
  // deadline. It never gets another window, startup retry or animation tick.
  if (layoutPreview && openingStill) return { shipped: true, waitMs: 1100, sourceIds: descriptors.map(([id]) => id) };
  return { shipped: true, waitMs: warmed || layoutPreview ? 1100 : deadlineMs };
}

// Count turns the page actually had to receive a reply. A shipped preview
// with its sandbox still attached can use one more window. No repost, reset
// or open-ended wait. A detached sandbox cannot possibly reply.
const DEADLINE_TURNS = 10;
// Worker-supplied errors can have any message. Only the page's timer can
// establish an attached preview timeout.
const attachedTimeouts = new WeakMap();
const localStops = new WeakMap();
function previewError(kind, message) {
  const error = new Error(message);
  localStops.set(error, kind);
  return error;
}

export function startFrameDeadline({ waitMs, extraWindow, startupMs, sourceIds }, onExpired, onWaiting, attached) {
  if (startupMs !== undefined) {
    const timer = setTimeout(() => {
      const error = previewError('startup', 'Pattern isolation startup deadline.');
      // Both animated previews and the first unlit Layout still carry
      // verified source IDs. Only animation gets an extra execution window.
      if (startupMs === 3000 && sourceIds && attached()) attachedTimeouts.set(error, sourceIds);
      onExpired(error);
    }, startupMs);
    return () => clearTimeout(timer);
  }
  let turns = 0;
  const timer = setInterval(() => {
    turns += 1;
    if (turns === DEADLINE_TURNS / 2) onWaiting?.();
    if (turns < DEADLINE_TURNS) return;
    const stillAttached = sourceIds && attached();
    if (extraWindow && stillAttached && turns < 2 * DEADLINE_TURNS) return;
    clearInterval(timer);
    const error = previewError('frame', 'Pattern execution deadline exceeded.');
    if (stillAttached) attachedTimeouts.set(error, sourceIds);
    onExpired(error);
  }, waitMs / DEADLINE_TURNS);
  return () => clearInterval(timer);
}

function previewIds(options, stripsFirst = false) {
  if (!options?.patternId) return [];
  const base = [options.patternId, options.blendPatternId, options.blendSourcePatternId];
  const strips = (options.strips || []).map(strip => strip?.patternId);
  // The isolated collector registers strip overrides before the base,
  // even when every strip uses the same Whole piece override.
  return [...new Set((stripsFirst ? strips.concat(base) : base.concat(strips)).filter(Boolean))];
}

function sameIds(ids, expected) {
  return ids.length === expected.length && ids.every((id, i) => id === expected[i]);
}

function shippedPreview(options) {
  const ids = previewIds(options);
  return ids.length > 0 && ids.every(id => isShippedPreviewSource(id));
}

// A stock signature (or Low sun's older-bank stand-in) needs its generated
// program. Only the canonical ID and original palette qualify, in isolation.
function stockSignaturePreview(ids) {
  let found = false;
  for (const id of ids) {
    const bank = cardBankIdFromPreviewId(id);
    if (!bank) {
      if (!isShippedPreviewSource(id)) return false;
      continue;
    }
    if ((!isSignaturePatternId(bank) && bank !== 'golden-hour') || cardBankPreviewId(bank) !== id
      || !isShippedPreviewSource(id, cardBankPatternCode(bank))) return false;
    found = true;
  }
  return found;
}

export function canRetryPreviewTile({ trusted, error, selected, id, strips }) {
  return trusted === true && typeof error === 'string' && !!error && !!id && selected === id
    && shippedPreview({ patternId: strips?.[0]?.patternId, strips });
}

// A deliberately different selection needs a clean canvas and error state,
// even if its stock artwork has identical dimensions and source. Never use
// selection changes to restart an unchanged custom or unsupported program.
export function stockPreviewKey(strips, selection) {
  const ids = previewIds({ patternId: strips?.[0]?.patternId, strips });
  return fixedPreviewFor(ids) ? JSON.stringify(selection) : null;
}

// Retry a lost worker once. A second attached timeout for a previously
// painted stock look can switch to fixed math. A verified signature needs
// its sandbox, so allow one last isolated sample after a quiet interval.
export function createPreviewRecovery({ now = () => performance.now() } = {}) {
  let paintedGeneration = null, retriedGeneration = null, recoveredFrames = 0;
  let signatureRetry = null, resumeAt = 0;
  let supersededOpening = null;
  let paintedOwner = null, paintedIds = [];
  let lateGeneration = null, lateOwner = null, lateReplies = 0;
  const recentDelays = [];
  let fixedGeneration = null, fixed = null, retryIds = [], coldOwner = null;
  function spendRetry(generation, ids, signature = null) {
    retriedGeneration = generation;
    retryIds = ids;
    signatureRetry = signature;
    resumeAt = 0;
    recoveredFrames = 0;
    // The replacement still has to deliver a fresh frame. Count consecutive
    // misses on that worker without carrying over the one we just retired.
    lateReplies = 0;
  }
  function useFixed(generation, options, expectedIds, retire, owner = null, stripsFirst = false) {
    const ids = previewIds(options, stripsFirst);
    if (fixedGeneration === generation || !sameIds(ids, expectedIds)) return false;
    const next = fixedPreviewFor(ids);
    if (!next || (retire && !retire())) return false;
    fixed = next;
    fixedGeneration = generation;
    coldOwner = owner;
    return true;
  }
  function readyToSample(generation) {
    return !resumeAt || generation !== retriedGeneration || now() >= resumeAt;
  }
  return {
    readyToSample,
    stopMessage(generation, error, { owner, currentOwner = owner } = {}) {
      // A worker can repeat a timeout message or include private source.
      // Describe only events the page observed, including a changed owner.
      const kind = localStops.get(error);
      let detail = 'rendering failed.';
      if (kind === 'startup' || kind === 'frame') {
        const phase = kind === 'startup' ? 'Startup' : 'Frame';
        const attached = attachedTimeouts.has(error) ? ' (renderer attached)' : '';
        detail = `isolated rendering took too long or is unavailable in this browser. ${phase} timeout${attached}.`;
      } else if (kind === 'late') detail = 'The preview could not keep up. Three late replies.';
      const changed = owner && (owner !== currentOwner
        || (paintedGeneration === generation && paintedOwner && owner !== paintedOwner));
      return `Pattern preview stopped: ${detail}${changed ? ' Preview session changed.' : ''}`;
    },
    rendererFor(generation, service, owner) {
      if (coldOwner && coldOwner !== owner) {
        coldOwner = fixedGeneration = fixed = null;
      }
      return fixedGeneration === generation && fixed ? fixed : service;
    },
    fresh(generation, { owner, currentOwner, hidden, delayed, look, retire }) {
      if (hidden || owner !== currentOwner) { recentDelays.length = 0; return false; }
      if (!readyToSample(generation)) return false;
      if (!delayed) return true;
      if (generation !== lateGeneration || owner !== lateOwner) {
        lateGeneration = generation; lateOwner = owner; lateReplies = 0;
        recentDelays.length = 0;
      }
      // A good frame still breaks a run of misses, but three slow replies
      // in half a minute keep interrupting the same preview. Only the
      // verified stock renderer can replace that worker. Never use a late
      // picture or stop an unsupported look for intermittent delays.
      const consecutive = ++lateReplies >= 3;
      if (owner && owner === paintedOwner && paintedGeneration === generation && retire && sameIds(previewIds(look), paintedIds)) {
        const at = now();
        const recurring = recentDelays.length === 2 && at - recentDelays[0] <= LATE_REPLY_WINDOW_MS;
        if (recentDelays.length === 2) recentDelays.shift();
        recentDelays.push(at);
        if ((consecutive || recurring) && useFixed(generation, look, paintedIds, retire)) return false;
        // A signature cannot use fixed math. Share the single worker retry
        // with execution timeouts and discard the late frame in either case.
        if (consecutive && retriedGeneration !== generation && stockSignaturePreview(paintedIds) && retire()) {
          spendRetry(generation, paintedIds);
          return false;
        }
      } else recentDelays.length = 0;
      if (consecutive) throw previewError('late', 'The preview could not keep up.');
      return false;
    },
    painted(generation, owner, look) {
      if (generation !== paintedGeneration || owner !== paintedOwner) {
        recentDelays.length = 0;
        paintedOwner = owner;
        paintedIds = previewIds(look);
      }
      paintedGeneration = generation;
      lateReplies = 0;
      if (retriedGeneration === generation && ++recoveredFrames >= FRAMES_TO_REARM_RECOVERY) {
        retriedGeneration = null;
      }
    },
    takeRetry(generation, error, options, frame) {
      if (fixedGeneration === generation || !shippedPreview(options)) return false;
      if (paintedGeneration !== generation || (frame?.owner && frame.owner !== paintedOwner)) {
        // Only an actual attached deadline for this visible stock request
        // may switch the next sample to the fixed, byte-checked kernels.
        const ids = attachedTimeouts.get(error);
        if (!ids || !frame?.owner || frame.hidden !== false) return false;
        if (frame.currentOwner !== frame.owner) {
          // The connection settled before the first frame. The obsolete
          // request can neither paint nor stop this same opening view. Let
          // its new owner sample in isolation once, without inheriting fixed
          // pixels or any approval to run source on the page.
          if (frame.layoutPreview || paintedGeneration === generation || supersededOpening === generation
            || !frame.owner.opening || frame.owner.opening !== frame.currentOwner?.opening
            || !sameIds(previewIds(options), ids) || !fixedPreviewFor(ids)) return false;
          supersededOpening = generation;
          return true;
        }
        return useFixed(generation, options, ids, null, frame.owner, frame.layoutPreview === true);
      }
      const attachedIds = attachedTimeouts.get(error);
      const ids = previewIds(options);
      // The painted look starts with the base pattern. The isolated job
      // starts with its first strip override. Check each in its own order.
      const signature = attachedIds && frame?.owner && frame.owner === frame.currentOwner
        && frame.hidden === false && !frame.layoutPreview && sameIds(previewIds(options, true), attachedIds)
        && sameIds(ids, paintedIds) && stockSignaturePreview(ids);
      if (retriedGeneration === generation) {
        if (!attachedIds) return false;
        if (useFixed(generation, options, retryIds)) return true;
        // Both the running worker and its replacement must have expired
        // while attached to this same visible preview. Spend the allowance
        // before waiting. Only fresh frames can rearm it.
        if (!signature || signatureRetry?.owner !== frame.owner || !sameIds(ids, retryIds)
          || !sameIds(attachedIds, signatureRetry.sourceIds)) return false;
        spendRetry(generation, ids);
        resumeAt = now() + SIGNATURE_BACKOFF_MS;
        return true;
      }
      if (error?.message !== 'Pattern execution deadline exceeded.') return false;
      if (signature) attachedTimeouts.delete(error);
      spendRetry(generation, ids, signature ? { owner: frame.owner, sourceIds: attachedIds } : null);
      return true;
    },
  };
}
