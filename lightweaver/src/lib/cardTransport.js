import { cardHostToUrl, isLocalCardHost, normalizeCardHost, recordStatusRead, rememberCardHost, rememberVerifiedPairedCardHost, writeStoredCardHost } from './cardConnection.js';
import {
  cardRequiresExactWrites,
  normalizeCardIdentity,
  noteVerifiedCardReply,
  persistCardIdentity,
  readPersistedCardIdentity,
  refreshExpectedCardFirmware,
} from './cardIdentity.js';
import { cardWriteError, exactCardWriteRequest, isCardMutation, supportsExactCardWrites } from './cardExactWrites.js';
import { observePreviewRequest, readFrameReply, waitForFrameHeaders } from './previewRequestTiming.js';
import { classifyCardReadiness, isDifferentCardMismatch } from './cardReadiness.js';
import { getSharedCardLink, isCardLinkUserDisconnected, sameLayoutBackupSelection, sameRestartLayout } from './cardLink.js';
import { allowLanProbes } from './usbInspection.js';
import { currentCardSwitch } from './cardSwitch.js';
import {
  canControlCard, canReadWithoutControl, cardControlBinding, cardControlGeneration, controllerCapable, controllerForCommand,
  controllerAwaitingReboot, holdConfigCommand, knownController, withControllerHeaders,
} from './cardController.js';

// Re-exported so callers that need to know WHETHER a persisted identity
// exists (not just pass one through as `expectedCardId`, which
// `connectCardTransport` already defaults on its own) don't have to import
// cardIdentity.js directly. lw-pattern.jsx's F20/F21 first-tap probe is the
// first caller: it needs to tell "no identity to probe with" apart from
// "haven't asked yet" before deciding whether to force the bridge.
export { readPersistedCardIdentity, supportsExactCardWrites };

export const CARD_TRANSPORTS = Object.freeze({
  DIRECT: 'direct-lna',
  LOCAL: 'local-origin',
  BRIDGE: 'legacy-bridge',
});

let activeTransportAuthority = null;
const transportAcquisitionFlights = new Map();

export function getActiveCardTransportAuthority(host = '') {
  const authority = activeTransportAuthority;
  if (!authority || authority.revoked) return null;
  const expectedHost = normalizeCardHost(host || authority.host);
  return normalizeCardHost(authority.host) === expectedHost ? authority : null;
}

export function revokeActiveCardTransportAuthority() {
  activeTransportAuthority?.revoke?.();
  activeTransportAuthority = null;
}

// The new card may already be connected while the previous project is still
// open. Allow reads and verification, but no commands from that old screen.
const waitingForProject = cardId => currentCardSwitch()?.cardId === cardId && Boolean(cardId);
const switchingError = () => cardWriteError('card-switching', 'Wait for the new piece to open before changing its lights.');

// Capture the target before any asynchronous verification or command preparation.
export function captureCardMutation(host, expectedCardId = '') {
  const paired = readPersistedCardIdentity();
  const exactWritesRequired = paired?.exactWritesRequired === true || cardRequiresExactWrites(paired?.id);
  const cardId = expectedCardId || paired?.id || '';
  const state = exactWritesRequired || knownController(cardId) ? getSharedCardLink().getState() : {};
  return {
    host: normalizeCardHost(host),
    cardId,
    pairedCardId: paired?.id || '',
    pickerSelectionId: paired?.pickerSelectionId || '',
    bootId: state.validatedBootId || '',
    operationGeneration: state.operationGeneration,
    exactWritesRequired,
    ...(knownController(cardId) ? { controlGeneration: cardControlGeneration(cardId), controlBinding: cardControlBinding(state) } : {}),
    ...(waitingForProject(expectedCardId || paired?.id) ? { switching: true } : {}),
  };
}

// Raw HTTP clients still handle their own response and timeout semantics.
export function fetchCardMutation(url, init, fetchImpl = globalThis.fetch, binding) {
  const host = normalizeCardHost(new URL(url).host);
  const captured = binding || captureCardMutation(host);
  return dispatchCardMutation(url, init, fetchImpl, captured, host);
}

