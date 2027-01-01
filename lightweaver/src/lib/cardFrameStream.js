// Card frame streamer — throttled latest-frame-wins pump that carries computed
// RGB frames (["RRGGBB", ...]) to the Lightweaver card.
//
// Two transports:
//  - bridge: the card page's postMessage relay ('frame' type, bridge protocol
//    v1) — the only path from the HTTPS Studio (CSP + mixed content block all
//    direct HTTP/WS). The card page forwards each frame into its own
//    same-origin WebSocket ws://<card>:81/ws as {seg:[{i: pixels}]}.
//  - direct: Studio itself opens ws://<host>:81/ws — only possible when the
//    page is http/file (local dev). Binary frames are IGNORED by the firmware
//    (see led-art-mapper/app/src/main.js C2 note), so this is JSON text too.
//
// Timing contract (production plan C1): default 18 fps, hard cap 24 (card
// renders ~30), latest-frame-wins when the producer outruns the wire, and
// never a >2s silent gap while active — the card's frame-source watchdog
// reverts the canvas after 2s, so an idle stream re-sends its last frame.
// Stopping releases the canvas through the EXISTING control path
// ({cancelStream:true}), not a new message type.
//
// Chunking contract: the card drops any WS payload over 4096 bytes in silence,
// which capped a frame at ~450 pixels (see frameChunking.js). A frame is now
// split into FRAME_CHUNK_MAX_PIXELS-sized chunks carrying the per-segment
// 'start' write offset the firmware already parses. Frames at or under one
// chunk serialize exactly as before, so nothing changes for small strips.
//
// Latest-frame-wins is defined at FRAME granularity, not chunk granularity.
// The pump holds one latest frame; once a frame's chunk sequence starts it
// runs to completion or failure, and a newer frame produced mid-send waits for
// the next tick. A failed chunk makes the WHOLE frame undelivered, so the next
// tick (≤1/18s) resends the NEWEST frame from chunk 0, and the keepalive
// always resends the last frame IN FULL — a half-written frame therefore
// persists at most ~FRAME_KEEPALIVE_MS, with the card's 2s watchdog as the
// last resort behind that.

import { cardNamesOtherWindow, hasStudioStreamPriority, leaseIdentityFields } from './studioStreamIdentity.js';
import { frameTimeoutDetails, interruptedFrameReply } from './previewRequestTiming.js';
import { sendCardBridgeRequest, getCardBridgeVersion } from './cardBridge.js';
import { FRAME_CHUNK_MAX_PIXELS, chunkFramePixels, frameChunkPayload } from './frameChunking.js';
import { activeCardRequiresExactWrites, guardDirectCardMutation, readPersistedCardIdentity } from './cardIdentity.js';
import {
  canPushDirectlyToCard,
  cardHostToUrl,
  normalizeCardHost,
  readStoredCardHost,
} from './cardConnection.js';
import { captureCardMutation, fetchCardMutation, getActiveCardTransportAuthority, supportsExactCardWrites } from './cardTransport.js';
import { canControlCard, cardControlGeneration, cardControllerHeaders, controllerLink } from './cardController.js';
import { applyPatternLabPreviewCalibrationToHex } from './patternLabPreviewCalibration.js';

export const DEFAULT_FRAME_FPS = 18;
export const MAX_FRAME_FPS = 24;
export const MIN_FRAME_FPS = 1;
// Re-send the latest frame if the wire has been quiet this long, so the card's
// 2s frame-source watchdog never fires mid-show. Must sit UNDER 1000ms:
// background tabs clamp setInterval to 1000ms, and a keepalive threshold above
// that would skip every other clamped tick — a 2000ms wire cadence that ties
// the watchdog exactly and flickers. At ≤900ms every clamped 1000ms tick
// re-sends, keeping the cadence at 1000ms, safely under the 2s watchdog.
export const FRAME_KEEPALIVE_MS = 850;
// Direct-WS congestion guard: past this many unsent bytes we skip the tick and
// let the next one carry the (newer) frame instead of queueing stale ones.
const WS_CONGESTION_BYTES = 8192;
// Direct websocket liveness: ask the card at most once a second while frames
// flow, and count it gone after this long without any answer.
export const WS_LIVENESS_PROBE_MS = 1000;
export const WS_LIVENESS_SILENCE_MS = 2500;
const DIRECT_FRAME_READ_MS = 6500;
// A card that just restarted can still take 9.7s to answer. Let that first
// identity reply finish. Once frames have flowed, use the shorter deadline
// so a lost socket doesn't hide a restart from the lights director.
const DIRECT_FRAME_OPEN_MS = 10_000;
export const FRAME_OWNERSHIP_CHANNEL = 'lightweaver-card-frame-owner-v1';
// Bridge protocol version whose relay forwards the per-segment 'start' offset.
// v≤2 relays build {i, id} only and keep ONE pending frame slot, so a second
// chunk would both land at pixel 0 and clobber the first — those cards get the
// first chunk plus an honest truncation signal instead.
const FRAME_CHUNK_BRIDGE_VERSION = 3;
export const PHYSICAL_FRAME_BRIDGE_VERSION = 8;
// A truncated frame is a persistent condition (every frame stays truncated
// until the card is reflashed), and health fires once per pump. Re-arm the
// one-shot notice flag at most this often so a UI can toast/log on it without
// firing 18 times a second; the boolean itself stays true in every report.
export const FRAME_TRUNCATION_NOTICE_MS = 5000;
// Re-exported so consumers can name the cap in copy ("more than 416 pixels
// live") without reaching into the chunking module themselves.
export { FRAME_CHUNK_MAX_PIXELS } from './frameChunking.js';

export function clampFrameFps(fps) {
  const value = Number(fps);
  if (!Number.isFinite(value)) return DEFAULT_FRAME_FPS;
  return Math.min(MAX_FRAME_FPS, Math.max(MIN_FRAME_FPS, value));
}

// A relay reply that means the frame did NOT reach the LEDs. Mirrors the
// pump's own classification so a chunk failure ends the frame at the transport
// instead of letting later chunks write over a card that never got chunk 0.
function bridgeReplyFailed(reply) {
  if (!reply) return false;
  return reply.ok === false
    || reply.relayed === false
    || reply.delivered === false
    || reply.wsOpen === false;
}

// Bridge transport — every send is a postMessage to the card page, which owns
// the persistent socket. Requires bridge protocol v1 on the card (the relay
// rejects unknown types on v0 firmware, which surfaces as a normal error).
export function createBridgeFrameTransport(host = '') {
  return {
    kind: 'bridge',
    async sendFrame(pixels, seg, { isCurrent = () => true, physicalOrder = false } = {}) {
      const chunks = chunkFramePixels(pixels);
      if (!chunks.length) return { ok: true };
      if (physicalOrder && getCardBridgeVersion() === 0) {
        await sendCardBridgeRequest('status', {}, { host, timeoutMs: 1500, retryOnTimeout: false });
      }
      if (physicalOrder && getCardBridgeVersion() < PHYSICAL_FRAME_BRIDGE_VERSION) {
        const error = new Error('This card page needs a firmware update to preview exact physical LED order.');
        error.reason = 'physical-frame-unsupported';
        throw error;
      }
      const segField = Number.isInteger(seg) ? { seg } : {};
      const physicalField = physicalOrder ? { lwPhysical: 1 } : {};

      if (chunks.length > 1 && getCardBridgeVersion() < FRAME_CHUNK_BRIDGE_VERSION) {
        if (!isCurrent()) return { ok: true, fenced: true };
        // Shipped firmware (relay v≤2) drops 'start', so only the head of the
        // strip can be driven. Send that head — the owner still sees living
        // light — and report the truncation. Never silently drop the tail,
        // never claim a delivery that did not happen.
        const reply = await sendCardBridgeRequest('frame', {
          pixels: chunks[0].pixels,
          ...segField,
          ...physicalField,
        }, { host, timeoutMs: 1500, retryOnTimeout: false });
        if (bridgeReplyFailed(reply)) return reply;
        return {
          ...(reply || {}),
          ok: true,
          truncated: true,
          reason: 'bridge-frame-cap',
          sentPixels: chunks[0].pixels.length,
          framePixels: pixels.length,
        };
      }

      let lastReply = null;
      for (const chunk of chunks) {
        if (!isCurrent()) return { ok: true, fenced: true };
        // Sequential and AWAITED. The relay holds a single pending-frame slot
        // and only replies relayed:true after WebSocket.send returns, so
        // waiting for each ack is what guarantees the slot is empty before the
        // next chunk is posted — no relay queue change needed.
        // Accepted residual: if the bridge disconnects mid-frame, a chunk left
        // pending in the relay may flush late and transiently overwrite part
        // of a newer frame for ≤1 frame period. That is the same kind of
        // staleness the whole-frame path has always had; the keepalive's full
        // resend corrects it within ~850ms. Do not engineer around it.
        const reply = await sendCardBridgeRequest('frame', {
          pixels: chunk.pixels,
          ...(chunk.start > 0 ? { start: chunk.start } : {}),
          ...segField,
          ...physicalField,
        }, { host, timeoutMs: 1500, retryOnTimeout: false });
        if (bridgeReplyFailed(reply)) {
          // Frame-atomic: stop here and report the WHOLE frame undelivered.
          return {
            ...reply,
            ok: false,
            reason: reply.reason || (reply.wsOpen === false ? 'relay-socket-closed' : 'relay-send-failed'),
          };
        }
        lastReply = reply;
      }
      return lastReply || { ok: true };
    },
    async sendCancel(confirm) {
      if (confirm) {
        const status = await sendCardBridgeRequest('status', {}, { host, timeoutMs: 2500, retryOnTimeout: false });
        if (!status || !confirm(status)) throw revokedStreamError();
      }
      return sendCardBridgeRequest('control', { cancelStream: true }, { host, timeoutMs: 2500 });
    },
    close() { /* the card page owns the socket */ },
  };
}

