// "Card 1", "Card 2": the name a card has until somebody names it, in the order
// this browser first met the cards. A number stays with its card for good, so a
// card keeps its name when the piece on it changes or another card is forgotten.
// Storage only, no other module: cardDisplayName.js reads it.
const KEY = 'lw_card_numbers_v1';
const HARDWARE_ID = /^lw-[a-f\d]{12}$/;

function defaultStorage() {
  try { return globalThis.window?.localStorage || null; } catch { return null; }
}

export function readCardNumbers(storage = defaultStorage()) {
  try {
    const value = JSON.parse(storage?.getItem(KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

/** The numbered name of a card already met, or ''. */
export function numberedCardName(cardId, storage = defaultStorage()) {
  const number = readCardNumbers(storage)[cardId];
  return Number.isSafeInteger(number) && number > 0 ? `Card ${number}` : '';
}

/**
 * Gives every new card in `cardIds` the next free number, in the order given.
 * A number somebody already typed as a name ("Card 2") is skipped. Returns the
 * whole list. Calling it again changes nothing.
 */
export function numberCards(cardIds, { taken = [], storage = defaultStorage() } = {}) {
  const numbers = { ...readCardNumbers(storage) };
  const used = new Set(Object.values(numbers));
  for (const name of taken) {
    const match = /^card (\d+)$/i.exec(String(name || '').trim());
    if (match) used.add(Number(match[1]));
  }
  let changed = false;
  for (const id of cardIds) {
    if (!HARDWARE_ID.test(id || '') || numbers[id]) continue;
    let next = 1;
    while (used.has(next)) next += 1;
    numbers[id] = next;
    used.add(next);
    changed = true;
  }
  if (changed) { try { storage?.setItem(KEY, JSON.stringify(numbers)); } catch { /* The short form of the id still names the card. */ } }
  return numbers;
}
