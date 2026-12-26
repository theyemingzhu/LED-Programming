// One simple word for each card ("Sky", "Steel"), so a person can tell which card
// is which. The word comes from the card's permanent id, so it is the same after
// a wipe, on every computer, over USB and over Wi-Fi, with nothing to store.
// Card software with the word in it uses the same table for the card's own Wi-Fi
// ("Lightweaver-Sky"). Contract: docs/card-words.md.
// Storage only, no other module: cardDisplayName.js reads it.

// The place of a word in this list is its meaning. NEVER reorder, replace or
// remove one: a card would change its name, and its Wi-Fi would no longer match
// what Studio says. No word is the name of a pattern, except Night, which Adrian asked for.
export const CARD_WORDS = Object.freeze(`
  Cherry Owl Wolf Amber Jasper Hazel Fox Pond
  Chrome Arch Nutmeg Snow Harbor Cape Bamboo Silver
  Dolphin North Basil Orchard Violet Cove Forest Glacier
  Maple Finch Winter Pine Cedar Nest Wood Crown
  Planet Swan Dragon Cello Desert Compass Echo Cricket
  Elm Fig Chalk Granite Linen Pearl Mango Cobalt
  Lemon Barley Geyser Sky Bell Satin Iron Bonsai
  Night Meadow Opal Lagoon Cactus Quartz Orange Dove
  Wind Feather Banyan Copper Garnet Ridge Flint Lilac
  Midnight Salmon Lantern Hedge Coast Atlas Storm Prairie
  Lavender Tulip Boulder Beaver Saturn Fossil Shell Palm
  Teal Plum Bison Velvet Falcon Daisy Autumn Steel
  Oyster Brass Bridge Lichen Leaf Cabin Acorn Valley
  Cypress Orbit Cotton Ginger Anvil Delta Stone Fern
  Island Saffron Chestnut Cocoa Clover Marble Zinc Orchid
  Marsh Glass Lime Sail Panda Hill Cliff Boat
  Ash Antler Clay Silk Sapphire Breeze Spirit Jade
  Nickel Dew Raven Magnet Creek Koala Canyon Field
  Apricot Horizon Diamond Grape Oasis Bear Apple Sage
  Crane Dune Rocket Hawk Wheat Iris Anchor Earth
  Walnut Moon Birch Mountain Mint Paper Honey Oak
  Eagle Timber Pewter Mist Berry Topaz Juniper Temple
  Zebra Jasmine Horse Olive Seal Melon Brick Onyx
  Shore Quail Heather Tiger Reef Cinnamon Grove Brook
  Mesa Deer Kelp Whale Morning Zephyr Alpine Tundra
  Harvest Dawn Arrow Star Castle Beech Lion Canoe
  Poplar Ivory Bronze Poppy Thunder Lily Cork Kite
  Sparrow Turtle Indigo Pepper Lake Summer Sand Almond
  Willow Torch Bay Osprey Blossom Venus Jewel Pebble
  Sun Gull Rain Beacon Fjord Lynx Coral Robin
  Caramel Heron Shadow Thistle Spring Otter Harp Ruby
  Slate Aspen Ivy Spruce Nectar Summit River Lark
`.trim().split(/\s+/));

const KEY = 'lw_card_words_v1';
const HARDWARE_ID = /^lw-[a-f\d]{12}$/i;

function defaultStorage() {
  try { return globalThis.window?.localStorage || null; } catch { return null; }
}

// The last two bytes of the id, mixed. Cards bought together differ in the last
// byte, and those never share a word.
function wordIndex(cardId) {
  const tail = Number.parseInt(cardId.slice(-4), 16);
  return (tail >> 8) ^ (tail & 0xff);
}

/** The word a card is born with, or '' for an id no real card has. */
export function bornCardWord(cardId) {
  const id = String(cardId || '').trim();
  return HARDWARE_ID.test(id) ? CARD_WORDS[wordIndex(id)] : '';
}

function readWords(storage) {
  try {
    const value = JSON.parse(storage?.getItem(KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

/** The word a card goes by here: the one it was given beside others, else its own. */
export function cardWord(cardId, storage = defaultStorage()) {
  const id = String(cardId || '').trim().toLowerCase();
  const given = readWords(storage)[id];
  return CARD_WORDS.includes(given) ? given : bornCardWord(id);
}

/**
 * Makes sure no two of one person's cards share a word. The card met first keeps
 * its own; a later one with the same word, or with a word somebody already typed
 * as a name, takes the next free one. A word once given stays. Pass the cards in
 * the account's order, so two browsers of one person agree.
 */
export function giveCardWords(cardIds, { taken = [], storage = defaultStorage() } = {}) {
  const words = { ...readWords(storage) };
  const used = new Set([...Object.values(words), ...taken].map(word => String(word || '').trim().toLowerCase()));
  let changed = false;
  for (const value of cardIds) {
    const id = String(value || '').trim().toLowerCase();
    if (!HARDWARE_ID.test(id) || words[id]) continue;
    let index = wordIndex(id);
    for (let tries = 0; tries < CARD_WORDS.length && used.has(CARD_WORDS[index].toLowerCase()); tries += 1) index = (index + 1) % CARD_WORDS.length;
    words[id] = CARD_WORDS[index];
    used.add(words[id].toLowerCase());
    changed = true;
  }
  if (changed) { try { storage?.setItem(KEY, JSON.stringify(words)); } catch { /* The card's own word still names it. */ } }
  return words;
}