function dispatchCardMutation(url, init, fetchImpl, captured, host, proof) {
  if (captured.switching || waitingForProject(captured.cardId)) throw switchingError();
  const paired = readPersistedCardIdentity();
  const exactRequiredNow = paired?.exactWritesRequired === true || cardRequiresExactWrites(captured.cardId);
  if ((paired?.id || '') !== captured.pairedCardId || (paired?.pickerSelectionId || '') !== captured.pickerSelectionId
    || (exactRequiredNow && paired?.id !== captured.cardId)) {
    throw cardWriteError('wrong-card', 'The selected Lightweaver card changed before this write.');
  }
  const state = getSharedCardLink().getState();
  const exact = captured.exactWritesRequired || exactRequiredNow;
  if (exact && (!captured.exactWritesRequired || !captured.bootId || state.state !== 'connected-direct'
    || normalizeCardHost(state.host) !== host || captured.host !== host
    || state.card?.id !== captured.cardId || state.validatedBootId !== captured.bootId
    || state.operationGeneration !== captured.operationGeneration || !supportsExactCardWrites(state.readiness))) {
    throw cardWriteError('transport-revoked', 'Reconnect the selected Lightweaver card before writing.');
  }
  if (knownController(captured.cardId) || controllerCapable(state)) {
    if (state.card?.id !== captured.cardId || normalizeCardHost(state.host) !== host || captured.host !== host
      || (captured.controlBinding != null && captured.controlBinding !== cardControlBinding(state))) {
      throw cardWriteError('binding-changed', 'The card or its project changed before this command.');
    }
    if (proof === undefined) {
      if (captured.controlGeneration != null && captured.controlGeneration !== cardControlGeneration(captured.cardId)) {
        throw cardWriteError('controller-changed', 'Control changed before this command.');
      }
      const { controllerIntent, ...request } = init;
      return controllerForCommand(state, new URL(url).pathname, { signal: init.signal, fetchImpl, screen: controllerIntent })
        .then(grant => dispatchCardMutation(url, request, fetchImpl, captured, host, grant));
    }
    proof?.verify(state);
    init = withControllerHeaders(init, proof);
  }
  const request = exact ? exactCardWriteRequest(url, init, captured) : { url, init };
  const send = () => fetchImpl(request.url, exact ? { ...request.init, targetAddressSpace: 'local' } : request.init);
  if (proof && init.method === 'POST') {
    const finish = proof.holdActivation?.(init.body) || (new URL(url).pathname === '/api/config' ? holdConfigCommand(proof) : null);
    if (finish) return postHeldWrite(proof, init.body, send, finish);
  }
  const response = send();
  return proof ? Promise.resolve(response).then(reply => {
    if (reply.ok && !reply.redirected) {
      // Keep the raw response readable by the caller. A bare HTTP 200
      // isn't an acknowledgement from the card that it will restart.
      if (init.method === 'POST' && String(url).endsWith('/api/reboot') && typeof reply.clone === 'function') {
        return reply.clone().json().then(receipt => {
          proof.accepted(init.body, receipt);
          return reply;
        }, () => reply);
      }
      proof.accepted(init.body);
    }
    return reply;
  }) : response;
}

async function postHeldWrite(proof, body, send, finish) {
  let outcome;
  try {
    const response = await send();
    if (!response.ok) outcome = response;
    else if (!response.redirected) {
      // Preserve the original body for the save's own verification.
      outcome = response.clone ? await response.clone().json().catch(() => null) : response;
      if (outcome?.ok === true) proof.accepted(body, outcome);
    }
    return response;
  } catch (error) {
    outcome = error;
    throw error;
  } finally { finish(outcome); }
}

function ownerSessionId() {
  try { return globalThis.crypto?.randomUUID?.() || `owner-${Date.now()}-${Math.random()}`; }
  catch { return `owner-${Date.now()}-${Math.random()}`; }
}

export function cardLocalStudioUrl(host = '') {
  const normalized = normalizeCardHost(host);
  if (!isLocalCardHost(normalized)) throw new TypeError('A local Lightweaver card host is required.');
  return `${cardHostToUrl(normalized)}/studio/`;
}

function failure(reason, host, details = {}) {
  return Object.freeze({
    connected: false,
    reason,
    host,
    ...details,
    recovery: Object.freeze({ localStudioUrl: cardLocalStudioUrl(host) }),
  });
}

/**
 * The one reason that means "the card is fine, its boot identity moved".
 *
 * A reboot — Recover lights' `restartCard`, a firmware update, a power cycle —
 * gives the card a new bootId, which is exactly the fact an authority pins. An
 * anonymous refusal here reached the owner as "the card did not answer in
 * time" about a card that was healthy and back on the network.
 */
export const CARD_RESTARTED_REASON = 'card-restarted';

const AUTHORITY_ERROR_MESSAGES = Object.freeze({
  [CARD_RESTARTED_REASON]: 'The card restarted, so this transport authority no longer matches it.',
});

const DEFAULT_AUTHORITY_ERROR_MESSAGE = 'Card transport authority was revoked and must be revalidated.';

function authorityError(reason = 'transport-revoked', details = {}) {
  const error = new Error(AUTHORITY_ERROR_MESSAGES[reason] || DEFAULT_AUTHORITY_ERROR_MESSAGE);
  error.reason = reason;
  // Whether the card was actually spoken to. A refusal raised BEFORE the fetch
  // means nothing was sent, so re-acquiring and sending once is not a duplicate
  // write; a refusal raised after the reply arrived means the command landed.
  error.requestSent = Boolean(details.requestSent);
  return error;
}

async function parseJsonResponse(response) {
  if (!response?.ok) {
    const error = new Error(`Card returned HTTP ${response?.status || 0}.`);
    error.reason = 'http';
    error.status = Number(response?.status || 0);
    try {
      const details = await response.json();
      error.details = details;
      error.code = details?.reason || details?.code || details?.error || '';
      const cardMessage = [details?.message, details?.detail, details?.error]
        .find(value => typeof value === 'string' && value.trim());
      if (cardMessage) error.message = cardMessage.trim().slice(0, 240);
      if (details?.currentHead) error.currentHead = details.currentHead;
    } catch { /* an HTTP status remains sufficient evidence */ }
    throw error;
  }
  return response.json();
}

function exactStatus(status, { expectedCardId = '', host = '' } = {}) {
  const observed = normalizeCardIdentity(status || {}, host);
  const observedCardId = String(observed?.id || status?.cardId || '').trim();
  const observedCard = observedCardId ? {
    id: observedCardId,
    firmwareVersion: observed.firmwareVersion,
    buildNumber: observed.buildNumber,
    buildId: observed.buildId,
  } : null;
  if (!observedCardId) return { ok: false, reason: 'identity-missing', observedCardId: '', observedCard };
  if (expectedCardId && observedCardId !== expectedCardId) return { ok: false, reason: 'wrong-card', observedCardId, observedCard };
  const classified = classifyCardReadiness(status || {}, {
    expectedCard: expectedCardId ? { id: expectedCardId } : null,
  });
  // Only a DIFFERENT card id is a wrong card. The expectation above carries the
  // id alone on purpose — this transport pins identity, never firmware — so a
  // card that came back on a newer build is the same card and connects (F13).
  if (isDifferentCardMismatch(classified)) return { ok: false, reason: 'wrong-card', observedCardId, observedCard };
  if (!classified.contractSupported || !classified.identityValid || !classified.bootId) {
    return {
      ok: false,
      reason: classified.identityValid && observed.firmwareVersion && observed.buildId
        ? 'firmware-incompatible'
        : 'identity-missing',
      observedCardId,
      observedCard,
    };
  }
  return { ok: true, card: observed, bootId: classified.bootId, readiness: status };
}

