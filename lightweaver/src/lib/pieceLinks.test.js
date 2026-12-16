import assert from 'node:assert/strict';
import test from 'node:test';

import { isPlateCode, namesPieces, pieceOpenPlayerUrl, pieceRecordUrl, readPiecesHash, yourPiecesHash } from './pieceLinks.js';
import { canonicalStudioHash, normalizeStudioView, studioViewFromHash } from './studioRoute.js';
import { customerScreenKeys } from './customerHome.js';
import { beginStudioGoogleSignIn, clearStudioGoogleSignInReturn } from './studioPasswordlessClient.js';

test('a plate code is AR- and eight characters of the registry alphabet', () => {
  assert.equal(isPlateCode('AR-ABCD2345'), true);
  for (const bad of ['AR-ABCD234', 'AR-ABCD23456', 'ar-ABCD2345', 'AR-ABCDO345', 'AR-ABCD2341', 'AR-ABCD234I', '', null, undefined, 7]) {
    assert.equal(isPlateCode(bad), false, String(bad));
  }
});

test('the Your pieces hash names the existing pieces screen, with an optional row', () => {
  assert.equal(yourPiecesHash(), '#screen=pieces');
  assert.equal(yourPiecesHash({ artworkId: 'artwork-3' }), '#screen=pieces&piece=artwork-3');
  assert.equal(yourPiecesHash({ plate: 'AR-ABCD2345' }), '#screen=pieces&plate=AR-ABCD2345');
  // A piece wins over a plate; invalid values are dropped.
  assert.equal(yourPiecesHash({ artworkId: 'a1', plate: 'AR-ABCD2345' }), '#screen=pieces&piece=a1');
  assert.equal(yourPiecesHash({ artworkId: 'a b&c', plate: 'nope' }), '#screen=pieces');
});

test('reading the hash returns the row it names and ignores anything invalid', () => {
  assert.deepEqual(readPiecesHash('#screen=pieces&piece=artwork-3'), { artworkId: 'artwork-3', plate: '' });
  assert.deepEqual(readPiecesHash('#screen=pieces&plate=AR-ABCD2345'), { artworkId: '', plate: 'AR-ABCD2345' });
  assert.deepEqual(readPiecesHash('#screen=pieces&plate=AR-bad'), { artworkId: '', plate: '' });
  assert.deepEqual(readPiecesHash('#screen=pieces&piece=%3Cscript%3E'), { artworkId: '', plate: '' });
  assert.deepEqual(readPiecesHash('#v3'), { artworkId: '', plate: '' });
  assert.deepEqual(readPiecesHash(''), { artworkId: '', plate: '' });
  assert.deepEqual(readPiecesHash(yourPiecesHash({ artworkId: 'x_1-2' })), { artworkId: 'x_1-2', plate: '' });
});

test('the record address is the art site plate URL, only for a valid plate', () => {
  assert.equal(pieceRecordUrl('AR-ABCD2345'), 'https://adrianrasmussen.com/qr/AR-ABCD2345');
  for (const bad of ['', null, undefined, 'AR-ABCD234', 'https://evil.test/AR-ABCD2345']) assert.equal(pieceRecordUrl(bad), '');
});

test('the piece and plate survive the signed-out Studio route and a customer landing', () => {
  const hash = yourPiecesHash({ plate: 'AR-ABCD2345' });
  // A signed-out visitor sees the maker Studio; the shell keeps unknown keys.
  const makerView = studioViewFromHash(hash, { screenKeys: ['layout', 'card'], fallbackView: 'layout' });
  assert.equal(makerView, 'layout');
  const kept = canonicalStudioHash(hash, makerView);
  assert.equal(readPiecesHash(kept).plate, 'AR-ABCD2345');
  // After sign-in the customer route accepts the same hash as pieces.
  const strict = { screenKeys: customerScreenKeys(false), fallbackView: 'pieces', strict: true };
  assert.equal(studioViewFromHash(hash, strict), 'pieces');
  assert.equal(canonicalStudioHash(kept, 'pieces'), hash);
});

test('Google sign-in returns to the hash it left, piece and plate included', () => {
  const store = new Map();
  const hash = yourPiecesHash({ artworkId: 'artwork-3' });
  const win = {
    location: { hash, href: 'https://led.mandalacodes.com/', assign() {} },
    sessionStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) },
    history: { state: null, replaceState() {} },
  };
  const before = globalThis.window;
  globalThis.window = win;
  try {
    assert.equal(beginStudioGoogleSignIn(() => true, ''), true);
    assert.equal(clearStudioGoogleSignInReturn(), hash);
  } finally {
    globalThis.window = before;
  }
});

test('normalizeStudioView still sends a customer anywhere else to the list', () => {
  assert.equal(normalizeStudioView('layout', { screenKeys: customerScreenKeys(false), fallbackView: 'pieces', strict: true }), 'pieces');
});

test('the player link comes from the known card address and never carries a token', () => {
  const base = { name: 'Lotus', cardId: 'lw-0123456789ab' };
  assert.equal(pieceOpenPlayerUrl(base), '');
  assert.equal(pieceOpenPlayerUrl({ ...base, cardId: null, cardHostname: 'lw-0123.local' }), '');
  const url = pieceOpenPlayerUrl({ ...base, cardHostname: 'lw-0123.local' });
  assert.match(url, /^https:\/\/light\.mandalacodes\.com\/#/);
  const fragment = new URLSearchParams(new URL(url).hash.slice(1));
  assert.equal(fragment.get('host'), 'lw-0123.local');
  assert.equal(fragment.get('cardId'), 'lw-0123456789ab');
  assert.equal(fragment.has('link'), false);
  // Falls back to the address, and refuses anything that is not local.
  assert.match(pieceOpenPlayerUrl({ ...base, cardAddress: '192.168.1.20' }), /host=192\.168\.1\.20/);
  assert.equal(pieceOpenPlayerUrl({ ...base, cardHostname: 'example.com' }), '');
});

test('namesPieces is true for the pieces screens and nothing else', () => {
  for (const hash of ['#screen=pieces', '#screen=pieces&plate=AR-ABCD2345', '#screen=piece', '#screen=Piece&x=1']) assert.equal(namesPieces(hash), true, hash);
  for (const hash of ['', '#', '#screen=card', '#screen=layout&plate=AR-ABCD2345', '#v3', '#plate=AR-ABCD2345', undefined]) assert.equal(namesPieces(hash), false, String(hash));
});
