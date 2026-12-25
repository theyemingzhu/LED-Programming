import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearWaitingLook, guestHelpHash, guestPieceGate, guestPieceHash, guestSignInHash, keepWaitingLook, noteVisit, pieceGuestUrl, readGuestPiece, readVisit, readWaitingLook,
} from './guestPiece.js';

const PIECE = { host: '192.168.1.20', cardId: 'lw-0123456789a1', name: 'Lotus & Moon', plate: 'AR-ABCD2345', link: 'a'.repeat(43) };
const MAKE = { colors: ['#112233', '#445566'], movement: 'mist', size: 50, pace: 20 };

function withStorage(run) {
  const kept = new Map();
  globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) };
  try { run(kept); } finally { delete globalThis.localStorage; }
}

test('a piece\'s address goes into the hash and comes back whole', () => {
  assert.deepEqual(readGuestPiece(guestPieceHash(PIECE)), { ...PIECE, signIn: false });
  const asked = guestSignInHash(guestPieceHash(PIECE));
  assert.equal(readGuestPiece(asked).signIn, true);
  assert.equal(guestSignInHash(asked, false), guestPieceHash(PIECE));
});

test('only a local address with a card id is a piece\'s address', () => {
  assert.equal(readGuestPiece('#screen=pieces&plate=AR-ABCD2345'), null);
  assert.equal(readGuestPiece('#screen=pieces&host=evil.example&cardId=lw-0123456789a1'), null);
  assert.equal(readGuestPiece('#screen=pieces&host=192.168.1.20'), null);
  assert.equal(readGuestPiece('#screen=card&host=192.168.1.20&cardId=lw-0123456789a1'), null);
  assert.throws(() => guestPieceHash({ ...PIECE, host: 'evil.example' }));
});

test('the way to help carries no private link, and knows the way back', () => {
  const help = guestHelpHash(PIECE);
  assert.equal(help.includes('link='), false);
  assert.equal(readGuestPiece(help, 'help').host, PIECE.host);
});

test('an artwork gets an address only when the website knows where its card is', () => {
  assert.equal(pieceGuestUrl({ cardId: PIECE.cardId, name: 'Lotus' }), '');
  assert.match(pieceGuestUrl({ cardId: PIECE.cardId, name: 'Lotus', cardHostname: 'evil.example', cardAddress: PIECE.host }), /^https:\/\/led\.mandalacodes\.com\/#screen=pieces&host=192\.168\.1\.20&/);
});

test('only an account that works in Studio is held on the page by its address', () => {
  const hash = guestPieceHash(PIECE);
  assert.equal(guestPieceGate({ status: 'authenticated', role: 'owner' }, hash, false), true);
  assert.equal(guestPieceGate({ status: 'authenticated', role: 'customer' }, hash, true), false);
  assert.equal(guestPieceGate({ status: 'unauthenticated' }, hash, false), false);
  assert.equal(guestPieceGate({ status: 'authenticated', role: 'owner' }, '#screen=pieces', false), false);
});

test('a made look waits for its owner by card, for a week, and only when it is a real one', () => withStorage(kept => {
  keepWaitingLook(PIECE.cardId, { make: MAKE, name: 'Mine', host: PIECE.host });
  assert.deepEqual(readWaitingLook(PIECE.cardId), { make: MAKE, name: 'Mine', host: PIECE.host });
  assert.equal(readWaitingLook('lw-ffffffffffff'), null);
  const key = [...kept.keys()][0];
  kept.set(key, JSON.stringify({ ...JSON.parse(kept.get(key)), at: Date.now() - 8 * 24 * 3600 * 1000 }));
  assert.equal(readWaitingLook(PIECE.cardId), null);
  kept.set(key, JSON.stringify({ make: { colors: 'x' }, at: Date.now() }));
  assert.equal(readWaitingLook(PIECE.cardId), null);
  clearWaitingLook(PIECE.cardId);
  assert.equal(kept.size, 0);
}));

test('a visit remembers where the card answered and that it was lit', () => withStorage(() => {
  assert.deepEqual(readVisit(PIECE.cardId), { host: '', lit: false });
  noteVisit(PIECE.cardId, { host: PIECE.host });
  noteVisit(PIECE.cardId, { lit: true });
  assert.deepEqual(readVisit(PIECE.cardId), { host: PIECE.host, lit: true });
}));

test('with no storage nothing is remembered and nothing fails', () => {
  assert.equal(noteVisit(PIECE.cardId, { lit: true }), false);
  assert.equal(readWaitingLook(PIECE.cardId), null);
});