/**
 * Which fact stopped matching, named.
 *
 * Boot is checked before the operation generation deliberately: a reboot bumps
 * both (cardLink mints a new generation the moment it sees a changed bootId),
 * and the reboot is the cause. Reporting the generation would hide the one
 * condition a caller can actually recover from.
 */
function snapshotDivergence(expected, observed) {
  if (expected.host !== observed.host) return 'transport-revoked';
  if (expected.cardId !== observed.cardId) return 'transport-revoked';
  if (expected.ownerSessionId !== observed.ownerSessionId) return 'transport-revoked';
  if (expected.bootId !== observed.bootId) return CARD_RESTARTED_REASON;
  if (expected.operationGeneration !== observed.operationGeneration) return 'transport-revoked';
  return '';
}

function sameSnapshot(left, right) {
  return snapshotDivergence(left, right) === '';
}

// Keep the one read permission private to this lookup. It must never advance
// the editor's head or supply a capability for playback or a later write.
function startupLayoutReader(options, readCurrent, reserve) {
  const temporary = createTransportAuthority(options);
  const { projectId, projectHead } = options.status;
  let asked = false;
  return Object.freeze({
    ...temporary.snapshot(), readiness: options.status, readOnlyPermission: true,
    ownerCapabilityExpectedHead: projectHead,
    get ownerCapability() { return readCurrent() ? temporary.ownerCapability : ''; },
    issueOwnerCapability({ commissioningProof, signal }) {
      if (asked || !readCurrent()) throw authorityError('transport-revoked');
      asked = true;
      reserve();
      return temporary.issueOwnerCapability({ commissioningProof, signal, expectedProjectHead: projectHead,
        layoutRead: true, readCurrent });
    },
    request(path, { headers, signal, method = 'GET' }) {
      if (method !== 'GET' || !readCurrent() || !temporary.readOnlyPermission
        || (path !== '/api/projects/list' && path !== `/api/projects/read?id=${encodeURIComponent(projectId)}`)) {
        throw authorityError('transport-revoked');
      }
      return temporary.request(path, { headers, signal });
    },
  });
}

