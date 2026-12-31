import { createCardFrameStream } from './cardFrameStream.js';
import { createFrameCountSnapshot } from './cardActionTrail.js';
import { frameReplyFailure, frameTimeoutDetails, interruptedFrameReply } from './previewRequestTiming.js';
import { watchEditorStream } from './cardController.js';
import { getActiveCardTransportAuthority } from './cardTransport.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { canPushDirectlyToCard, normalizeCardHost, readStoredCardHost } from './cardConnection.js';

// The session the lights director runs. A plain frame stream never changes the
// card's look, playlist or zones: it only covers the canvas, and the card
// resumes its own playback by itself when the stream is released. So there is
// nothing to read first and nothing to put back. Starting sends the first
// frame at once; stopping sends the release and nothing else.

// How long frames may keep failing before the session gives up and says so.
export const LEAN_FAILURE_GRACE_MS = 5000;

// How long a live stream may go without one delivered frame before the session
// says so. Frames are sent about every 55 ms, so this is far above normal, and
// far below the failure grace above. A request that hangs (a card that is
// restarting does not refuse, it goes quiet) never reports a failure, so the
// only honest signal is the time since the last frame the card took.
export const LEAN_STALL_MS = 1500;
const STALL_CHECK_MS = 250;

// Same choice the Pattern Lab session makes: keep only an authority the
// current transport needs or a leased frame stream holds.
function leanAuthority(host) {
  const candidate = getActiveCardTransportAuthority(host);
  return !canPushDirectlyToCard() || candidate?.transport === 'local-origin' || candidate?.ownerCapability
    ? candidate : null;
}

// The card refused a frame because the owner permission is missing or no longer
// the card's current one (another window asked for its own, a restart wiped it).
// Waiting out the failure grace does not help: only a new permission does.
export function isPermissionRefusal(error) {
  if (!error) return false;
  if (error.reason === 'owner-capability-required') return true;
  if (error.reason !== 'http-frame-failed') return false;
  return error.status === 401 || error.status === 403 || /owner capability|permission/i.test(String(error.cardSaid || ''));
}

