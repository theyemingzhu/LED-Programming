import test from 'node:test';
import assert from 'node:assert/strict';
import { clockPlan, clockSentence, sendClock } from './placeClock.js';
import { controlBody, pieceFromReads } from './placeSession.js';

const piece = (id, extra = {}) => ({
  artworkId: id, name: id.toUpperCase(), cardId: `lw-${id}`, host: `${id}.local`, reachable: true,
  exact: true, sharedClock: true, bootId: 'b', looks: [], currentLookId: '', brightness: 0.4, ceiling: 0.5, playing: false,
  ...extra,
});
const three = [piece('a'), piece('b'), piece('c')];

test('with no step every capable piece gets the same value', () => {
  assert.deepEqual(clockPlan(three, { baseMs: 5000 }).map(entry => entry.clockMs), [5000, 5000, 5000]);
  assert.deepEqual(clockPlan(three, { startArtworkId: 'b', stepMs: 0, baseMs: 5000 }).map(entry => entry.clockMs), [5000, 5000, 5000]);
});

test('a ripple: a piece N places from the start is N steps behind, never below 0', () => {
  const plan = clockPlan(three, { startArtworkId: 'b', stepMs: 300, baseMs: 1000 });
  assert.deepEqual(plan.map(entry => [entry.artworkId, entry.clockMs]), [['a', 700], ['b', 1000], ['c', 700]]);
  const near = clockPlan(three, { startArtworkId: 'a', stepMs: 600, baseMs: 1000 });
  assert.deepEqual(near.map(entry => entry.clockMs), [1000, 400, 0]);
});

test('pieces that cannot take a clock are left out but still count as a place in the order', () => {
  const pieces = [piece('a'), piece('b', { sharedClock: false }), piece('c'), piece('d', { reachable: false })];
  const plan = clockPlan(pieces, { startArtworkId: 'a', stepMs: 100, baseMs: 1000 });
  assert.deepEqual(plan.map(entry => [entry.artworkId, entry.clockMs]), [['a', 1000], ['c', 800]]);
});

test('values are whole numbers inside the card range', () => {
  assert.equal(clockPlan([piece('a')], { baseMs: 12.6 })[0].clockMs, 13);
  assert.equal(clockPlan([piece('a')], { baseMs: -5 })[0].clockMs, 0);
  assert.equal(clockPlan([piece('a')], { baseMs: 2 ** 40 })[0].clockMs, 4294967295);
  assert.equal(clockPlan([piece('a')], { baseMs: 'x' })[0].clockMs, 0);
  assert.deepEqual(clockPlan(null), []);
});

test('sendClock starts every send in the same tick and reports each piece', async () => {
  const log = [];
  const starts = [];
  const send = async (target, action) => {
    starts.push(target.artworkId);
    log.push({ id: target.artworkId, action });
    await new Promise(resolve => setImmediate(resolve));
    return { status: 'changed' };
  };
  const pieces = [...three, piece('d', { sharedClock: false }), piece('e', { reachable: false })];
  const plan = clockPlan(pieces, { baseMs: 900 });
  const promise = sendClock(pieces, plan, { send });
  assert.deepEqual(starts, ['a', 'b', 'c'], 'all three began before anything was awaited');
  const { results, spreadMs, roundMs } = await promise;
  assert.deepEqual(results.map(result => result.status), ['changed', 'changed', 'changed', 'needs-update', 'not-found']);
  assert.ok(spreadMs >= 0 && roundMs >= spreadMs);
  assert.deepEqual(log.map(entry => entry.action), Array(3).fill({ kind: 'clock', clockMs: 900 }));
  assert.ok(!log.some(entry => entry.id === 'd' || entry.id === 'e'), 'a piece without the capability is never sent the field');
});

test('a piece that fails does not stop the rest', async () => {
  const send = async target => {
    if (target.artworkId === 'b') throw Object.assign(new Error('x'), { reason: 'timeout' });
    return { status: 'changed' };
  };
  const { results } = await sendClock(three, clockPlan(three), { send });
  assert.deepEqual(results.map(result => result.status), ['changed', 'failed', 'changed']);
  assert.equal(results[1].reason, 'timeout');
});

test('sendClock through the real sender writes only { clockMs }', async () => {
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'POST') writes.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const { results } = await sendClock(three, clockPlan(three, { baseMs: 42 }), { fetchImpl });
  assert.deepEqual(results.map(result => result.status), ['changed', 'changed', 'changed']);
  assert.deepEqual(writes.map(write => write.body), Array(3).fill({ clockMs: 42 }));
  assert.ok(writes.every(write => write.url.includes('/api/exact/') || write.url.includes('/api/control')));
});

