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

// Artworks with no card, as { id, label }, label "Place: Piece", in list order.
export function artworksWithoutCard(artworks, places) {
  const order = new Map(places.map((place, index) => [place.id, index]));
  const names = new Map(places.map(place => [place.id, place.name]));
  return artworks
    .filter(artwork => !artwork.cardId)
    .sort((a, b) => (order.get(a.placeId) ?? 0) - (order.get(b.placeId) ?? 0) || a.position - b.position || a.name.localeCompare(b.name))
    .map(artwork => ({ id: artwork.id, label: names.get(artwork.placeId) ? `${names.get(artwork.placeId)}: ${artwork.name}` : artwork.name }));
}

// The attach line shows for an owner connected to a card that no artwork holds,
// when at least one artwork still has no card.
export function attachOffer({ role, connectedCardId, artworks, places }) {
  if (role !== 'owner' || !connectedCardId) return null;
  const card = connectedCardId.toLowerCase();
  if (artworks.some(artwork => artwork.cardId === card)) return null;
  const options = artworksWithoutCard(artworks, places);
  return options.length ? { cardId: card, options } : null;
}
