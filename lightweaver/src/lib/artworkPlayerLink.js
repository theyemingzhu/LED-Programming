// The private link of a piece, as the maker copies and prints it. It opens the
// one way in (guestPiece.js), with one more fragment field, `link`, that carries
// the token on to the phone player, where new versions are loaded. Pure: no
// network. Links made before this, on the player's own address, keep working.
import { buildClientPlayerLink } from '../client/clientPairing.js';
import { guestPieceUrl } from './guestPiece.js';

// What the owner is told, once, when a link is made.
export const PRIVATE_LINK_WARNING = 'Anyone with this link can load new versions onto this piece. It is shown once.';

// When the artwork's card address is known (an account card of the same card
// id with an address or a name), the link carries the usual host and card.
// Otherwise it is the player's link with the private link alone, and the phone
// keeps whatever pairing it already has.
export function artworkPlayerLink({ artwork, cards = [], token }) {
  const known = (Array.isArray(cards) ? cards : []).find(card => card?.cardId && card.cardId === artwork?.cardId);
  const host = String(known?.address || known?.hostname || '').trim();
  if (host && artwork?.cardId) {
    try {
      return guestPieceUrl({ host, cardId: artwork.cardId, name: artwork.name, plate: artwork.registryCode, link: token });
    } catch { /* An address the player would refuse falls back to the private link alone. */ }
  }
  return buildClientPlayerLink({ link: token });
}
