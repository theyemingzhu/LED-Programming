// One shared wrapper for every "Recover lights" action in Studio.
//
// Four surfaces send the safe recovery frame (Card overview, Patterns' LED
// repair, Playlist's physical recovery, and the light-check overlay). They
// used to call recoverCardLights directly with four hand-rolled copies of the
// surrounding ceremony; the card-overview variant additionally proved the
// card came back with an exact ready-state readback. This module carries the
// send plus that optional readback verifier, while every screen keeps its own
// payload, timing, and user-facing copy — those genuinely differ per surface
// (brightness, restart behavior, and the bench-card honesty message most of
// all).
import { recoverCardLights } from './cardLiveControl.js';
import { readCardStatusEnvelope } from './cardPushClient.js';
import { isCardTransportConnected } from './cardConnectionFlow.js';

// Being unable to play is not evidence that the connection was lost.
// Nothing here grants control or changes the card's readiness.
export function recoverySupportMode(link, lifecycle) {
  const id = link?.card?.id;
  if (!lifecycle?.exactCard || !id || !isCardTransportConnected(link)
    || link.readiness?.cardId !== id || (link.expectedCard?.id && link.expectedCard.id !== id)
    || !link.validatedBootId || link.readiness.bootId !== link.validatedBootId
    || link.missedPings || link.requiresStableRevalidation) return 'reconnect';
  if (lifecycle.installedControlsReady) return 'ready';
  if (lifecycle.state === 'attention-required' && !link.handoffCorrelation
    && !['pending', 'recovering'].includes(link.activity)) return 'read';
  return 'inspect';
}

// A status read after a recovery is independent from the command's receipt.
// Require the same boot when the caller did not request a restart.
export function requireExactReadyCardStatus(status, expectedCardId, expectedBootId = '') {
  const expected = String(expectedCardId || '').trim();
  if (!expected || !status || status.cardId !== expected) throw new Error('A different card answered the hardware check. Reconnect the expected card.');
  if (expectedBootId && status.bootId !== expectedBootId) throw new Error('The card restarted during the hardware check. Wait for Studio to verify it again.');
  if (status.runtimePhase !== 'ready' || status.knownGoodProject !== true || status.commandReady !== true || status.outputReady !== true
    || status.safeMode === true || status.playbackReady === false || status.ok === false) {
    const error = new Error('The card answered, but its runtime or LED output is not ready. Use Verify hardware to check again without changing the lights. If this continues, open the Connection log in Support.');
    error.code = 'card-not-ready';
    throw error;
  }
  return status;
}

/**
 * Send the recovery frame, optionally proving the exact card's ready state
 * afterwards.
 *
 * @param {object} look     Passed through to recoverCardLights unchanged.
 * @param {object} options  recoverCardLights options (host, timeoutMs,
 *   restartCard, transport, …) plus:
 *   - verifyReadback: { expectedCardId, expectedBootId? } — after the recovery send, read the
 *     status envelope from the same host and require an exact ready answer
 *     from that card id. Omitted = send-only, exactly the old direct call.
 *   - recoverImpl / readStatusImpl — test seams.
 * @returns the recoverCardLights response (so callers can keep reading
 *   `response.restarted`).
 */
export async function recoverCardLightsVerified(look = {}, options = {}) {
  const {
    verifyReadback = null,
    recoverImpl = recoverCardLights,
    readStatusImpl = readCardStatusEnvelope,
    ...recoverOptions
  } = options;
  const response = await recoverImpl(look, recoverOptions);
  if (verifyReadback) {
    let status;
    try {
      status = await readStatusImpl({ host: recoverOptions.host, transport: recoverOptions.transport });
      requireExactReadyCardStatus(status, verifyReadback.expectedCardId, verifyReadback.expectedBootId);
    } catch (cause) {
      // The send already returned an acknowledgement. A lost status reply
      // calls for a read, never another warm-white command.
      const detail = status ? cause.message : 'Studio could not confirm the card’s status. Use Verify hardware to check again without changing the lights.';
      const error = new Error(`Recovery command acknowledged. ${detail}`, { cause });
      error.recoveryAcknowledged = true;
      error.code = cause?.code;
      throw error;
    }
  }
  return response;
}
