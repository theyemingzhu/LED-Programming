import assert from 'node:assert/strict';
import test from 'node:test';

import { readPieceStatus } from './pieceStatusRead.js';

const CARD = 'lw-b0fe81f61b44';
const link = changes => () => ({ host: '192.168.1.20', card: { id: CARD }, transport: 'direct-local', ...changes });
const authority = (answer, cardId = CARD) => ({ cardId, request: async () => { if (answer instanceof Error) throw answer; return answer; } });
const never = async () => { throw new Error('must not be asked'); };

test('asks the linked card and answers its status', async () => {
  const status = await readPieceStatus(CARD, { linkState: link(), getAuthority: () => authority({ cardId: CARD, bootId: 'b' }), reacquire: never });
  assert.equal(status.bootId, 'b');
});

test('never touches another card, or no card', async () => {
  let asked = 0;
  const options = { getAuthority: () => { asked += 1; return null; }, reacquire: async () => { asked += 1; } };
  assert.equal(await readPieceStatus(CARD, { ...options, linkState: link({ card: { id: 'lw-aaaaaaaaaaaa' } }) }), null);
  assert.equal(await readPieceStatus(CARD, { ...options, linkState: () => ({}) }), null);
  assert.equal(await readPieceStatus(null, { ...options, linkState: link() }), null);
  assert.equal(asked, 0);
});

test('after a restart it joins the same card again by its id', async () => {
  let expected = '';
  const status = await readPieceStatus(CARD, {
    linkState: link({ card: null, expectedCard: { id: CARD } }), getAuthority: () => authority(new Error('card-restarted')),
    reacquire: async options => { expected = options.expectedCardId; return { connected: true, ...authority({ cardId: CARD, bootId: 'b2' }) }; },
  });
  assert.equal(expected, CARD);
  assert.equal(status.bootId, 'b2');
});

test('a card that does not answer reads as nothing', async () => {
  assert.equal(await readPieceStatus(CARD, { linkState: link(), getAuthority: () => null, reacquire: async () => { throw new Error('off'); } }), null);
});
