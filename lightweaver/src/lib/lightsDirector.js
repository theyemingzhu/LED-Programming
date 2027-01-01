import { createLeanLightsSession, LEAN_STALL_MS } from './lightsDirectorSession.js';
import { pressForFrame } from './editorTrail.js';
import { lightsHeld, registerLightsHolder } from './lightsHold.js';
import { reclaimCardFrameStreams } from './cardFrameStream.js';
import { getActiveCardTransportAuthority, reacquireCardTransportAuthority, supportsExactCardWrites } from './cardTransport.js';
import { getCardLinkState } from './cardLink.js';
import { canControlCard, cardControlBinding, cardControlGeneration, controllerLink } from './cardController.js';
import { activeCardRequiresExactWrites, readPersistedCardIdentity } from './cardIdentity.js';
import { canPushDirectlyToCard, normalizeCardHost } from './cardConnection.js';

// One owner for the lights in this window. Arrange, the wiring marker and a
// placed look all want to stream frames to the card. Each used to open its own
// preview session, and a switch fully stopped one (restoring the card's own
// look over many round trips) before the next could start. Here one session is
// shared: a claim says what it wants to show, the best claim drives, and
// changing the driver only changes which frame source the pump reads.

export const LIGHTS_LEVEL = Object.freeze({ screen: 1, test: 2 });
const levelNumber = level => (typeof level === 'string' ? LIGHTS_LEVEL[level] ?? LIGHTS_LEVEL.screen : level);

export { lightsHeld };

const PERMISSION_FRESH_MS = 30_000;
const PERMISSION_TIMEOUT_MS = 2500;
const HIDDEN_LET_GO_MS = 3 * 60_000;
const LET_GO_MESSAGES = {
  hidden: 'Studio let go of the lights while this window was hidden',
};
const letGoError = reason => new Error(LET_GO_MESSAGES[reason] || 'Studio let go of the lights');

// A card reached directly (not through its own page) takes live frames only
// from a caller holding its owner permission, which lasts a minute. Without it
// the stream falls back to the card-page bridge, which a direct connection
// does not have, and nothing reaches the strip. Ask before starting and again
// while the stream runs. Local HTTP can use the socket only on legacy
// connections. A paired card requiring exact writes rejects socket frames.
export async function ensureLiveStreamPermission(host, {
  expectedCardId = '',
  expectedBootId = '',
  getAuthority = getActiveCardTransportAuthority,
  socketOpen = canPushDirectlyToCard(),
  exactWritesRequired = activeCardRequiresExactWrites(),
  reacquire = reacquireCardTransportAuthority,
  getCardLink = getCardLinkState,
  readCardId = () => readPersistedCardIdentity()?.id || '',
  renewalCurrent,
} = {}) {
  let authority = getAuthority(host);
  if (socketOpen && !exactWritesRequired && !authority?.exactWritesRequired) return false;
  // An in-place firmware upgrade can leave the previous authority alive at
  // the same address. Renew off the verified selection, never by adopting
  // the first card to answer, or by resurrecting a retired boot.
  let link = null;
  try { link = getCardLink(); } catch { link = null; }
  const exact = link?.state === 'connected-direct' && supportsExactCardWrites(link.readiness);
  const sameTarget = current => current?.state === 'connected-direct' && !current.handoffCorrelation
    && !current.requiresStableRevalidation && normalizeCardHost(current.host) === normalizeCardHost(host)
    && current.card?.id && current.card.id === link.card.id && current.card.id === readCardId()
    && current.card.id === current.readiness?.cardId && current.validatedBootId === link.validatedBootId
    && current.validatedBootId && current.validatedBootId === current.readiness.bootId
    && current.operationGeneration === link.operationGeneration && current.readiness.projectHead === link.readiness.projectHead
    && supportsExactCardWrites(current.readiness);
  const matches = candidate => candidate?.exactWritesRequired && candidate.cardId === link.card.id
    && candidate.bootId === link.validatedBootId && candidate.operationGeneration === link.operationGeneration;
  if (exact) {
    if (!sameTarget(link) || (expectedCardId && expectedCardId !== link.card.id)
      || (expectedBootId && expectedBootId !== link.validatedBootId)) return false;
    if (!matches(authority)) authority = null;
  }
  const previousGrant = exact && renewalCurrent && authority?.ownerCapability;
  if (!authority) {
    // A card that restarted retired the authority tied to its old boot, so none
    // is left to ask with. Take a fresh one for this exact card (never another
    // card: with no known id nothing is attempted).
    const selectedCardId = link?.card?.id || readCardId() || '';
    if (!selectedCardId || (expectedCardId && selectedCardId !== expectedCardId)) return false;
    const fresh = await Promise.resolve()
      .then(() => reacquire({ host: link?.host || host, expectedCardId: selectedCardId, transport: link?.transport,
        ...(exact ? { acknowledge: false } : {}) }))
      .catch(() => null);
    authority = fresh?.connected ? (getAuthority(host) || fresh) : null;
  }
  if (!authority?.issueOwnerCapability || !['direct-lna', 'local-origin'].includes(authority.transport)) return false;
  if (exact && (!matches(authority) || !sameTarget(getCardLink()))) return false;
  if ((expectedCardId && authority.cardId !== expectedCardId) || (expectedBootId && authority.bootId !== expectedBootId)) return false;
  const issue = () => authority.issueOwnerCapability({
    commissioningProof: 'owner-confirmed-physical-control',
    expectedProjectHead: String((exact ? link.readiness : authority.readiness)?.projectHead || ''),
    signal: AbortSignal.timeout(PERMISSION_TIMEOUT_MS),
  });
  try {
    await issue();
  } catch (error) {
    // A single lost 40 s renewal would expire a healthy preview at 60 s,
    // retiring its quiet-save clock. Only renew the original, still-live
    // capability once, after another accepted frame on that same stream.
    if (!previousGrant || error?.reason || error?.status != null || !['TimeoutError', 'TypeError'].includes(error?.name)) throw error;
    const latest = getCardLink();
    const binding = cardControlBinding(link);
    if (!binding || !sameTarget(latest) || binding !== cardControlBinding(latest)
      || latest.transport !== link.transport || latest.disconnectGeneration !== link.disconnectGeneration
      || latest.expectedCard?.pickerSelectionId !== link.expectedCard?.pickerSelectionId
      || authority !== getAuthority(host) || authority.revoked || authority.readOnlyPermission
      || (authority.ownerCapabilityExpectedHead || '') !== (link.readiness.projectHead || '')
      || authority.ownerCapability !== previousGrant
      || !(authority.ownerCapabilityRemainingMs > PERMISSION_TIMEOUT_MS) || !renewalCurrent(latest)) throw error;
    await issue();
  }
  return !exact || (getAuthority(host) === authority && sameTarget(getCardLink()));
}