function clockTarget(buildNumber, capabilities = {}) {
  const artwork = { id: 'a', name: 'A', cardId: 'lw-eeee00000001' };
  return pieceFromReads(artwork, 'clock.invalid', {
    cardId: artwork.cardId, bootId: 'boot-a', buildNumber,
    capabilities: { sharedClock: 1, exactWrites: { version: 1 }, ...capabilities },
  });
}

for (const [name, target] of [
  ['3500', clockTarget(3500)],
  ['3500 with a string clock version', clockTarget(3500, { sharedClock: '1' })],
  ['3500 with a later clock version', clockTarget(3500, { sharedClock: 2 })],
  ['split clock on a combined-look card', clockTarget(0, { lookWithClock: 1 })],
]) {
  test(`${name} requires a complete clock receipt without a replay or a status fallback`, async () => {
    assert.equal(target.sharedClock, true);
    const plan = clockPlan([target]);
    const receipt = { ok: true, cardId: target.cardId, bootId: target.bootId, stateRevision: 0, clockMs: 0 };
    for (const reply of [
      { ok: true }, { ...receipt, cardId: undefined }, { ...receipt, bootId: undefined },
      { ...receipt, clockMs: undefined }, { ...receipt, stateRevision: undefined },
      { ...receipt, stateRevision: -1 }, { ...receipt, clockMs: 1 }, { ...receipt, error: 'refused' },
      { ...receipt, cardId: 'lw-eeee00000002' }, { ...receipt, bootId: 'boot-b' }, receipt,
    ]) {
      const calls = [];
      const { results } = await sendClock([target], plan, { fetchImpl: async (url, init) => {
        calls.push([init.method, new URL(url).pathname, init.body]);
        return Response.json(reply);
      } });
      assert.equal(results[0].status, reply === receipt ? 'changed' : 'failed');
      assert.equal(clockSentence(results, 1) === '1 piece is in step.', reply === receipt);
      assert.deepEqual(calls, [['POST', '/api/exact/v1/control', '{"clockMs":0}']]);
    }
  });
}

test('earlier and unidentified clock cards can still return a bare acknowledgement', async () => {
  for (const target of [clockTarget(3356), clockTarget(undefined),
    clockTarget(3356, { sharedClock: '1' }), clockTarget(undefined, { sharedClock: 2 })]) {
    const { results } = await sendClock([target], clockPlan([target]), { fetchImpl: async () => Response.json({ ok: true }) });
    assert.equal(results[0].status, 'changed');
  }
});

test('sentences', () => {
  const changed = name => ({ name, status: 'changed' });
  assert.equal(clockSentence([changed('A'), changed('B'), changed('C')], 3), '3 pieces are in step.');
  assert.equal(clockSentence([changed('A')], 1), '1 piece is in step.');
  assert.equal(clockSentence([changed('A'), changed('B'), { name: 'Rings', status: 'needs-update' }], 3),
    'In step on 2 of 3. Rings needs a card update first.');
  assert.equal(clockSentence([changed('A'), { name: 'B', status: 'not-found' }, { name: 'C', status: 'failed' }], 3),
    'In step on 1 of 3. B was not found on this network. C did not answer.');
  assert.equal(clockSentence([changed('A'), changed('B')], 2, { ripple: true }), '2 pieces are playing as a ripple.');
  assert.equal(clockSentence([], 0), 'In step on 0 of 0.');
});

test('the capability is read from the card and a clock action is checked', () => {
  const artwork = { id: 'a', name: 'A', cardId: 'lw-a' };
  const withCap = pieceFromReads(artwork, 'a.local', { cardId: 'lw-a', capabilities: { sharedClock: 1 } }, null, null);
  const without = pieceFromReads(artwork, 'a.local', { cardId: 'lw-a', capabilities: { exactWrites: { version: 1 } } }, null, null);
  assert.equal(withCap.sharedClock, true);
  assert.equal(without.sharedClock, false);
  assert.deepEqual(controlBody(withCap, { kind: 'clock', clockMs: 0 }), { clockMs: 0 });
  assert.deepEqual(controlBody(withCap, { type: 'clock', clockMs: 4294967295 }), { clockMs: 4294967295 });
  assert.equal(controlBody(withCap, { kind: 'clock', clockMs: 4294967296 }), null);
  assert.equal(controlBody(withCap, { kind: 'clock', clockMs: -1 }), null);
  assert.equal(controlBody(withCap, { kind: 'clock', clockMs: 1.5 }), null);
  assert.equal(controlBody(withCap, { kind: 'clock', clockMs: '5' }), null);
  assert.equal(controlBody(without, { kind: 'clock', clockMs: 5 }), null, 'never sent to a card that did not say it can');
});
