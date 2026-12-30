import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GUIDE_PATHS } from './guidePointer.js';
import { ownerGuideFromHash, ownerGuideHash } from './studioRoute.js';
import { fileURLToPath } from 'node:url';

import {
  GUIDE_ART_IDS, GUIDE_COMPUTER, GUIDE_TILES, GUIDE_WELCOME, GUIDE_WIFI_STEPS, MAX_CARD_WORDS, allGuideCards, firstPieceWithCard, guideTiles,
  hasTogetherPlace, ownerGuideSeenKey, welcomeButton, landingPiece, readGuideSeen, markGuideSeen,
  GUIDE_SIGN_IN, GUIDE_CODE, GUIDE_FIND, GUIDE_SAME_WIFI, GUIDE_NOT_YET, guideNewHome, wifiSteps,
  GUIDE_GROUPS, GUIDE_PICTURE_IDS, GUIDE_UNCHANGED, GUIDE_WALKS, walkStart,
} from './ownerGuide.js';

const glossary = readFileSync(fileURLToPath(new URL('../../../docs/journeys/GLOSSARY.md', import.meta.url)), 'utf8');
const glossaryBanned = glossary.split('\n')
  .filter(line => line.startsWith('|') && !/^\|\s*-/.test(line)).slice(1)
  .flatMap(row => [...(row.split('|')[3] || '').matchAll(/`([^`]+)`/g)].map(match => match[1]))
  .filter(phrase => !phrase.startsWith('='));
const BANNED_WORDS = [/\bpair/i, /\binstall/i, /\bsync/i, /\btoken/i, /\bscenes?\b/i, /\bkeeper/i, /\bpublish/i, /\bpoll/i, /\bgrant/i];
const words = text => text.trim().split(/\s+/).filter(Boolean).length;

test('no card is a document: headline and line together stay within the word limit', () => {
  for (const card of allGuideCards()) {
    assert.ok(words(`${card.headline} ${card.line}`) <= MAX_CARD_WORDS, card.headline);
  }
  assert.equal(MAX_CARD_WORDS, 16);
});

test('the guide uses no rejected word and no dash that is not a hyphen', () => {
  const text = allGuideCards().map(card => `${card.headline}\n${card.line}`).join('\n')
    + `\n${GUIDE_WELCOME.quiet}\n${GUIDE_COMPUTER.button}\n${welcomeButton({ name: 'Lotus' })}`;
  assert.ok(!/—|–/.test(text));
  for (const phrase of glossaryBanned) assert.ok(!text.includes(phrase), phrase);
  for (const word of BANNED_WORDS) assert.ok(!word.test(text), String(word));
});

test('the Wi-Fi walk is five cards in the order of the real steps, each with a drawing', () => {
  assert.deepEqual(GUIDE_WIFI_STEPS.map(step => step.id), ['wait', 'join', 'page', 'choose', 'save']);
  for (const step of GUIDE_WIFI_STEPS) {
    assert.ok(GUIDE_ART_IDS.includes(step.art), step.id);
    assert.ok(step.headline && step.line);
  }
  const text = GUIDE_WIFI_STEPS.map(step => `${step.headline} ${step.line}`).join('\n');
  assert.match(GUIDE_WIFI_STEPS[2].line, /Join Wi-Fi.*Otherwise.*Change network/);
  for (const fact of ['Lightweaver-', 'No password', 'Change network', '2.4 GHz', 'Save and join Wi-Fi']) assert.ok(text.includes(fact), fact);
});

test('the walk names the piece\'s own network when its card is known, as the firmware does', () => {
  const join = steps => steps.find(step => step.id === 'join');
  assert.equal(join(wifiSteps('lw-b0fe81f61b44')).headline, 'Join Lightweaver-1B44.');
  assert.equal(join(wifiSteps('lw-b0fe81f61b44')).network, 'Lightweaver-1B44');
  for (const unknown of [undefined, '', 'tree']) assert.equal(join(wifiSteps(unknown)).headline, 'Join Lightweaver-…');
});

test('every drawing a card names exists', () => {
  for (const art of [GUIDE_WELCOME.art, GUIDE_COMPUTER.art]) assert.ok(GUIDE_ART_IDS.includes(art), art);
  const source = readFileSync(fileURLToPath(new URL('../components/pieces/GuidePicture.jsx', import.meta.url)), 'utf8');
  for (const { picture } of [...GUIDE_TILES, ...Object.values(GUIDE_WALKS).flat(), GUIDE_UNCHANGED]) {
    assert.ok(GUIDE_PICTURE_IDS.includes(picture), picture);
    // Once for the drawing and once for the words a screen reader says.
    assert.ok([...source.matchAll(new RegExp(`(^|[ {])'?${picture}'?: `, 'gm'))].length >= 2, picture);
  }
  for (const tile of GUIDE_TILES) assert.ok(GUIDE_GROUPS.some(group => group.id === tile.group), tile.id);
});

test('each picture guide shows the steps its pointer walks, in the same order, and has its own address', () => {
  assert.deepEqual(Object.keys(GUIDE_WALKS), Object.keys(GUIDE_PATHS));
  for (const [id, steps] of Object.entries(GUIDE_WALKS)) {
    assert.deepEqual(steps.map(step => step.pointer), GUIDE_PATHS[id]);
    assert.equal(ownerGuideFromHash(ownerGuideHash(id)), id);
  }
  assert.equal(ownerGuideFromHash('#screen=piece&guide=nonsense'), '');
});

test('Show me starts at the step itself, or at the first step while what it works on is not there', () => {
  assert.equal(walkStart('playlists', 'playlist-time'), 'playlist-start');
  assert.equal(walkStart('playlists', 'playlist-time', { hasList: true }), 'playlist-time');
  assert.equal(walkStart('playlists', 'playlist-start', { hasList: true }), 'playlist-start');
  assert.equal(walkStart('playlists', 'playlist-start', { hasList: true, listsFull: true }), 'playlist-order');
  assert.equal(walkStart('add', 'add-pick'), 'add-pick');
  assert.equal(walkStart('add', 'add-put'), 'add-open');
  assert.equal(walkStart('make', 'make-put', { hasNew: true }), 'make-put');
  assert.equal(walkStart('original', 'original-back'), 'original-edit');
  assert.equal(walkStart('original', 'original-back', { editing: true }), 'original-back');
});

test('the welcome button names the first piece with a card, or reads Got it', () => {
  const pieces = [{ name: 'Tree' }, { name: 'Lotus', cardId: 'lw-1', placeId: 'a' }, { name: 'Moss', cardId: 'lw-2', placeId: 'a' }];
  assert.equal(firstPieceWithCard(pieces).name, 'Lotus');
  assert.equal(welcomeButton(firstPieceWithCard(pieces)), 'Open Lotus');
  assert.equal(welcomeButton(firstPieceWithCard([{ name: 'Tree' }])), 'Got it');
  assert.equal(welcomeButton(null), 'Got it');
});

test('the tiles that apply follow the pieces and the browser', () => {
  const one = [{ name: 'Lotus', cardId: 'lw-1', placeId: 'a' }];
  const two = [...one, { name: 'Moss', cardId: 'lw-2', placeId: 'a' }];
  const apart = [...one, { name: 'Moss', cardId: 'lw-2', placeId: 'b' }];
  const ids = options => guideTiles(options).map(tile => tile.id);
  const all = ['look', 'add', 'make', 'playlists', 'wifi', 'updates', 'dark', 'part', 'find', 'original'];
  assert.deepEqual(ids({ pieces: one }), all);
  // On a piece that answered there is nothing to find.
  assert.deepEqual(ids({ pieces: one, onPiece: true }), all.filter(id => id !== 'find'));
  // Making needs the piece in reach.
  assert.deepEqual(ids({ pieces: one, blocked: true }), ['look', 'wifi', 'updates', 'dark', 'part', 'find']);
  assert.deepEqual(ids({ pieces: two }), [...all.slice(0, 4), 'together', ...all.slice(4)]);
  assert.deepEqual(ids({ pieces: apart }), all);
  assert.equal(hasTogetherPlace(two), true);
  assert.equal(hasTogetherPlace(apart), false);
  // Nothing with a card: only the Wi-Fi walk, or also the computer card where this browser cannot reach a piece.
  assert.deepEqual(ids({ pieces: [{ name: 'Tree' }] }), ['wifi']);
  assert.deepEqual(ids({ pieces: [{ name: 'Tree' }], blocked: true }), ['wifi', 'updates']);
  assert.deepEqual(ids({}), ['wifi']);
});

test('the seen key names a hash of the account, never the email', () => {
  const key = ownerGuideSeenKey({ username: 'client', email: 'client@example.test' });
  assert.match(key, /^lightweaver\.ownerGuideSeen\.v1:[a-z0-9]+$/);
  assert.ok(!key.includes('client'));
  assert.equal(ownerGuideSeenKey({ username: 'Client' }), key);
  assert.notEqual(ownerGuideSeenKey({ username: 'someone-else' }), key);
  assert.equal(ownerGuideSeenKey({ email: 'a@b.test' }).includes('@'), false);
  assert.equal(ownerGuideSeenKey({}), '');
  assert.equal(ownerGuideSeenKey(null), '');
});

test('the first-visit cards name drawings that exist and stay short', () => {
  for (const card of [GUIDE_SIGN_IN, GUIDE_CODE, GUIDE_FIND, GUIDE_SAME_WIFI, GUIDE_NOT_YET, guideNewHome('Lotus')]) {
    assert.ok(GUIDE_ART_IDS.includes(card.art), card.art);
    assert.ok(words(`${card.headline} ${card.line}`) <= MAX_CARD_WORDS);
  }
  assert.ok(words(GUIDE_SIGN_IN.headline) <= 4);
  assert.ok(words(GUIDE_SIGN_IN.line) <= 8);
});

test('landingPiece opens the named piece, else the only piece with a card while the guide is unseen', () => {
  const lotus = { id: 'a', cardId: 'lw-1' };
  const tree = { id: 'b', cardId: 'lw-2' };
  const bare = { id: 'c' };
  assert.equal(landingPiece({ named: tree, pieces: [lotus, tree], unseen: false }), tree);
  assert.equal(landingPiece({ pieces: [lotus, bare], unseen: true }), lotus);
  assert.equal(landingPiece({ pieces: [lotus, bare], unseen: false }), null);
  assert.equal(landingPiece({ pieces: [lotus, tree], unseen: true }), null);
  assert.equal(landingPiece({ named: bare, pieces: [lotus], unseen: false }), null);
  assert.equal(landingPiece({}), null);
});

test('the seen mark reads and writes the account key, and unreadable storage counts as seen', () => {
  const data = new Map();
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const session = { username: 'client' };
  assert.equal(readGuideSeen(session, storage), false);
  markGuideSeen(session, storage);
  assert.equal(readGuideSeen(session, storage), true);
  assert.equal(readGuideSeen({}, storage), true);
  assert.equal(readGuideSeen(session, { getItem() { throw new Error('no'); } }), true);
});
