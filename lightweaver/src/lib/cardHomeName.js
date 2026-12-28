// The card's name on Card Home: the title, the quiet "Playing:" line, and the
// one in-row rename. One display rule (cardDisplayName.js): the card's own
// name, then this browser's label, then the account's name, then its element.
// The project's name is never the card's name; it is the line beneath.
import { explicitCardName, unnamedCardName } from './cardDisplayName.js';
import {
  cardKnownToTakeName, cardNameWriteRoute, cardRenameNotice, writeCardName, writeCardNameViaBridge,
} from './cardName.js';
import { cardNameFromStatus, reportsEmptyCardName, supportsCardName } from './cardNameRules.js';
import { isCardTransportConnected } from './cardConnectionFlow.js';
import { renamePickerCard } from './cardPicker.js';

// What was just saved this session, so the title updates before the next
// status read brings the name back. It cannot override a fresh unnamed boot.
const saved = new Map();
const listeners = new Set();
let version = 0;

export function subscribeCardHomeName(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function cardHomeNameVersion() { return version; }
function bump() { version += 1; listeners.forEach(listener => listener()); }
export function resetCardHomeNameForTests() { saved.clear(); bump(); }

function savedName(link, cardId) {
  const last = saved.get(cardId);
  return last && last.bootId === link?.validatedBootId ? last.name : '';
}

/**
 * `named` is true when something other than the short fallback names the card.
 * `project` is the project the card plays, or '' when there is none to show.
 */
export function deriveCardHomeName({ link, accountName = '', storage } = {}) {
  const cardId = String(link?.card?.id || link?.readiness?.cardId || '').trim();
  const readiness = link?.readiness?.cardId === cardId ? link.readiness : null;
  const takesName = Boolean(readiness) && supportsCardName(readiness);
  const ownName = cardNameFromStatus(readiness) || savedName(link, cardId);
  const cardNameCleared = !ownName && isCardTransportConnected(link)
    && reportsEmptyCardName(readiness, link.card?.id, link.validatedBootId);
  const explicit = explicitCardName(cardId, storage, { cardName: ownName, cardNameCleared, accountName });
  const title = explicit || unnamedCardName(cardId, storage);
  const projectRaw = typeof link?.card?.name === 'string' ? link.card.name.trim() : '';
  // The identity falls back to the product name when the card holds no project.
  const project = projectRaw && projectRaw !== 'Lightweaver' && projectRaw !== title ? projectRaw : '';
  return { cardId, title, ownName, cardNameCleared, named: Boolean(explicit), takesName, project };
}

/**
 * Saves a name for the connected card. It goes to the card when the link and
 * firmware allow (the same guarded write the picker uses), to this browser,
 * and to the account when signed in. Never throws: `failure` is a sentence.
 */
export async function saveCardHomeName({
  link, name, cloud = null,
  writeDirect = writeCardName, writeBridge = writeCardNameViaBridge, renameLocal = renamePickerCard,
} = {}) {
  const cardId = link?.card?.id || '';
  const label = String(name ?? '').trim();
  if (!cardId) return { ok: false, failure: 'Connect the card before naming it.', notice: '' };
  if (!renameLocal(cardId, label, { allowUnrecorded: true })) {
    return { ok: false, failure: 'This browser could not save the card name.', notice: '' };
  }
  const card = { id: cardId };
  const route = cardNameWriteRoute({ link, card, activeCardId: cardId });
  let ownName = savedName(link, cardId);
  let failure = '';
  if (route) {
    try {
      const result = route === 'bridge'
        ? await writeBridge({ host: link.host, name: label, cardId, bootId: link.validatedBootId })
        : await writeDirect({ host: link.host, name: label });
      ownName = result.cardName;
    } catch (error) {
      failure = error?.reason === 'too-long' || error?.reason === 'not-printable'
        ? error.message
        : 'The name is saved here, but the card itself could not take it. Try again while it is connected.';
    }
  }
  if (route && !failure) saved.set(cardId, { name: ownName, bootId: link.validatedBootId });
  const accountRow = await cloud?.renameCard?.({ id: cardId, label, cardName: ownName }, ownName || label);
  bump();
  return {
    ok: !failure,
    failure,
    notice: cardRenameNotice({
      name: label, wroteToCard: route !== '' && !failure, writeFailed: Boolean(failure),
      takesNameLater: cardKnownToTakeName({ link, card }), accountSaved: Boolean(accountRow),
    }),
  };
}