// How long an unreachable card backs off between direct-WS open attempts:
// 250ms doubling to a 4s cap, so a dead card costs a few opens per minute
// instead of a fresh socket every ~55ms tick.
export const DIRECT_BACKOFF_MIN_MS = 250;
export const DIRECT_BACKOFF_MAX_MS = 4000;

// Direct transport — local dev (http/file pages) talks to the card itself.
export function createDirectFrameTransport(host = '', { WebSocketImpl, fetchImpl, nowImpl } = {}) {
  const resolvedHost = normalizeCardHost(host || readStoredCardHost());
  const WS = WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  const binding = captureCardMutation(resolvedHost);
  // The socket has nowhere to carry the card, boot or controller proof.
  // Retire it even if its own read learns of an upgrade before the link does.
  let retired = false;
  const requireLegacyFrameTarget = reply => {
    const paired = readPersistedCardIdentity();
    if (retired || binding.exactWritesRequired || activeCardRequiresExactWrites()
      || supportsExactCardWrites(reply) || reply?.capabilities?.controllerLease
      || (reply?.cardId && binding.pairedCardId && reply.cardId !== binding.pairedCardId)
      || (paired?.id || '') !== binding.pairedCardId || (paired?.pickerSelectionId || '') !== binding.pickerSelectionId) {
      retired = true;
      dropSilentSocket();
      throw revokedStreamError('exact-http-frames-required');
    }
  };
  const nowFn = nowImpl || (() => Date.now());
  let ws = null;
  let opening = null;
  let openChecks = null;
  let hasOpened = false;
  let physicalUnsupported = false;
  let backoffMs = 0;
  let retryAt = 0;
  let physicalSupportVerified = false;
  // A websocket to a card that has gone away keeps taking sends for seconds
  // (the browser hands them to the network and never hears back), so a send
  // alone says nothing about the card. While frames flow, ask the card a small
  // question once a second; when it has been silent too long, the frame is
  // reported undelivered and the socket is dropped so the next one reconnects.
  let lastHeardAt = 0;
  let liveness = null;
  let silenceMs = WS_LIVENESS_SILENCE_MS;
  function allowMeasuredReply(elapsed) {
    // Leave the normal disconnect threshold alone for fast cards. A card
    // that just took five seconds to verify needs time to answer a poll.
    silenceMs = Math.max(WS_LIVENESS_SILENCE_MS,
      WS_LIVENESS_PROBE_MS + Math.min(DIRECT_FRAME_READ_MS, elapsed + 750));
  }
  function noteHeard() { lastHeardAt = nowFn(); }
  function askCardIsThere() {
    if (liveness || nowFn() - lastHeardAt < WS_LIVENESS_PROBE_MS) return;
    const socket = ws;
    const started = nowFn();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), silenceMs) : null;
    liveness = Promise.resolve()
      .then(() => doFetch(`${cardHostToUrl(resolvedHost)}/api/status`, {
        method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller?.signal,
      }))
      .then(async response => {
        if (response?.ok && socket === ws) {
          const reply = await response.json?.().catch(() => null);
          if (socket !== ws) return;
          requireLegacyFrameTarget(reply);
          allowMeasuredReply(nowFn() - started);
          noteHeard();
        }
      })
      .catch(() => {})
      .finally(() => { if (timer) clearTimeout(timer); liveness = null; });
  }
  function dropSilentSocket() {
    const socket = ws;
    ws = null;
    physicalSupportVerified = false;
    try { socket?.close(); } catch { /* already gone */ }
  }

  function cancelPendingOpen() {
    openChecks?.abort();
    openChecks = null;
  }

  async function verifyTarget(physicalOrder = false, openingSignal = null, confirm = null) {
    const started = nowFn();
    const identity = await guardDirectCardMutation(resolvedHost, {
      fetchImpl: openingSignal
        ? (url, init) => doFetch(url, { ...init, signal: AbortSignal.any([init.signal, openingSignal]) })
        : doFetch,
      timeoutMs: openingSignal && !hasOpened ? DIRECT_FRAME_OPEN_MS : DIRECT_FRAME_READ_MS,
      ...(confirm && { endpoints: ['status'] }),
      onVerified: reply => {
        openingSignal?.throwIfAborted();
        requireLegacyFrameTarget(reply);
        if (confirm && !confirm(reply)) throw revokedStreamError();
        if (physicalOrder && reply?.capabilities?.physicalFrameOrder?.version === 1) physicalSupportVerified = true;
      },
    });
    openingSignal?.throwIfAborted();
    allowMeasuredReply(nowFn() - started);
    return identity;
  }

  async function verifyPhysicalSupport(identity = null, signal = null) {
    const deadline = () => {
      const timeout = AbortSignal.timeout(DIRECT_FRAME_READ_MS);
      return signal ? AbortSignal.any([timeout, signal]) : timeout;
    };
    if (physicalSupportVerified) return;
    const observed = identity || await verifyTarget(true, signal);
    if (physicalSupportVerified) return;
    const response = await doFetch(`${cardHostToUrl(resolvedHost)}/api/status`, {
      method: 'GET', cache: 'no-store', credentials: 'omit', signal: deadline(),
    });
    const status = response?.ok ? await response.json().catch(() => null) : null;
    requireLegacyFrameTarget(status);
    // The firmware reports this capability on /api/firmware-info only
    // (LightweaverWeb.cpp handleFirmwareInfo; /api/status never carries it:
    // LightweaverStorage.cpp runtimeStatusJson). Ask there when status is
    // silent, for the same card.
    let physical = status?.capabilities?.physicalFrameOrder?.version === 1;
    if (!physical && observed?.id && status?.cardId === observed.id) {
      const infoResponse = await doFetch(`${cardHostToUrl(resolvedHost)}/api/firmware-info`, {
        method: 'GET', cache: 'no-store', credentials: 'omit', signal: deadline(),
      }).catch(() => null);
      const info = infoResponse?.ok ? await infoResponse.json().catch(() => null) : null;
      requireLegacyFrameTarget(info);
      physical = info?.cardId === observed.id && info?.capabilities?.physicalFrameOrder?.version === 1;
    }
    signal?.throwIfAborted();
    if (!observed?.id || status?.cardId !== observed.id || !physical) {
      const error = new Error('This card firmware cannot preview exact physical LED order. Update the card before streaming.');
      error.reason = 'physical-frame-unsupported';
      throw error;
    }
    physicalSupportVerified = true;
  }

  function noteOpenFailure() {
    backoffMs = backoffMs ? Math.min(DIRECT_BACKOFF_MAX_MS, backoffMs * 2) : DIRECT_BACKOFF_MIN_MS;
    retryAt = nowFn() + backoffMs;
  }

  function connectSocket(signal) {
    return new Promise((resolve, reject) => {
      const socket = new WS(`ws://${resolvedHost}:81/ws`);
      let pending = true;
      const timer = setTimeout(() => fail(), DIRECT_FRAME_READ_MS);
      const onAbort = () => fail(signal.reason);
      function finish() {
        pending = false;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
      function fail(reason) {
        if (!pending) return;
        finish();
        const error = reason || Object.assign(new Error(`Could not open ws://${resolvedHost}:81/ws`), { reason: 'ws-open-failed' });
        reject(error);
        try { socket.close(); } catch { /* closed during handshake */ }
      }
      signal.addEventListener('abort', onAbort, { once: true });
      socket.onopen = () => {
        if (!pending) return;
        finish();
        ws = socket;
        hasOpened = true;
        backoffMs = 0;
        retryAt = 0;
        noteHeard();
        resolve(socket);
      };
      socket.onmessage = () => { if (ws === socket) noteHeard(); };
      socket.onclose = socket.onerror = () => {
        if (pending) fail();
        // A late event from a retired socket must not upset its replacement.
        if (ws === socket) dropSilentSocket();
      };
    });
  }

  async function openSocket(physicalOrder = false) {
    if (ws && ws.readyState === 1) {
      if (physicalOrder) await verifyPhysicalSupport();
      return ws;
    }
    if (opening) {
      const socket = await opening;
      if (physicalOrder) await verifyPhysicalSupport();
      return socket;
    }
    if (!WS) throw new Error('WebSocket is not available here.');
    if (nowFn() < retryAt) {
      const error = new Error(`Waiting to retry ws://${resolvedHost}:81/ws`);
      error.reason = 'ws-backoff';
      throw error;
    }
    if (ws) dropSilentSocket();
    openChecks = new AbortController();
    const { signal } = openChecks;
    // Share verification as well as the handshake. A failed constructor,
    // silence or Stop always settles this attempt and permits a new one.
    const attempt = (async () => {
      try {
        const identity = await verifyTarget(physicalOrder, signal);
        if (physicalOrder) await verifyPhysicalSupport(identity, signal);
        signal.throwIfAborted();
        requireLegacyFrameTarget();
        return await connectSocket(signal);
      } catch (error) {
        // A failed capability check costs several requests. Give it the
        // same retry delay as a failed socket, not one attempt per frame.
        if (error?.reason === 'physical-frame-unsupported') physicalUnsupported = true;
        if (!signal.aborted) noteOpenFailure();
        throw error;
      }
    })();
    opening = attempt;
    try {
      return await attempt;
    } finally {
      if (opening === attempt) {
        opening = null;
        openChecks = null;
        if (!ws) physicalSupportVerified = false;
      }
    }
  }

  return {
    kind: 'direct',
    cancelPendingOpen,
    async sendFrame(pixels, seg, { isCurrent = () => true, physicalOrder = false } = {}) {
      requireLegacyFrameTarget();
      const socket = await openSocket(physicalOrder);
      if (!socket || socket !== ws || socket.readyState !== 1) throw new Error('The card socket closed before delivery.');
      requireLegacyFrameTarget();
      if (!isCurrent()) return { ok: true, fenced: true };
      if (nowFn() - lastHeardAt > silenceMs) {
        dropSilentSocket();
        return { ok: false, delivered: false, reason: 'ws-card-silent', error: 'The card has not answered for a moment.' };
      }
      askCardIsThere();
      // Congestion is judged ONCE per frame, before chunk 0 — never between
      // chunks. A frame that has begun must finish, or the card would render
      // the head of one frame spliced onto the tail of another.
      if (socket.bufferedAmount > WS_CONGESTION_BYTES) {
        // Congested: drop this frame; the throttle sends a newer one next tick.
        return { ok: true, dropped: true };
      }
      // Every card in the field already parses the per-segment 'start' write
      // offset (LightweaverWledWebSocket.cpp:76), so direct chunking needs no
      // firmware update.
      for (const chunk of chunkFramePixels(pixels)) {
        if (!isCurrent()) return { ok: true, fenced: true };
        socket.send(JSON.stringify(frameChunkPayload(chunk, seg, { physicalOrder })));
      }
      return { ok: true };
    },
    async sendCancel(confirm) {
      // A board that never accepted physical ordering or opened a socket
      // has no stream from this transport to cancel.
      if (physicalUnsupported && !hasOpened) return { ok: !confirm };
      requireLegacyFrameTarget();
      try {
        await verifyTarget(false, null, confirm);
      } catch (error) {
        // A disappearing address can fail this GET before even one frame
        // is marked late. Preserve the distinction from a lost POST reply,
        // a refused release, or a different card answering at this host.
        if (['TypeError', 'AbortError', 'TimeoutError'].includes(error?.name)
          && !error.status && !error.reason && !error.delivery) {
          throw Object.assign(new Error('Could not reach the card to check it before stopping the preview.', { cause: error }), {
            reason: 'stream-release-probe-unavailable', delivery: 'not-sent',
          });
        }
        throw error;
      }
      requireLegacyFrameTarget();
      if (confirm && !confirm()) throw revokedStreamError();
      const response = await fetchCardMutation(`${cardHostToUrl(resolvedHost)}/api/control`, {
        method: 'POST',
        signal: AbortSignal.timeout(DIRECT_FRAME_READ_MS),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancelStream: true }),
      }, doFetch, binding);
      const missing = { ok: !confirm };
      const body = response?.json ? await response.json().catch(() => missing) : missing;
      if (confirm && (!response?.ok || response.redirected
        || (body?.cardId !== undefined && body.cardId !== binding.cardId)
        || (body?.bootId !== undefined && body.bootId !== binding.bootId))) throw revokedStreamError();
      // A refusal (the card answered, but not with yes) is not a release.
      return response?.ok === false ? { ...body, ok: false, status: response.status } : body;
    },
    close() {
      cancelPendingOpen();
      try { ws?.close(); } catch { /* noop */ }
      ws = null;
      opening = null;
      backoffMs = 0;
      retryAt = 0;
      physicalSupportVerified = false;
    },
  };
}

