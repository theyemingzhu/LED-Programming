// The order of the cards on the bottom bar: the order this browser first met
// them. A card keeps its place when the piece on it changes or another card is
// forgotten. What a card is called is in cardWords.js. Storage only.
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

/**
 * Gives every new card in `cardIds` the next free number, in the order given.
 * Returns the whole list. Calling it again changes nothing.
 */
export function numberCards(cardIds, { storage = defaultStorage() } = {}) {
  const numbers = { ...readCardNumbers(storage) };
  const used = new Set(Object.values(numbers));
  let changed = false;
  for (const id of cardIds) {
    if (!HARDWARE_ID.test(id || '') || numbers[id]) continue;
    let next = 1;
    while (used.has(next)) next += 1;
    numbers[id] = next;
    used.add(next);
    changed = true;
  }
  if (changed) { try { storage?.setItem(KEY, JSON.stringify(numbers)); } catch { /* The cards stand in the order of their ids. */ } }
  return numbers;
}
