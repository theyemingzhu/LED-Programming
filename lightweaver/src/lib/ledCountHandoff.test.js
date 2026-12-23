import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestLedTotal, takeLedTotal, canSaveLedTotal } from './ledCountHandoff.js';

const lifecycle = { generation: 2, editedRevision: 10 };
const open = { projectId: 'gallery', lifecycle, now: 1000 };
const link = {
  state: 'connected-direct', card: { id: 'a' }, validatedBootId: 'b', disconnectGeneration: 0,
  readiness: { cardId: 'a', bootId: 'b', projectId: 'gallery', projectRevision: 2, commandReady: true },
};

test('the total for an edit is taken once and never starts an install', () => {
  assert.equal(requestLedTotal(60, open), true);
  const request = takeLedTotal({ ...open, now: 2000 });
  assert.equal(request.total, 60);
  assert.equal(canSaveLedTotal(request, 'gallery', lifecycle, link, 2100), false);
  assert.equal(takeLedTotal(open), null);
});

test('a stale, invalid or superseded count changes nothing', () => {
  for (const newer of [
    { ...open, now: 17000 }, { ...open, now: 999 }, { ...open, projectId: 'other' },
    { ...open, lifecycle: { ...lifecycle, generation: 3 } }, { ...open, lifecycle: { ...lifecycle, editedRevision: 11 } },
  ]) {
    assert.equal(requestLedTotal(60, open), true);
    assert.equal(takeLedTotal(newer), null);
    assert.equal(takeLedTotal(open), null);
  }
  for (const count of [0, -1, 'x', 1.5]) assert.equal(requestLedTotal(count, open), false);
  assert.equal(requestLedTotal(60, { ...open, saveTo: { ...link, state: 'reconnecting' } }), false);
});

test('only an explicit save can continue on the same project, same card and same boot', () => {
  assert.equal(requestLedTotal(60, { ...open, saveTo: link }), true);
  const request = takeLedTotal(open);
  const edited = { ...lifecycle, editedRevision: 11 };
  assert.equal(canSaveLedTotal(request, 'gallery', edited, link, 2000), true);
  assert.equal(canSaveLedTotal(request, 'gallery', edited, link, 18000), false);
  assert.equal(canSaveLedTotal(request, 'other', edited, link, 2000), false);
  assert.equal(canSaveLedTotal(request, 'gallery', { ...edited, generation: 3 }, link, 2000), false);
  for (const other of [
    null, { ...link, missedPings: 1 }, { ...link, disconnectGeneration: 1 },
    { ...link, expectedCard: { id: 'wrong' } }, { ...link, state: 'reconnecting' },
    { ...link, validatedBootId: 'c', readiness: { ...link.readiness, bootId: 'c' } },
    { ...link, readiness: { ...link.readiness, projectRevision: 3 } },
    { ...link, card: { id: 'other' }, readiness: { ...link.readiness, cardId: 'other' } },
  ]) assert.equal(canSaveLedTotal(request, 'gallery', edited, other, 2000), false);
});
