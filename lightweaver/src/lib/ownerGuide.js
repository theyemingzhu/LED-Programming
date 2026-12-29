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

import { otherSetupNetworkForCardId, setupNetworkSsidForCardId } from './cardIdentity.js';
import { helpWords } from './darkPiece.js';

export const MAX_CARD_WORDS = 16;

// The drawings that exist (components/pieces/guideArt.jsx draws exactly these).
export const GUIDE_ART_IDS = [
  'welcome', 'look', 'wifi', 'computer',
  'wifi-wait', 'wifi-join', 'wifi-page', 'wifi-choose', 'wifi-done',
  'sign-in', 'code', 'find', 'same-wifi',
];

// The pictures lit with real looks (components/pieces/GuidePicture.jsx draws exactly these).
export const GUIDE_PICTURE_IDS = [
  'look', 'add', 'make', 'playlist', 'together', 'updates', 'wifi', 'dark', 'part', 'find', 'original',
  'add-open', 'add-pick', 'put', 'colors', 'movement', 'wall', 'keep', 'start', 'order', 'time', 'blend', 'play', 'edit',
];

export const GUIDE_WELCOME = {
  art: 'welcome',
  headline: 'Your pieces are here.',
  line: 'Open one and play with its light.',
  quiet: 'Not now',
  noPieceButton: 'Got it',
};

// The first screen of an invitation: someone who is not signed in follows the
// link to their piece. One drawing, one line, one boxed field, one button.
export const GUIDE_SIGN_IN = {
  art: 'sign-in',
  headline: 'This piece is yours.',
  line: 'Use the email your piece is registered to.',
  button: 'Send my code',
  google: 'Use Google',
};

// The same card, once the code is on its way.
export const GUIDE_CODE = {
  art: 'code',
  headline: 'Check your email.',
  line: 'Type the six digit code.',
  button: 'Open my piece',
  quiet: 'Use another email',
  again: 'Send it again',
  sentAgain: 'Sent again.',
  tooSoon: 'Give it a minute first.',
  // The server never says whether it knows an email, so the card says what a missing one means.
  missing: 'No email? Your piece may be registered to another one.',
};

// Before the browser asks whether this site may reach devices on the network.
export const GUIDE_FIND = {
  art: 'find',
  headline: 'Find your piece.',
  line: 'Your browser will ask. Choose Allow.',
  button: 'Find my piece',
};

// The browser was told no. A piece that simply does not answer gets the dark
// piece path instead (lib/darkPiece.js, components/pieces/DarkHelp.jsx).
export const GUIDE_SAME_WIFI = {
  art: 'same-wifi',
  headline: 'Your browser said no.',
  lineDenied: 'Press the icon beside the address. Allow local network access.',
  button: 'Try again',
  quiet: 'New Wi-Fi',
};

// A piece in a new home has never met its Wi-Fi, so a first visit that finds
// nothing starts here instead of asking what is wrong with it.
export const guideNewHome = name => ({
  art: 'wifi',
  headline: `Put ${name || 'your piece'} on your Wi-Fi.`,
  line: 'A new home needs this once.',
  button: 'Show me how',
  quiet: 'It\u2019s already on my Wi-Fi',
});

// After the walk, when the piece does not answer yet.
export const GUIDE_NOT_YET = {
  art: 'same-wifi',
  headline: 'Not found yet.',
  line: 'Is this phone back on your home Wi-Fi?',
  button: 'Look again',
  again: 'Show me the steps again',
  // The piece's page ends with "Connected to <network> at <number>".
  number: 'Its page showed a number',
  numberLabel: 'The number after \u201Cat\u201D',
  numberButton: 'Look there',
  numberWrong: 'It looks like 192.168.1.20.',
};

// The player's first screen, and the small card that follows the first light.
export const GUIDE_FIRST_LIGHT = { button: 'Turn on the lights' };
export const GUIDE_MORE = { button: 'See what else it does' };

// The label of the welcome card's one button: the first piece with a card, or Got it.
export function welcomeButton(piece) {
  return piece?.name ? `Open ${piece.name}` : GUIDE_WELCOME.noPieceButton;
}

