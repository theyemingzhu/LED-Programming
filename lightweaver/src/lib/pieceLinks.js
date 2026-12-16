// The owner loop: a piece's plate, Your pieces, the phone player and the
// piece's public record each link to the next. Every function here is a pure
// function of a string, so no screen keeps a second copy of where it is.
//
// - The plate code is the art registry's address for a piece.
// - Your pieces is named by the URL hash (screen=pieces); the optional
//   piece= and plate= keys say which row to bring into view.
// - The record address is the art site's permanent plate URL.

import { buildClientPlayerLink } from '../client/clientPairing.js';
import { CUSTOMER_HOME_VIEW } from './customerHome.js';

export const PLATE_CODE = /^AR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
// Artwork ids are opaque; keep only what is safe to carry in a hash.
const ARTWORK_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const RECORD_SITE = 'https://adrianrasmussen.com/qr/';

export function isPlateCode(code) {
  return typeof code === 'string' && PLATE_CODE.test(code);
}

// True when a hash names Your pieces or an opened piece (#screen=pieces,
// #screen=piece...), the addresses a plate's door link and Your pieces use.
export function namesPieces(hash) {
  const body = String(hash || '').replace(/^#/, '');
  if (!body.includes('=')) return false;
  return new URLSearchParams(body).get('screen')?.toLowerCase().startsWith('piece') === true;
}

// The hash for Your pieces. A piece wins over a plate when both are given.
export function yourPiecesHash({ artworkId, plate } = {}) {
  const params = new URLSearchParams({ screen: CUSTOMER_HOME_VIEW });
  if (typeof artworkId === 'string' && ARTWORK_ID.test(artworkId)) params.set('piece', artworkId);
  else if (isPlateCode(plate)) params.set('plate', plate);
  return `#${params}`;
}

// Which row a hash names. An invalid plate or id is ignored, never an error.
export function readPiecesHash(hash) {
  const body = String(hash || '').replace(/^#/, '');
  const params = new URLSearchParams(body.includes('=') ? body : '');
  const artworkId = params.get('piece') || '';
  const plate = params.get('plate') || '';
  return {
    artworkId: ARTWORK_ID.test(artworkId) ? artworkId : '',
    plate: isPlateCode(plate) ? plate : '',
  };
}

// The piece's public record on the art site, or '' when there is no valid plate.
export function pieceRecordUrl(code) {
  return isPlateCode(code) ? `${RECORD_SITE}${code}` : '';
}

// The phone player's link for a piece whose card address is known, without any
// private token. '' when the website does not know where the card was seen.
export function pieceOpenPlayerUrl(artwork) {
  const cardId = artwork?.cardId;
  if (!cardId) return '';
  for (const host of [artwork.cardHostname, artwork.cardAddress]) {
    if (!host) continue;
    try {
      return buildClientPlayerLink({ host, cardId, name: artwork.name || '' });
    } catch { /* An address the player would refuse is no address. */ }
  }
  return '';
}