export function createTransportAuthority({
  transport,
  host,
  status,
  card,
  link,
  fetchImpl,
  ownerCapability = '',
  rejectRedirects = false,
}) {
  const normalizedHost = normalizeCardHost(host);
  const session = ownerSessionId();
  const initialState = link?.getState?.() || {};
  const immutableSnapshot = Object.freeze({
    host: normalizedHost,
    cardId: String(card?.id || status?.cardId || ''),
    bootId: String(status?.bootId || initialState.validatedBootId || ''),
    ownerSessionId: session,
    operationGeneration: Number(initialState.operationGeneration || 0),
    projectHead: String(status?.projectHead || ''),
  });
  const selectedAtCreation = readPersistedCardIdentity();
  const exactWritesRequired = selectedAtCreation?.exactWritesRequired === true || cardRequiresExactWrites(immutableSnapshot.cardId);
  let revoked = false;
  let revocationReason = '';
  let capability = String(ownerCapability || '');
  let capabilityExpectedHead = null;
  let capabilityExpiresAt = 0;
  let capabilityGeneration = cardControlGeneration(immutableSnapshot.cardId);
  let permissionRequest = 0;
  let readOnlyPermission = false;
  const liveLink = () => {
    const state = link?.getState?.();
    return state?.readiness ? state : { host: normalizedHost, card, readiness: status };
  };
  const fenced = () => knownController(immutableSnapshot.cardId) || controllerCapable(liveLink()) || !!status?.capabilities?.controllerLease;
  const capabilityCurrent = () => !revoked && capability && Date.now() < capabilityExpiresAt;
  const permissionCurrent = () => capabilityCurrent()
    && (!fenced() || (capabilityGeneration === cardControlGeneration(immutableSnapshot.cardId)
      && (canControlCard(liveLink()) || (readOnlyPermission && canReadWithoutControl(liveLink())))));
  const currentSnapshot = () => {
    const state = link?.getState?.() || initialState;
    return {
      host: normalizeCardHost(state.host || normalizedHost),
      cardId: String(state.card?.id || immutableSnapshot.cardId),
      bootId: String(state.validatedBootId || state.readiness?.bootId || immutableSnapshot.bootId),
      ownerSessionId: session,
      operationGeneration: Number(state.operationGeneration || 0),
    };
  };
  const assertCurrent = ({ requestSent = false } = {}) => {
    const divergence = revoked
      ? (revocationReason || 'transport-revoked')
      : snapshotDivergence(immutableSnapshot, currentSnapshot());
    if (!divergence) return;
    revoked = true;
    revocationReason = divergence;
    throw authorityError(divergence, { requestSent });
  };
  const baseUrl = transport === CARD_TRANSPORTS.LOCAL ? '' : cardHostToUrl(normalizedHost);
  const doFetch = fetchImpl || globalThis.fetch;
  // Only the normal link check can validate a restart. Move it forward
  // on this selection when a frame is refused or its owner read sees
  // the new boot. Neither observation allows us to replay a write.
  const checkStreamRestart = () => {
    if (currentCardSwitch()) return;
    const current = link?.getState?.();
    const selected = readPersistedCardIdentity();
    if (current?.state === 'connected-direct' && sameSnapshot(immutableSnapshot, currentSnapshot())
      && current.card?.id === immutableSnapshot.cardId && current.validatedBootId === immutableSnapshot.bootId
      && current.readiness?.bootId === immutableSnapshot.bootId && current.readiness.projectId === status.projectId
      && selected?.id === immutableSnapshot.cardId && selectedAtCreation?.id === selected.id
      && (selected.pickerSelectionId || '') === (selectedAtCreation.pickerSelectionId || '')) {
      link.checkForController?.(current);
    }
  };
  const request = async (path, init = {}, newerFrame) => {
    assertCurrent();
    if (waitingForProject(immutableSnapshot.cardId) && isCardMutation(path, init.method) && path !== '/api/owner/capability') throw switchingError();
    if (typeof doFetch !== 'function') throw new TypeError('fetch is unavailable');
    const headers = { Accept: 'application/json', ...(init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers || {}) };
    let body = init.body;
    const packedPreview = transport === CARD_TRANSPORTS.DIRECT && typeof newerFrame === 'function'
      && !Object.hasOwn(init, 'cache') && status?.cardId === immutableSnapshot.cardId && status?.bootId === immutableSnapshot.bootId
      && body?.cardId === immutableSnapshot.cardId && body?.bootId === immutableSnapshot.bootId
      && body.start === 0 && body.lwPhysical === 1
      && (body.solidRgb === undefined
        ? typeof body.rgbBase64 === 'string' && body.rgbBase64.length > 0
        : typeof body.solidRgb === 'string' && /^[0-9A-F]{6}$/.test(body.solidRgb)
          && Number.isSafeInteger(body.pixelCount) && body.pixelCount > 0 && body.pixelCount <= 640
          && !Object.hasOwn(body, 'rgbBase64') && !Object.hasOwn(body, 'pixels') && !Object.hasOwn(body, 'seg'));
    if (body && typeof body === 'object' && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body) && typeof body !== 'string') {
      headers['Content-Type'] ||= 'application/json';
      body = JSON.stringify(body);
    }
    const url = `${baseUrl}${path}`;
    const fetchInit = {
      cache: 'no-store', credentials: 'omit', targetAddressSpace: transport === CARD_TRANSPORTS.DIRECT ? 'local' : undefined,
      ...init, headers, body,
      ...(rejectRedirects ? { redirect: 'error' } : {}),
    };
    let controller;
    if (fenced() && (isCardMutation(path, init.method) || new Headers(headers).has('X-Lightweaver-Capability'))) {
      const current = liveLink();
      if (current.card?.id !== immutableSnapshot.cardId || current.readiness?.bootId !== immutableSnapshot.bootId
        || normalizeCardHost(current.host) !== normalizedHost) throw authorityError('transport-revoked');
      const projectRead = !isCardMutation(path, init.method) && /^\/api\/projects\/(list|read)\b/.test(path);
      const reading = (path === '/api/owner/capability' && init.layoutRead) || (readOnlyPermission && projectRead);
      if (!reading || !canReadWithoutControl(current)) {
        controller = await controllerForCommand(current, path, { signal: init.signal, fetchImpl: doFetch, screen: init.controllerIntent,
          layoutRead: reading || projectRead });
      }
      assertCurrent();
      if (!reading && waitingForProject(immutableSnapshot.cardId)) throw switchingError();
      controller?.verify(liveLink());
    }
    delete fetchInit.controllerIntent;
    delete fetchInit.layoutRead;
    delete fetchInit.afterFrameRefusal;
    const paired = readPersistedCardIdentity();
    const exactWrite = isCardMutation(path, init.method)
      && (exactWritesRequired || paired?.exactWritesRequired === true || cardRequiresExactWrites(immutableSnapshot.cardId));
    if (exactWrite && (!exactWritesRequired || !supportsExactCardWrites(status) || paired?.id !== immutableSnapshot.cardId
      || (paired?.pickerSelectionId || '') !== (selectedAtCreation?.pickerSelectionId || ''))) {
      throw authorityError('transport-revoked');
    }
    const guarded = withControllerHeaders(fetchInit, controller);
    const request = exactWrite ? exactCardWriteRequest(url, guarded, immutableSnapshot) : { url, init: guarded };
    const started = Date.now();
    const layoutCommit = exactWrite && init.method === 'POST' && controller?.holdLayoutCommit?.(init.body);
    const finish = controller?.holdActivation?.(init.body)
      || (controller && path === '/api/config' && init.method === 'POST' ? holdConfigCommand(controller) : null);
    const observe = request.init.method !== 'POST' ? null
      : path === '/api/stream/frame' ? observePreviewRequest('frame', immutableSnapshot)
        : path === '/api/owner/capability' ? observePreviewRequest('permission', immutableSnapshot) : null;
    let outcome, response, requestError, awaitingFrameReply = false;
    try {
      const exactFrame = exactWrite && path === '/api/stream/frame' && request.init.method === 'POST';
      // Allow the browser to reuse its CORS preflight for replaceable frames.
      // Every frame still gets its own POST and the card's no-store reply.
      if (exactFrame && packedPreview && request.init.credentials === 'omit' && request.init.redirect === 'error') {
        request.init.cache = 'default';
      }
      const clearWait = exactFrame && typeof newerFrame === 'function' && waitForFrameHeaders(request.init, newerFrame);
      try {
        const pending = doFetch(request.url, request.init);
        // Only a rejection while awaiting this exact frame counts. A
        // synchronous setup failure says nothing about a missing reply.
        awaitingFrameReply = exactFrame;
        response = await pending;
        awaitingFrameReply = false;
      } finally { if (clearWait) clearWait(); }
      if (rejectRedirects && response.redirected) throw authorityError('transport-revoked');
      const result = exactFrame && response?.ok
        ? await readFrameReply(response, request.init.signal)
        : await parseJsonResponse(response);
      assertCurrent({ requestSent: true });
      if (layoutCommit) {
        const selected = readPersistedCardIdentity();
        if (selected?.id !== paired.id || (selected.pickerSelectionId || '') !== (paired.pickerSelectionId || '')) {
          throw authorityError('transport-revoked', { requestSent: true });
        }
      }
      if (controller && controller.generation !== cardControlGeneration(immutableSnapshot.cardId)) {
        throw authorityError('controller-changed', { requestSent: true });
      }
      if (!layoutCommit && result?.ok !== false && (!result?.head || result.head === init.body?.contentHash)) controller?.accepted(init.body, result);
      if (path === '/api/status' && result?.cardId === immutableSnapshot.cardId && result.bootId === immutableSnapshot.bootId) {
        noteVerifiedCardReply(normalizedHost, result.cardId, started);
      } else if (init.afterFrameRefusal && exactWritesRequired && path === '/api/status'
        && (init.method || 'GET') === 'GET' && result?.cardId === immutableSnapshot.cardId
        && typeof result.bootId === 'string' && result.bootId && result.bootId !== immutableSnapshot.bootId) {
        checkStreamRestart();
      }
      outcome = result;
      return result;
    } catch (error) {
      requestError = error;
      outcome = error;
      if (exactWrite && ['wrong-card', 'card-restarted'].includes(error.code)) {
        const firstRefusal = !revoked;
        revoked = true;
        revocationReason = error.code;
        error.reason = error.code;
        error.requestSent = true;
        if (firstRefusal && (path === '/api/stream/frame' || path === '/api/stream/lease') && request.init.method === 'POST'
          && error.status === 409 && error.code === CARD_RESTARTED_REASON) checkStreamRestart();
      }
      throw error;
    } finally {
      observe?.(requestError, !!response, request.init.signal, awaitingFrameReply);
      finish?.(outcome);
      if (layoutCommit) layoutCommit(outcome, liveLink());
    }
  };
  const authority = {
    connected: true,
    transport,
    card,
    readiness: status,
    ...immutableSnapshot,
    exactWritesRequired,
    get ownerCapability() { return permissionCurrent() ? capability : ''; },
    // A restart receipt parks normal access before the sender gets the reply.
    // Confirm only the original grant, without releasing it for other writes.
    holdsRestartPermission(value) {
      return Boolean(value === capability && !readOnlyPermission && capabilityCurrent()
        && capabilityGeneration === cardControlGeneration(immutableSnapshot.cardId) && controllerAwaitingReboot(liveLink()));
    },
    get readOnlyPermission() { return readOnlyPermission; },
    get ownerCapabilityRemainingMs() { return permissionCurrent() ? Math.max(0, capabilityExpiresAt - Date.now()) : 0; },
    get ownerCapabilityExpectedHead() { return capabilityExpectedHead; },
    get revoked() { return revoked; },
    snapshot: () => immutableSnapshot,
    request,
    async stop() {
      if (revoked) return false;
      await request('/api/control', { method: 'POST', body: { cancelStream: true, blackout: true } });
      revoked = true;
      return true;
    },
    async revalidate({ signal } = {}) {
      signal?.throwIfAborted();
      assertCurrent();
      const response = await doFetch(`${baseUrl}/api/status`, {
        method: 'GET', cache: 'no-store', credentials: 'omit', signal,
        targetAddressSpace: transport === CARD_TRANSPORTS.DIRECT ? 'local' : undefined,
        ...(rejectRedirects ? { redirect: 'error' } : {}),
      });
      if (rejectRedirects && response.redirected) throw authorityError('transport-revoked');
      const nextStatus = await parseJsonResponse(response);
      signal?.throwIfAborted();
      if (rejectRedirects) assertCurrent();
      const exact = exactStatus(nextStatus, { expectedCardId: immutableSnapshot.cardId, host: normalizedHost });
      // A live probe answering as the wrong card, or not answering as a valid
      // card at all, is a genuine identity problem: keep the vocabulary
      // `exactStatus` already produces for a first connect (`wrong-card`,
      // `identity-missing`, `firmware-incompatible`) rather than inventing a
      // new word for it.
      if (!exact.ok) {
        revoked = true;
        revocationReason = exact.reason;
        throw authorityError(exact.reason);
      }
      // Otherwise the only fact this live probe can still disagree with the
      // pinned authority on is the boot id — run it through the same
      // divergence classifier `request()` uses so a reboot is named
      // `card-restarted` here too, the one vocabulary this ticket exists to
      // consolidate. Every other field is pinned to the authority's own
      // values, so this can only ever resolve to '' or CARD_RESTARTED_REASON.
      const divergence = snapshotDivergence(immutableSnapshot, {
        host: normalizedHost,
        cardId: String(exact.card?.id || ''),
        ownerSessionId: immutableSnapshot.ownerSessionId,
        bootId: exact.bootId,
        operationGeneration: immutableSnapshot.operationGeneration,
      });
      if (divergence) {
        revoked = true;
        revocationReason = divergence;
        throw authorityError(divergence);
      }
      return nextStatus;
    },
    // A layout commit can advance the head without replacing this transport.
    // Once its grant expires, use the newer head only for this verified read.
    layoutReadBinding(selection) {
      const observed = selection?.readiness;
      const head = observed?.projectHead;
      if (!head || head === immutableSnapshot.projectHead || permissionCurrent()) return null;
      // A first config can move the fingerprint placeholder on this boot.
      // It is permission to check for an empty store, never a layout receipt.
      const checkEmpty = head === observed.projectFingerprint
        && (!immutableSnapshot.projectHead || immutableSnapshot.projectHead === status.projectFingerprint)
        && (!capabilityExpectedHead || capabilityExpectedHead === immutableSnapshot.projectHead);
      const expected = {
        ...immutableSnapshot, projectId: observed.projectId, projectRevision: observed.projectRevision,
        projectFingerprint: observed.projectFingerprint, disconnectGeneration: selection.disconnectGeneration,
      };
      const restart = !checkEmpty && transport === CARD_TRANSPORTS.DIRECT && !permissionRequest && !capability
        && selectedAtCreation?.id === expected.cardId && status === initialState.readiness
        && sameRestartLayout(initialState, selection) && sameRestartLayout(initialState, liveLink())
        && canReadWithoutControl(selection);
      const generation = restart && cardControlGeneration(expected.cardId);
      let readRequest = 0;
      const readCurrent = () => {
        const live = liveLink(), copy = live.layoutBackup, paired = readPersistedCardIdentity();
        return !revoked && expected.cardId === observed.cardId && expected.bootId === observed.bootId
          && expected.operationGeneration === selection.operationGeneration
          && (!paired || paired.id === expected.cardId) && (!live.expectedCard || live.expectedCard.id === expected.cardId)
          && expected.host === selection.host && expected.projectId && expected.projectFingerprint
          && Number.isSafeInteger(expected.projectRevision) && sameLayoutBackupSelection(live, expected)
          && (paired?.id || '') === (selectedAtCreation?.id || '')
          && (paired?.pickerSelectionId || '') === (selectedAtCreation?.pickerSelectionId || '')
          && /^[a-f0-9]{64}$/.test(head) && head === live.readiness.projectHead
          && (restart ? !copy && !currentCardSwitch() && permissionRequest === readRequest && !capability
            && generation === cardControlGeneration(expected.cardId) && sameRestartLayout(initialState, live)
            && canReadWithoutControl(live)
            : checkEmpty ? copy?.cardId !== expected.cardId || copy.bootId !== expected.bootId
            : head === capabilityExpectedHead && head === copy?.verifiedHead
              && ['host', 'cardId', 'bootId', 'projectId', 'operationGeneration', 'disconnectGeneration']
                .every(key => copy[key] === expected[key]));
      };
      const binding = { head, projectId: expected.projectId, checkEmpty, readCurrent };
      if (restart) {
        // Use the usual request ordering. A newer request invalidates this
        // reader, but its temporary grant never enters the active session.
        binding.reader = startupLayoutReader({ transport, host, card, status: observed, link, fetchImpl, rejectRedirects },
          readCurrent, () => { readRequest = ++permissionRequest; });
      }
      return binding;
    },
    async issueOwnerCapability({ commissioningProof = '', expectedProjectHead = immutableSnapshot.projectHead, signal, controllerIntent, layoutRead, readCurrent } = {}) {
      assertCurrent();
      if (!String(commissioningProof).trim()) throw new Error('Existing commissioning proof or deliberate physical-pairing confirmation is required.');
      if (readCurrent && (!layoutRead || !readCurrent())) throw authorityError('transport-revoked');
      const requestId = ++permissionRequest;
      const result = await request('/api/owner/capability', {
        method: 'POST',
        controllerIntent,
        layoutRead,
        signal,
        body: {
          ...immutableSnapshot,
          expectedProjectHead: expectedProjectHead || '',
          commissioningProof: String(commissioningProof).slice(0, 160),
        },
      });
      if (readCurrent && (signal?.aborted || requestId !== permissionRequest || !readCurrent())) throw authorityError('transport-revoked');
      if (!result?.capability || result.cardId !== immutableSnapshot.cardId || result.bootId !== immutableSnapshot.bootId) {
        throw new Error('The card did not issue an exact owner capability.');
      }
      capability = String(result.capability);
      readOnlyPermission = !!layoutRead && fenced() && !canControlCard(liveLink());
      capabilityGeneration = cardControlGeneration(immutableSnapshot.cardId);
      capabilityExpectedHead = expectedProjectHead || null;
      capabilityExpiresAt = Date.now() + Math.max(1, Math.min(60000, Number(result.expiresInMs) || 60000));
      return capability;
    },
    advanceOwnerCapabilityHead(nextHead) {
      assertCurrent();
      if (!permissionCurrent()) throw authorityError('owner-capability-expired');
      capabilityExpectedHead = String(nextHead || '') || null;
      return capabilityExpectedHead;
    },
    // A verified bridge can replace a direct route to the same live boot.
    // Retire only this handle. A reboot has a separate, named recovery path.
    retireSupersededRoute() {
      if (revoked) return true;
      return snapshotDivergence(immutableSnapshot, currentSnapshot()) === 'transport-revoked' && authority.revoke();
    },
    revoke() { revoked = true; revocationReason ||= 'transport-revoked'; capability = ''; capabilityExpiresAt = 0; return true; },
    watch(listener) {
      if (!link?.subscribe) return () => {};
      return link.subscribe(() => {
        if (revoked) return;
        const divergence = snapshotDivergence(immutableSnapshot, currentSnapshot());
        if (divergence) {
          revoked = true;
          revocationReason = divergence;
          listener?.({ type: 'revoked', reason: 'authority-changed' });
        }
      });
    },
  };
  return Object.freeze(authority);
}

