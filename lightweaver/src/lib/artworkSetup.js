// Small rules for setting up a place and its pieces quickly.
// The card id rule is the library's own (functions/api/library/_shared/artworks.js):
// "lw-" and twelve hex digits. The library is not made stricter or looser here.

export const MAX_PIECES = 12;
export const MAX_NAME = 80;
const CARD_ID = /^lw-[a-f\d]{12}$/;

export const CARD_ID_SENTENCE = 'A card id looks like lw-b0fe81f61b44: lw- and 12 letters or numbers.';

// One name per line. Lines are trimmed, empty lines dropped.
// Answers { names, problem } where problem is a plain sentence or ''.
export function parsePieceNames(text) {
  const names = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (names.length > MAX_PIECES) return { names, problem: `Add up to ${MAX_PIECES} pieces at a time.` };
  const long = names.find(name => name.length > MAX_NAME);
  if (long) return { names, problem: `A piece name can be at most ${MAX_NAME} characters.` };
  return { names, problem: '' };
}

// Lower case, trimmed. Empty text means no card. Anything else must fit.
export function normalizeCardId(text) {
  const value = String(text || '').trim().toLowerCase();
  if (!value) return { ok: true, value: null };
  if (!CARD_ID.test(value)) return { ok: false, sentence: CARD_ID_SENTENCE };
  return { ok: true, value };
}

// Artworks as { id, label }, label "Place: Piece", in list order.
function artworkOptions(artworks, places) {
  const order = new Map(places.map((place, index) => [place.id, index]));
  const names = new Map(places.map(place => [place.id, place.name]));
  return [...artworks]
    .sort((a, b) => (order.get(a.placeId) ?? 0) - (order.get(b.placeId) ?? 0) || a.position - b.position || a.name.localeCompare(b.name))
    .map(artwork => ({ id: artwork.id, label: names.get(artwork.placeId) ? `${names.get(artwork.placeId)}: ${artwork.name}` : artwork.name }));
}

export function artworksWithoutCard(artworks, places) {
  return artworkOptions(artworks.filter(artwork => !artwork.cardId), places);
}

// The attach line shows for a manager connected to a card that no artwork holds,
// when there is an artwork to give it to. One without a card comes first. One
// that has a card can take this one in its place, after its own card broke or
// was lost: the piece keeps its looks, plate, link and people.
export function attachOffer({ role, canManage = role === 'owner', connectedCardId, artworks, places }) {
  if (!canManage || !connectedCardId) return null;
  const card = connectedCardId.toLowerCase();
  if (artworks.some(artwork => artwork.cardId === card)) return null;
  const options = [
    ...artworksWithoutCard(artworks, places),
    ...artworkOptions(artworks.filter(artwork => artwork.cardId), places)
      .map(option => ({ ...option, label: `${option.label} (replace its card)`, replaces: true })),
  ];
  return options.length ? { cardId: card, options } : null;
}

// ---- Cards found on the Wi-Fi ----------------------------------------------
// The card search answers records like { id, cardName, label, host, hostname,
// address }. These helpers decide which of them are new pieces, what to call
// them, and where they go. They touch no network and no storage.

const FOUND_HOST_LABEL = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;

// The library keeps where a card was seen only as a .local name or a private
// IPv4 address (functions/api/library/_shared/artworks.js). The same rules here,
// so a value the library would refuse is never sent.
export function privateAddress(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(value || '').trim());
  if (!match) return '';
  const parts = match.slice(1);
  if (parts.some(part => part.length > 1 && part.startsWith('0'))) return '';
  const [a, b, , d] = parts.map(Number);
  if (parts.some(part => Number(part) > 255)) return '';
  const local = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  return local && d !== 0 && d !== 255 ? parts.map(Number).join('.') : '';
}

export function localHostname(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text || text.includes(':') || text.includes('/')) return '';
  const name = text.endsWith('.local') ? text : text.includes('.') ? '' : `${text}.local`;
  const label = name.slice(0, -'.local'.length);
  return name && name.length <= 69 && FOUND_HOST_LABEL.test(label) ? name : '';
}