// What each tile does. `needs` says what the account must have for it to show,
// `picture` is what it looks like, `group` the part of the guide it is in, and
// `one` that it is about one piece, so someone with several says which.
export const GUIDE_GROUPS = [
  { id: 'enjoy', name: 'Enjoy it' },
  { id: 'setup', name: 'Set it up' },
  { id: 'fix', name: 'Fix it' },
];
export const GUIDE_TILES = [
  { id: 'look', group: 'enjoy', label: 'Play with the light', picture: 'look', needs: 'piece', one: true },
  { id: 'add', group: 'enjoy', label: 'Add new looks', picture: 'add', needs: 'piece-reached', one: true },
  { id: 'make', group: 'enjoy', label: 'Make your own', picture: 'make', needs: 'piece-reached', one: true },
  { id: 'playlists', group: 'enjoy', label: 'Make a playlist', picture: 'playlist', needs: 'piece-reached', one: true },
  { id: 'together', group: 'enjoy', label: 'All together', picture: 'together', needs: 'together' },
  { id: 'wifi', group: 'setup', label: 'New Wi-Fi', picture: 'wifi', needs: '', one: true },
  { id: 'updates', group: 'setup', label: 'Changes and updates', picture: 'updates', needs: 'piece-or-blocked', one: true },
  { id: 'dark', group: 'fix', label: 'It\u2019s dark', picture: 'dark', needs: 'piece', one: true },
  { id: 'part', group: 'fix', label: 'Part of it is dark', picture: 'part', needs: 'piece', one: true },
  { id: 'find', group: 'fix', label: 'My phone can\u2019t find it', picture: 'find', needs: 'piece-away', one: true },
  { id: 'original', group: 'fix', label: 'Put it back as it arrived', picture: 'original', needs: 'piece-reached', one: true },
];

// The picture guides. Each card is one real step: its picture, a few words, and
// Show me, which goes to the control itself (`pointer`, lib/guidePointer.js).
const PUT_STEP = { picture: 'put', headline: 'Put it on your piece.', line: 'It restarts. About 15 seconds.' };
export const GUIDE_WALKS = {
  add: [
    { pointer: 'add-open', picture: 'add-open', headline: 'Open Add looks.', line: 'Candles, water, night sky and more.' },
    { pointer: 'add-pick', picture: 'add-pick', headline: 'Tap one to see it.', line: 'Press Add to keep it.' },
    { pointer: 'add-put', ...PUT_STEP },
  ],
  make: [
    { pointer: 'make-colors', picture: 'colors', headline: 'Pick your colors.', line: 'A ready set, or two of your own.' },
    { pointer: 'make-move', picture: 'movement', headline: 'Choose how it moves.', line: 'Pace and size are just below.' },
    { pointer: 'make-try', picture: 'wall', headline: 'See it on the wall.', line: 'Nothing is kept while you try.' },
    { pointer: 'make-keep', picture: 'keep', headline: 'Keep it.', line: 'Give it a name. It joins your looks.' },
    { pointer: 'make-put', ...PUT_STEP },
  ],
  playlists: [
    { pointer: 'playlist-start', picture: 'start', headline: 'Start a playlist.', line: 'It begins with a few of your looks.' },
    { pointer: 'playlist-order', picture: 'order', headline: 'Put them in order.', line: 'Drag a look by its handle.' },
    { pointer: 'playlist-time', picture: 'time', headline: 'Choose how long.', line: 'Each look stays 30 seconds to an hour.' },
    { pointer: 'playlist-blend', picture: 'blend', headline: 'Let them blend.', line: 'Crossfade melts one look into the next.' },
    { pointer: 'playlist-play', picture: 'play', headline: 'Press Play.', line: 'It keeps going with no phone near.' },
  ],
  original: [
    { pointer: 'original-edit', picture: 'edit', headline: 'Press Edit.', line: 'It sits above your looks.' },
    { pointer: 'original-back', picture: 'original', headline: 'Put back as it arrived.', line: 'The maker\u2019s looks return. The ones you added go.' },
  ],
};
export const GUIDE_SHOW = 'Show me';
export const GUIDE_WHICH = 'Which piece?';

// Put it back, on a piece nobody has changed.
export const GUIDE_UNCHANGED = { picture: 'look', headline: 'It is as it arrived.', line: 'There is nothing to put back.', button: 'Got it' };

// Where Show me starts: the step's own control, or the first step when what the
// step works on is not there yet (no playlist to put in order, nothing new to
// put on the piece, looks not open for editing).
export function walkStart(walk, pointer, { hasList = false, listsFull = false, hasNew = false, editing = false } = {}) {
  const first = GUIDE_WALKS[walk][0].pointer;
  if (pointer === first) return walk === 'playlists' && listsFull && hasList ? 'playlist-order' : first;
  if (pointer.endsWith('-put')) return hasNew ? pointer : first;
  if (walk === 'playlists') return hasList ? pointer : first;
  if (walk === 'original') return editing ? pointer : first;
  return pointer;
}