function authoritySnapshot(authority = {}) {
  const value = authority.snapshot?.() || authority;
  return {
    host: normalizeCardHost(value.host || authority.host || ''),
    cardId: String(value.cardId || authority.cardId || ''),
    bootId: String(value.bootId || authority.bootId || ''),
    ownerSessionId: String(value.ownerSessionId || authority.ownerSessionId || ''),
    operationGeneration: Number(value.operationGeneration ?? authority.operationGeneration ?? 0),
  };
}

function sameAuthoritySnapshot(left, right) {
  return left.host === right.host
    && left.cardId === right.cardId
    && left.bootId === right.bootId
    && left.ownerSessionId === right.ownerSessionId
    && left.operationGeneration === right.operationGeneration;
}

function revokedStreamError(reason = 'authority-revoked') {
  const error = new Error('HTTP frame authority was revoked. Reconnect before streaming again.');
  error.reason = reason;
  return error;
}

export const HTTP_FRAME_RETRIES = 3;
// Local evidence only. A JSON reply cannot set this marker.
const RECOVERED_SEQUENCE = Symbol('recovered sequence');
const PREVIEW_RUN = Symbol('confirmed single-request previews');
const CAN_DEFER_REPEAT = Symbol('can defer a confirmed repeat');
const OPENING_EDITOR = Symbol('first picture of this editor stream');
const RUNNING_EDITOR = Symbol('subsequent editor picture');
const MAX_REPEAT_INTERVAL_MS = 125;
// LightweaverHttpFrameStream.h bounds the decoded RGB buffer separately
// from the WebSocket payload limit. A 416-pixel socket chunk gets HTTP 413.
export const HTTP_FRAME_CHUNK_MAX_PIXELS = 320;
const MAX_RGB_BASE64_PIXELS = 640;

// Older signed firmware reports physical LED order only on firmware-info.
// Retain that one fact for a confirmed editor on this exact authority, never
// a permission, a status reply, a lease or evidence for another connection.
const physicalOrderByAuthority = new WeakMap();
function physicalOrderProject(reply) {
  if (reply?.app !== 'Lightweaver' || reply.ok === false || reply.safeMode || reply.provisionalSetup
    || reply.outputReady === false || reply.knownGoodProject === false
    || !supportsExactCardWrites(reply) || reply.capabilities.studioStreamPriority !== 1
    || reply.capabilities.controllerLease || reply.commandReady !== true || reply.playbackReady !== true
    || (reply.projectId !== undefined && reply.piece?.id !== undefined && reply.projectId !== reply.piece.id)
    || !Number.isSafeInteger(reply.buildNumber) || reply.buildNumber <= 0
    || !Number.isSafeInteger(reply.projectRevision) || reply.projectRevision < 0) return null;
  const fields = [reply.cardId, reply.bootId, reply.firmwareVersion, reply.buildId,
    reply.projectId ?? reply.piece?.id, reply.projectFingerprint];
  return fields.every(value => typeof value === 'string' && value.trim())
    ? JSON.stringify([...fields, reply.buildNumber, reply.projectRevision]) : null;
}

// RGB triples fill exactly four base64 characters each. A short strip can
// change all at once even if it used to take two JSON arrays to send.
function encodeFramePixels(pixels) {
  let bytes = '';
  for (const pixel of pixels) {
    if (typeof pixel !== 'string' || !/^[0-9a-f]{6}$/i.test(pixel)) {
      throw new TypeError('A frame pixel must be RRGGBB.');
    }
    const rgb = Number.parseInt(pixel, 16);
    bytes += String.fromCharCode(rgb >> 16, (rgb >> 8) & 255, rgb & 255);
  }
  return btoa(bytes);
}

// These are the final calibrated bytes for this tick. Check every address,
// including the last, regardless of the look or how the previous tick looked.
function solidFrameColor(pixels) {
  const first = pixels[0];
  // Below six lights the fill packet is at least as large as packed RGB.
  if (pixels.length < 6 || typeof first !== 'string' || !/^[0-9a-f]{6}$/i.test(first)) return null;
  for (let i = 1; i < pixels.length; i++) if (pixels[i] !== first) return null;
  return first.toUpperCase();
}

