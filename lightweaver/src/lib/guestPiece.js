// The one way in to a piece: the printed card and the private link both open
// Your pieces with the card's own address in the hash,
//   #screen=pieces&host=...&cardId=...&name=...   (plate= and link= when known)
// so the lights can be found and played before anyone signs in. An email is
// asked for once, when someone keeps a look they made. docs/owner-looks.md
//
// Kept in this browser, by card id: where the card last answered, whether this
// person has lit it before, and the one made look that waits for a sign-in.
import { buildClientPlayerLink, normalizeClientPairing } from '../client/clientPairing.js';
import { CUSTOMER_HOME_VIEW } from './customerHome.js';
import { cleanName, normalizeMake } from './ownerSetShape.js';
import { isPlateCode } from './pieceLinks.js';

export const PIECE_SITE = 'https://led.mandalacodes.com/';
const VISIT_KEY = 'lw_guest_piece_v1:';
const LOOK_KEY = 'lw_waiting_look_v1:';
// A look nobody came back for is not brought to an account much later.
const LOOK_WAITS_MS = 7 * 24 * 60 * 60 * 1000;

const paramsOf = hash => {
  const body = String(hash || '').replace(/^#/, '');
  return new URLSearchParams(body.includes('=') ? body : '');
};

// The parts of a piece's address that every link to it carries.
function pieceParams(screen, { host, cardId, name = '', plate = '', link = '' }) {
  const pair = normalizeClientPairing({ host, cardId, name, link });
  const params = new URLSearchParams({ screen, host: pair.host, cardId: pair.cardId });
  if (pair.name) params.set('name', pair.name);
  if (isPlateCode(plate)) params.set('plate', plate);
  if (pair.link) params.set('link', pair.link);
  return `#${params}`;
}

/** The hash that opens a piece with no account. Throws on an address no card can have. */
export const guestPieceHash = piece => pieceParams(CUSTOMER_HOME_VIEW, piece);
export const guestPieceUrl = piece => `${PIECE_SITE}${guestPieceHash(piece)}`;
/** The same for an artwork whose card address the website knows, else ''. */
export function pieceGuestUrl(artwork) {
  for (const host of [artwork?.cardHostname, artwork?.cardAddress]) {
    try { if (host) return guestPieceUrl({ host, cardId: artwork.cardId, name: artwork.name, plate: artwork.registryCode }); } catch { /* No card can have that address. */ }
  }
  return '';
}
/** Help for a dark piece, by its plate, that knows the way back to the lights. */
export const guestHelpHash = piece => pieceParams('help', { ...piece, link: '' });
/** The phone player on the same piece, for speed, color and new versions. */
export const guestPlayerUrl = ({ host, cardId, name, link }) => buildClientPlayerLink({ host, cardId, name, link });

/** The piece a hash carries the address of, or null. `signIn` is the person's own press on Sign in. */
export function readGuestPiece(hash, screen = CUSTOMER_HOME_VIEW) {
  const params = paramsOf(hash);
  if (String(params.get('screen') || '').toLowerCase() !== screen) return null;
  try {
    const plate = params.get('plate') || '';
    return {
      link: '', ...normalizeClientPairing({ host: params.get('host'), cardId: params.get('cardId'), name: params.get('name'), link: params.get('link') }),
      plate: isPlateCode(plate) ? plate : '', signIn: params.get('signin') === '1',
    };
  } catch { return null; }
}

export function guestSignInHash(hash, on = true) {
  const params = paramsOf(hash);
  if (on) params.set('signin', '1'); else params.delete('signin');
  return `#${params}`;
}

// Someone signed in to Studio, not to a home of their own, who opens the link
// from a piece sees what an owner sees. It narrows the screens this hash may
// name and nothing else; any other address is Studio as always.
export function guestPieceGate(session, hash, customerHome) {
  return session?.status === 'authenticated' && !customerHome && Boolean(readGuestPiece(hash));
}

function read(key) {
  try { return JSON.parse(globalThis.localStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
  try { globalThis.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function readVisit(cardId) {
  const value = read(VISIT_KEY + cardId);
  return { host: typeof value?.host === 'string' ? value.host : '', lit: value?.lit === true };
}
export const noteVisit = (cardId, change) => write(VISIT_KEY + cardId, { ...readVisit(cardId), ...change });

/** The look someone made here and pressed Keep on, before they were signed in. */
export function readWaitingLook(cardId) {
  const value = cardId ? read(LOOK_KEY + cardId) : null;
  const make = normalizeMake(value?.make);
  if (!make || !(Date.now() - value.at < LOOK_WAITS_MS)) return null;
  return { make, name: cleanName(value.name), host: typeof value.host === 'string' ? value.host : '' };
}
export const keepWaitingLook = (cardId, { make, name, host = '' }) => write(LOOK_KEY + cardId, { make, name, host, at: Date.now() });
export function clearWaitingLook(cardId) {
  try { globalThis.localStorage.removeItem(LOOK_KEY + cardId); } catch { /* It lapses by itself. */ }
}
