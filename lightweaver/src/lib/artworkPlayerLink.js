// The private link for the phone player, as the owner copies and sends it.
// It is the normal player link (client/clientPairing.js) plus one more
// fragment field, `link`, that carries the token. Pure: no network.
import { buildClientPlayerLink } from '../client/clientPairing.js';

// What the owner is told, once, when a link is made.
export const PRIVATE_LINK_WARNING = 'Anyone with this link can load new versions onto this piece. It is shown once.';

// When the artwork's card address is known (an account card of the same card
// id with an address or a name), the link carries the usual host and card.
// Otherwise it carries the private link alone, and the phone keeps whatever
// pairing it already has.
export function artworkPlayerLink({ artwork, cards = [], token }) {
  const known = (Array.isArray(cards) ? cards : []).find(card => card?.cardId && card.cardId === artwork?.cardId);
  const host = String(known?.address || known?.hostname || '').trim();
  if (host && artwork?.cardId) {
    try {
      return buildClientPlayerLink({ host, cardId: artwork.cardId, name: artwork.name, link: token });
    } catch { /* An address the player would refuse falls back to the private link alone. */ }
  }
  return buildClientPlayerLink({ link: token });
}
