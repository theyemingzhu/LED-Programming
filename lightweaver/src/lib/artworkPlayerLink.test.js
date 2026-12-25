import test from 'node:test';
import assert from 'node:assert/strict';
import { artworkPlayerLink, PRIVATE_LINK_WARNING } from './artworkPlayerLink.js';
import { readGuestPiece } from './guestPiece.js';

const TOKEN = 'abcDEF0123456789-_abcDEF0123456789-_abcDEF012345'.slice(0, 43);
const artwork = { id: 'art-1', name: 'Moon garden', cardId: 'lw-b0fe81f61b44' };

test('with a known address the link carries host, card, name and the private link', () => {
  const url = artworkPlayerLink({ artwork, cards: [{ cardId: 'lw-b0fe81f61b44', address: '192.168.18.70' }], token: TOKEN });
  assert.equal(new URL(url).origin, 'https://led.mandalacodes.com');
  assert.equal(new URL(url).search, '');
  assert.deepEqual(readGuestPiece(new URL(url).hash), { plate: '', signIn: false, host: '192.168.18.70', cardId: 'lw-b0fe81f61b44', name: 'Moon garden', link: TOKEN });
});

test('a known name without an address still gives a host', () => {
  const url = artworkPlayerLink({ artwork, cards: [{ cardId: 'lw-b0fe81f61b44', hostname: 'lightweaver.local' }], token: TOKEN });
  assert.equal(readGuestPiece(new URL(url).hash).host, 'lightweaver.local');
});

test('with no known address, a card that is another one, or an address the player refuses, the link is the private link alone', () => {
  const only = `https://light.mandalacodes.com/#link=${TOKEN}`;
  assert.equal(artworkPlayerLink({ artwork, cards: [], token: TOKEN }), only);
  assert.equal(artworkPlayerLink({ artwork, cards: [{ cardId: 'lw-aaaaaaaaaaaa', address: '192.168.18.71' }], token: TOKEN }), only);
  assert.equal(artworkPlayerLink({ artwork: { ...artwork, cardId: null }, cards: [{ cardId: null, address: '192.168.18.70' }], token: TOKEN }), only);
  assert.equal(artworkPlayerLink({ artwork, cards: [{ cardId: 'lw-b0fe81f61b44', address: 'evil.example' }], token: TOKEN }), only);
});

test('the token is never in the query or the path', () => {
  const url = new URL(artworkPlayerLink({ artwork, cards: [], token: TOKEN }));
  assert.equal(url.search, '');
  assert.equal(url.pathname, '/');
  assert.equal(url.hash.includes(TOKEN), true);
});

test('the warning says it once, in plain words', () => {
  assert.match(PRIVATE_LINK_WARNING, /shown once/);
  assert.doesNotMatch(PRIVATE_LINK_WARNING, /token|keeper|grant|publish|poll|sync|scene|pair|install/i);
});