export function createHttpFrameTransport(host = '', {
  authority,
  fetchImpl = globalThis.fetch,
  nowImpl = () => Date.now(),
  requestTimeoutMs,
  openingTimeoutMs = requestTimeoutMs ?? DIRECT_FRAME_OPEN_MS,
  maxChunkPixels,
  leaseRefreshMarginMs = 500,
} = {}) {
  if (!authority || !['direct-lna', 'local-origin'].includes(authority.transport)) {
    throw new TypeError('A direct-lna or local-origin card authority is required.');
  }
  const resolvedHost = normalizeCardHost(host || authority.host || readStoredCardHost());
  const initial = authoritySnapshot(authority);
  const generation = cardControlGeneration(initial.cardId);
  const baseUrl = authority.transport === 'local-origin' ? '' : cardHostToUrl(resolvedHost);
  let lease = null;
  let revoked = false;
  let nextSequence = 0;
  let physicalSupportVerified = false;
  // Learned from the status the physical-order check already reads, so a lease
  // never costs an extra request. Unknown reads as an older card: nothing new is sent.
  let studioPriority = false;

  const assertAuthority = () => {
    const current = controllerLink(initial.cardId);
    if (revoked || authority.revoked === true || !sameAuthoritySnapshot(initial, authoritySnapshot(authority))
      || (current && (current.readiness.bootId !== initial.bootId || !canControlCard(current)
        || generation !== cardControlGeneration(initial.cardId)))) {
      revoked = true;
      throw revokedStreamError();
    }
    return current;
  };
  // A silently dropped local connection otherwise keeps Start or Stop waiting
  // for the browser's TCP timeout. Bound the whole reply, including its body.
  const requestSignal = () => AbortSignal.timeout(requestTimeoutMs ?? 2200);
  // On a recovering card the first read may take longer than a frame.
  // Stop can abandon these reads immediately. A write still drains before
  // the release, with its original, shorter deadline.
  const opening = new AbortController();
  const cancelPendingOpen = () => opening.abort();
  const read = async (path, { verifying = false, afterFrameRefusal = false } = {}) => {
    assertAuthority();
    const signal = verifying
      ? AbortSignal.any([opening.signal, AbortSignal.timeout(openingTimeoutMs)])
      : requestSignal();
    signal.throwIfAborted();
    let result;
    if (typeof authority.request === 'function') result = await authority.request(path, { signal, afterFrameRefusal });
    else {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method: 'GET', cache: 'no-store', credentials: 'omit', signal,
        ...(authority.transport === 'direct-lna' ? { targetAddressSpace: 'local' } : {}),
      });
      result = response?.ok ? await response.json() : null;
    }
    signal.throwIfAborted();
    assertAuthority();
    return result;
  };
  const post = async (path, body, newerFrame) => {
    const controller = assertAuthority();
    if (authority.exactWritesRequired || activeCardRequiresExactWrites()) {
      if (!authority.exactWritesRequired || typeof authority.request !== 'function') throw revokedStreamError();
      try {
        const result = await authority.request(path, { method: 'POST', body, signal: requestSignal() }, newerFrame);
        assertAuthority();
        return result;
      } catch (cause) {
        // The exact-write client reports ordinary HTTP errors as 'http'.
        // Keep its identity/boot refusals intact. A lost lease or expired
        // permission needs the same recovery on both HTTP paths.
        if (cause?.reason !== 'http') throw cause;
        assertAuthority();
        throw Object.assign(new Error(cause.message, { cause }), {
          reason: 'http-frame-failed', status: cause.status, cardSaid: cause.message,
        });
      }
    }
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: 'POST',
      signal: requestSignal(),
      cache: 'no-store',
      credentials: 'omit',
      ...(authority.transport === 'direct-lna' ? { targetAddressSpace: 'local' } : {}),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(controller ? cardControllerHeaders(controller) : {}) },
      redirect: 'error',
      body: JSON.stringify(body),
    });
    if (!response?.ok) {
      // The card says why in its reply; carry its words so the owner sees them.
      const said = await response?.json?.().then(body => String(body?.error || '').slice(0, 120)).catch(() => '');
      const error = new Error(said ? `The card refused the live frame: ${said}.` : `Card frame endpoint returned HTTP ${response?.status || 0}.`);
      error.reason = 'http-frame-failed';
      error.cardSaid = said;
      error.status = Number(response?.status) || 0;
      throw error;
    }
    const result = await response.json();
    assertAuthority();
    return result;
  };
  const bindings = () => {
    const capability = String(authority.ownerCapability || '');
    if (!capability) throw revokedStreamError('owner-capability-required');
    return {
      ...initial,
      capability,
      expectedHead: authority.ownerCapabilityExpectedHead || '',
    };
  };
  const physicalOrderScope = (status, count) => {
    if (!count || count > MAX_RGB_BASE64_PIXELS || status.led?.pixels !== count
      || authority.transport !== 'direct-lna' || !authority.exactWritesRequired || !authority.ownerCapability
      || authority.readOnlyPermission || !initial.ownerSessionId || initial.host !== resolvedHost
      || status.streaming !== false || status.studioStream !== false || status.frameSource !== 'internal'
      || status.streamWindow !== '' || status.streamScreen !== ''
      || status.capabilities?.physicalFrameOrder !== undefined || status.capabilities?.streamLeaseFrame !== undefined
      || typeof status.projectHead !== 'string' || status.projectHead !== (authority.ownerCapabilityExpectedHead || '')) return null;
    const current = assertAuthority()?.readiness || authority.readiness;
    const project = physicalOrderProject(status);
    return project && project === physicalOrderProject(current) && status.projectHead === current.projectHead
      ? { project, generation, head: status.projectHead, count } : null;
  };
  const ensurePhysicalSupport = async count => {
    if (physicalSupportVerified) return;
    const prior = physicalOrderByAuthority.get(authority);
    physicalOrderByAuthority.delete(authority);
    const status = await read('/api/status', { verifying: true });
    if (hasStudioStreamPriority(status?.capabilities)) studioPriority = true;
    let scope;
    let physical = status?.capabilities?.physicalFrameOrder?.version === 1;
    if (!physical && status?.cardId === initial.cardId && status?.bootId === initial.bootId) {
      scope = physicalOrderScope(status, count);
      physical = scope && scope.project === prior?.project && scope.generation === prior.generation
        && scope.head === prior.head && scope.count === prior.count;
      if (!physical) {
        const info = await read('/api/firmware-info', { verifying: true });
        physical = info?.cardId === initial.cardId && (!info?.bootId || info.bootId === initial.bootId)
          && info?.capabilities?.physicalFrameOrder?.version === 1;
        if (scope && physicalOrderProject(info) !== scope.project) scope = null;
      }
    }
    if (status?.cardId !== initial.cardId || status?.bootId !== initial.bootId || !physical) {
      const error = new Error('This card firmware cannot preview exact physical LED order. Update the card before streaming.');
      error.reason = 'physical-frame-unsupported';
      throw error;
    }
    physicalSupportVerified = true;
    return { status, scope };
  };
  const acceptLease = (identity, result, sequence) => {
    lease = {
      leaseId: String(result.leaseId),
      windowId: identity.windowId,
      screen: identity.screen || '',
      expiresAt: nowImpl() + Math.max(1, Number(result.expiresInMs) || 1000),
      // A replacement lease can come from a different firmware version.
      // Older cards never receive a field they don't understand.
      packedLimit: typeof btoa === 'function' && Number.isSafeInteger(result.maxRgbBase64Pixels) && result.maxRgbBase64Pixels > 0
        ? Math.min(MAX_RGB_BASE64_PIXELS, result.maxRgbBase64Pixels) : 0,
    };
    nextSequence = Number.isSafeInteger(Number(result.nextSequence)) ? Number(result.nextSequence) : sequence;
  };
  const acquireLease = async sequence => {
    const identity = leaseIdentityFields(studioPriority);
    const result = await post('/api/stream/lease', { ...bindings(), ...identity });
    if (!result?.leaseId) throw new Error('The card did not grant an HTTP frame lease.');
    acceptLease(identity, result, sequence);
  };

  // Only the status fetched for this exact opening can opt in. Once a
  // picture accompanied the lease, a bare lease reply is not delivery.
  const openingBody = (status, screen, pixels) => {
    const feature = status?.capabilities?.streamLeaseFrame;
    if (feature?.version !== 1 || feature.maxRgbBase64Pixels !== MAX_RGB_BASE64_PIXELS
      || !authority.exactWritesRequired || authority.transport !== 'direct-lna' || authority.readOnlyPermission
      || !initial.cardId || !initial.bootId || !initial.ownerSessionId || initial.host !== resolvedHost
      || !supportsExactCardWrites(status) || status.capabilities.studioStreamPriority !== 1
      || status.capabilities.physicalFrameOrder?.version !== 1 || status.led?.pixels !== pixels.length
      || pixels.length > MAX_RGB_BASE64_PIXELS || typeof btoa !== 'function'
      || status.commandReady !== true || status.playbackReady !== true
      || status.streaming !== false || status.studioStream !== false || status.frameSource !== 'internal'
      || status.streamWindow !== '' || status.streamScreen !== '') return null;
    const current = assertAuthority()?.readiness || authority.readiness;
    if (!status.buildId || status.buildId !== current?.buildId || !status.projectId || status.projectId !== current.projectId
      || !Number.isSafeInteger(status.projectRevision) || status.projectRevision < 0 || status.projectRevision !== current.projectRevision
      || !status.projectFingerprint || status.projectFingerprint !== current.projectFingerprint
      || typeof status.projectHead !== 'string' || status.projectHead !== (authority.ownerCapabilityExpectedHead || '')) return null;
    const identity = leaseIdentityFields(true);
    if (!identity.windowId || identity.screen !== screen) return null;
    const body = { ...bindings(), ...identity, sequence: 1, start: 0, lwPhysical: 1, rgbBase64: encodeFramePixels(pixels) };
    return new TextEncoder().encode(JSON.stringify(body)).length <= 4096 ? body : null;
  };
  const completePicture = (result, sequence, count) => result?.ok === true
    && result.cardId === initial.cardId && result.bootId === initial.bootId
    && !result.truncated && !result.dropped && !result.fenced
    && result.delivered !== false && result.relayed !== false && result.wsOpen !== false
    && result.acceptedSequence === sequence && result.nextSequence === sequence + 1
    && result.acceptedPixels === count && Number.isSafeInteger(result.expiresInMs) && result.expiresInMs > 0;
  const openWithPicture = async (body, solid) => {
    let result;
    try {
      result = await post('/api/stream/lease', body);
    } catch (error) {
      // A refused grant or a changed target keeps its ordinary handling.
      // A lost reply may hide both a new lease and a displayed picture.
      if (error?.reason === 'http-frame-failed' && error.status === 409) {
        error[OPENING_EDITOR] = true;
        throw error;
      }
      if ((error?.reason && error.reason !== 'http-frame-failed') || error?.status === 401 || error?.status === 403) {
        revoked = true;
        throw error;
      }
      stopUnverifiedPreview();
    }
    const count = body.rgbBase64.length / 4;
    if (!completePicture(result, 1, count)
      || typeof result.leaseId !== 'string' || !result.leaseId.trim()
      || result.maxRgbBase64Pixels !== MAX_RGB_BASE64_PIXELS) stopUnverifiedPreview();
    acceptLease(body, result, 2);
    if (solid?.version === 1 && solid.maxPixels === MAX_RGB_BASE64_PIXELS && result.solidFrameVersion === 1) {
      lease.solidPixels = count;
      lease.solidHead = body.expectedHead;
    }
    return result;
  };
  const ensureLease = async (sequence, named) => {
    if (lease && nowImpl() < lease.expiresAt - leaseRefreshMarginMs) return;
    if (lease?.lostReply) stopUnverifiedPreview();
    // A clock gap cannot tell expiry from a handoff. The ordinary preview
    // frame still carries the original lease. Acceptance extends it and a
    // refusal below distinguishes a vacant card from a replacement stream.
    if (lease && studioPriority && !named) return;
    await acquireLease(sequence);
  };

  function stopUnverifiedPreview(streamOwner) {
    revoked = true;
    throw Object.assign(new Error('Studio could not verify the preview. Check the selected card before trying again.'), {
      reason: 'preview-unverified', streamOwner,
    });
  }

  const sendFrameOnce = async (pixels, seg, { isCurrent = () => true, sequence, physicalOrder = false, newerFrame,
    [OPENING_EDITOR]: editor, [RUNNING_EDITOR]: running } = {}) => {
      assertAuthority();
      if (!Array.isArray(pixels) || !pixels.length) return { ok: true };
      const named = Number.isSafeInteger(Number(sequence));
      const first = editor && !lease && !named && seg === undefined && maxChunkPixels == null && requestTimeoutMs == null;
      const checked = physicalOrder ? await ensurePhysicalSupport(first && pixels.length) : null;
      if (!isCurrent() || opening.signal.aborted) return { ok: true, fenced: true };
      if (checked && first) {
        const body = openingBody(checked.status, editor, pixels);
        if (body) return openWithPicture(body, checked.status.capabilities.streamSolidFrame);
      }
      await ensureLease(named ? Number(sequence) : nextSequence, named);
      // A caller that names no sequence takes the card's: a fresh lease starts
      // the count again, so it is read after the lease, never before.
      const requestedSequence = named ? Number(sequence) : nextSequence;
      if (requestedSequence < nextSequence) {
        const error = new Error('HTTP frame sequence must increase monotonically.');
        error.reason = 'non-monotonic-sequence';
        throw error;
      }
      let wireSequence = requestedSequence;
      const limit = lease.packedLimit || HTTP_FRAME_CHUNK_MAX_PIXELS;
      const chunkSize = Math.max(1, Math.min(limit, Math.trunc(Number(maxChunkPixels)) || limit));
      // A complete picture with a card-enforced sequence. Never interrupt
      // part of a multi-request frame or a caller's explicit sequence.
      const replaceable = !named && physicalOrder && studioPriority && lease.packedLimit
        && pixels.length <= chunkSize && authority.transport === 'direct-lna' && requestTimeoutMs == null;
      let last = { ok: true };
      for (let start = 0; start < pixels.length; start += chunkSize) {
        if (!isCurrent()) return { ok: true, fenced: true };
        const binding = bindings();
        const solidRgb = replaceable && newerFrame && running === lease.screen && seg === undefined
          && lease.solidPixels === pixels.length && lease.solidHead === binding.expectedHead
          && !lease.lostReply && !authority.readOnlyPermission && solidFrameColor(pixels);
        const chunkPixels = !solidRgb && pixels.slice(start, start + chunkSize);
        last = await post('/api/stream/frame', {
          ...binding,
          leaseId: lease.leaseId,
          sequence: wireSequence,
          start,
          ...(solidRgb ? { solidRgb, pixelCount: pixels.length }
            : lease.packedLimit ? { rgbBase64: encodeFramePixels(chunkPixels) } : { pixels: chunkPixels }),
          ...(Number.isInteger(seg) ? { seg } : {}),
          ...(physicalOrder ? { lwPhysical: 1 } : {}),
        }, replaceable ? newerFrame : undefined);
        if (solidRgb && (!completePicture(last, wireSequence, pixels.length)
          || last.solidFrame !== true || last.leaseId !== lease.leaseId)) stopUnverifiedPreview();
        // Private continuity evidence only. A new lease, a retry or an
        // incomplete acknowledgement cannot inherit a run of quick replies.
        if (lease) {
          const confirmed = replaceable && authority.exactWritesRequired && last?.ok === true
            && last.nextSequence === wireSequence + 1
            && Number.isSafeInteger(last.expiresInMs) && last.expiresInMs > 0
            && (last.acceptedSequence === undefined || last.acceptedSequence === wireSequence);
          if (checked?.scope && confirmed && !last.dropped && !last.fenced && !last.truncated && last.delivered !== false
            && isCurrent() && !opening.signal.aborted) lease.physicalOrder = checked.scope;
          if (confirmed && newerFrame) {
            lease.previewRun ??= Symbol();
          } else lease.previewRun = null;
          lease.lostReply = false;
        }
        // Every accepted frame extends the card's lease; follow it, so a
        // running stream is not stopped and re-leased every second.
        if (lease && Number(last?.expiresInMs) > 0) lease.expiresAt = nowImpl() + Number(last.expiresInMs);
        const reportedNext = Number(last?.nextSequence);
        wireSequence = Number.isSafeInteger(reportedNext) && reportedNext > wireSequence
          ? reportedNext
          : wireSequence + 1;
        // Remember every confirmed chunk. Only the one outstanding
        // request can advance an unnamed preview without a reply.
        if (studioPriority && !named) nextSequence = wireSequence;
      }
      nextSequence = wireSequence;
      return last;
  };

  // What the card says about who holds the lights, or null for a card without
  // studioStreamPriority (or one that did not answer). Read only, one request.
  const studioOwner = async (afterFrameRefusal = false) => {
    if (!studioPriority || revoked) return null;
    try {
      const status = await read('/api/status', { afterFrameRefusal });
      if (!hasStudioStreamPriority(status?.capabilities)) return null;
      return { cardId: status.cardId, bootId: status.bootId, otherWindow: cardNamesOtherWindow(status),
        studioStream: status.studioStream === true,
        streamWindow: String(status.streamWindow || ''), streamScreen: String(status.streamScreen || '') };
    } catch { return null; }
  };

  return Object.freeze({
    kind: 'http',
    get [PREVIEW_RUN]() {
      return !revoked && lease && nowImpl() < lease.expiresAt ? lease.previewRun : null;
    },
    [CAN_DEFER_REPEAT]() {
      assertAuthority();
      return lease && !lease.lostReply && !authority.readOnlyPermission
        && lease.expiresAt - nowImpl() > Math.max(leaseRefreshMarginMs, MAX_REPEAT_INTERVAL_MS)
        && authority.ownerCapabilityRemainingMs > MAX_REPEAT_INTERVAL_MS;
    },
    cancelPendingOpen,
    studioOwner,
    async sendFrame(pixels, seg, options = {}) {
      // One lost reply leaves this side and the card disagreeing about the next
      // sequence, and a busy card can let its lease lapse before the
      // frame arrives. A sequence refusal is distinct from an empty lease.
      // Only the latter needs a new lease on a card that reports ownership.
      let reconciling = false;
      for (let attempt = 0; ; attempt += 1) {
        try {
          const result = await sendFrameOnce(pixels, seg, attempt ? { ...options, newerFrame: undefined } : options);
          return reconciling ? { ...result, [RECOVERED_SEQUENCE]: true } : result;
        } catch (error) {
          // A dropped body or a timeout can hide an accepted picture.
          // Verify ownership and keep the original lease when resolving it.
          if (lease && studioPriority && (frameTimeoutDetails(error) || interruptedFrameReply(error))) lease.lostReply = true;
          // A refused permission is not a lost lease: asking again with the same
          // permission only repeats the refusal, so it goes up at once.
          if (attempt >= HTTP_FRAME_RETRIES || error?.reason !== 'http-frame-failed'
            || error.status !== 409
            || Number.isSafeInteger(Number(options.sequence)) || revoked) throw error;
          const owner = await studioOwner(true);
          if (studioPriority && (owner?.cardId !== initial.cardId || owner?.bootId !== initial.bootId)) {
            stopUnverifiedPreview();
          }
          if (owner?.otherWindow === true) {
            revoked = true;
            error.cardNamesOtherWindow = true;
            error.streamOwner = owner;
            throw error;
          }
          // An opening picture has no previous confirmed lease to renew.
          if (error[OPENING_EDITOR]) stopUnverifiedPreview();
          // The card checks the binding before the sequence. A changed
          // binding is another lease even if a child tab inherited both
          // labels. Never renew or stop it.
          const expired = error.cardSaid === 'stream lease expired' || error.cardSaid === 'stream lease is missing';
          if (error.cardSaid === 'stream lease binding changed'
            || (owner?.streamScreen && owner.streamScreen !== lease?.screen)
            // A live source with no window cannot be our named HTTP lease.
            // Retire the editor grant too, or it can take over on remount.
            || (owner?.studioStream && lease?.windowId && !owner.streamWindow)
            || (expired && (owner?.studioStream || owner?.streamWindow))) {
            stopUnverifiedPreview(owner && { ...owner, bindingChanged: true });
          }
          if (studioPriority) {
            const sameStream = error.cardSaid === 'sequence is not nextSequence'
              && owner.streamWindow && owner.streamWindow === lease?.windowId && owner.streamScreen === lease.screen;
            // A WebSocket source can be active even with both labels empty.
            const vacant = expired && !lease?.lostReply && !owner.studioStream && !owner.streamWindow && !owner.streamScreen;
            if (!sameStream && !vacant) stopUnverifiedPreview();
            if (sameStream) {
              // A status reply can be out of date as soon as we read it.
              // Keep the original lease so the card still rejects a handoff.
              // We already tried the last confirmed number. Only a refusal
              // of that number after one lost reply proves it advanced.
              if (attempt || nextSequence >= 0xffffffff) stopUnverifiedPreview();
              if (lease.lostReply) {
                nextSequence++;
                reconciling = true;
              }
              continue;
            }
          }
          lease = null;
        }
      }
    },
    async sendCancel(confirm) {
      cancelPendingOpen();
      if (revoked) return { ok: true, revoked: true };
      assertAuthority();
      let reply;
      try {
        reply = lease && await post('/api/stream/stop', { ...bindings(), leaseId: lease.leaseId });
        if (lease?.physicalOrder && !lease.lostReply && reply?.ok === true && reply.stopped !== false) {
          physicalOrderByAuthority.set(authority, lease.physicalOrder);
        }
      } catch (error) {
        // A Stop can be the first request refused after a takeover.
        // Identify only the original binding the card rejected. A timeout
        // or an expired lease says nothing about a competing editor.
        if (studioPriority && error?.reason === 'http-frame-failed' && error.status === 409
          && error.cardSaid === 'stream lease binding changed') {
          revoked = true;
          lease = null;
          error.rejectedRelease = { cardId: initial.cardId, bootId: initial.bootId };
        }
        throw error;
      }
      revoked = true;
      lease = null;
      return confirm ? reply : { ok: true };
    },
    close() { cancelPendingOpen(); revoked = true; lease = null; },
  });
}

