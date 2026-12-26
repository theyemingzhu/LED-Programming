// The name an owner sees for a card. ONE rule, used everywhere a card is named:
//
//   1. the card's own name (firmware 1.2.21+, set in the card picker),
//   2. else the label this browser holds for it,
//   3. else the name the signed-in account holds,
//   4. else a fallback: the project's name in the picker, or the card's number in
//      the order this browser met them ("Card 2", cardNumbers.js), or a short form
//      of its id ("Card 4f7c") for a card with no number yet.
//
// The card's own name wins because it is the one thing every browser and every
// account agrees on. The picker owns writing the label; this only reads the same
// browser keys.

import { numberedCardName } from './cardNumbers.js';

const LABEL_PREFIX = 'lw_card_picker_label_v1:';
const CARD_PREFIX = 'lw_card_picker_card_v1:';

function defaultStorage() {
  try { return globalThis.window?.localStorage || null; } catch { return null; }
}

function clean(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function shortCardName(cardId) {
  const id = String(cardId || '').trim();
  // Some older and practice ids end in the word "card". Keep the
  // distinguishing part of the id instead of calling every one "Card card".
  if (/(^|[-_ ])card$/i.test(id)) {
    const part = id.replace(/^lw-/i, '').replace(/(^|[-_ ])card$/i, '').trim();
    return part ? `Lightweaver card · ${part}` : 'Lightweaver card';
  }
  return id ? `Card ${id.slice(-4)}` : '';
}

/** What a card nobody has named is called. */
export function unnamedCardName(cardId, storage = defaultStorage()) {
  return numberedCardName(String(cardId || '').trim(), storage) || shortCardName(cardId);
}

/** The single precedence rule. Empty strings never win. */
export function pickCardName({ cardName = '', label = '', accountName = '', fallback = '' } = {}) {
  return clean(cardName, 80) || clean(label, 80) || clean(accountName, 80) || clean(fallback, 128);
}

function storedCardName(id, storage) {
  try {
    const record = JSON.parse(storage?.getItem(`${CARD_PREFIX}${id}`) || 'null');
    return record?.id === id ? clean(record.cardName, 32) : '';
  } catch { return ''; }
}

export function cardDisplayName(cardId, storage = defaultStorage(), { cardName = '', accountName = '' } = {}) {
  const id = String(cardId || '').trim();
  if (!id) return '';
  let label = '';
  let own = clean(cardName, 32);
  try { label = clean(storage?.getItem(`${LABEL_PREFIX}${id}`), 80); }
  catch { /* Storage can be blocked; the short form still names the card. */ }
  if (!own) own = storedCardName(id, storage);
  return pickCardName({ cardName: own, label, accountName, fallback: unnamedCardName(id, storage) });
}
