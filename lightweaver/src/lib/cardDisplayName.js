// The name an owner sees for a card. ONE rule, used everywhere a card is named:
//
//   1. the card's own name (firmware 1.2.21+, set in the card picker),
//   2. else the label this browser holds for it,
//   3. else the name the signed-in account holds,
//   4. else the card's element (cardElements.js), which comes from its id. Only
//      an id no real card has falls back to a short form of the id.
//
// The card's own name wins because it is the one thing every browser and every
// account agrees on. The picker owns writing the label; this only reads the same
// browser keys.

import { cardElement, giveCardElements } from './cardElements.js';
import { cardNameFromStatus, reportsEmptyCardName } from './cardNameRules.js';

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
  return cardElement(cardId, storage) || shortCardName(cardId);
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

export function explicitCardName(cardId, storage = defaultStorage(), { cardName = '', cardNameCleared = false, label = '', accountName = '' } = {}) {
  const id = String(cardId || '').trim();
  if (!id) return '';
  let local = '';
  let own = clean(cardName, 32);
  try { local = clean(storage?.getItem(`${LABEL_PREFIX}${id}`), 80); }
  catch { /* Storage can be blocked; the short form still names the card. */ }
  if (!own && !cardNameCleared) own = storedCardName(id, storage);
  return pickCardName({ cardName: own, label: local || label, accountName });
}

export function cardDisplayName(cardId, storage = defaultStorage(), options = {}) {
  return explicitCardName(cardId, storage, options) || unnamedCardName(cardId, storage);
}

// Allocate and render from the same owner names, including a live card that
// has not yet been remembered. A project title is never a card label.
export function cardTabNames({ records, accountCards, liveId, liveName, liveNameCleared = false, answers = {}, storage = defaultStorage() }) {
  const byId = new Map(records.map(card => [card.id, card]));
  const account = new Map(accountCards.map(row => [row.cardId, row.name]));
  const ids = new Set([...byId.keys(), ...account.keys()]);
  if (liveId) ids.add(liveId);
  const labels = new Map();
  for (const id of ids) {
    const record = byId.get(id);
    // A poll names only its own card. Never let an earlier poll compete
    // with the selected card while its current connection is being checked.
    const answer = id === liveId ? null : answers[id];
    const piece = answer?.reachable && answer.piece;
    const reported = piece?.bootId && piece.cardId === id ? cardNameFromStatus(piece) : '';
    const cleared = id === liveId ? liveNameCleared : reportsEmptyCardName(piece, id, piece?.bootId);
    labels.set(id, explicitCardName(id, storage, {
      cardName: (id === liveId ? liveName : reported) || (cleared ? '' : record?.cardName),
      cardNameCleared: cleared,
      label: record?.label, accountName: account.get(id),
    }));
  }
  const words = giveCardElements(Array.from(labels, ([id, label]) => ({ id, label })), { storage });
  return { words, nameFor: ({ id }) => labels.get(id) || (Object.hasOwn(words, id) ? words[id] : unnamedCardName(id, storage)) };
}

// A choice needs the same distinguishable label as a tab, including cards
// known only by USB. Its actual value is always the complete hardware ID.
export function cardChoiceNames({ records = [], accountCards = [], liveId, liveName, storage } = {}) {
  const { words, nameFor } = cardTabNames({ records, accountCards, liveId, liveName, storage });
  const ids = new Set([...records.map(card => card.id), ...accountCards.map(card => card.cardId)]);
  if (liveId) ids.add(liveId);
  const labels = new Map(Array.from(ids, id => [id, nameFor({ id })]));
  const counts = new Map();
  for (const name of labels.values()) {
    const key = name.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const [id, name] of labels) {
    if (counts.get(name.toLowerCase()) > 1) labels.set(id, (words[id] || id) + ' · ' + name);
  }
  // Someone can also type the entire prefixed label. A short ID ending
  // does not resolve that collision when two cards share those digits.
  const shown = new Set();
  for (const [id, name] of labels) {
    if (shown.has(name.toLowerCase())) labels.set(id, name + ' · ' + id);
    shown.add(labels.get(id).toLowerCase());
  }
  return labels;
}