// Where a card was seen, as the library fields. Takes any of host, hostname and
// address (a record from the search, or what a connection knows). Fields the
// library would refuse are left out. Answers {} when nothing usable is known.
export function seenWhere(source) {
  const seen = {};
  const candidates = [source?.address, source?.host, source?.hostname];
  const address = candidates.map(privateAddress).find(Boolean);
  const hostname = candidates.map(localHostname).find(Boolean);
  if (address) seen.cardAddress = address;
  if (hostname && !privateAddress(hostname)) seen.cardHostname = hostname;
  return seen;
}

// The last six characters of the id, in capitals, longer if two would look alike.
export function shortCardId(id, ids = []) {
  let length = 6;
  while (length < id.length && ids.some(other => other !== id && other.endsWith(id.slice(-length)))) length += 1;
  return id.slice(-length).toUpperCase();
}

// Cards the search found that no artwork holds, in a steady order (by id, since
// the order they answered in means nothing), and how many are pieces already.
export function newFoundCards(found, artworks) {
  const held = new Set(artworks.map(artwork => artwork.cardId).filter(Boolean));
  const seen = new Set();
  const fresh = [];
  let known = 0;
  for (const card of found || []) {
    if (!card?.id || seen.has(card.id) || !CARD_ID.test(card.id)) continue;
    seen.add(card.id);
    if (held.has(card.id)) known += 1;
    else fresh.push(card);
  }
  fresh.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { fresh, known };
}

// A piece name for each card: its own name if it has one, else "Piece 1",
// "Piece 2" and so on, skipping names already taken. Answers { [cardId]: name }.
export function defaultFoundNames(fresh, takenNames = []) {
  const taken = new Set(takenNames.map(name => String(name).trim().toLowerCase()));
  const names = {};
  let next = 1;
  for (const card of fresh) {
    const own = String(card.cardName || card.label || '').trim().slice(0, MAX_NAME);
    if (own && !taken.has(own.toLowerCase())) {
      names[card.id] = own;
      taken.add(own.toLowerCase());
      continue;
    }
    while (taken.has(`piece ${next}`)) next += 1;
    names[card.id] = `Piece ${next}`;
    taken.add(`piece ${next}`);
  }
  return names;
}

// What "Make these pieces" creates: the checked cards in listed order, each with
// its trimmed name, the next free position in the place and where it was seen.
// Answers { pieces, problem } where problem is a plain sentence or ''.
export function planFoundPieces({ fresh, checked, names, placeCount = 0 }) {
  const chosen = fresh.filter(card => checked[card.id] !== false);
  if (chosen.length > MAX_PIECES) return { pieces: [], problem: `Add up to ${MAX_PIECES} pieces at a time.` };
  const pieces = [];
  for (const card of chosen) {
    const name = String(names[card.id] ?? '').trim();
    if (!name) return { pieces: [], problem: 'Give each piece a name.' };
    if (name.length > MAX_NAME) return { pieces: [], problem: `A piece name can be up to ${MAX_NAME} characters.` };
    pieces.push({ name, cardId: card.id, position: Math.min(placeCount + pieces.length, 999), ...seenWhere(card) });
  }
  const lower = pieces.map(piece => piece.name.toLowerCase());
  if (new Set(lower).size !== lower.length) return { pieces, problem: 'Each piece needs its own name.' };
  return { pieces, problem: '' };
}

export function foundKnownSentence(known) {
  if (!known) return '';
  return known === 1 ? '1 card here is already a piece.' : `${known} cards here are already pieces.`;
}

// ---- The Card Home line ----------------------------------------------------
// Owner or worker, one row, "Not now" remembered per card in this browser.

export const CARD_NOT_NOW_PREFIX = 'lightweaver.addCardNotNow.v1:';

export function cardHomeAddOffer({ role, signedIn = true, connectedCardId, artworks, dismissed = false }) {
  if (!signedIn || (role !== 'owner' && role !== 'worker') || dismissed || !connectedCardId) return false;
  const id = String(connectedCardId).toLowerCase();
  return CARD_ID.test(id) && !artworks.some(artwork => artwork.cardId === id);
}
