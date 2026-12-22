// Reads /api/status of one piece's own card, once, for a person looking at that
// piece in Studio. It only ever asks the card Studio is already linked to:
// another card's link is never taken over.
import { getCardLinkState } from './cardLink.js';
import { getActiveCardTransportAuthority, reacquireCardTransportAuthority } from './cardTransport.js';

const idOf = value => String(value || '').toLowerCase();

export function linkedCardId(link) {
  return idOf(link?.card?.id || link?.readiness?.cardId || link?.expectedCard?.id);
}

// The status, or null when the card is not linked or does not answer now.
export async function readPieceStatus(cardId, {
  linkState = getCardLinkState, getAuthority = getActiveCardTransportAuthority,
  reacquire = reacquireCardTransportAuthority, timeoutMs = 4000,
} = {}) {
  const link = linkState();
  if (!cardId || !link?.host || linkedCardId(link) !== idOf(cardId)) return null;
  const ask = async authority => {
    if (!authority || idOf(authority.cardId) !== idOf(cardId)) return null;
    const status = await authority.request('/api/status', { signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
    return idOf(status?.cardId) === idOf(cardId) ? status : null;
  };
  const known = await ask(getAuthority(link.host));
  if (known) return known;
  // A restart retires the old connection. Join the same card again, by its id.
  const fresh = await reacquire({ host: link.host, expectedCardId: link.card?.id || link.expectedCard?.id || cardId, transport: link.transport, timeoutMs }).catch(() => null);
  return fresh?.connected ? ask(fresh) : null;
}
