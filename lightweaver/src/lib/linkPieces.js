// Linking found cards into pieces: the order they hang in, and a glow that
// shows which physical piece a card is. Cards found on the Wi-Fi are not
// artworks yet, so the glow builds a temporary piece from where the card was
// seen and reuses the same reads and writes as the place panel.
import { GLOW_MIN_BRIGHTNESS, sendGlow } from './placeRipple.js';
import { findPiece, sendToOne } from './placeSession.js';

// ---- order ----

// Move one id left (negative) or right (positive) in the order. The ends hold.
// Answers a new array; an unknown id changes nothing.
export function moveCard(order, id, delta) {
  const list = Array.isArray(order) ? [...order] : [];
  const from = list.indexOf(id);
  if (from < 0) return list;
  const to = Math.min(list.length - 1, Math.max(0, from + Math.trunc(Number(delta) || 0)));
  if (to === from) return list;
  list.splice(from, 1);
  list.splice(to, 0, id);
  return list;
}

// The found cards in the order the person arranged. Cards the order does not
// name yet follow in the order they came; names in the order with no card are dropped.
export function orderedFresh(fresh, order) {
  const cards = Array.isArray(fresh) ? fresh : [];
  const byId = new Map(cards.map(card => [card.id, card]));
  const named = (Array.isArray(order) ? order : []).filter((id, index, all) => byId.has(id) && all.indexOf(id) === index);
  const seen = new Set(named);
  return [...named.map(id => byId.get(id)), ...cards.filter(card => !seen.has(card.id))];
}

// The id of the piece where a ripple starts, from the ids in hanging order.
// Three or more pieces only; the same rule as the place panel: the middle one,
// the left of the two middle ones when the count is even.
export function rippleStartId(ids) {
  const list = Array.isArray(ids) ? ids : [];
  return list.length >= 3 ? list[Math.floor((list.length - 1) / 2)] : null;
}

// Where the found cards land in a place that may already hold pieces.
// `inPlace` are the place's artworks; `included` the ids of the found cards
// that will be made, in hanging order; `placeCount` the first free position.
// Answers { numberOf: Map(id -> number shown, counted from 1), total, startId }.
// The numbers are the positions the pieces will take, and the ripple start is
// the place panel's rule over the whole row: the pieces already there with a
// card, by position, then the new ones. It can fall on a piece already there,
// and then no found card is the start.
export function foundRow({ inPlace = [], included = [], placeCount = 0 } = {}) {
  const numberOf = new Map(included.map((id, index) => [id, Math.min(placeCount + index, 999) + 1]));
  const there = (Array.isArray(inPlace) ? inPlace : [])
    .filter(artwork => artwork?.cardId)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.name ?? '').localeCompare(String(b.name ?? '')))
    .map(artwork => artwork.id);
  const start = rippleStartId([...there, ...included]);
  return {
    numberOf,
    total: Math.min(placeCount + included.length, 1000),
    startId: start && numberOf.has(start) ? start : null,
  };
}

// ---- glow ----

export const GLOW_HOLD_FOUND_MS = 900;

export function glowFoundSentence(short, status) {
  if (status === 'glowed') return `Card ${short} dipped and came back.`;
  if (status === 'lights-off') return `Card ${short} has its lights off, so there is nothing to see.`;
  if (status === 'left') return `Card ${short} was left as it is.`;
  if (status === 'cancelled') return '';
  return `Card ${short} did not answer.`;
}

// A temporary piece for a card the search found: where it was seen, nothing more.
function temporaryArtwork(card) {
  return {
    id: `found-${card.id}`,
    name: card.id,
    cardId: card.id,
    cardHostname: card.hostname || '',
    cardAddress: card.address || '',
  };
}

const foundHosts = card => [card.address, card.host, card.hostname].filter(Boolean);

// A wait that ends early when the signal stops, so Cancel puts the light back at once.
const holdOrStop = (signal, wait) => ms => {
  if (signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => { signal?.removeEventListener('abort', done); resolve(); };
    signal?.addEventListener('abort', done, { once: true });
    Promise.resolve(wait(ms)).then(done, done);
  });
};
const defaultWait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Dip one found card to a share of its own brightness and put it back.
// Answers { status } with status 'glowed' | 'no-answer' | 'lights-off' | 'left' | 'cancelled'.
// Never writes a value above the one the card reported, and once the dip has
// been sent the old value is always sent back, also when the signal stops.
// fetchImpl, send, find and wait can be handed in for tests.
export async function glowFoundCard(card, {
  signal = null, fetchImpl = globalThis.fetch, send = sendToOne, find = findPiece, wait = defaultWait, holdMs = GLOW_HOLD_FOUND_MS,
} = {}) {
  const artwork = temporaryArtwork(card);
  const read = hosts => find(artwork, { fetchImpl, found: { [card.id]: hosts } });
  let piece;
  try { piece = await read(foundHosts(card)); } catch { piece = null; }
  if (signal?.aborted) return { status: 'cancelled' };
  if (!piece?.reachable) return { status: 'no-answer' };
  if (typeof piece.brightness !== 'number' || !Number.isFinite(piece.brightness) || piece.brightness < GLOW_MIN_BRIGHTNESS) {
    return { status: 'lights-off' };
  }
  const { results } = await sendGlow([piece], {
    signal,
    holdMs,
    fetchImpl,
    send,
    wait: holdOrStop(signal, wait),
    refresh: current => read([current.host]),
  });
  const result = results[0];
  if (result?.status === 'changed') return { status: 'glowed' };
  if (result?.status === 'skipped') return { status: signal?.aborted ? 'cancelled' : 'left' };
  return { status: 'no-answer' };
}
