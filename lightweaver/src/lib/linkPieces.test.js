import assert from 'node:assert/strict';
import test from 'node:test';

import { foundRow, glowFoundCard, glowFoundSentence, moveCard, orderedFresh, rippleStartId } from './linkPieces.js';

test('moveCard moves one id and holds at the ends', () => {
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']);
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'c', 5), ['a', 'b', 'c']);
  assert.deepEqual(moveCard(['a', 'b', 'c'], 'zz', 1), ['a', 'b', 'c']);
  const original = ['a', 'b'];
  moveCard(original, 'a', 1);
  assert.deepEqual(original, ['a', 'b']);
});

test('orderedFresh follows the order, appends unnamed cards, and drops unknown ids', () => {
  const fresh = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(orderedFresh(fresh, ['c', 'a', 'b']).map(card => card.id), ['c', 'a', 'b']);
  assert.deepEqual(orderedFresh(fresh, ['c']).map(card => card.id), ['c', 'a', 'b']);
  assert.deepEqual(orderedFresh(fresh, ['x', 'b', 'b']).map(card => card.id), ['b', 'a', 'c']);
  assert.deepEqual(orderedFresh(fresh, undefined).map(card => card.id), ['a', 'b', 'c']);
});

test('rippleStartId is the middle of three or more, the left one when even', () => {
  assert.equal(rippleStartId(['a', 'b']), null);
  assert.equal(rippleStartId(['a', 'b', 'c']), 'b');
  assert.equal(rippleStartId(['a', 'b', 'c', 'd']), 'b');
  assert.equal(rippleStartId(['a', 'b', 'c', 'd', 'e']), 'c');
});

test('foundRow numbers new pieces after the ones already in the place and starts the ripple over the whole row', () => {
  const fresh = foundRow({ included: ['a', 'b', 'c'], placeCount: 0 });
  assert.deepEqual([...fresh.numberOf.entries()], [['a', 1], ['b', 2], ['c', 3]]);
  assert.equal(fresh.total, 3);
  assert.equal(fresh.startId, 'b');

  // Two carded pieces already hang there: the new ones are 3 and 4, and the
  // middle of four is the second piece already there, so no found card starts.
  const inPlace = [
    { id: 'x', name: 'X', cardId: 'lw-000000000001', position: 0 },
    { id: 'y', name: 'Y', cardId: 'lw-000000000002', position: 1 },
  ];
  const added = foundRow({ inPlace, included: ['a', 'b'], placeCount: 2 });
  assert.deepEqual([...added.numberOf.entries()], [['a', 3], ['b', 4]]);
  assert.equal(added.total, 4);
  assert.equal(added.startId, null);

  // One piece there: the middle of three is the first found card.
  assert.equal(foundRow({ inPlace: inPlace.slice(0, 1), included: ['a', 'b'], placeCount: 1 }).startId, 'a');
  // A piece with no card is not in the ripple.
  assert.equal(foundRow({ inPlace: [{ id: 'z', name: 'Z', cardId: null, position: 0 }], included: ['a', 'b'], placeCount: 1 }).startId, null);
});

const CARD = { id: 'lw-0123456789a2', host: 'lw-0123456789a2.local', address: '192.168.1.22' };

// A card that answers its three reads and records every control write.
function fakeCard({ brightness = 0.8, up = true, zones = true, failWrites = false, confirm = true } = {}) {
  const writes = [];
  let level = brightness;
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (!up) throw new Error('unreachable');
    const json = body => ({ ok: true, status: 200, json: async () => body });
    if (path === '/api/status') return json({ cardId: CARD.id, bootId: 'boot-1', led: { brightnessLimit: 1 } });
    if (path === '/api/patterns') return json({ patterns: [], currentId: '' });
    if (path === '/api/zones') return json({ zones: zones ? [{ id: 'z', brightness: level }] : [] });
    if (path === '/api/control') {
      if (failWrites) return { ok: false, status: 500, json: async () => ({}) };
      const body = JSON.parse(init.body);
      writes.push(body.brightness);
      level = body.brightness;
      return json(confirm ? { ok: true, cardId: CARD.id, brightness: level } : {});
    }
    throw new Error(`unexpected ${path}`);
  };
  return { fetchImpl, writes };
}

const instant = () => Promise.resolve();

test('glow dips to 35 percent and puts back exactly what it read', async () => {
  const card = fakeCard({ brightness: 0.8 });
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, wait: instant });
  assert.equal(result.status, 'glowed');
  assert.equal(card.writes.length, 2);
  assert.ok(Math.abs(card.writes[0] - 0.28) < 1e-9);
  assert.equal(card.writes[1], 0.8);
  assert.ok(card.writes.every(value => value <= 0.8));
});

test('an unconfirmed dip still restores the prior brightness without claiming it glowed', async () => {
  const card = fakeCard({ confirm: false });
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, wait: instant });
  assert.equal(result.status, 'no-answer');
  assert.equal(card.writes.length, 2);
  assert.equal(card.writes[1], 0.8);
});

test('glow on an unreachable card says it did not answer and writes nothing', async () => {
  const card = fakeCard({ up: false });
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, wait: instant });
  assert.equal(result.status, 'no-answer');
  assert.deepEqual(card.writes, []);
  assert.equal(glowFoundSentence('ABC123', result.status), 'ABC123 did not answer.');
});

test('glow on a card with no light writes nothing', async () => {
  for (const options of [{ brightness: 0 }, { zones: false }]) {
    const card = fakeCard(options);
    const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, wait: instant });
    assert.equal(result.status, 'lights-off');
    assert.deepEqual(card.writes, []);
  }
  assert.equal(glowFoundSentence('ABC123', 'lights-off'), 'ABC123 has its lights off, so there is nothing to see.');
});

test('a stop during the hold still puts the light back', async () => {
  const card = fakeCard({ brightness: 0.6 });
  const controller = new AbortController();
  const wait = () => { controller.abort(); return new Promise(() => {}); };
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, signal: controller.signal, wait });
  assert.equal(card.writes.length, 2);
  assert.equal(card.writes[1], 0.6);
  assert.ok(card.writes[0] < 0.6);
  assert.ok(['glowed', 'cancelled'].includes(result.status));
});

test('a stop before the dip writes nothing', async () => {
  const card = fakeCard();
  const controller = new AbortController();
  controller.abort();
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, signal: controller.signal, wait: instant });
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(card.writes, []);
});

test('a card that refuses writes does not answer, and the restore is still tried', async () => {
  const sent = [];
  const card = fakeCard({ brightness: 0.5 });
  const send = async (piece, action) => { sent.push(action.value); return { status: 'failed', reason: 'http' }; };
  const result = await glowFoundCard(CARD, { fetchImpl: card.fetchImpl, send, wait: instant });
  assert.equal(result.status, 'no-answer');
  assert.equal(sent.length, 2);
  assert.equal(sent[1], 0.5);
  assert.ok(sent.every(value => value <= 0.5));
});