export function defaultFrameTransport(host = '', { authority } = {}) {
  if (authority?.ownerCapability && ['direct-lna', 'local-origin'].includes(authority.transport)) {
    return createHttpFrameTransport(host, { authority });
  }
  return canPushDirectlyToCard()
    ? createDirectFrameTransport(host)
    : createBridgeFrameTransport(host);
}

function defaultOwnershipInstanceId() {
  try { return globalThis.crypto?.randomUUID?.() || `frame-${Date.now()}-${Math.random()}`; }
  catch { return `frame-${Date.now()}-${Math.random()}`; }
}

function newerOwnershipClaim(candidate, current) {
  if (!current) return true;
  const candidateTime = Number(candidate?.startedAt) || 0;
  const currentTime = Number(current?.startedAt) || 0;
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  return String(candidate?.ownerId || '') > String(current?.ownerId || '');
}

// Coordinates streams within this JS realm through the local registry and
// across same-origin tabs through BroadcastChannel. The coordinator is
// injectable so ownership and tab handoff stay deterministic in tests.
export function createFrameOwnershipCoordinator({
  BroadcastChannelImpl = typeof window !== 'undefined' ? globalThis.BroadcastChannel : null,
  channelName = FRAME_OWNERSHIP_CHANNEL,
  instanceId = defaultOwnershipInstanceId(),
} = {}) {
  const owners = new Map();
  let sequence = 0;
  let lastStartedAt = 0;

  function supersede(entry, nextClaim) {
    if (!entry || entry.released) return;
    entry.released = true;
    if (owners.get(entry.host) === entry) owners.delete(entry.host);
    try { entry.channel?.close?.(); } catch { /* noop */ }
    try { entry.onSuperseded?.(nextClaim); } catch { /* ownership must still transfer */ }
  }

  return {
    // True when a claim came from another coordinator (another tab or window).
    isForeign(candidate) {
      const ownerId = String(candidate?.ownerId || '');
      return Boolean(ownerId) && !ownerId.startsWith(`${instanceId}:`);
    },
    claim({ host = '', startedAt = Date.now(), onSuperseded } = {}) {
      const normalizedHost = normalizeCardHost(host);
      const existing = owners.get(normalizedHost);
      const claimStartedAt = Math.max(Number(startedAt) || 0, lastStartedAt + 1);
      lastStartedAt = claimStartedAt;
      const claim = {
        type: 'claim',
        host: normalizedHost,
        ownerId: `${instanceId}:${++sequence}`,
        startedAt: claimStartedAt,
      };
      if (existing) supersede(existing, claim);

      let channel = null;
      if (typeof BroadcastChannelImpl === 'function') {
        try { channel = new BroadcastChannelImpl(channelName); } catch { channel = null; }
      }
      const entry = { ...claim, channel, onSuperseded, released: false };
      owners.set(normalizedHost, entry);
      if (channel) {
        channel.onmessage = event => {
          const candidate = event?.data;
          if (!['claim', 'reclaim'].includes(candidate?.type) || normalizeCardHost(candidate.host) !== normalizedHost) return;
          if (candidate.type === 'reclaim') { supersede(entry, candidate); return; }
          if (candidate.ownerId === entry.ownerId || !newerOwnershipClaim(candidate, entry)) return;
          supersede(entry, candidate);
        };
        try { channel.postMessage(claim); } catch { /* local ownership still applies */ }
      }

      return {
        ownerId: entry.ownerId,
        host: normalizedHost,
        isOwner: () => !entry.released && owners.get(normalizedHost) === entry,
        release() {
          if (entry.released) return;
          entry.released = true;
          if (owners.get(normalizedHost) === entry) owners.delete(normalizedHost);
          try { channel?.close?.(); } catch { /* noop */ }
        },
      };
    },
    reclaim({ host = '' } = {}) {
      const normalizedHost = normalizeCardHost(host);
      const message = {
        type: 'reclaim',
        host: normalizedHost,
        ownerId: `${instanceId}:reclaim:${++sequence}`,
        startedAt: Date.now(),
      };
      const existing = owners.get(normalizedHost);
      if (existing) supersede(existing, message);
      if (typeof BroadcastChannelImpl === 'function') {
        let channel = null;
        try {
          channel = new BroadcastChannelImpl(channelName);
          channel.postMessage(message);
        } catch { /* local reclaim still applies */ }
        Promise.resolve().then(() => {
          try { channel?.close?.(); } catch { /* noop */ }
        });
      }
      return { host: normalizedHost, reclaimed: Boolean(existing) };
    },
  };
}

