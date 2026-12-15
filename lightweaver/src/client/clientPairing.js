import { isLocalCardHost, normalizeCardHost } from '../lib/cardConnection.js';

export const CLIENT_PAIRING_KEY = 'lw_client_pairing_v1';
const CARD_ID = /^lw-[A-Za-z0-9][A-Za-z0-9._:-]{0,60}$/;
// The private link's token: 32 random bytes in base64url. It lives only in the
// link's fragment and the saved pairing, and goes to the website only in an
// Authorization header.
export const PIECE_LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const INCOMPLETE = 'This player link is incomplete. Ask the installation owner for a new link.';

export function normalizePieceLinkToken(value) {
  const token = String(value ?? '').trim();
  return PIECE_LINK_TOKEN.test(token) ? token : '';
}

export function normalizeClientPairing(value) {
  const host = normalizeCardHost(value?.host || '');
  const cardId = String(value?.cardId || '');
  if (!host || !isLocalCardHost(host) || !CARD_ID.test(cardId)) throw new Error(INCOMPLETE);
  const link = normalizePieceLinkToken(value?.link);
  // A pairing without a private link has exactly the three original fields.
  return { host, cardId, name: String(value?.name || '').trim().slice(0, 96), ...(link ? { link } : {}) };
}

// Pairing alone (host and card), or with a private link, or a private link
// alone when Studio did not know the card's address.
export function buildClientPlayerLink(pairing) {
  const link = normalizePieceLinkToken(pairing?.link);
  if (pairing?.link && !link) throw new Error(INCOMPLETE);
  const hasTarget = Boolean(pairing?.host || pairing?.cardId);
  const fragment = new URLSearchParams();
  if (hasTarget || !link) {
    const target = normalizeClientPairing(pairing);
    fragment.set('host', target.host);
    fragment.set('cardId', target.cardId);
    if (target.name) fragment.set('name', target.name);
  }
  if (link) fragment.set('link', link);
  return `https://light.mandalacodes.com/#${fragment}`;
}

// Null when the link names nothing. A link with only a private link field
// gives { link }. Anything with a host or card must be complete.
export function parseClientPlayerLink(url) {
  const fragment = new URLSearchParams(new URL(url, 'https://light.mandalacodes.com').hash.slice(1));
  const hasTarget = fragment.has('host') || fragment.has('cardId');
  if (!hasTarget && !fragment.has('link')) return null;
  const link = normalizePieceLinkToken(fragment.get('link'));
  if (fragment.has('link') && !link) throw new Error(INCOMPLETE);
  if (!hasTarget) return { link };
  return normalizeClientPairing({ host: fragment.get('host'), cardId: fragment.get('cardId'), name: fragment.get('name'), link });
}

function readSavedPairing(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(CLIENT_PAIRING_KEY) || 'null');
    if (saved) return normalizeClientPairing(saved);
  } catch { /* Invalid saved state cannot authorize an unexpected target. */ }
  return null;
}

export function readClientTarget(url, storage) {
  const shared = parseClientPlayerLink(url);
  if (shared?.host) return { ...shared, source: 'shared' };
  const saved = readSavedPairing(storage);
  // A private link alone adds to the pairing this phone already holds.
  if (shared) return saved ? { ...saved, link: shared.link, source: 'saved' } : { host: 'lightweaver.local', cardId: '', name: '', link: shared.link, source: 'discovery' };
  if (saved) return { ...saved, source: 'saved' };
  return { host: 'lightweaver.local', cardId: '', name: '', source: 'discovery' };
}

export function saveClientPairing(pairing, storage) {
  const target = normalizeClientPairing(pairing);
  try { storage?.setItem(CLIENT_PAIRING_KEY, JSON.stringify(target)); } catch { /* Playback works with restricted browser storage. */ }
  return target;
}