const STATUS_STATE = {
  idle: 'starting', starting: 'starting', live: 'live', stopping: 'stopping', error: 'error', 'stood-down': 'superseded',
  reconnecting: 'reconnecting',
};
// While something still wants the lights and the card stops taking frames (it
// restarted, Wi-Fi dropped), the director tries again by itself at these gaps,
// the last one repeating, until a frame is delivered or nobody wants the lights.
export const RECONNECT_DELAYS_MS = Object.freeze([1000, 2000, 4000]);
export const PERMISSION_RETRY_MS = 50;
const SNAPSHOT_FIELDS = ['state', 'driver', 'delivered', 'error', 'restored', 'stalledMs', 'otherWindow'];

const keyOf = claim => JSON.stringify([claim.host, claim.cardId, claim.projectId, claim.bootId, claim.controllerGeneration]);
const sameFields = (a, b, fields) => fields.every(field => a[field] === b[field]);

export function createLightsDirector({
  createSession,
  ensurePermission = async () => false,
  permissionCurrent = () => true,
  reclaim = async () => {},
  fps = 18,
  releaseGraceMs = 400,
  permissionRenewMs = 40_000,
  permissionFreshMs = PERMISSION_FRESH_MS,
  hiddenLetGoMs = HIDDEN_LET_GO_MS,
  visibility = null, // { isHidden(): boolean, subscribe(listener): unsubscribe }
  setIntervalImpl = (...args) => setInterval(...args),
  clearIntervalImpl = (...args) => clearInterval(...args),
  setTimeoutImpl = (...args) => setTimeout(...args),
  clearTimeoutImpl = (...args) => clearTimeout(...args),
  now = () => Date.now(),
} = {}) {
  const claims = new Map();
  const listeners = new Set();
  const statusCache = new Map();
  const dropped = new Map(); // id -> the error of a claim whose validate said the context changed
  const tails = new Set(); // ids whose claim was released and whose ending is still being reported
  let sequence = 0;
  let turn = 0, acknowledged = null, picture = null;
  const pendingEditorFrames = new Set();
  // Mark frames at preparation time. An older frame can return successfully
  // even after another Studio window has taken its lease.
  function afterNextEditorFrame(listener) {
    const pending = { listener };
    pendingEditorFrames.add(pending);
    return () => pendingEditorFrames.delete(pending);
  }
  function frameTag(driver, frame) {
    if (!frame) return undefined;
    const issued = turn;
    const level = driver.level === LIGHTS_LEVEL.test ? 'test' : 'screen';
    const valid = () => issued === turn && !parked && pickWinner() === driver && driver.validate?.() !== false;
    const screen = frontScreen || driver.screens?.[0] || '';
    // Only a recently acknowledged, still-current editor may move past
    // an unanswered picture. Tests and a new driver must finish normally.
    const following = driver.editorFollow && level === 'screen'
      ? () => valid() && patternDelivery(driver, screen)?.delivered === true : null;
    return { valid, level, screen, source: driver.source, following,
      waiting: following && pendingEditorFrames.size ? [...pendingEditorFrames] : null,
      press: pressForFrame(frame), pixels: frame.slice() };
  }
  function acknowledge(token, tag) {
    const tick = now();
    // A new session, claim or picture source must earn its own receipt,
    // even when the driver name and the card did not change.
    if (token.delivery?.turn !== turn) {
      const released = token.releasedPreview;
      token.releasedPreview = null;
      token.delivery = { turn };
      // A re-render can release and reclaim the same editor before Stop
      // runs. Keep only the counts up to release, never its permission.
      if (released && released.turn + 2 === turn && released.driver === snapshot.driver
        && tag.following && tag.screen === 'pattern' && tag.source === acknowledged?.source) {
        token.delivery.earlier = { turn: released.turn, counts: released.counts };
      }
    }
    const changed = !picture || acknowledged.cardId !== token.cardId || acknowledged.bootId !== token.bootId
      || acknowledged.projectId !== token.projectId || picture.length !== tag.pixels.length
      || picture.some((pixel, index) => pixel !== tag.pixels[index]);
    picture = tag.pixels;
    acknowledged = { cardId: token.cardId, bootId: token.bootId, projectId: token.projectId, level: tag.level, screen: tag.screen,
      source: tag.source, ackAt: tick, changedAt: changed ? tick : acknowledged.changedAt };
    tag.press?.accepted(token);
    // Read the committed delivery state. An edit or route change can still
    // cancel the wait between this acknowledgement and its callback.
    if (tag.waiting) queueMicrotask(() => {
      for (const pending of tag.waiting) {
        if (pendingEditorFrames.delete(pending)) pending.listener();
      }
    });
  }
  let snapshot = Object.freeze({ state: 'idle', driver: null, delivered: false, error: null, restored: null, stalledMs: 0, otherWindow: false });
  let session = null;
  let current = null; // the token of the running session
  let sessionKey = '';
  let pumpTimer = null;
  let renewTimer = null;
  let graceTimer = null;
  let winding = false; // the grace window has closed and the session is on its way out
  let chain = Promise.resolve();
  let parked = null; // { reason, driver, error } while the lights are let go on purpose
  let hiddenTimer = null;
  let frontScreen = null; // the screen the owner is looking at; null until the app says
  let retryTimer = null; // the pending retry while 'reconnecting'
  let retryDue = false; // a retry may start now
  let retryCount = 0; // attempts since the last delivered frame
  const permissionAt = new Map(); // host -> start of the last successful permission request
  const permissionInFlight = new Map(); // host -> the fetch in progress
  const prewarmAt = new Map();

  // The permission for a host, fetched at most once in permissionFreshMs.
  function permissionFor(host) {
    const fetchedAt = permissionAt.get(host);
    const startedAt = now();
    if (fetchedAt !== undefined && startedAt >= fetchedAt && startedAt - fetchedAt < permissionFreshMs && permissionCurrent(host)) return Promise.resolve();
    if (permissionInFlight.has(host)) return permissionInFlight.get(host);
    const fetching = Promise.resolve().then(() => ensurePermission(host)).then(granted => {
      if (granted !== false) permissionAt.set(host, startedAt);
      else permissionAt.delete(host);
    }).finally(() => { permissionInFlight.delete(host); });
    permissionInFlight.set(host, fetching);
    return fetching;
  }

  const emit = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* a listener must not stop the others */ } } };
  function commit(patch) {
    const next = { ...snapshot, ...patch };
    // Only a live stream that is not taking frames has stalled.
    if (!('otherWindow' in patch) && next.state !== 'stood-down') next.otherWindow = false;
    if (!('stalledMs' in patch) && (next.state !== 'live' || next.delivered === true)) next.stalledMs = 0;
    if (sameFields(snapshot, next, SNAPSHOT_FIELDS)) return;
    snapshot = Object.freeze(next);
    // Each claim remembers since when the card has been taking its frames.
    const driving = snapshot.driver === null ? null : claims.get(snapshot.driver);
    for (const entry of claims.values()) {
      if (entry !== driving || snapshot.delivered !== true) entry.deliveredAt = null;
      else if (entry.deliveredAt === null) entry.deliveredAt = now();
    }
    emit();
  }
  const enqueue = work => { chain = chain.then(work).catch(() => {}); return chain; };

  // A claim made for a screen drives only while that screen is in front. A claim
  // that names no screen, or a director that was told no screen, always may.
  function eligible(claim) {
    if (!claim.screens || !frontScreen) return true;
    return claim.screens.includes(frontScreen);
  }
  function pickWinner() {
    let best = null;
    for (const claim of claims.values()) {
      if (!eligible(claim)) continue;
      if (!best || claim.level > best.level || (claim.level === best.level && claim.seq > best.seq)) best = claim;
    }
    return best;
  }
  const keyStillWanted = key => [...claims.values()].some(claim => keyOf(claim) === key);

  function frameFrom(claim) {
    try { return claim.getFrame((now() - claim.startedAt) / 1000); } catch { return null; }
  }
  // A claim may carry validate(): false means what it was made for is gone.
  function dropInvalidClaims() {
    for (const entry of [...claims.values()]) {
      if (typeof entry.validate !== 'function') continue;
      let ok = true;
      try { ok = entry.validate() !== false; } catch { ok = false; }
      if (ok) continue;
      const error = new Error('preview-context-changed');
      error.reason = 'preview-context-changed';
      releaseEntry(entry);
      dropped.set(entry.id, error);
      tails.delete(entry.id);
      statusCache.delete(entry.id);
      emit();
    }
  }
  function pushNow() {
    dropInvalidClaims();
    const winner = pickWinner();
    if (!winner || !session || (snapshot.state !== 'live' && snapshot.state !== 'reconnecting')) return;
    // A new claim can win a tick before the old route finishes closing.
    if (sessionKey !== keyOf(winner)) return;
    const frame = frameFrom(winner);
    if (frame) session.push(frame, frameTag(winner, frame));
  }
  // A new choice has just painted. Sample the existing editor immediately,
  // through its own wiring map and press check. Never start a session here.
  function patternFrameReady(press, source) {
    if (!press?.awaitingFrame || frontScreen !== 'pattern' || parked || current?.stopping
      || !session || snapshot.state !== 'live') return;
    const driver = pickWinner();
    if (!driver?.editorFollow || !driver.livePreview || driver.level !== LIGHTS_LEVEL.screen
      || snapshot.driver !== driver.id || driver.source !== source || sessionKey !== keyOf(driver)
      || driver.validate?.() !== true) return;
    const frame = frameFrom(driver);
    if (frame && pressForFrame(frame) === press) session.push(frame, frameTag(driver, frame));
  }
  function stopTimers() {
    if (pumpTimer !== null) { clearIntervalImpl(pumpTimer); pumpTimer = null; }
    if (renewTimer !== null) { clearTimeoutImpl(renewTimer); renewTimer = null; }
  }
  function dropSession() {
    stopTimers();
    session = null;
    current = null;
    sessionKey = '';
  }
  function startTimers(host) {
    stopTimers();
    pumpTimer = setIntervalImpl(pushNow, Math.round(1000 / fps));
    const token = current;
    const renew = () => {
      if (!token || token !== current || token.stopping) return;
      renewTimer = setTimeoutImpl(renew, permissionRenewMs);
      const startedAt = now();
      // A late reply can be retried only for the same foreground editor
      // that was delivering frames when this renewal started.
      const screen = frontScreen;
      const first = token && patternDelivery(token, screen);
      const renewalCurrent = first?.delivered && (link => {
        if (token !== current || token.cardId !== link.card?.id || token.bootId !== link.validatedBootId
          || token.projectId !== link.readiness?.projectId || visibility?.isHidden()) return false;
        const latest = patternDelivery(token, screen);
        return latest?.delivered && latest.stream === first.stream && latest.ackAt > first.ackAt;
      });
      void Promise.resolve().then(() => {
        if (token !== current || token.stopping || !permissionCurrent(host)) return false;
        return ensurePermission(host, { renewalCurrent, expectedCardId: token.cardId, expectedBootId: token.bootId });
      }).then(granted => {
        if (token === current && !token.stopping && granted !== false) permissionAt.set(host, startedAt);
      }).catch(() => {});
    };
    // A drawing pause can restart the pump on a grant nearly 30 seconds
    // old. Count its age toward the first 40 s interval, or the one-minute
    // grant can expire first. Never replay missed intervals after a delay.
    const age = permissionAt.has(host) ? Math.max(0, now() - permissionAt.get(host)) : 0;
    renewTimer = setTimeoutImpl(renew, Math.max(0, permissionRenewMs - age));
  }
  function cancelGrace() {
    if (graceTimer !== null) { clearTimeoutImpl(graceTimer); graceTimer = null; }
    winding = false;
  }

  function clearRetryTimer() {
    if (retryTimer !== null) { clearTimeoutImpl(retryTimer); retryTimer = null; }
  }
  function forgetRetry() {
    clearRetryTimer();
    retryDue = false;
    retryCount = 0;
  }
  // A card that restarted has forgotten the permission it gave, so none is reused.
  function forgetPermissions() {
    permissionAt.clear();
    prewarmAt.clear();
  }
  const wantsLights = () => pickWinner() !== null && !parked && snapshot.state !== 'stood-down';
  function scheduleRetry(permissionRefused = false) {
    if (retryTimer !== null || retryDue) return;
    // The first refusal of a permission is answered at once (ask again); a
    // second one backs off like any other failure.
    const delay = permissionRefused && retryCount === 0
      ? PERMISSION_RETRY_MS
      : RECONNECT_DELAYS_MS[Math.min(retryCount, RECONNECT_DELAYS_MS.length - 1)];
    retryCount += 1;
    retryTimer = setTimeoutImpl(() => {
      retryTimer = null;
      if (snapshot.state !== 'reconnecting') return;
      retryDue = true;
      void kick();
    }, delay);
  }
  // A session ended in error. While something wants the lights this is not the
  // end: say so and try again. Otherwise it is an error the owner is told about.
  function fail(error, restored = null, permissionRefused = false) {
    forgetPermissions();
    if (wantsLights()) {
      commit({ state: 'reconnecting', delivered: false, restored, error });
      scheduleRetry(permissionRefused);
      return;
    }
    forgetRetry();
    commit({ state: 'error', delivered: false, restored, error });
  }
  // A claim or takeBack while reconnecting does not wait for the timer.
  function retryAtOnce() {
    clearRetryTimer();
    retryDue = true;
  }

  function onSessionState(token, next) {
    if (token !== current || token.stopping) return;
    if (next?.frameTag?.valid) {
      if (!next.frameTag.valid()) return;
      if (next.delivered) acknowledge(token, next.frameTag);
    }
    switch (next?.state) {
      case 'superseded':
        // Another driver took over, or the last lease can't be verified.
        // Neither allows this editor to resume or cancel on its own.
        dropSession();
        forgetRetry();
        // Another browser window can be told to give the lights back; a tool in
        // this window that took them is not something to take back from.
        commit({
          state: 'stood-down', delivered: false, restored: false, otherWindow: next.otherWindow === true,
          error: next.error?.reason === 'preview-unverified' ? next.error
            : new Error(next.otherWindow === true ? 'Another Studio window took the lights' : 'Another screen took over the lights'),
        });
        break;
      case 'error':
        // Leave a reason on this exact, retired stream for its quiet timer.
        // Never infer a permission loss from a late frame or a network error.
        if (next.permissionRefused === true && token.delivery?.turn === turn) token.delivery.permissionLost = true;
        dropSession();
        fail(next.error || new Error('The card did not take the live frames'), next.restored ?? null, next.permissionRefused === true);
        break;
      case 'restored':
      case 'stopped':
        // The session ended itself (delivery stopped). A reason rides along.
        dropSession();
        if (next.error) fail(next.error, next.restored ?? null);
        else commit({ state: 'idle', delivered: false, restored: next.restored ?? null, error: null });
        break;
      case 'live':
      case 'native-look':
        // While reconnecting, only a delivered frame brings it back to live.
        if (snapshot.state === 'reconnecting' && next.delivered !== true) break;
        if (next.delivered === true) { retryCount = 0; clearRetryTimer(); }
        commit({
          state: 'live', delivered: next.delivered === true,
          stalledMs: next.delivered === true ? 0 : Number(next.stalledMs) || 0,
          ...(next.delivered === true ? { error: null } : {}),
        });
        break;
      case 'starting':
      case 'stopping':
        if (next.state === 'starting' && snapshot.state === 'reconnecting') break;
        commit({ state: next.state });
        break;
      default:
    }
  }

  async function stopSession(next = null) {
    const ending = session;
    if (!ending) return;
    const token = current;
    const changingRoute = next?.host && next.host !== token.host && next.cardId && next.projectId
      && next.cardId === token.cardId && next.projectId === token.projectId;
    const stalled = snapshot.state === 'reconnecting' || snapshot.stalledMs > 0;
    token.stopping = true;
    // The token now fences the final send. Subscribers read statusFor()
    // synchronously during the final commit. Leaving winding set until
    // afterwards held the button on Stopping until the next unrelated poll.
    winding = false;
    stopTimers();
    commit({ state: 'stopping', delivered: false });
    const stopFailed = error => {
      forgetPermissions();
      // A restarting card can answer on another address while the old
      // cancel request times out. Reacquire permission through the usual
      // start path only for that same card, project and still-wanted claim.
      // A refusal or an explicit Stop must remain visible as a failure.
      // The old address can vanish before the first stall notification.
      // Only a failed read can take that early path. A timeout in the
      // final cancel still needs evidence of an already stalled stream.
      const missedProbe = error?.reason === 'stream-release-probe-unavailable' && error.delivery === 'not-sent';
      const timedOut = ['AbortError', 'TimeoutError'].includes(error?.name) && !error.reason;
      if (changingRoute && !error?.status && (missedProbe || (stalled && timedOut))) {
        dropInvalidClaims();
        if (!parked && pickWinner() === next) {
          fail(error, false);
          return;
        }
      }
      commit({ state: 'error', delivered: false, error, restored: false });
    };
    try {
      await ending.stop('user');
      const status = ending.status();
      dropSession();
      if (status.state === 'error') stopFailed(status.error);
      else commit({ state: 'idle', delivered: false, error: null, restored: status.restored ?? null });
    } catch (error) {
      dropSession();
      stopFailed(error);
    }
  }

  async function startSession(winner) {
    const key = keyOf(winner);
    const retrying = snapshot.state === 'reconnecting';
    retryDue = false;
    // A retry keeps saying 'reconnecting' until a frame is delivered.
    if (retrying) commit({ driver: winner.id });
    else commit({ state: 'starting', driver: winner.id, delivered: false, error: null, restored: null });
    const token = { stopping: false, host: winner.host, cardId: winner.cardId, projectId: winner.projectId, bootId: winner.bootId,
      controllerGeneration: winner.controllerGeneration };
    try {
      // Other windows let go first, then the permission is in hand before the
      // session picks its route to the card. A live session of ours is never
      // reclaimed: this only runs when there is none.
      await reclaim(winner.host);
      dropInvalidClaims();
      if (parked || !keyStillWanted(key)) {
        commit({ state: 'idle', delivered: false });
        return;
      }
      if (retrying) permissionAt.delete(winner.host);
      await permissionFor(winner.host);
      dropInvalidClaims();
      const driver = pickWinner();
      if (parked) {
        commit({ state: 'idle', delivered: false });
        return;
      }
      if (!driver || keyOf(driver) !== key) {
        // The claims moved on while we were asking. Let the loop decide again.
        if (!retrying) commit({ state: 'idle', delivered: false });
        else retryDue = true;
        return;
      }
      const made = createSession({
        host: winner.host, fps,
        validateCurrent: () => keyStillWanted(key) || graceTimer !== null || winding || token.stopping,
        canRelease: () => {
          // Stop belongs to this session's original route. A verified move
          // can keep the controller generation but retire that address.
          if (driver.canRelease?.() === false) return false;
          if (token.controllerGeneration == null) return true;
          const link = controllerLink(token.cardId);
          return link?.readiness?.bootId === token.bootId && canControlCard(link)
            && cardControlGeneration(token.cardId) === token.controllerGeneration;
        },
        onStateChange: next => onSessionState(token, next),
      });
      session = made;
      current = token;
      sessionKey = key;
      const first = frameFrom(driver) || undefined;
      await made.start(first, frameTag(driver, first));
      if (current !== token) return;
      const status = made.status();
      startTimers(winner.host);
      if (retrying && snapshot.state === 'reconnecting' && status.delivered !== true) {
        commit({ driver: pickWinner()?.id ?? null });
      } else {
        if (status.delivered === true) { retryCount = 0; clearRetryTimer(); }
        commit({ state: 'live', driver: pickWinner()?.id ?? null, delivered: status.delivered === true, error: null });
      }
      armHiddenTimer();
    } catch (error) {
      if (snapshot.state === 'stood-down' && current !== token) return;
      if (current === token || session) dropSession();
      fail(error);
    }
  }

  async function settle() {
    for (let round = 0; round < 8; round += 1) {
      dropInvalidClaims();
      const winner = pickWinner();
      if (parked) return;
      if (!winner) {
        // Every claim belongs to a screen that is not in front: the lights go
        // back to the card's own look until one of them is in front again.
        if (claims.size > 0 && session) { await stopSession(); continue; }
        return;
      }
      if (snapshot.state === 'stood-down' || snapshot.state === 'error') return;
      // Between retries nothing starts until the timer, a new claim or takeBack says so.
      if (snapshot.state === 'reconnecting' && !session && !retryDue) return;
      if (session && sessionKey !== keyOf(winner)) { await stopSession(winner); continue; }
      if (!session) { await startSession(winner); continue; }
      return;
    }
  }
  const kick = () => enqueue(settle);

  function syncDriver() {
    const before = snapshot.driver;
    const winner = pickWinner();
    const driver = winner?.id ?? null;
    if (driver !== before) turn++;
    commit({ driver, ...(driver !== before ? { delivered: false } : {}) });
    return before !== snapshot.driver;
  }

  function onGraceExpired() {
    graceTimer = null;
    winding = true;
    enqueue(async () => {
      if (claims.size === 0 && session) await stopSession();
      // A pending start can have gone away without creating a session.
      if (winding) { winding = false; emit(); }
    });
  }

  function resetStoppedState() {
    if (snapshot.state === 'stood-down' || snapshot.state === 'error' || snapshot.state === 'reconnecting') {
      forgetRetry();
      dropSession();
      commit({ state: 'idle', delivered: false, error: null, restored: null });
    }
  }

  function releaseEntry(entry, { immediate = false } = {}) {
    const { id } = entry;
    if (claims.get(id) !== entry) return;
    claims.delete(id);
    if (snapshot.driver === id && snapshot.state === 'live' && current?.delivery?.turn === turn
      && !parked && !current.stopping && entry.editorFollow && entry.livePreview && entry.level === LIGHTS_LEVEL.screen
      && entry.source && acknowledged?.screen === 'pattern' && acknowledged.source === entry.source && !pickWinner()) {
      try {
        current.releasedPreview = { turn, driver: id, counts: session?.deliveryStats?.() };
      } catch { /* Missing diagnostics must never block release. */ }
    }
    statusCache.delete(id);
    tails.add(id);
    const moved = syncDriver();
    if (claims.size === 0) {
      parked = null;
      if (snapshot.state === 'stood-down' || snapshot.state === 'error' || (snapshot.state === 'reconnecting' && !session)) {
        resetStoppedState();
      } else if (session || snapshot.state === 'starting' || snapshot.state === 'stopping') {
        cancelGrace();
        // Layout tools can hand off to each other. A standalone preview
        // should send Stop as soon as the current frame has settled.
        if (immediate) onGraceExpired();
        else graceTimer = setTimeoutImpl(onGraceExpired, releaseGraceMs);
      } else if (snapshot.state !== 'idle') {
        commit({ state: 'idle' });
      }
    } else if (moved) {
      pushNow();
    }
  }

  // `screen` (a name, or a list of names) is the screen this claim belongs to.
  function claim({ id, level = LIGHTS_LEVEL.screen, getFrame, host = '', cardId = '', projectId = '', bootId = '', controllerGeneration, screen = null, source = '', validate = null, canRelease = null, livePreview = false, editorFollow = false } = {}) {
    if (id === undefined || id === null) throw new Error('A lights claim needs an id');
    const screens = screen ? [].concat(screen).map(String) : null;
    const entry = { id, level: levelNumber(level), getFrame, host, cardId, projectId, bootId, controllerGeneration, screens, source, validate, canRelease, livePreview, editorFollow, deliveredAt: null, seq: (sequence += 1), startedAt: now() };
    claims.set(id, entry);
    tails.delete(id);
    dropped.delete(id);
    statusCache.delete(id);
    parked = null;
    cancelGrace();
    // A claim made now is a deliberate act in this window, so it may take the
    // lights back after standing down or a failure.
    if (snapshot.state === 'reconnecting') retryAtOnce();
    else resetStoppedState();
    const changed = syncDriver();
    if (snapshot.state === 'idle' && !session && pickWinner()) commit({ state: 'starting' });
    if (changed) pushNow();
    emit();
    void kick();
    return {
      release(options) { releaseEntry(entry, options); emit(); if (claims.size > 0) void kick(); },
      isDriving: () => claims.get(id) === entry && snapshot.driver === id,
      // Keep the stream open, but an acknowledgement for the previous
      // picture source can never put the next one in the sending state.
      setSource(next) {
        if (claims.get(id) !== entry || entry.source === next) return;
        entry.source = next;
        if (snapshot.driver === entry.id) { turn++; commit({ delivered: false }); }
      },
      // A claim can change its level without being made again.
      setLevel(next) {
        if (claims.get(id) !== entry) return;
        const level = levelNumber(next);
        if (entry.level === level) return;
        entry.level = level;
        if (snapshot.driver === entry.id) { turn++; commit({ delivered: false }); }
        if (syncDriver()) pushNow();
        emit();
      },
    };
  }

  function takeBack() {
    parked = null;
    if (snapshot.state === 'reconnecting' && pickWinner()) retryAtOnce();
    else resetStoppedState();
    if (pickWinner() && snapshot.state === 'idle' && !session) commit({ state: 'starting' });
    return kick();
  }

  // What a control that let go of the lights should say until it is told
  // otherwise: 'stopping' while the lights are still on their way back to the
  // card, then 'restored' (or the error). While another claim keeps the
  // session alive the card's own look is not back, so the ending is
  // 'handed-over' and says nothing about restoring.
  function endingStatus() {
    if (claims.size > 0) return { state: 'handed-over', active: false, released: true, delivered: false, error: null, restored: false };
    const busy = ['starting', 'live', 'reconnecting', 'stopping'].includes(snapshot.state) || session || graceTimer !== null || winding;
    if (busy) return { state: 'stopping', active: false, released: true, delivered: false, error: null, restored: null };
    if (snapshot.state === 'error') return { state: 'error', active: false, released: true, delivered: false, error: snapshot.error, restored: false };
    if (snapshot.state === 'stood-down') return { state: 'superseded', active: false, released: true, delivered: false, error: snapshot.error, restored: false, ...(snapshot.otherWindow ? { otherWindow: true } : {}) };
    return { state: 'restored', active: false, released: true, delivered: false, error: null, restored: true };
  }

  // Stops reporting the ending of a released claim (its control went away).
  function forget(id) {
    if (claims.has(id)) return;
    dropped.delete(id);
    tails.delete(id);
    statusCache.delete(id);
  }

  // A preview claim can outlive its connection. Never credit it with a
  // previous card's frames, or those of a different tool driving the lights.
  function isFollowing(cardId) {
    const driver = claims.get(snapshot.driver);
    return Boolean(cardId && driver?.livePreview && driver.cardId === cardId
      && current?.cardId === cardId && !current.stopping && !parked && sessionKey === keyOf(driver)
      && snapshot.state === 'live' && snapshot.delivered === true);
  }

  // A delay can pause the active editor's quiet save only while its own
  // picture is on the same live stream. Callers without a screen require Patterns.
  function patternDelivery({ host, cardId, bootId, projectId, controllerGeneration }, screen = 'pattern') {
    const driver = claims.get(snapshot.driver);
    if (!cardId || !bootId || !projectId || !Number.isSafeInteger(controllerGeneration)
      || !driver?.livePreview || !driver.editorFollow || driver.level !== LIGHTS_LEVEL.screen
      || (screen !== 'pattern' && screen !== 'layout') || frontScreen !== screen
      || pickWinner() !== driver || parked || current?.stopping
      || snapshot.state !== 'live' || current?.delivery?.turn !== turn || sessionKey !== keyOf(driver)
      || driver.host !== host || driver.cardId !== cardId || driver.bootId !== bootId
      || driver.projectId !== projectId || driver.controllerGeneration !== controllerGeneration
      || acknowledged?.screen !== screen || !driver.source || acknowledged.source !== driver.source
      || driver.validate?.() !== true) return null;
    const ageMs = now() - acknowledged.ackAt;
    if (ageMs < 0 || (snapshot.delivered ? ageMs > LEAN_STALL_MS : !(snapshot.stalledMs > 0))) return null;
    const counts = session?.deliveryStats?.();
    return { stream: current.delivery, ackAt: acknowledged.ackAt, ageMs, delivered: snapshot.delivered,
      ...(counts && { counts }) };
  }

  // An installed look may take over the open design, never a wiring test
  // or another tool. A command for a different piece leaves this session alone.
  function releaseEditorForLook({ host, cardId, projectId, bootId }) {
    const driver = pickWinner();
    const sameHost = claim => host && normalizeCardHost(claim.host) === normalizeCardHost(host);
    const touches = claim => claim && ((cardId && claim.cardId === cardId) || sameHost(claim));
    if (!touches(driver) && !touches(current)) return null;
    if (!driver?.editorFollow || !driver.livePreview || driver.level !== LIGHTS_LEVEL.screen) {
      throw Object.assign(new Error('Stop the light test in Wiring or close the active lights tool first.'), { reason: 'lights-busy' });
    }
    if (!cardId || !bootId || !projectId || !sameHost(driver) || driver.cardId !== cardId || driver.bootId !== bootId
      || driver.projectId !== projectId || (current && (keyOf(current) !== keyOf(driver) || (current.bootId && current.bootId !== bootId)))) {
      throw Object.assign(new Error('The card or its project changed. Check the connection before choosing a look.'), { reason: 'preview-changed' });
    }
    const before = sequence;
    return suspend('installed-look').then(stopped => {
      if (!stopped || before !== sequence || current) {
        throw Object.assign(new Error('Could not stop the preview. Check the lights connection and try again.'), { reason: 'preview-stop' });
      }
      return () => before === sequence && !current;
    });
  }

  function statusFor(id, { awaitingTest = false } = {}) {
    const entry = claims.get(id);
    if (!entry && !tails.has(id) && !dropped.has(id)) { statusCache.delete(id); return null; }
    // A dropped claim and a failed Stop both belong to the previous
    // press. Keep their result for the caller that released the lights,
    // but don't let it cancel a new press while it waits for control.
    if (!entry && awaitingTest) return null;
    let next;
    if (!entry && dropped.has(id)) {
      next = { state: 'error', active: false, released: true, delivered: false, deliveredAt: null, error: dropped.get(id), restored: false };
    } else if (!entry) {
      next = endingStatus();
    } else if (parked && parked.driver === id) {
      next = { state: 'superseded', active: false, delivered: false, error: parked.error, restored: null };
    } else if (snapshot.driver !== id) {
      next = { state: 'waiting', active: false };
    } else {
      let state = STATUS_STATE[snapshot.state] || 'starting';
      let delivered = snapshot.delivered;
      // This claim wants another card or project than the live session has.
      if (snapshot.state === 'live' && sessionKey && sessionKey !== keyOf(entry)) { state = 'starting'; delivered = false; }
      // How long a live stream has gone without a delivered frame, or 0.
      const stalledMs = state === 'live' && delivered !== true ? snapshot.stalledMs : 0;
      next = {
        state, active: state === 'live', delivered, error: snapshot.error, restored: snapshot.restored, stalledMs,
        ...(delivered === true && entry.deliveredAt !== null ? { deliveredAt: entry.deliveredAt } : {}),
        ...(state === 'superseded' && snapshot.otherWindow ? { otherWindow: true } : {}),
      };
    }
    const previous = statusCache.get(id);
    if (previous && Object.keys(next).length === Object.keys(previous).length
        && Object.keys(next).every(field => previous[field] === next[field])) return previous;
    statusCache.set(id, next);
    return next;
  }

  // Lets go of the lights on purpose: the session stops (the card's own look
  // resumes) and the claims stay, parked, until the next claim() or takeBack().
  function suspend(reason = 'suspend') {
    cancelGrace();
    clearHiddenTimer();
    forgetRetry();
    parked = { reason, driver: snapshot.driver, error: letGoError(reason) };
    return enqueue(async () => {
      winding = false;
      if (session) await stopSession();
      if (reason === 'installed-look' && snapshot.state === 'error') return false;
      dropSession();
      commit({ state: 'idle', driver: null, delivered: false, error: null, restored: null });
      emit();
      return true;
    });
  }

  // The screen the owner is looking at. Claims for other screens park (the
  // session stops and the card plays its own look) and resume when their
  // screen is in front again.
  function setFrontScreen(name) {
    const next = name ? String(name) : null;
    if (next === frontScreen) return;
    frontScreen = next;
    syncDriver();
    if (snapshot.state === 'reconnecting' && !session) retryAtOnce();
    pushNow();
    emit();
    void kick();
  }

  // Ask for the permission ahead of the first claim. Sends nothing to the lights.
  function prewarm({ host = '' } = {}) {
    const last = prewarmAt.get(host);
    if (last !== undefined && now() - last < permissionFreshMs) return Promise.resolve();
    prewarmAt.set(host, now());
    return permissionFor(host).catch(() => {});
  }

  function clearHiddenTimer() {
    if (hiddenTimer !== null) { clearTimeoutImpl(hiddenTimer); hiddenTimer = null; }
  }
  // Nobody is looking: after a few minutes hidden the lights are let go.
  function armHiddenTimer() {
    if (!visibility || hiddenTimer !== null || !visibility.isHidden() || snapshot.state !== 'live') return;
    hiddenTimer = setTimeoutImpl(() => {
      hiddenTimer = null;
      if (visibility.isHidden() && (session || ['live', 'starting', 'reconnecting'].includes(snapshot.state))) void suspend('hidden');
    }, hiddenLetGoMs);
  }
  if (visibility) {
    visibility.subscribe(() => {
      if (visibility.isHidden()) armHiddenTimer();
      else clearHiddenTimer();
    });
  }

  const director = {
    claim,
    takeBack,
    suspend,
    prewarm,
    setFrontScreen,
    getFrontScreen: () => frontScreen,
    getState: () => snapshot,
    frameEvidence: id => id && acknowledged?.cardId === id ? acknowledged : null,
    patternDelivery,
    patternFrameReady,
    afterNextEditorFrame,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    statusFor,
    isFollowing,
    releaseEditorForLook,
    forget,
    // Resolves when the work queued so far has finished.
    whenSettled: () => chain,
  };
  registerLightsHolder({
    // Held only while a claim of the screen in front is the one driving.
    isHeld: () => ['starting', 'live', 'reconnecting'].includes(snapshot.state) && pickWinner() !== null,
    suspend,
  });
  return director;
}