export async function probeCardTransport({
  host,
  expectedCardId = readPersistedCardIdentity()?.id || '',
  fetchImpl = globalThis.fetch,
  transport = CARD_TRANSPORTS.DIRECT,
  signal,
  timeoutMs = 4000,
  pinLocalHandoff = false,
  permission,
} = {}) {
  const normalizedHost = normalizeCardHost(host);
  if (!isLocalCardHost(normalizedHost)) throw new TypeError('A valid local Lightweaver card host is required.');
  const baseUrl = transport === CARD_TRANSPORTS.LOCAL ? '' : cardHostToUrl(normalizedHost);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  // The native question blocks the GET itself. Give the person time to
  // answer, then start the short device timeout as soon as access is granted.
  // Only the first cable handoff supplies this permission object.
  const waiting = pinLocalHandoff && permission?.state === 'prompt';
  const unknown = pinLocalHandoff && permission?.state === 'unknown';
  let timer = setTimeout(abort, waiting ? 45000 : unknown ? 20000 : timeoutMs);
  const answered = () => {
    if (permission.state === 'denied') abort();
    if (permission.state === 'granted') {
      clearTimeout(timer);
      timer = setTimeout(abort, timeoutMs);
    }
  };
  if (waiting) permission.addEventListener?.('change', answered);
  try {
    controller.signal.throwIfAborted();
    const started = Date.now();
    const readAt = performance.now();
    const response = await fetchImpl(`${baseUrl}/api/status`, {
      method: 'GET', cache: 'no-store', credentials: 'omit',
      signal: controller.signal,
      ...(pinLocalHandoff ? { redirect: 'error' } : {}),
      ...(transport === CARD_TRANSPORTS.DIRECT ? { targetAddressSpace: 'local' } : {}),
      // Keep this plain JSON GET CORS-safelisted for released cards.
      headers: { Accept: 'application/json' },
    });
    if (pinLocalHandoff && response.redirected) return failure('identity-missing', normalizedHost);
    const status = recordStatusRead(await parseJsonResponse(response), readAt);
    controller.signal.throwIfAborted();
    const exact = exactStatus(status, { expectedCardId, host: normalizedHost });
    if (!exact.ok) return failure(exact.reason, normalizedHost, {
      expectedCardId: String(expectedCardId || ''), observedCardId: exact.observedCardId,
      ...(exact.observedCard ? { observedCard: exact.observedCard, readiness: status } : {}),
    });
    if (expectedCardId) noteVerifiedCardReply(normalizedHost, exact.card.id, started);
    return { connected: true, host: normalizedHost, card: exact.card, readiness: status };
  } catch (cause) {
    if (cause?.reason === 'wrong-card') throw cause;
    return failure('direct-unavailable', normalizedHost, { cause });
  } finally {
    clearTimeout(timer);
    if (waiting) permission.removeEventListener?.('change', answered);
    signal?.removeEventListener('abort', abort);
  }
}

