// Finding pieces again: when a router hands a card a new address, the places
// the library remembers go stale. One press on "Search this Wi-Fi" looks for
// the cards on the local network (searchPickerCards, which only reads each
// card's status) and matches what answers to the place's pieces by exact card
// id. These are the pure parts: what to ask, how to match, what to remember
// and what to say. The panel owns the press and the requests.
//
// Nothing here writes to a card, opens a pairing or runs by itself.
import { pieceHostFields } from '../client/pieceHost.js';
import { NOT_REACHED_SENTENCE, nothingFoundSentence } from './placeSession.js';

const text = value => String(value ?? '').trim();

export const SEARCHING_SENTENCE = 'Searching this Wi-Fi for your pieces';
export const SEARCH_BUTTON_LABEL = 'Search this Wi-Fi';
export { NOT_REACHED_SENTENCE };

function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// What the search is told about the pieces it may already know: each artwork's
// card id with where the library last saw it, then the account's own cards. The
// search uses the addresses to know which part of the network to look at first.
export function searchAccountRows(artworks, cards = []) {
  const rows = [];
  for (const artwork of Array.isArray(artworks) ? artworks : []) {
    const cardId = text(artwork?.cardId);
    if (cardId) rows.push({ cardId, name: text(artwork.name), hostname: artwork.cardHostname || '', address: artwork.cardAddress || '' });
  }
  for (const card of Array.isArray(cards) ? cards : []) {
    if (text(card?.cardId)) rows.push({ cardId: text(card.cardId), name: text(card.name), hostname: card.hostname || '', address: card.address || '' });
  }
  return rows;
}

// The hosts a found card can be reached at, best first: the address that
// answered, then the one it was found by, then its own name.
export function hostsForFoundCard(record) {
  const hosts = [];
  for (const value of [record?.address, record?.host, record?.hostname]) {
    const host = text(value);
    if (host && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

// Match found cards to artworks by exact card id only. A card that is not a
// piece of these artworks is dropped and never mentioned again.
//   answers { matches: [{ artwork, record, hosts }], ignored: number }
export function matchFoundCards(artworks, records) {
  const byId = new Map();
  for (const artwork of Array.isArray(artworks) ? artworks : []) {
    const cardId = text(artwork?.cardId);
    if (cardId && !byId.has(cardId)) byId.set(cardId, artwork);
  }
  const seen = new Set();
  const matches = [];
  let ignored = 0;
  for (const record of Array.isArray(records) ? records : []) {
    const id = text(record?.id);
    const artwork = byId.get(id);
    const hosts = hostsForFoundCard(record);
    if (!artwork || !hosts.length || seen.has(id)) { ignored += 1; continue; }
    seen.add(id);
    matches.push({ artwork, record, hosts });
  }
  return { matches, ignored };
}

// What to remember in the library about a piece that was found: only a .local
// name or a private home address, never the setup network (pieceHostFields).
// The card's own hostname and address count only when the card was verified at
// one of the hosts it was found by.
export function rememberBody(record, verifiedHost) {
  const verified = text(verifiedHost);
  const body = { ...pieceHostFields(verified) };
  if (verified && hostsForFoundCard(record).includes(verified)) {
    Object.assign(body, pieceHostFields(record?.hostname), pieceHostFields(record?.address), pieceHostFields(verified));
  }
  return body;
}

// One sentence after a search.
//   before, after: the panel's pieces ({ name, reachable }) before and after
//   secure, answer: as for nothingFoundSentence, for when nothing at all was found
export function searchSentence(before, after, { secure = false, answer = 'unknown' } = {}) {
  const total = after.length;
  if (!after.some(piece => piece.reachable)) return nothingFoundSentence({ secure, answer });
  const was = new Set(before.filter(piece => piece.reachable).map(piece => piece.artworkId ?? piece.name));
  const key = piece => piece.artworkId ?? piece.name;
  const added = after.filter(piece => piece.reachable && !was.has(key(piece))).map(piece => piece.name);
  const missing = after.filter(piece => !piece.reachable).map(piece => piece.name);
  if (!missing.length) return total === 1 ? 'The piece was found.' : `All ${total} pieces were found.`;
  const lead = added.length ? `Found ${joinNames(added)}.` : 'No more pieces were found.';
  const still = `${joinNames(missing)} ${missing.length === 1 ? 'was' : 'were'} still not found.`;
  const check = `Check that ${missing.length === 1 ? 'it is' : 'they are'} switched on and on this Wi-Fi.`;
  return `${lead} ${still} ${check}`;
}
