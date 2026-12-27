import { captureCardMutation, fetchCardMutation } from './cardTransport.js';
// The non-destructive escape from a card stranded on the bench/provisional
// Find-my-strips project (discovery findings 2026-08-06 #1/#5b).
// POST /api/clear-project with the {"confirm":"CLEAR"} token erases only the
// saved project/wiring/discovery/recovery state — WiFi credentials and any
// owner rename survive on the card — then the card reboots into factory phase
// on the same network.
//
// Transport mirrors benchInstall.js/recoverCardLights: http/file Studio talks
// to the card directly (same guardDirectCardMutation identity gate as every
// other direct mutation); HTTPS Studio relays over the card-page bridge, where
// the 'clear-project' relay first shipped in bridge protocol v5 — older card
// firmware has no relay for it, so the caller gets an honest firmware-update
// message instead of a silent no-op.

import { getCardBridgeVersion, sendCardBridgeRequest } from './cardBridge.js';
import { canPushDirectlyToCard, cardHostToUrl } from './cardConnection.js';
import { guardDirectCardMutation } from './cardIdentity.js';
import { readCardStatusEnvelope } from './cardPushClient.js';
import { isTransientCardFailure } from './cardTransientFailure.js';

export const CLEAR_PROJECT_CONFIRM_TOKEN = 'CLEAR';
// LW_BRIDGE_VERSION 5 (LightweaverWeb.cpp) added the 'clear-project' relay.
export const CLEAR_PROJECT_MIN_BRIDGE_VERSION = 5;

const CLEAR_ATTEMPTS = 3;
const CLEAR_READ_BACKS = 6;
const CLEAR_READ_BACK_MS = 1500;

export class ClearProjectError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'ClearProjectError';
    // 'bridge-too-old' | 'refused' | 'unacknowledged' | 'unconfirmed'
    this.reason = reason;
  }
}

function requireClearAcknowledgement(response) {
  if (response?.ok !== true) {
    throw new ClearProjectError(
      'unacknowledged',
      response?.error || 'The card did not confirm that the temporary setup was cleared.',
    );
  }
  return response;
}

async function postClearProjectDirect({ host, timeoutMs, fetchImpl, guardImpl, verifyDiscovery }) {
  const binding = captureCardMutation(host);
  await guardImpl(host, { fetchImpl, timeoutMs });
  verifyDiscovery?.();
  const doFetch = fetchImpl || globalThis.fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const response = await fetchCardMutation(`${cardHostToUrl(host)}/api/clear-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: CLEAR_PROJECT_CONFIRM_TOKEN }),
      signal: ctrl.signal,
    }, doFetch, binding);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.ok !== true) {
      throw new ClearProjectError('refused', body?.error || `The card refused the clear (${response.status}).`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

// The card restarts as part of clearing, and a busy card can stay silent for
// longer than one request waits. A lost reply says nothing about the clear, so
// ask the card what it holds: empty means done, still holding the setup means
// ask again (clearing twice is harmless).
async function clearWithReadBack(send, { readStatus, waitImpl }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      if (error instanceof ClearProjectError || !isTransientCardFailure(error)) throw error;
    }
    for (let read = 0; read < CLEAR_READ_BACKS; read += 1) {
      await waitImpl(CLEAR_READ_BACK_MS);
      const status = await readStatus().catch(() => null);
      if (!status) continue;
      if (!status.projectId && status.knownGoodProject === false) return { ok: true, confirmedByStatus: true };
      break;
    }
    if (attempt >= CLEAR_ATTEMPTS) {
      throw new ClearProjectError('unconfirmed', 'The card did not confirm the clear. Keep it powered, then try again.');
    }
  }
}

export async function clearCardProject({
  host,
  timeoutMs = 8000,
  // The established link's transport wins over the page-protocol guess; see
  // recoveryUsesBridge in cardLiveControl.js for why the two can disagree.
  transport,
  direct = transport === 'direct' ? true : transport === 'bridge' ? false : canPushDirectlyToCard(),
  fetchImpl,
  guardImpl = guardDirectCardMutation,
  bridgeRequestImpl = sendCardBridgeRequest,
  bridgeVersion = getCardBridgeVersion(),
  readStatusImpl = readCardStatusEnvelope,
  verifyDiscovery,
  waitImpl = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  // Discovery's proof is for one stage on one boot. A timeout cannot
  // authorize another clear, even if the same address answers again.
  if (direct) {
    if (verifyDiscovery) return postClearProjectDirect({ host, timeoutMs, fetchImpl, guardImpl, verifyDiscovery });
    return clearWithReadBack(() => postClearProjectDirect({ host, timeoutMs, fetchImpl, guardImpl }), {
      readStatus: () => readStatusImpl({ host, transport: 'direct', ...(fetchImpl ? { fetchImpl } : {}) }), waitImpl,
    });
  }
  if (bridgeVersion < CLEAR_PROJECT_MIN_BRIDGE_VERSION) {
    throw new ClearProjectError(
      'bridge-too-old',
      'This card is running older firmware that cannot clear the temporary setup from here. '
      + 'Update the card from the Install screen first, or install your project to replace the temporary setup.',
    );
  }
  if (verifyDiscovery) {
    verifyDiscovery();
    return requireClearAcknowledgement(await bridgeRequestImpl('clear-project', { confirm: CLEAR_PROJECT_CONFIRM_TOKEN },
      { host, timeoutMs, retryOnTimeout: false }));
  }
  return clearWithReadBack(async () => requireClearAcknowledgement(await bridgeRequestImpl(
    'clear-project',
    { confirm: CLEAR_PROJECT_CONFIRM_TOKEN },
    { host, timeoutMs },
  )), { readStatus: () => readStatusImpl({ host, transport: 'bridge' }), waitImpl });
}