// A network error is different from a card that answered with a refusal,
// invalid JSON, or another identity. Only a missing response can be retried.
export function interruptedStatusRead(result) {
  return result?.reason === 'direct-unavailable'
    && ['TypeError', 'AbortError', 'TimeoutError'].includes(result.cause?.name);
}

// A USB hello or a verified link gives us one address. A dropped GET may
// have no reply at all. Allow one more read. Only a first cable handoff
// gets extra time for Wi-Fi to settle after USB opens. A refusal, malformed
// reply or mismatch stands, even when it answers the second read.
export async function probeKnownStation(options, stillCurrent, probe = probeCardTransport) {
  const { permission, ...target } = options;
  const read = async (retry = false) => {
    const result = await probe({
      ...target, ...(!retry && permission ? { permission } : {}),
      pinLocalHandoff: true, timeoutMs: retry && permission ? 4500 : 1800,
    });
    if (permission && result?.reason === 'direct-unavailable') {
      if (result.cause?.reason === 'http') return failure('status-http', options.host);
      if (result.cause?.name === 'SyntaxError') return failure('invalid-status', options.host);
    }
    return result;
  };
  const first = await read();
  if (!interruptedStatusRead(first) || options.signal?.aborted || !stillCurrent()) return first;
  if (permission?.state === 'denied') return first;
  if (permission?.state === 'prompt' && first.cause?.name === 'AbortError') {
    return failure('network-prompt-timeout', options.host);
  }
  await new Promise(resolve => setTimeout(resolve, 220));
  return options.signal?.aborted || !stillCurrent() || permission?.state === 'denied' ? first : read(true);
}

