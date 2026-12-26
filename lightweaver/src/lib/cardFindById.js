// Find one exact card by its permanent id and connect to it, wherever the
// router has put it. Every other card met on the way goes to onOther.
import { findAndConnectCard } from './cardFind.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { searchPickerCards, selectPickerCard, pickerCardFromStatus } from './cardPicker.js';

let quiet = null;
/** A press by the person always goes first; the quiet search stands down. */
export function stopQuietCardSearch() { quiet?.abort(); quiet = null; }

export async function findCardById(cardId, { link = {}, accountCards = [], onOther = () => {}, onProgress = () => {}, signal, findOptions = {} } = {}) {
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
    if (signal?.aborted) return { ok: false, reason: 'cancelled' };
    if (!match) return { ok: false, reason: 'not-found', others: result.cards.length };
    const picked = await selectPickerCard(match, { connect: true, explicitReconnect: true, signal });
    if (signal?.aborted) return { ok: false, reason: 'cancelled' };
    return picked.connected ? { ok: true, connected: true, card: picked.card } : { ok: false, reason: picked.reason };
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

/** The same search without anyone pressing: one at a time, and it can be stopped. */
export async function findCardQuietly(cardId, options = {}) {
  stopQuietCardSearch();
  const controller = new AbortController();
  quiet = controller;
  try { return await findCardById(cardId, { ...options, signal: controller.signal }); }
  finally { if (quiet === controller) quiet = null; }
}
