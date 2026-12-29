import { ELEMENT_NAMES } from '../../data/element-names.js';

// Display only. Never use generated names as card identity or network names.
// Storage contains only automatic assignments, never an owner's label.
const HARDWARE = /^lw-[a-f\d]{12}$/;
const KEY = 'lw_card_elements_v1';
// v1 starts with atomic numbers 8 and 10, then follows atomic number order.
export const CARD_ELEMENTS = Object.freeze([
  ELEMENT_NAMES[7], ELEMENT_NAMES[9], ...ELEMENT_NAMES.filter((_, i) => i !== 7 && i !== 9),
]);

function defaultStorage() {
  try { return globalThis.window?.localStorage || null; } catch { return null; }
}

function hardwareId(value) {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return HARDWARE.test(id) ? id : '';
}

function displayNamePool(names) {
  const volatile = new WeakMap();
  const blocked = {};
  const byName = new Map(names.map(name => [name.toLowerCase(), name]));

  function canonicalElement(name) {
    if (typeof name !== 'string') return '';
    const [base, round, extra] = name.split(' ');
    const element = byName.get(base.toLowerCase());
    if (!element || extra !== undefined) return '';
    if (round === undefined) return element;
    return Number.isSafeInteger(+round) && +round >= 2 && String(+round) === round ? element + ' ' + round : '';
  }

  // V1 mixes the last two bytes. Consecutive cards walk consecutive names.
  function seed(id) {
    const tail = Number.parseInt(id.slice(-4), 16);
    return names[((tail >> 8) * 107 + (tail & 255) + 37) % names.length];
  }

  function read(storage) {
    const cached = volatile.get(storage || blocked);
    if (cached) return cached;
    try {
      const raw = JSON.parse(storage?.getItem(KEY) || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const valid = {};
      for (const [id, name] of Object.entries(raw)) {
        if (!id || id !== hardwareId(id) || !name || canonicalElement(name) !== name) continue;
        valid[id] = name;
      }
      return valid;
    } catch { return {}; }
  }

  function cardElement(cardId, storage = defaultStorage()) {
    const id = hardwareId(cardId);
    return id ? read(storage)[id] || seed(id) : '';
  }

  function giveCardElements(cards, { storage = defaultStorage() } = {}) {
    const saved = read(storage);
    const ids = new Set(Object.keys(saved));
    const typed = new Map();
    for (const card of cards) {
      const id = hardwareId(card?.id || card);
      if (!id) continue;
      ids.add(id);
      const label = [card?.cardName, card?.label, card?.accountName].find(value => typeof value === 'string' && value.trim());
      if (!label) continue;
      const key = label.trim().toLowerCase();
      typed.set(key, typed.has(key) && typed.get(key) !== id ? '' : id);
    }

    // A card named for an element uses that slot, never a second hidden
    // fallback as well. Duplicate owner names still need distinct prefixes.
    const ordered = [...ids].sort();
    const used = new Set();
    const assigned = {};
    function assign(id, name) {
      const key = name.toLowerCase();
      if (used.has(key) || (typed.has(key) && typed.get(key) !== id)) return;
      assigned[id] = name;
      used.add(key);
    }
    for (const [key, id] of typed) {
      const element = id && canonicalElement(key);
      if (element && !assigned[id]) assign(id, element);
    }
    // Keep existing assignments before handing out the remaining seeds.
    for (const id of ordered) if (!assigned[id] && saved[id]) assign(id, saved[id]);
    for (const id of ordered) if (!assigned[id]) assign(id, seed(id));
    let i = 0;
    for (const id of ordered) {
      while (!assigned[id]) {
        const round = Math.floor(i / names.length) + 1;
        assign(id, names[i % names.length] + (round === 1 ? '' : ' ' + round));
        i += 1;
      }
    }
    if (ordered.some(id => assigned[id] !== saved[id])) {
      try { storage.setItem(KEY, JSON.stringify(assigned)); }
      catch { volatile.set(storage || blocked, assigned); }
    }
    return assigned;
  }

  return { cardElement, giveCardElements };
}

export const { cardElement, giveCardElements } = displayNamePool(CARD_ELEMENTS);