const defaultFrameOwnershipCoordinator = createFrameOwnershipCoordinator();

export async function reclaimCardFrameStreams(host = '', {
  ownershipCoordinator = defaultFrameOwnershipCoordinator,
  handoffMs = 50,
  setTimeoutImpl = (...args) => setTimeout(...args),
} = {}) {
  const result = ownershipCoordinator?.reclaim?.({ host }) || { host: normalizeCardHost(host), reclaimed: false };
  const delay = Math.max(0, Number(handoffMs) || 0);
  if (delay) await new Promise(resolve => setTimeoutImpl(resolve, delay));
  return result;
}

// The streamer. push() as fast as you like (every RAF); frames go out on the
// throttle clock, one in flight at a time, newest frame always winning.
//
// Delivery health: every pump outcome is classified. A send rejection OR a
// bridge reply carrying wsOpen:false (F1 contract: the card page's socket to
// the card was not open, the frame was NOT delivered) counts as a failure;
// a reply without a wsOpen field (older firmware) is unknown → assumed
// delivered. Failures feed getStats() and the optional onHealth callback so
// the UI can warn and auto-stop instead of streaming into the void. A frame
// the transport could only partially deliver (a pre-v3 relay that cannot carry
// chunk offsets) is reported separately as truncated: delivered stays true for
// the part that IS lit, and the truncation reason rides the same health path
// so the UI can ask for a firmware update.
export function createCardFrameStream({
  host = '',
  fps = DEFAULT_FRAME_FPS,
  seg = undefined,
  transport = null,
  authority = null,
  keepaliveMs = FRAME_KEEPALIVE_MS,
  canSendFrame = () => true,
  canRelease = () => true,
  onHealth = null,
  ownershipCoordinator = defaultFrameOwnershipCoordinator,
  setIntervalImpl = (...args) => setInterval(...args),
  clearIntervalImpl = (...args) => clearInterval(...args),
  now = () => Date.now(),
  colorProfile = null,
  getColorProfile = null,
  physicalOrder = true,
} = {}) {
  const verifiedAuthority = authority || getActiveCardTransportAuthority(host);
  const wire = activeCardRequiresExactWrites() && verifiedAuthority?.ownerCapability
    ? createHttpFrameTransport(host, { authority: verifiedAuthority })
    : transport === 'bridge' || transport === 'legacy-bridge'
    ? createBridgeFrameTransport(host)
    : transport === 'direct' && verifiedAuthority?.ownerCapability
      ? createHttpFrameTransport(host, { authority: verifiedAuthority })
      : transport === 'direct'
      ? createDirectFrameTransport(host)
    : ['direct-lna', 'local-origin'].includes(transport) && verifiedAuthority?.ownerCapability
        ? createHttpFrameTransport(host, { authority: verifiedAuthority })
        : ['direct-lna', 'local-origin'].includes(transport)
          ? createDirectFrameTransport(host)
        : transport || defaultFrameTransport(host, { authority: verifiedAuthority });
  const ownershipHost = normalizeCardHost(host || readStoredCardHost());
  let frameFps = clampFrameFps(fps);
  let timer = null;
  let active = false;
  let yielded = false;
  let ownership = null;
  let transportClosed = false;
  let latest = null;
  let latestTag;
  let latestDirty = false;
  let pendingPress = false, lastAttemptAt = null;
  let deferredRepeat = false;
  let inflightPromise = null;
  let sendGeneration = 0;
  let stoppingPromise = null;
  let lastSentAt = 0;
  let lastDeliveredAt = 0;
  let sentFrames = 0;
  let droppedFrames = 0;
  let undeliveredFrames = 0;
  let consecutiveFailures = 0;
  let quickReplies = 0;
  let recent = null;
  let failingSince = 0;
  let lastError = null;
  let truncatedFrames = 0;
  let truncatedReason = null;
  let truncatedSince = 0;
  let truncationNotice = false;
  let truncationNoticeAt = 0;

  function closeTransport() {
    if (transportClosed) return;
    transportClosed = true;
    wire.close?.();
  }

  function noteFailure(error) {
    quickReplies = 0;
    recent = null;
    lastError = error;
    consecutiveFailures += 1;
    undeliveredFrames += 1;
    if (!failingSince) failingSince = now();
    // The frame never reached the card — keep it dirty so the very next tick
    // retries instead of waiting out the keepalive window.
    latestDirty = true;
  }

  function continuesPreview(run, tag, sentAt, size) {
    return run && recent?.run === run && sentAt >= recent.acceptedAt
      && recent.size === size && recent.screen === tag.screen && recent.source === tag.source
      && recent.valid();
  }

  // A single slower acceptance on an otherwise quick editor stream need
  // not cost another four replies. Keep only eight send times, scoped to
  // this lease and director turn. A second delay needs fresh evidence.
  function rememberPreview(tag, sentAt, frame, result) {
    const run = wire[PREVIEW_RUN];
    const elapsed = lastSentAt - sentAt;
    if (!run || !tag?.following || !tag.valid || tag.press || result?.truncated || elapsed < 0 || elapsed >= 500) {
      recent = null;
      return;
    }
    if (!continuesPreview(run, tag, sentAt, frame.length)) {
      recent = { run, size: frame.length, screen: tag.screen, source: tag.source, valid: tag.valid, quick: [] };
    }
    recent.acceptedAt = lastSentAt;
    if (elapsed < 250) {
      recent.frame = frame;
      if (result.expiresInMs <= MAX_REPEAT_INTERVAL_MS) recent.shortLeaseAt = sentAt;
      if (recent.quick.length === 8) recent.quick.shift();
      recent.quick.push(sentAt);
    } else {
      recent.since = recent.quick.length === 8 ? recent.quick[0] : null;
      recent.quick.length = 0;
    }
  }

  // Allow one more tick only if scheduled within 125 ms of the last
  // request start, including time spent waiting for its reply. Presses
  // and fresh proof requests always keep their original send slot.
  function canDeferRepeat(tag, frame, sentAt) {
    return recent?.quick.length === 8 && sentAt - recent.quick[0] < 2000
      && (recent.shortLeaseAt == null || recent.shortLeaseAt < recent.quick[0])
      && sentAt - recent.quick[7] + Math.round(1000 / frameFps) < MAX_REPEAT_INTERVAL_MS
      && tag?.level === 'screen' && (tag.screen === 'pattern' || tag.screen === 'layout')
      && typeof tag.source === 'string' && tag.source && Object.hasOwn(tag, 'press') && !tag.press
      && tag.waiting === null && typeof tag.valid === 'function' && typeof tag.following === 'function'
      && continuesPreview(wire[PREVIEW_RUN], tag, sentAt, frame.length)
      && recent.frame.every((pixel, i) => pixel === frame[i])
      && tag.following() === true && wire[CAN_DEFER_REPEAT]();
  }

  function clearPendingFrame() {
    latest = null;
    latestTag = null;
    latestDirty = false;
    pendingPress = false;
    deferredRepeat = false;
    recent = null;
  }

  // A partially delivered frame is NOT a failure — what was sent is genuinely
  // lit — but it must never read as full delivery either. The condition is
  // sticky while it lasts and clears the moment a whole frame lands.
  function noteTruncation(result) {
    if (result?.truncated !== true) {
      truncatedReason = null;
      truncatedSince = 0;
      truncationNotice = false;
      truncationNoticeAt = 0;
      return;
    }
    truncatedFrames += 1;
    truncatedReason = result.reason || 'frame-truncated';
    if (!truncatedSince) truncatedSince = now();
    truncationNotice = truncationNoticeAt === 0 || (now() - truncationNoticeAt) >= FRAME_TRUNCATION_NOTICE_MS;
    if (truncationNotice) truncationNoticeAt = now();
  }

  function emitHealth(frameTag, sentAt, sequenceRecovered) {
    if (typeof onHealth !== 'function') return;
    try {
      onHealth({
        active,
        ...(frameTag !== undefined ? { frameTag } : {}),
        ...(sequenceRecovered ? { sequenceRecovered: true } : {}),
        ...(sentAt !== undefined && !consecutiveFailures && lastDeliveredAt >= sentAt
          ? { sendMs: lastDeliveredAt - sentAt } : {}),
        delivered: consecutiveFailures === 0,
        consecutiveFailures,
        failingForMs: failingSince ? now() - failingSince : 0,
        lastDeliveredAt,
        lastError,
        otherWindow: lastError?.otherWindow === true,
        // Existing consumers all gate on delivered/consecutiveFailures before
        // reading reason, so surfacing the truncation cause here reaches the
        // UI without changing any failure path.
        reason: lastError?.reason || truncatedReason || null,
        truncated: Boolean(truncatedReason),
        truncatedReason,
        truncationNotice,
        truncatedForMs: truncatedSince ? now() - truncatedSince : 0,
      });
    } catch { /* a health listener must never break the pump */ }
  }

  function yieldOwnership(nextClaim) {
    if (yielded) return;
    yielded = true;
    active = false;
    sendGeneration += 1;
    if (timer !== null) { clearIntervalImpl(timer); timer = null; }
    clearPendingFrame();
    const reclaimed = nextClaim?.type === 'reclaim';
    const error = new Error(reclaimed
      ? 'Recover lights reclaimed this card from active browser frame streams.'
      : 'Another tab or Lightweaver screen took control of this card stream.');
    error.reason = reclaimed ? 'stream-reclaimed' : 'stream-superseded';
    // A claim made by this very window (another screen, a test tool) is told
    // apart from one made in another browser tab, which the owner can take back.
    error.otherWindow = ownershipCoordinator?.isForeign?.(nextClaim) === true;
    lastError = error;
    consecutiveFailures = Math.max(1, consecutiveFailures);
    undeliveredFrames += 1;
    if (!failingSince) failingSince = now();
    closeTransport();
    emitHealth();
  }

  // A newly painted Pattern choice can use an open send slot immediately.
  // Keep the original clock for ordinary frames and failed connections.
  function sendPendingPress() {
    if (!pendingPress || !active || inflightPromise || consecutiveFailures) return;
    if (latestTag?.press?.awaitingReply !== true) return;
    const period = Math.round(1000 / frameFps);
    if (lastAttemptAt !== null && now() - lastAttemptAt < period) return;
    void pump(true);
  }

  async function pump(immediate = false) {
    if (!active || inflightPromise || !canSendFrame()) return;
    const idleTooLong = latest && (now() - lastSentAt) >= keepaliveMs;
    if (!latestDirty && !deferredRepeat && !idleTooLong) return;
    const frame = latest;
    const frameTag = latestTag;
    if (frameTag?.valid && !frameTag.valid()) return;
    pendingPress = false;
    if (immediate) {
      clearIntervalImpl(timer);
      timer = setIntervalImpl(pump, Math.round(1000 / frameFps));
    }
    latestDirty = false;
    const generation = sendGeneration;
    const isCurrent = () => active
      && !yielded
      && generation === sendGeneration
      && canSendFrame()
      && (!frameTag?.valid || frameTag.valid())
      && (!ownership || ownership.isOwner());
    const send = (async () => {
      const sentAt = now();
      let sequenceRecovered = false;
      try {
        // Leave the pending sample replaceable for just one pump tick.
        // Leave all delivery counters untouched until an actual send.
        if (!deferredRepeat && canDeferRepeat(frameTag, frame, sentAt) && isCurrent()) {
          deferredRepeat = true;
          return;
        }
        deferredRepeat = false;
        // Leave a slow link its full deadline. Only abandon the wait for
        // a stale picture on a warm, responsive link with a newer one ready.
        const warm = quickReplies >= 4;
        const newerFrame = frameTag?.following && !frameTag.press ? note => {
          if (!latestTag) return false;
          if (latestTag.screen !== frameTag.screen || latestTag.source !== frameTag.source) {
            note?.('changed-owner');
            return false;
          }
          if (!isCurrent() || !frameTag.following()) return false;
          if (!latestDirty) { note?.('not-queued'); return false; }
          if (latest?.length !== frame.length || !latestTag.valid?.()) return false;
          if (!latest.some((pixel, i) => pixel !== frame[i])) { note?.('same-picture'); return false; }
          if (warm || (recent?.since != null && sentAt - recent.since < 2000
            && continuesPreview(wire[PREVIEW_RUN], frameTag, sentAt, frame.length))) return true;
          note?.('link-not-warm');
          return false;
        } : undefined;
        const editor = wire.kind === 'http' && frameTag?.level === 'screen'
          && (frameTag.screen === 'pattern' || frameTag.screen === 'layout') && frameTag.waiting === null
          && typeof frameTag.source === 'string' && frameTag.source && typeof frameTag.valid === 'function'
          && typeof frameTag.following === 'function';
        const options = { isCurrent, physicalOrder, newerFrame };
        if (editor) options[lastAttemptAt === null ? OPENING_EDITOR : RUNNING_EDITOR] = frameTag.screen;
        lastAttemptAt = sentAt;
        const result = await wire.sendFrame(frame, seg, options);
        // A newer same-host stream may claim ownership while this send is in
        // flight. Its acknowledgement must not revive or mark this stream
        // healthy after it has yielded.
        if (!isCurrent() || result?.fenced === true) return;
        if (result?.dropped === true) {
          droppedFrames += 1;
          const error = new Error('The newest frame was dropped because the card connection is congested.');
          error.reason = result.reason || 'transport-congested';
          noteFailure(error);
        } else if (result && (result.ok === false || result.relayed === false || result.delivered === false)) {
          const error = new Error(result.error || 'The card page did not relay the frame to the LEDs.');
          error.reason = result.reason || (result.wsOpen === false ? 'relay-socket-closed' : 'relay-send-failed');
          noteFailure(error);
        } else if (result && result.wsOpen === false) {
          // F1 contract: the relay accepted the postMessage but its socket to
          // the card was closed — the frame did NOT reach the LEDs.
          const error = new Error('The card page could not reach the card (its socket to the card is closed).');
          error.reason = 'relay-socket-closed';
          noteFailure(error);
        } else {
          lastSentAt = now();
          lastDeliveredAt = lastSentAt;
          sequenceRecovered = result?.[RECOVERED_SEQUENCE] === true;
          quickReplies = frameTag?.following && lastSentAt >= sentAt && lastSentAt - sentAt < 250
            ? Math.min(4, quickReplies + 1) : 0;
          rememberPreview(frameTag, sentAt, frame, result);
          sentFrames += 1;
          lastError = null;
          consecutiveFailures = 0;
          failingSince = 0;
          noteTruncation(result);
        }
      } catch (error) {
        if (isCurrent()) noteFailure(error);
      }
      if (isCurrent()) emitHealth(frameTag, sentAt, sequenceRecovered);
    })();
    inflightPromise = send;
    try {
      await send;
    } finally {
      if (inflightPromise === send) inflightPromise = null;
      sendPendingPress();
    }
  }

  function start() {
    if (active || yielded) return false;
    ownership = ownershipCoordinator?.claim?.({
      host: ownershipHost,
      startedAt: now(),
      onSuperseded: yieldOwnership,
    }) || null;
    active = true;
    lastSentAt = now();
    timer = setIntervalImpl(pump, Math.round(1000 / frameFps));
    return true;
  }

  function push(pixels, frameTag) {
    if (yielded || !Array.isArray(pixels) || !pixels.length) return false;
    // Frame producers intentionally reuse their pixel buffers. Keep our own
    // immutable snapshot so a later render cannot alter a queued/in-flight
    // frame.
    if (latestDirty) droppedFrames += 1; // previous frame never made the wire
    // The caller may be waiting on a particular picture. Its tag travels with
    // that picture even if the next one arrives before this reply.
    if (frameTag?.press !== latestTag?.press) {
      pendingPress = Boolean(frameTag?.press && frameTag.screen === 'pattern' && frameTag.level === 'screen'
        && frameTag.following && frameTag.valid && physicalOrder && wire.kind === 'http');
    }
    latestTag = frameTag;
    const profile = typeof getColorProfile === 'function' ? getColorProfile() : colorProfile;
    latest = profile
      ? pixels.map(pixel => applyPatternLabPreviewCalibrationToHex(pixel, profile))
      : pixels.slice();
    latestDirty = true;
    sendPendingPress();
    return true;
  }

  function stop({ cancel, requireRelease = false } = {}) {
    if (stoppingPromise) return stoppingPromise;
    if (!active) {
      ownership?.release?.();
      ownership = null;
      closeTransport();
      if (requireRelease) return Promise.reject(revokedStreamError());
      return Promise.resolve();
    }
    const claim = ownership;
    const ownsCard = reply => !yielded && canRelease(reply) && (claim?.isOwner?.() ?? true);
    const pendingSend = inflightPromise;
    active = false;
    sendGeneration += 1;
    if (timer !== null) { clearIntervalImpl(timer); timer = null; }
    clearPendingFrame();
    // Release the card's frame-source claim so its own pattern resumes —
    // the existing control path, never a bespoke stop message.
    stoppingPromise = (async () => {
      try {
        // Anything already posted to the wire must settle before cancel. The
        // generation/authority fence prevents later chunks from following it,
        // and this ordering guarantees cancel is the last command to land.
        if (pendingSend) {
          // Stop the connection checks and handshake only. A write already
          // on its way still has to drain before the release.
          wire.cancelPendingOpen?.();
          await pendingSend;
        }
        if (ownsCard()) {
          if (cancel) await cancel(ownsCard, wire.kind === 'http' ? () => wire.sendCancel() : null);
          else {
            const reply = await wire.sendCancel(requireRelease ? ownsCard : undefined);
            if (requireRelease && (!ownsCard() || reply?.ok !== true || reply.revoked || reply.stopped === false)) throw revokedStreamError();
            // The card refusing the release must not read as the look being back.
            if (bridgeReplyFailed(reply)) throw Object.assign(new Error('The card did not accept the release of the lights'), { reason: 'release-refused', status: reply.status });
          }
        } else if (requireRelease) throw revokedStreamError();
      } catch (error) {
        lastError = error;
        if (cancel || requireRelease) throw error;
      } finally {
        claim?.release?.();
        ownership = null;
        closeTransport();
      }
    })();
    return stoppingPromise;
  }

  return {
    start,
    push,
    stop,
    setFps(next) {
      frameFps = clampFrameFps(next);
      if (active && timer !== null) {
        clearIntervalImpl(timer);
        timer = setIntervalImpl(pump, Math.round(1000 / frameFps));
      }
    },
    isActive() { return active; },
    // The card's own answer about who holds the lights; null when it cannot say.
    studioOwner: () => (typeof wire.studioOwner === 'function' ? wire.studioOwner() : Promise.resolve(null)),
    getStats() {
      return {
        active,
        fps: frameFps,
        transport: wire.kind || 'custom',
        sentFrames,
        droppedFrames,
        undeliveredFrames,
        truncatedFrames,
        truncated: Boolean(truncatedReason),
        truncatedReason,
        consecutiveFailures,
        failingForMs: failingSince ? now() - failingSince : 0,
        lastSentAt,
        lastDeliveredAt,
        lastError,
      };
    },
  };
}