export function activateCardTransport(probe, {
  expectedCardId = readPersistedCardIdentity()?.id || '',
  expectedPersistedCardId = readPersistedCardIdentity()?.id || '',
  expectedPickerSelectionId = readPersistedCardIdentity()?.pickerSelectionId || '',
  fetchImpl = globalThis.fetch,
  link = getSharedCardLink(),
  transport = CARD_TRANSPORTS.DIRECT,
  ownerCapability = '',
  signal,
  acknowledge = true,
  pinLocalHandoff = false,
} = {}) {
  if (!probe.connected) return probe;
  const { host, card, readiness: status } = probe;
  const selection = readPersistedCardIdentity();
  if (signal?.aborted || isCardLinkUserDisconnected(link?.getState?.() || {})
    || (selection?.id || '') !== expectedPersistedCardId
    || (selection?.pickerSelectionId || '') !== expectedPickerSelectionId) {
    return failure('connection-superseded', host);
  }
  if (!card?.id || (expectedCardId && card.id !== expectedCardId)
    || (expectedPersistedCardId && card.id !== expectedPersistedCardId)) {
    return failure('wrong-card', host, { expectedCardId, observedCardId: card?.id });
  }
  const evidence = exactStatus(status, { host, expectedCardId: card.id });
  if (!evidence.ok) return failure(evidence.reason, host);
  if (pinLocalHandoff && (!expectedCardId || transport !== CARD_TRANSPORTS.LOCAL || !acknowledge)) {
    return failure('identity-missing', host);
  }
  if (pinLocalHandoff && classifyCardReadiness(status, { expectedCardId }).state === 'checking') {
    return failure('identity-missing', host);
  }
  if ((pinLocalHandoff || cardRequiresExactWrites(card.id)) && !supportsExactCardWrites(status)) {
    return failure('firmware-incompatible', host);
  }
  if (!acknowledge) {
    const checked = link?.getState?.();
    if (checked?.state !== 'connected-direct' || checked.host !== host || checked.card?.id !== card.id
      || checked.validatedBootId !== evidence.bootId) return failure('connection-superseded', host);
  }
  if (acknowledge) {
    const acknowledgedAt = new Date().toISOString();
    if (pinLocalHandoff) {
      if (!persistCardIdentity({ ...card, exactWritesRequired: true }, { acknowledgedAt })) {
        return failure('selection-storage-failed', host);
      }
      rememberVerifiedPairedCardHost(host, card.id);
    } else if (!expectedCardId) {
      persistCardIdentity(card, { acknowledgedAt });
      rememberCardHost(host);
      writeStoredCardHost(host);
    } else {
      refreshExpectedCardFirmware(card, { acknowledgedAt });
      rememberVerifiedPairedCardHost(host, card.id);
    }
    const paired = readPersistedCardIdentity();
    link?.dispatch?.({
      type: 'direct-status', connected: true, host, card,
      expectedCard: paired?.id === card.id ? paired : expectedCardId ? { id: expectedCardId } : card,
      allowAdopt: !expectedCardId,
      readiness: status, acknowledgedAt,
    });
  }
  revokeActiveCardTransportAuthority();
  activeTransportAuthority = createTransportAuthority({ transport, host, status, card, link, fetchImpl, ownerCapability, rejectRedirects: pinLocalHandoff });
  return activeTransportAuthority;
}

