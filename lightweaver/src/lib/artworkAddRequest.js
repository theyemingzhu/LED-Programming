// A small hand-off between Card Home and the Artworks list: "add this card to a
// place". Card Home sets what it knows about the connected card, then opens the
// Projects panel; the Artworks list shows a ready form for it. Nothing here
// talks to a card or the library. "Not now" is remembered per card in this
// browser only.
import { CARD_NOT_NOW_PREFIX } from './artworkSetup.js';

let current = null;
const listeners = new Set();

function notify() {
  for (const listener of [...listeners]) listener();
}

// card: { cardId, name, cardHostname?, cardAddress? }
export function requestAddCard(card) {
  if (!card?.cardId) return;
  current = { cardId: card.cardId, name: card.name || '', cardHostname: card.cardHostname || '', cardAddress: card.cardAddress || '' };
  notify();
}

export function clearAddCardRequest() {
  if (!current) return;
  current = null;
  notify();
}

export function getAddCardRequest() {
  return current;
}

export function subscribeAddCardRequest(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readCardNotNow(cardId) {
  if (!cardId) return false;
  try { return localStorage.getItem(CARD_NOT_NOW_PREFIX + cardId) === '1'; } catch { return false; }
}

export function writeCardNotNow(cardId) {
  if (!cardId) return;
  try { localStorage.setItem(CARD_NOT_NOW_PREFIX + cardId, '1'); } catch { /* A private window forgets it; the line then returns next visit. */ }
}
