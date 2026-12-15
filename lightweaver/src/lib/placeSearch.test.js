import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SEARCHING_SENTENCE, hostsForFoundCard, matchFoundCards, rememberBody, searchAccountRows, searchSentence,
} from './placeSearch.js';

const artworks = [
  { id: 'a1', name: 'Lotus', cardId: 'lw-000000000001', cardHostname: 'lotus.local', cardAddress: '192.168.1.20' },
  { id: 'a2', name: 'Tree', cardId: 'lw-000000000002' },
  { id: 'a3', name: 'Rings', cardId: 'lw-000000000003' },
];

test('the search is told each artwork card and where it was last seen', () => {
  const rows = searchAccountRows(artworks, [{ cardId: 'lw-000000000009', name: 'Other', address: '10.0.0.4' }]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], { cardId: 'lw-000000000001', name: 'Lotus', hostname: 'lotus.local', address: '192.168.1.20' });
  assert.equal(rows[3].cardId, 'lw-000000000009');
  assert.deepEqual(searchAccountRows(null, null), []);
});

test('hosts for a found card: address, then the host it was found by, then its name', () => {
  assert.deepEqual(hostsForFoundCard({ address: '192.168.1.60', host: '192.168.1.60', hostname: 'x.local' }), ['192.168.1.60', 'x.local']);
  assert.deepEqual(hostsForFoundCard({ host: 'x.local' }), ['x.local']);
  assert.deepEqual(hostsForFoundCard({}), []);
});

test('found cards match artworks by exact card id only', () => {
  const records = [
    { id: 'lw-000000000002', host: '192.168.1.61', address: '192.168.1.61' },
    { id: 'lw-0000000000b9', host: '192.168.1.70', address: '192.168.1.70' },
    { id: 'LW-000000000003', host: '192.168.1.62', address: '192.168.1.62' },
    { id: 'lw-000000000001', host: '', address: '', hostname: '' },
    { id: 'lw-000000000002', host: '192.168.1.99', address: '192.168.1.99' },
  ];
  const { matches, ignored } = matchFoundCards(artworks, records);
  assert.deepEqual(matches.map(match => match.artwork.id), ['a2']);
  assert.deepEqual(matches[0].hosts, ['192.168.1.61']);
  assert.equal(ignored, 4);
  assert.deepEqual(matchFoundCards([], records).matches, []);
});

test('only a .local name or a private address is remembered, never the setup network', () => {
  const record = { address: '192.168.1.60', host: '192.168.1.60', hostname: 'lotus.local' };
  assert.deepEqual(rememberBody(record, '192.168.1.60'), { address: '192.168.1.60', hostname: 'lotus.local' });
  assert.deepEqual(rememberBody({ host: 'lightweaver.local' }, 'lightweaver.local'), {});
  assert.deepEqual(rememberBody({ host: '192.168.4.1', address: '192.168.4.1' }, '192.168.4.1'), {});
  assert.deepEqual(rememberBody({ host: '8.8.8.8' }, '8.8.8.8'), {});
  // A card verified somewhere else does not lend its own claims.
  assert.deepEqual(rememberBody(record, '192.168.1.77'), { address: '192.168.1.77' });
  assert.deepEqual(rememberBody(null, ''), {});
});

const piece = (name, reachable) => ({ artworkId: name, name, reachable });

test('sentences after a search', () => {
  assert.equal(SEARCHING_SENTENCE, 'Searching this Wi-Fi for your pieces');
  const before = [piece('Lotus', false), piece('Tree', false), piece('Rings', false)];
  assert.equal(searchSentence(before, before.map(item => ({ ...item, reachable: true }))), 'All 3 pieces were found.');
  assert.equal(
    searchSentence(before, [piece('Lotus', false), piece('Tree', true), piece('Rings', true)]),
    'Found Tree and Rings. Lotus was still not found. Check that it is switched on and on this Wi-Fi.',
  );
  assert.equal(
    searchSentence(before, [piece('Lotus', true), piece('Tree', false), piece('Rings', false)]),
    'Found Lotus. Tree and Rings were still not found. Check that they are switched on and on this Wi-Fi.',
  );
  assert.equal(
    searchSentence([piece('Lotus', true), piece('Tree', false)], [piece('Lotus', true), piece('Tree', false)]),
    'No more pieces were found. Tree was still not found. Check that it is switched on and on this Wi-Fi.',
  );
  assert.equal(searchSentence([piece('Tree', false)], [piece('Tree', true)]), 'The piece was found.');
});

test('nothing found at all reuses the existing sentences', () => {
  const none = [piece('Lotus', false), piece('Tree', false)];
  assert.equal(searchSentence(none, none), 'No pieces were found on this network.');
  assert.match(searchSentence(none, none, { secure: true }), /same Wi-Fi as the pieces/);
  assert.match(searchSentence(none, none, { secure: true, answer: 'denied' }), /keep this site from reaching devices/);
});
