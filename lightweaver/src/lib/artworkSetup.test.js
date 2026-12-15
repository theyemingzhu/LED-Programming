import test from 'node:test';
import assert from 'node:assert/strict';

import { attachOffer, artworksWithoutCard, normalizeCardId, parsePieceNames } from './artworkSetup.js';

test('piece names are trimmed, blank lines dropped, order kept', () => {
  assert.deepEqual(parsePieceNames('  Lotus \n\n Tree\r\nRings  \n  '), { names: ['Lotus', 'Tree', 'Rings'], problem: '' });
  assert.deepEqual(parsePieceNames(''), { names: [], problem: '' });
});

test('more than twelve names or a name over 80 characters is a plain sentence', () => {
  const many = Array.from({ length: 13 }, (_, i) => `P${i}`).join('\n');
  assert.match(parsePieceNames(many).problem, /up to 12/);
  assert.equal(parsePieceNames(Array.from({ length: 12 }, (_, i) => `P${i}`).join('\n')).problem, '');
  assert.match(parsePieceNames('x'.repeat(81)).problem, /80/);
  assert.equal(parsePieceNames('x'.repeat(80)).problem, '');
});

test('a card id is lower cased and trimmed, and must fit the library rule', () => {
  assert.deepEqual(normalizeCardId('  LW-B0FE81F61B44 '), { ok: true, value: 'lw-b0fe81f61b44' });
  assert.deepEqual(normalizeCardId('   '), { ok: true, value: null });
  for (const bad of ['lw-b0fe81f61b4', 'lw-b0fe81f61b44a', 'b0fe81f61b44', 'lw-practice-7101', 'lw-zzzzzzzzzzzz']) {
    const result = normalizeCardId(bad);
    assert.equal(result.ok, false, bad);
    assert.match(result.sentence, /lw-b0fe81f61b44/);
  }
});

const places = [{ id: 'p1', name: 'Austin' }, { id: 'p2', name: 'Berlin' }];
const artworks = [
  { id: 'a2', name: 'Tree', placeId: 'p1', position: 1, cardId: null },
  { id: 'a1', name: 'Lotus', placeId: 'p1', position: 0, cardId: null },
  { id: 'a3', name: 'Moss', placeId: 'p2', position: 0, cardId: null },
  { id: 'a4', name: 'Rings', placeId: 'p2', position: 1, cardId: 'lw-0123456789ab' },
];

test('artworks with no card are listed by place and position, prefixed by place', () => {
  assert.deepEqual(artworksWithoutCard(artworks, places).map(item => item.label), ['Austin: Lotus', 'Austin: Tree', 'Berlin: Moss']);
});

test('the attach offer is for an owner on a card no artwork holds, with a free artwork', () => {
  const offer = attachOffer({ role: 'owner', connectedCardId: 'lw-b0fe81f61b44', artworks, places });
  assert.equal(offer.cardId, 'lw-b0fe81f61b44');
  assert.equal(offer.options.length, 3);
  assert.equal(attachOffer({ role: 'customer', connectedCardId: 'lw-b0fe81f61b44', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: '', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: 'lw-0123456789ab', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: 'lw-b0fe81f61b44', artworks: [artworks[3]], places }), null);
});
