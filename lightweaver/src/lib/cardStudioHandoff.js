import { isLocalCardHost } from './cardConnection.js';
import { cardRequiresExactWrites, readPersistedCardIdentity } from './cardIdentity.js';

const HANDOFF_PATH = '/api/status';
const CARD_ID = /^lw-[a-f0-9]{12}$/;

export function cardStudioHandoffUrl({ host = '', expectedCardId = '' } = {}) {
  if (!CARD_ID.test(expectedCardId) || !/^[a-z0-9.-]+$/.test(host)
    || host === 'localhost' || !isLocalCardHost(host)) return '';
  const url = new URL(HANDOFF_PATH, `http://${host}`);
  // Reject noncanonical numeric hosts that the URL parser would reinterpret.
  if (url.hostname !== host) return '';
  url.searchParams.set('studioHandoff', '1');
  url.searchParams.set('expectedCardId', expectedCardId);
  return url.href;
}

export function localStudioHandoffCandidate(host, card = readPersistedCardIdentity()) {
  const expectedCardId = card?.id;
  if (!cardRequiresExactWrites(expectedCardId) || !cardStudioHandoffUrl({ host, expectedCardId })) return null;
  return { host, expectedCardId, pickerSelectionId: card.pickerSelectionId || '' };
}

export function isCardStudioHandoffEntry(locationRef = globalThis.location) {
  return locationRef?.pathname === HANDOFF_PATH;
}

export function cardStudioHandoffIdentity(locationRef = globalThis.location) {
  if (!isCardStudioHandoffEntry(locationRef)) return '';
  const query = new URLSearchParams(locationRef.search);
  const expectedCardId = query.get('expectedCardId') || '';
  if (query.size !== 2 || query.get('studioHandoff') !== '1' || !CARD_ID.test(expectedCardId)) {
    throw new Error('Invalid card Studio handoff.');
  }
  return expectedCardId;
}
