// The guide for someone who lives with a piece. Drawings and a few words, not
// documents: the welcome card, the menu tiles, the computer card and the Wi-Fi
// walk. Pure data and small functions; components/pieces/OwnerGuide.jsx draws it
// with the drawings in components/pieces/guideArt.jsx.
//
// The facts in the cards were read off the code and firmware and stay as they
// are: a piece that cannot join its Wi-Fi opens its own network named
// Lightweaver- and four letters or numbers, with no password; its page has a
// Change network button and a Save and join Wi-Fi button; only 2.4 GHz
// networks work (firmware LightweaverWeb.cpp). Loading a version or updating
// the card needs Chrome or Edge on the same Wi-Fi (lib/cardPicker.js
// directProbingBlocked, components/pieces/PieceRemote.jsx).
// A card's headline and line together stay under MAX_CARD_WORDS words.

export const MAX_CARD_WORDS = 16;

// The drawings that exist (components/pieces/guideArt.jsx draws exactly these).
export const GUIDE_ART_IDS = [
  'welcome', 'look', 'together', 'updates', 'wifi', 'computer',
  'wifi-wait', 'wifi-join', 'wifi-page', 'wifi-choose', 'wifi-done',
];

export const GUIDE_WELCOME = {
  art: 'welcome',
  headline: 'Your pieces are here.',
  line: 'Open one and play with its light.',
  quiet: 'Not now',
  noPieceButton: 'Got it',
};

// The label of the welcome card's one button: the first piece with a card, or Got it.
export function welcomeButton(piece) {
  return piece?.name ? `Open ${piece.name}` : GUIDE_WELCOME.noPieceButton;
}

// What each tile does. `needs` says what the account must have for it to show.
export const GUIDE_TILES = [
  { id: 'look', label: 'Play with the light', art: 'look', needs: 'piece' },
  { id: 'together', label: 'All together', art: 'together', needs: 'together' },
  { id: 'updates', label: 'Changes and updates', art: 'updates', needs: 'piece-or-blocked' },
  { id: 'wifi', label: 'New Wi-Fi', art: 'wifi', needs: '' },
];

export const GUIDE_COMPUTER = {
  art: 'computer',
  headline: 'Use a computer for this.',
  line: 'Chrome or Edge, on the same Wi-Fi as your piece.',
  button: 'Got it',
};

export const GUIDE_WIFI_STEPS = [
  { id: 'wait', art: 'wifi-wait', headline: 'Wait a minute.', line: 'A piece that cannot find its Wi-Fi opens its own.' },
  { id: 'join', art: 'wifi-join', headline: 'Join Lightweaver-…', line: 'On your phone\'s Wi-Fi list. No password.' },
  { id: 'page', art: 'wifi-page', headline: 'Its page opens.', line: 'Press Change network.' },
  { id: 'choose', art: 'wifi-choose', headline: 'Choose your Wi-Fi.', line: 'Type the password. 2.4 GHz networks only.' },
  { id: 'save', art: 'wifi-done', headline: 'Press Save and join Wi-Fi.', line: 'Then join your home Wi-Fi again.' },
];

// The pieces with a card, in the order the list shows them, are the ones that can be played with.
export function firstPieceWithCard(pieces) {
  return (pieces || []).find(piece => piece?.cardId) || null;
}

// True when some place has two or more pieces with a card (the All together rule).
export function hasTogetherPlace(pieces) {
  const counts = new Map();
  for (const piece of pieces || []) {
    if (!piece?.cardId) continue;
    counts.set(piece.placeId, (counts.get(piece.placeId) || 0) + 1);
  }
  return [...counts.values()].some(count => count >= 2);
}

// The tiles that apply: `pieces` are the account's artworks, `blocked` is an
// iPhone, an iPad or Safari, where the website cannot reach a piece.
export function guideTiles({ pieces = [], blocked = false } = {}) {
  const withCard = Boolean(firstPieceWithCard(pieces));
  const together = hasTogetherPlace(pieces);
  return GUIDE_TILES.filter(tile => {
    if (tile.needs === 'piece') return withCard;
    if (tile.needs === 'together') return together;
    if (tile.needs === 'piece-or-blocked') return withCard || blocked;
    return true;
  });
}

// Every card of the guide, for the word-count rule.
export function allGuideCards() {
  return [GUIDE_WELCOME, GUIDE_COMPUTER, ...GUIDE_WIFI_STEPS, ...GUIDE_TILES.map(tile => ({ headline: tile.label, line: '' }))];
}

// A short fixed-width hash of the account's stable name, so the browser never
// stores the email itself. Not a secret: it only has to tell accounts apart on
// one browser.
function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

// The localStorage key that remembers the guide was seen, or '' when the
// session names nobody (then the guide is never opened by itself).
export function ownerGuideSeenKey(session) {
  const who = String(session?.username || session?.email || '').trim().toLowerCase();
  return who ? `lightweaver.ownerGuideSeen.v1:${fingerprint(who)}` : '';
}
