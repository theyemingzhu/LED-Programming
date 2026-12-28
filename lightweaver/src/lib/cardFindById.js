// Find one exact card by its permanent id and connect to it, wherever the
// router has put it. Every other card met on the way goes to onOther.
import { findAndConnectCard } from './cardFind.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { searchPickerCards, selectPickerCard, pickerCardFromStatus } from './cardPicker.js';
import { getCardLinkState, isCardTransportConnected, isCardLinkUserDisconnected, subscribeCardLink } from './cardLink.js';
import { cardSwitchPending, subscribeCardSwitch } from './cardSwitch.js';
import { hasStudioHardwareOperation, STUDIO_HARDWARE_OPERATION_EVENT } from './studioHardwareOperation.js';
import { getActiveUsbInspection } from './usbInspection.js';
import { readCardCommissioning } from './cardCommissioningFlow.js';

let quiet = null;
/** A press by the person always goes first; the quiet search stands down. */
export function stopQuietCardSearch() { quiet?.abort(); quiet = null; }

export async function findCardById(cardId, { link = {}, accountCards = [], onOther = () => {}, onProgress = () => {}, signal, findOptions = {}, stillCurrent } = {}) {
  const pairedId = readPersistedCardIdentity()?.id || link.expectedCard?.id || link.card?.id || '';
  if (cardId && cardId === pairedId) {
    const row = accountCards.find(card => card.cardId === cardId);
    return findAndConnectCard({
      ...findOptions, link, signal, onProgress,
      knownHosts: [row?.address, row?.hostname].filter(Boolean),
      onOther: ({ host, status }) => { const card = pickerCardFromStatus(host, status); if (card) onOther(card); },
    });
  }
  let match = null;
  const matched = new AbortController();
  const abort = () => matched.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const result = await searchPickerCards({
      sweep: true, accountCards, signal: matched.signal,
      onCard: card => {
        if (cardId && card.id === cardId && card.exactWrites) { match = card; matched.abort(); } else onOther(card);
      },
    });
    if (signal?.aborted || (stillCurrent && !stillCurrent())) return { ok: false, reason: 'cancelled' };
    if (!match) return { ok: false, reason: 'not-found', others: result.cards.length };
    const picked = await selectPickerCard(match, { connect: true, explicitReconnect: !stillCurrent, signal });
    if (signal?.aborted) return { ok: false, reason: 'cancelled' };
    return picked.connected ? { ok: true, connected: true, card: picked.card } : { ok: false, reason: picked.reason };
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

// A reboot or a wiring check temporarily takes away the live transport.
// That interval still belongs to the card the person selected.
function cardInUse(link) {
  return isCardTransportConnected(link) || isCardLinkUserDisconnected(link)
    || ['revalidating', 'reconnecting', 'reconnecting-bridge'].includes(link.state)
    || ['pending', 'recovering'].includes(link.activity)
    || link.plannedRestartUntil > Date.now() || link.checkHoldUntil > Date.now()
    || link.handoffCorrelation || cardSwitchPending() || hasStudioHardwareOperation()
    || getActiveUsbInspection() || readCardCommissioning();
}

/** One quiet search, including its initial delay and its permission check. */
export async function findCardQuietly(cardId, { headStartMs, maySearch, getAccountCards, ...options } = {}) {
  stopQuietCardSearch();
  const cancelled = { ok: false, reason: 'cancelled' };
  if (!cardId || cardInUse(options.link || getCardLinkState())) return cancelled;
  const controller = new AbortController();
  const { signal } = controller;
  quiet = controller;
  const cancel = () => controller.abort();
  const paired = readPersistedCardIdentity();
  const current = () => {
    const link = getCardLinkState();
    const now = readPersistedCardIdentity();
    return !signal.aborted && link.state !== 'connecting' && !cardInUse(link)
      && paired?.id === now?.id && paired?.pickerSelectionId === now?.pickerSelectionId;
  };
  let searching = false;
  const stopSwitch = subscribeCardSwitch(cancel);
  const stopLink = subscribeCardLink(link => {
    // Selecting our own result dispatches connecting, then connected,
    // synchronously. Do not abort our own verified activation halfway.
    if (searching && (link.state === 'connecting' && link.expectedCard?.id === cardId
      || isCardTransportConnected(link) && link.card?.id === cardId)) return;
    if (cardInUse(link) || (searching && link.state === 'connecting')) cancel();
  });
  const win = globalThis.window;
  win?.addEventListener?.(STUDIO_HARDWARE_OPERATION_EVENT, cancel);
  try {
    if (headStartMs > 0) await new Promise(resolve => {
      const timer = setTimeout(resolve, headStartMs);
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    if (!current()) return cancelled;
    if (maySearch && (!await maySearch() || !current())) return cancelled;
    searching = true;
    return await findCardById(cardId, {
      ...options, link: getCardLinkState(), accountCards: getAccountCards?.() || options.accountCards, signal, stillCurrent: current,
    });
  } finally {
    stopSwitch();
    stopLink();
    win?.removeEventListener?.(STUDIO_HARDWARE_OPERATION_EVENT, cancel);
    if (quiet === controller) quiet = null;
  }
}