let shared = null;
export const getFrameEvidence = cardId => shared?.frameEvidence(cardId) ?? null;
export function getLightsDirector() {
  if (!shared) {
    shared = createLightsDirector({
      createSession: options => createLeanLightsSession(options),
      ensurePermission: ensureLiveStreamPermission,
      // A recent permission belongs to one boot and transport. A restart
      // or re-pair can replace it while the host address stays the same.
      permissionCurrent: host => {
        if (!activeCardRequiresExactWrites()) return true;
        const authority = getActiveCardTransportAuthority(host);
        const link = getCardLinkState();
        return authority?.exactWritesRequired && authority.cardId === link.card?.id && authority.bootId === link.validatedBootId
          && authority.operationGeneration === link.operationGeneration && Boolean(authority.ownerCapability);
      },
      reclaim: host => reclaimCardFrameStreams(host),
      visibility: typeof document === 'undefined' ? null : {
        isHidden: () => document.visibilityState === 'hidden',
        subscribe: listener => { document.addEventListener('visibilitychange', listener); return () => document.removeEventListener('visibilitychange', listener); },
      },
    });
  }
  return shared;
}

// The singleton, made on first use so importing this module costs nothing.
export const lightsDirector = {
  claim: options => getLightsDirector().claim(options),
  takeBack: () => getLightsDirector().takeBack(),
  setFrontScreen: name => getLightsDirector().setFrontScreen(name),
  getFrontScreen: () => getLightsDirector().getFrontScreen(),
  suspend: reason => getLightsDirector().suspend(reason),
  prewarm: options => getLightsDirector().prewarm(options),
  getState: () => getLightsDirector().getState(),
  subscribe: listener => getLightsDirector().subscribe(listener),
  statusFor: (id, options) => getLightsDirector().statusFor(id, options),
  forget: id => getLightsDirector().forget(id),
  whenSettled: () => getLightsDirector().whenSettled(),
};
