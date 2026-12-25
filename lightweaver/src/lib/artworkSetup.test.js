import test from 'node:test';
import assert from 'node:assert/strict';

import {
  attachOffer, artworksWithoutCard, cardHomeAddOffer, defaultFoundNames, foundKnownSentence, localHostname, newFoundCards,
  normalizeCardId, parsePieceNames, planFoundPieces, privateAddress, seenWhere, shortCardId,
} from './artworkSetup.js';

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

test('the attach offer is for managers on a card no artwork holds, free artworks first, then a lost card to replace', () => {
  const offer = attachOffer({ role: 'owner', connectedCardId: 'lw-b0fe81f61b44', artworks, places });
  assert.equal(offer.cardId, 'lw-b0fe81f61b44');
  assert.equal(offer.options.length, 4);
  assert.deepEqual(offer.options.map(option => Boolean(option.replaces)), [false, false, false, true]);
  assert.match(offer.options[3].label, / \(replace its card\)$/);
  assert.deepEqual(attachOffer({ canManage: true, connectedCardId: offer.cardId, artworks, places }), offer);
  assert.equal(attachOffer({ role: 'worker', connectedCardId: offer.cardId, artworks, places }), null);
  assert.equal(attachOffer({ role: 'customer', connectedCardId: 'lw-b0fe81f61b44', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: '', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: 'lw-0123456789ab', artworks, places }), null);
  assert.equal(attachOffer({ role: 'owner', connectedCardId: 'lw-b0fe81f61b44', artworks: [], places }), null);
});

const A = 'lw-0123456789a1';
const B = 'lw-0123456789a2';
const C = 'lw-0123456789a3';

test('only found cards that no artwork holds are new, in id order, and the rest are counted', () => {
  const found = [{ id: C }, { id: A }, { id: B }, { id: A }, { id: 'lw-practice-7101' }, null];
  const { fresh, known } = newFoundCards(found, [{ cardId: B }, { cardId: null }]);
  assert.deepEqual(fresh.map(card => card.id), [A, C]);
  assert.equal(known, 1);
  assert.deepEqual(newFoundCards([], []), { fresh: [], known: 0 });
  assert.equal(foundKnownSentence(2), '2 cards here are already pieces.');
  assert.equal(foundKnownSentence(1), '1 card here is already a piece.');
  assert.equal(foundKnownSentence(0), '');
});

test('names: the card own name, else its label, else Piece 1, Piece 2, skipping names taken', () => {
  const fresh = [{ id: A, cardName: 'Lotus' }, { id: B }, { id: C, label: 'Hall' }, { id: 'lw-0123456789a4' }];
  assert.deepEqual(defaultFoundNames(fresh), { [A]: 'Lotus', [B]: 'Piece 1', [C]: 'Hall', 'lw-0123456789a4': 'Piece 2' });
  assert.deepEqual(defaultFoundNames([{ id: A, cardName: 'Lotus' }, { id: B }], ['lotus', 'Piece 1']), { [A]: 'Piece 2', [B]: 'Piece 3' });
});

test('positions continue after the pieces the place has, only checked cards are made, order is kept', () => {
  const fresh = [{ id: A, address: '192.168.1.20' }, { id: B, hostname: 'lw-0123456789a2' }, { id: C }];
  const names = { [A]: ' Lotus ', [B]: 'Tree', [C]: 'Rings' };
  const plan = planFoundPieces({ fresh, checked: { [B]: false }, names, placeCount: 2 });
  assert.equal(plan.problem, '');
  assert.deepEqual(plan.pieces, [
    { name: 'Lotus', cardId: A, position: 2, cardAddress: '192.168.1.20' },
    { name: 'Rings', cardId: C, position: 3 },
  ]);
  assert.equal(planFoundPieces({ fresh, checked: {}, names: { ...names, [C]: '  ' }, placeCount: 0 }).problem, 'Give each piece a name.');
  assert.equal(planFoundPieces({ fresh, checked: {}, names: { ...names, [C]: 'lotus' }, placeCount: 0 }).problem, 'Each piece needs its own name.');
  assert.equal(planFoundPieces({ fresh, checked: {}, names: { ...names, [C]: 'x'.repeat(81) }, placeCount: 0 }).problem, 'A piece name can be up to 80 characters.');
  assert.deepEqual(planFoundPieces({ fresh, checked: { [A]: false, [B]: false, [C]: false }, names, placeCount: 0 }), { pieces: [], problem: '' });
  assert.equal(planFoundPieces({ fresh, checked: {}, names, placeCount: 999 }).pieces.at(-1).position, 999);
});

test('where a card was seen keeps only private addresses and .local names', () => {
  assert.equal(privateAddress('192.168.1.20'), '192.168.1.20');
  for (const bad of ['8.8.8.8', '192.168.1.0', '192.168.1.255', '172.32.0.1', '192.168.01.20', 'lw-a.local', '', null]) assert.equal(privateAddress(bad), '', String(bad));
  assert.equal(localHostname('LW-0123456789A1.local'), 'lw-0123456789a1.local');
  assert.equal(localHostname('lw-0123456789a1'), 'lw-0123456789a1.local');
  for (const bad of ['example.com', 'lw-a.local:80', 'a/b', '.local', '192.168.1.5:80', '']) assert.equal(localHostname(bad), '', bad);
  assert.deepEqual(seenWhere({ host: '192.168.1.20', hostname: 'lw-a1.local' }), { cardAddress: '192.168.1.20', cardHostname: 'lw-a1.local' });
  assert.deepEqual(seenWhere({ host: 'lightweaver.local' }), { cardHostname: 'lightweaver.local' });
  assert.deepEqual(seenWhere({ address: '8.8.8.8', host: '192.168.1.5:81' }), {});
  assert.deepEqual(seenWhere(null), {});
});

test('short ids grow until they differ', () => {
  assert.equal(shortCardId(A, [A, B]), '6789A1');
  assert.equal(shortCardId('lw-b0fe81f61b44', []), 'F61B44');
  assert.equal(shortCardId('lw-b0fe81f61b44', ['lw-b0fe81f61b44', 'lw-000000f61b44']), '1F61B44');
});

test('the Card Home line is for a signed in owner or worker on a card no artwork holds, until Not now', () => {
  const base = { role: 'owner', signedIn: true, connectedCardId: A, artworks: [{ cardId: B }] };
  assert.equal(cardHomeAddOffer(base), true);
  assert.equal(cardHomeAddOffer({ ...base, connectedCardId: A.toUpperCase() }), true);
  assert.equal(cardHomeAddOffer({ ...base, artworks: [{ cardId: A }] }), false);
  assert.equal(cardHomeAddOffer({ ...base, dismissed: true }), false);
  assert.equal(cardHomeAddOffer({ ...base, role: 'worker' }), true);
  for (const role of ['customer', null, undefined]) assert.equal(cardHomeAddOffer({ ...base, role }), false);
  assert.equal(cardHomeAddOffer({ ...base, signedIn: false }), false);
  assert.equal(cardHomeAddOffer({ ...base, connectedCardId: '' }), false);
  assert.equal(cardHomeAddOffer({ ...base, connectedCardId: 'lw-practice-7101' }), false);
});