export function createLeanLightsSession({
  host = readStoredCardHost(),
  fps = 18,
  authority = leanAuthority(host),
  validateCurrent = () => true,
  canRelease,
  onStateChange = null,
  createStream = options => createCardFrameStream(options),
  // Frames go out as the artwork shows them. The card applies its own saved
  // strip colour, so Live and the saved look come out the same.
  getColorProfile = null,
  failureGraceMs = LEAN_FAILURE_GRACE_MS,
  stallMs = LEAN_STALL_MS,
  now = () => Date.now(),
  setIntervalImpl = (...args) => setInterval(...args),
  clearIntervalImpl = (...args) => clearInterval(...args),
} = {}) {
  let state = 'idle';
  let stream = null;
  let delivered = false;
  let acceptedFrames = 0;
  let missed = 0, timeouts = 0, httpErrors = 0, gaps = 0;
  let slowSends = 0, lateStarts = 0;
  let timeoutGaps = 0, timeoutSinceDelivery = false, interruptedReplies = 0, sequenceRecoveries = 0;
  let beforeReplyErrors = 0, unreadableReplies = 0;
  let frameTimeouts = 0, afterHeaders = 0, withStatus = 0, withPermission = 0, newerFrameTimeouts = 0;
  const snapshotCounts = createFrameCountSnapshot();
  let frameTimeoutsAtDelivery = 0, frameTimeoutIntervals = 0;
  const waits = { samePictureTimeouts: 0, noQueuedPictureTimeouts: 0, changedOwnerTimeouts: 0,
    linkNotWarmTimeouts: 0, ineligibleTimeouts: 0 };
  let recentGaps = Object.freeze([]);
  let lastError = null;
  let restored = null;
  let stopPromise = null;
  let lastDeliveredAt = null; // when the card last took a frame; null until the first one
  let otherWindow = false; // the stream was taken by another browser window, not by a screen here
  let permissionRefused = false; // the card refused a frame for want of a current owner permission
  let stalledMs = 0; // how long no frame has been taken, once past stallMs, else 0
  let stallTimer = null;
  const selectedCard = readPersistedCardIdentity()?.id;
  const selectedHost = normalizeCardHost(readStoredCardHost());
  const noteCompetingStream = watchEditorStream(authority);

  function stopStallWatch() {
    if (stallTimer !== null) { clearIntervalImpl(stallTimer); stallTimer = null; }
    stalledMs = 0;
  }
  // Time since the last delivered frame, but only for a stream that has had one:
  // a stream still waiting for its first frame is starting, not reconnecting.
  function measureStall() {
    if (state !== 'live' || lastDeliveredAt === null) return 0;
    const quiet = now() - lastDeliveredAt;
    return quiet > stallMs ? quiet : 0;
  }
  function checkStall() {
    if (state !== 'live' || stopPromise) return;
    const quiet = measureStall();
    // Report on entering the stall and then once a second, not on every check.
    if (quiet === 0 || (stalledMs !== 0 && Math.floor(quiet / 1000) === Math.floor(stalledMs / 1000))) return;
    stalledMs = quiet;
    delivered = false;
    setState('live');
  }
  function watchStall() {
    if (stallTimer === null) stallTimer = setIntervalImpl(checkStall, STALL_CHECK_MS);
  }

  function setState(next, frameTag) {
    state = next;
    if (state !== 'live') stopStallWatch();
    try { onStateChange?.({ state, active: state === 'live', error: lastError, restored, delivered, stalledMs, otherWindow, permissionRefused,
      ...(frameTag ? { frameTag } : {}) }); } catch { /* a listener must not break the session */ }
  }

  function currentSelection() {
    if (validateCurrent() !== true || selectedCard !== readPersistedCardIdentity()?.id) return false;
    return Boolean(selectedCard) || selectedHost === normalizeCardHost(readStoredCardHost());
  }

  // Another window took the lights, so it owns the card's stream now. Sending
  // a cancel would drop its stream: only let go of what is ours.
  function yieldToNewOwner(owner) {
    if (stopPromise) return stopPromise;
    if (owner && currentSelection()) noteCompetingStream?.(owner);
    const ending = stream;
    stopPromise = (async () => {
      try { await ending?.stop?.(); } catch { /* nothing of ours is left on the card */ }
      stream = null;
      restored = false;
      setState('superseded');
    })();
    return stopPromise;
  }

  // A card with studioStreamPriority names the window that holds the lights.
  // A different, non-empty id than ours is another Studio window, even one on
  // another device that no tab channel can see. Anything else (an older card,
  // no answer, our own id) leaves the browser's own answer standing.
  let ownerCheck = null;
  function checkCardOwner() {
    if (ownerCheck || typeof stream?.studioOwner !== 'function') return;
    const asking = stream;
    const accepted = acceptedFrames;
    ownerCheck = Promise.resolve(asking.studioOwner()).catch(() => null).then(owner => {
      ownerCheck = null;
      if (owner?.otherWindow !== true || state !== 'live' || stopPromise || stream !== asking || acceptedFrames !== accepted) return;
      otherWindow = true;
      lastError = Object.assign(new Error('Another Studio window took the lights'), { reason: 'stream-superseded', otherWindow: true });
      delivered = false;
      void yieldToNewOwner(owner);
    });
  }

  function onHealth(health) {
    if (state !== 'live' || stopPromise) return;
    if (health?.reason === 'stream-superseded' || health?.reason === 'stream-reclaimed' || health?.reason === 'preview-unverified') {
      otherWindow = health.otherWindow === true || health.lastError?.otherWindow === true;
      lastError = health.lastError || Object.assign(new Error('Another Studio window took the lights'), { reason: health.reason });
      delivered = false;
      void yieldToNewOwner(lastError.streamOwner);
      return;
    }
    if (health?.delivered === true && !health.truncated) {
      // Only a confirmed delivery ends an interval, even a short one.
      // Exclude startup failures before the first confirmed frame.
      if (acceptedFrames && frameTimeouts > frameTimeoutsAtDelivery) frameTimeoutIntervals++;
      frameTimeoutsAtDelivery = frameTimeouts;
      acceptedFrames++;
      if (health.sequenceRecovered) sequenceRecoveries++;
      delivered = true;
      const at = now();
      const gap = at - lastDeliveredAt;
      if (lastDeliveredAt !== null && gap > stallMs) {
        gaps++;
        if (timeoutSinceDelivery) timeoutGaps++;
        // The timer takes its own baseline on a confirmed frame. These
        // bounded durations let it find a maximum for that interval alone.
        recentGaps = Object.freeze([...recentGaps.slice(-127), Math.round(gap)]);
        // Timing says where the wait occurred, never which device caused
        // it. Don't infer an idle pump after an unsuccessful transmission.
        if (Number.isFinite(health.sendMs) && health.sendMs >= 0 && health.sendMs <= gap) {
          if (health.sendMs > stallMs) slowSends++;
          else if (!lastError && gap - health.sendMs > stallMs) lateStarts++;
        }
      }
      timeoutSinceDelivery = false;
      lastError = null;
      lastDeliveredAt = at;
      stalledMs = 0;
      setState('live', health.frameTag);
      return;
    }
    if (health?.delivered !== false) return;
    // A single failed frame is not the end: the stream retries on its next
    // tick. Only a delivery that has been failing for a while is given up.
    const stats = stream?.getStats?.() || {};
    const failingFor = Number(stats.failingForMs ?? health.failingForMs) || 0;
    const failing = Number(stats.consecutiveFailures ?? health.consecutiveFailures) || 0;
    lastError = health.lastError || stats.lastError || Object.assign(new Error('The card did not take the live frames'), { reason: health.reason || 'delivery-failed' });
    missed++;
    const detail = frameTimeoutDetails(lastError);
    if (detail || lastError.name === 'TimeoutError') {
      timeouts++;
      timeoutSinceDelivery = true;
      if (detail) {
        frameTimeouts++;
        if (detail.newerFrame) newerFrameTimeouts++;
        if (detail.afterHeaders) afterHeaders++;
        if (detail.withStatus) withStatus++;
        if (detail.withPermission) withPermission++;
        // Count only the last local observation for an unanswered full
        // wait. Never carry request text or the number of probes forward.
        if (!detail.afterHeaders && !detail.newerFrame) {
          switch (detail.waitReason) {
            case 'same-picture': waits.samePictureTimeouts++; break;
            case 'not-queued': waits.noQueuedPictureTimeouts++; break;
            case 'changed-owner': waits.changedOwnerTimeouts++; break;
            case 'link-not-warm': waits.linkNotWarmTimeouts++; break;
            case 'not-eligible': waits.ineligibleTimeouts++; break;
          }
        }
      }
    } else if (interruptedFrameReply(lastError)) interruptedReplies++;
    else if (lastError.reason === 'http-frame-failed') httpErrors++;
    else if (frameReplyFailure(lastError) === 'before-reply') beforeReplyErrors++;
    else if (frameReplyFailure(lastError) === 'unreadable') unreadableReplies++;
    // A refused frame may mean another window holds the lease: ask the card.
    if (failing > 0 && lastError.reason === 'http-frame-failed') {
      // The transport already asked the card and was told another window holds it.
      if (lastError.cardNamesOtherWindow === true) {
        otherWindow = true;
        delivered = false;
        void yieldToNewOwner(lastError.streamOwner);
        return;
      }
      checkCardOwner();
    }
    // A stream that was on the lights keeps saying so through a brief miss; the
    // stall watch turns it to Reconnecting once no frame has landed for
    // stallMs. Flipping here would show 'Starting' for a stream that started
    // long ago (seen on the bench card around a restart).
    if (delivered && measureStall() > 0) { delivered = false; stalledMs = measureStall(); setState('live'); }
    // A refused permission ends the session on its first refusal so the director
    // can ask for a new one, instead of sending refused frames for the grace.
    const refused = failing > 0 && isPermissionRefusal(lastError);
    if (refused || (failing > 0 && failingFor > failureGraceMs)) {
      permissionRefused = refused;
      const ending = stream;
      stopPromise = (async () => {
        try { await ending?.stop?.(); } catch { /* the error below is what the owner needs */ }
        stream = null;
        restored = false;
        setState('error');
      })();
    }
  }

  return {
    async start(initialFrame, frameTag) {
      if (state !== 'idle') throw new Error('The lights session has already started');
      setState('starting');
      try {
        stream = createStream({
          host, authority, fps, onHealth, getColorProfile, canSendFrame: currentSelection, canRelease,
          ...(authority ? {} : { transport: canPushDirectlyToCard() ? 'direct' : 'legacy-bridge' }),
        });
        if (stream.start() === false) throw new Error('The live frame stream could not start');
        setState('live');
        watchStall();
        if (initialFrame) stream.push(initialFrame, frameTag);
        return true;
      } catch (error) {
        lastError = error;
        stream = null;
        setState('error');
        throw error;
      }
    },
    push(frame, frameTag) {
      return state === 'live' ? Boolean(stream?.push(frame, frameTag)) : false;
    },
    async stop() {
      if (stopPromise) { await stopPromise; return { restored }; }
      if (!stream) {
        if (state === 'idle') setState('stopped');
        return { restored };
      }
      const ending = stream;
      const before = ending.getStats?.().lastError || null;
      setState('stopping');
      let failure = null;
      stopPromise = (async () => {
        try {
          await ending.stop();
          // Without a custom cancel the stream records a failed release
          // instead of throwing it.
          const after = ending.getStats?.().lastError || null;
          if (after && after !== before) throw after;
          stream = null;
          restored = true;
          setState('restored');
        } catch (error) {
          failure = error;
          if (error?.rejectedRelease && currentSelection()) {
            noteCompetingStream?.({ ...error.rejectedRelease, bindingChanged: true });
          }
          stream = null;
          lastError = error;
          restored = false;
          setState('error');
        }
      })();
      await stopPromise;
      if (failure) throw failure;
      return { restored };
    },
    // Only counters and recent gap durations. No frames or error details.
    deliveryStats() {
      const complete = acceptedFrames > 0 && frameTimeouts === frameTimeoutsAtDelivery;
      return snapshotCounts({
        accepted: acceptedFrames, missed, timeouts, httpErrors, gaps, slowSends, lateStarts, timeoutGaps, recentGaps,
        frameTimeouts, afterHeaders, withStatus, withPermission, newerFrameTimeouts, ...waits, interruptedReplies, sequenceRecoveries,
        beforeReplyErrors, unreadableReplies,
      }, complete ? frameTimeoutIntervals : null);
    },
    status() {
      return { state, active: state === 'live', delivered, error: lastError, restored, stalledMs, otherWindow };
    },
  };
}