async function connectCardTransportOnce(options) {
  const paired = readPersistedCardIdentity();
  const { link, disconnectGeneration } = options;
  const probe = await probeCardTransport(options);
  if (link?.getState?.().disconnectGeneration !== disconnectGeneration) {
    return failure('connection-superseded', options.host);
  }
  return activateCardTransport(probe, {
    ...options,
    expectedPersistedCardId: paired?.id || '',
    expectedPickerSelectionId: paired?.pickerSelectionId || '',
  });
}

/**
 * Re-acquire an authority for the SAME card after its boot identity changed.
 *
 * Identity is not relaxed to recover from a restart: `expectedCardId` is
 * REQUIRED, and the fresh status probe still has to name that exact card, so a
 * different card answering at the same address is refused here exactly as it is
 * on a first connect. Without an expected id this refuses rather than probing —
 * an unattended re-acquire must never adopt whatever answers.
 */
export function reacquireCardTransportAuthority({ host, expectedCardId, ...rest } = {}) {
  const normalizedHost = normalizeCardHost(host);
  if (!isLocalCardHost(normalizedHost)) {
    return Promise.reject(new TypeError('A valid local Lightweaver card host is required.'));
  }
  const expected = String(expectedCardId || '').trim();
  if (!expected) {
    return Promise.resolve(failure('identity-missing', normalizedHost, { expectedCardId: '' }));
  }
  return connectCardTransport({ ...rest, host: normalizedHost, expectedCardId: expected });
}

function transportAcquisitionKey(host, expectedCardId, transport) {
  return `${normalizeCardHost(host)}\n${String(expectedCardId || '').trim()}\n${transport}`;
}

export function connectCardTransport(options = {}) {
  const host = normalizeCardHost(options.host);
  const link = options.link || getSharedCardLink();
  const current = link.getState();
  if (isCardLinkUserDisconnected(current)) return Promise.resolve(failure('connection-superseded', host));
  allowLanProbes();
  const expectedCardId = options.expectedCardId ?? readPersistedCardIdentity()?.id ?? '';
  // The link says 'direct' for what is 'direct-lna' here. A connection renewed
  // under the link's word could never ask for permission to stream.
  const transport = !options.transport || options.transport === 'direct' ? CARD_TRANSPORTS.DIRECT : options.transport;
  const key = `${transportAcquisitionKey(host, expectedCardId, transport)}\n${current.disconnectGeneration || 0}\n${Boolean(options.pinLocalHandoff)}`;
  const existing = transportAcquisitionFlights.get(key);
  if (existing) return existing;
  const flight = connectCardTransportOnce({
    ...options,
    host,
    expectedCardId,
    transport,
    link,
    disconnectGeneration: current.disconnectGeneration,
  }).finally(() => {
    if (transportAcquisitionFlights.get(key) === flight) {
      transportAcquisitionFlights.delete(key);
    }
  });
  transportAcquisitionFlights.set(key, flight);
  return flight;
}