export const GUIDE_COMPUTER = {
  art: 'computer',
  headline: 'Use a computer for this.',
  line: 'Chrome or Edge, on the same Wi-Fi as your piece.',
  button: 'Got it',
};

export const GUIDE_WIFI_STEPS = [
  { id: 'wait', art: 'wifi-wait', headline: 'Plug it in. Wait a minute.', line: 'It lights up, then opens its own Wi-Fi.' },
  { id: 'join', art: 'wifi-join', headline: 'Join Lightweaver-…', line: 'In your Wi-Fi list. No password.' },
  { id: 'page', art: 'wifi-page', headline: 'Its page opens.', line: 'Press Change network.' },
  { id: 'choose', art: 'wifi-choose', headline: 'Choose your Wi-Fi.', line: 'Type the password. 2.4 GHz networks only.' },
  { id: 'save', art: 'wifi-done', headline: 'Press Save and join Wi-Fi.', line: 'Then join your home Wi-Fi again.' },
];

// The walk for one piece: the name of its own network is known from its card,
// so the card says exactly what to look for in the list.
export function wifiSteps(cardId = '') {
  const network = setupNetworkSsidForCardId(cardId);
  const other = otherSetupNetworkForCardId(cardId);
  return network ? GUIDE_WIFI_STEPS.map(step => (step.id === 'join'
    ? { ...step, headline: `Join ${network}.`, network, ...(other ? { line: `Or ${other}, after a card update. No password.` } : {}) } : step)) : GUIDE_WIFI_STEPS;
}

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
// iPhone, an iPad or Safari, where the website cannot reach a piece, and
// `onPiece` that the guide is open on a piece that answered.
export function guideTiles({ pieces = [], blocked = false, onPiece = false } = {}) {
  const withCard = Boolean(firstPieceWithCard(pieces));
  const together = hasTogetherPlace(pieces);
  return GUIDE_TILES.filter(tile => {
    if (tile.needs === 'piece') return withCard;
    if (tile.needs === 'piece-away') return withCard && !onPiece;
    if (tile.needs === 'piece-reached') return withCard && !blocked;
    if (tile.needs === 'together') return together;
    if (tile.needs === 'piece-or-blocked') return withCard || blocked;
    return true;
  });
}

// Every card of the guide, for the word-count rule.
export function allGuideCards() {
  return [
    GUIDE_WELCOME, GUIDE_COMPUTER, ...GUIDE_WIFI_STEPS, ...Object.values(GUIDE_WALKS).flat(), GUIDE_UNCHANGED,
    { headline: GUIDE_WHICH, line: '' }, { headline: GUIDE_SHOW, line: '' }, ...GUIDE_GROUPS.map(group => ({ headline: group.name, line: '' })),
    ...Object.values(helpWords('Lotus')), GUIDE_SIGN_IN, GUIDE_CODE, GUIDE_FIND, guideNewHome('Lotus'), GUIDE_NOT_YET, { ...GUIDE_SAME_WIFI, line: GUIDE_SAME_WIFI.lineDenied },
    { headline: GUIDE_FIRST_LIGHT.button, line: '' }, { headline: GUIDE_MORE.button, line: '' }, ...GUIDE_TILES.map(tile => ({ headline: tile.label, line: '' })),
  ];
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

// Whether this account has seen the guide in this browser. Storage that cannot
// be read counts as seen: the guide never nags.
export function readGuideSeen(session, storage = globalThis.localStorage) {
  const key = ownerGuideSeenKey(session);
  if (!key) return true;
  try { return storage?.getItem(key) === '1'; } catch { return true; }
}

export function markGuideSeen(session, storage = globalThis.localStorage) {
  const key = ownerGuideSeenKey(session);
  if (!key) return;
  try { storage?.setItem(key, '1'); } catch { /* the guide just opens again next time */ }
}

// The piece to open at once, so a first visit reaches the lights without a
// list or a welcome card in between: the piece the link names, else the only
// piece with a card (a piece with no card has nothing to turn on), and that one only while the guide is unseen (a returning
// owner who opened the bare list keeps the list).
export function landingPiece({ named = null, pieces = [], unseen = false } = {}) {
  if (named?.cardId) return named;
  if (!unseen) return null;
  const withCard = (pieces || []).filter(piece => piece?.cardId);
  return withCard.length === 1 ? withCard[0] : null;
}
