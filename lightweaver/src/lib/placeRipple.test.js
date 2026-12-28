import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GLOW_MIN_BRIGHTNESS, RIPPLE_STEP_MS, clampStepMs, glowSentence, middlePiece, recallRipple, rippleDelays, rippleOrder, sendGlow, sendRipple,
} from './placeRipple.js';

const piece = (id, extra = {}) => ({
  artworkId: id, name: id.toUpperCase(), cardId: `card-${id}`, host: `${id}.local`, reachable: true, exact: true, bootId: 'b',
  looks: [{ id: `${id}-ember`, name: 'Ember' }], currentLookId: `${id}-ember`, brightness: 0.6, ceiling: 1, playing: false, ...extra,
});
const gone = id => piece(id, { reachable: false, host: '' });

// A clock that only records: wait() resolves at once and keeps the total.
function clock() {
  const state = { t: 0, waits: [] };
  return {
    state,
    wait: async ms => { state.waits.push(ms); state.t += ms; },
    now: () => state.t,
  };
}
// A sender that logs who was written to, with the fake time, and can fail named pieces.
function sender(c, { fail = [] } = {}) {
  const log = [];
  const send = async (p, action) => {
    log.push({ id: p.artworkId, action, at: c.state.t });
    if (fail.includes(p.artworkId)) return { artworkId: p.artworkId, name: p.name, status: 'failed', reason: 'timeout' };
    return { artworkId: p.artworkId, name: p.name, status: 'changed' };
  };
  return { log, send };
}

test('rippleOrder counts steps from the middle piece by default', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map(id => piece(id));
  assert.deepEqual(rippleOrder(five).map(o => o.steps), [2, 1, 0, 1, 2]);
  const four = ['a', 'b', 'c', 'd'].map(id => piece(id));
  assert.deepEqual(rippleOrder(four).map(o => o.steps), [1, 0, 1, 2]);
  assert.equal(middlePiece(four).artworkId, 'b');
  assert.deepEqual(rippleOrder([]), []);
});

test('rippleOrder starts from a chosen piece and skips pieces that were not found', () => {
  const list = [piece('a'), gone('b'), piece('c'), piece('d')];
  assert.deepEqual(rippleOrder(list, 'd'), [
    { artworkId: 'a', steps: 2 }, { artworkId: 'c', steps: 1 }, { artworkId: 'd', steps: 0 },
  ]);
  // Not reachable or unknown start falls back to the middle of the reachable ones.
  assert.deepEqual(rippleOrder(list, 'b').map(o => o.steps), [1, 0, 1]);
  assert.deepEqual(rippleOrder(list, 'zzz').map(o => o.steps), [1, 0, 1]);
});

test('rippleDelays is steps times the step, and the step stays between 200 and 2000', () => {
  const order = [{ artworkId: 'a', steps: 2 }, { artworkId: 'b', steps: 0 }];
  assert.deepEqual(rippleDelays(order).map(o => o.delayMs), [2 * RIPPLE_STEP_MS, 0]);
  assert.deepEqual(rippleDelays(order, 100).map(o => o.delayMs), [400, 0]);
  assert.deepEqual(rippleDelays(order, 9000).map(o => o.delayMs), [4000, 0]);
  assert.equal(clampStepMs('abc'), RIPPLE_STEP_MS);
});

test('sendRipple writes the start piece first and each ring after its delay', async () => {
  const c = clock();
  const { log, send } = sender(c);
  const list = ['a', 'b', 'c'].map(id => piece(id));
  const { results } = await sendRipple(list, () => ({ kind: 'playlist', verb: 'play' }), { send, wait: c.wait, now: c.now, stepMs: 300 });
  assert.deepEqual(log.map(entry => [entry.id, entry.at]), [['b', 0], ['a', 300], ['c', 300]]);
  assert.deepEqual(c.state.waits, [300]);
  assert.deepEqual(results.map(r => [r.artworkId, r.status]), [['a', 'changed'], ['b', 'changed'], ['c', 'changed']]);
});

test('sendRipple gives a piece that was not found no request, and one failing card does not stop the rest', async () => {
  const c = clock();
  const { log, send } = sender(c, { fail: ['b'] });
  const list = [piece('a'), piece('b'), gone('c'), piece('d')];
  const { results } = await sendRipple(list, piece => (piece.artworkId === 'd' ? null : { kind: 'playlist', verb: 'pause' }), { send, wait: c.wait, now: c.now });
  assert.ok(!log.some(entry => entry.id === 'c'));
  assert.deepEqual(results.map(r => [r.artworkId, r.status]), [['a', 'changed'], ['b', 'failed'], ['c', 'not-found'], ['d', 'skipped']]);
  assert.equal(results[1].reason, 'timeout');
  // A send that throws is a failed result, not a crash.
  const boom = await sendRipple([piece('a'), piece('b')], () => ({ kind: 'playlist', verb: 'play' }), {
    send: async p => { if (p.artworkId === 'a') throw new Error('x'); return { status: 'changed' }; }, wait: c.wait, now: c.now,
  });
  assert.deepEqual(boom.results.map(r => r.status), ['failed', 'changed']);
});

test('recallRipple sends each piece its own writes from sceneActions, ring by ring', async () => {
  const writes = [];
  const list = ['a', 'b', 'c'].map(id => piece(id));
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const host = new URL(url).hostname;
    writes.push({ host, body });
    const card = list.find(entry => entry.host === host);
    return { ok: true, status: 200, json: async () => body?.patternId
      ? { ok: true, cardId: card.cardId, patternId: body.patternId, appliedPatternId: body.patternId }
      : { ok: true } };
  };
  const c = clock();
  const scene = { version: 1, playing: true, pieces: ['a', 'b', 'c'].map(id => ({ artworkId: id, lookId: `${id}-ember`, lookName: 'Ember', brightness: 0.3 })) };
  const { results } = await recallRipple(scene, list, { fetchImpl, wait: c.wait, now: c.now, stepMs: 200 });
  assert.deepEqual(results.map(r => [r.artworkId, r.status]), [['a', 'changed'], ['b', 'changed'], ['c', 'changed']]);
  assert.equal(writes[0].host, 'b.local');
  for (const id of ['a', 'b', 'c']) {
    assert.deepEqual(writes.filter(w => w.host === `${id}.local` && w.body).map(w => w.body), [
      { patternId: `${id}-ember`, syncZones: true }, { brightness: 0.3 }, { playlist: 'play' },
    ]);
  }
  assert.equal(writes.length, 9);
});

test('recallRipple reports a piece that was not found without a request', async () => {
  const writes = [];
  const fetchImpl = async (url, init = {}) => { writes.push(new URL(url).hostname); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const c = clock();
  const list = [piece('a'), gone('b')];
  const scene = { version: 1, playing: null, pieces: [{ artworkId: 'a', lookId: null, lookName: null, brightness: 0.2 }, { artworkId: 'b', lookId: null, lookName: null, brightness: 0.2 }] };
  const { results } = await recallRipple(scene, list, { fetchImpl, wait: c.wait, now: c.now });
  assert.deepEqual(results.map(r => [r.artworkId, r.status]), [['a', 'changed'], ['b', 'not-found']]);
  assert.ok(!writes.includes('b.local'));
});

test('sendGlow dips each piece to 35 percent of its own value and puts the exact value back', async () => {
  const c = clock();
  const { log, send } = sender(c);
  const list = [piece('a', { brightness: 0.8 }), piece('b', { brightness: 0.5 }), piece('c', { brightness: 0.33 })];
  const { results } = await sendGlow(list, { send, wait: c.wait, now: c.now, stepMs: 200 });
  for (const id of ['a', 'b', 'c']) {
    const mine = log.filter(entry => entry.id === id);
    const before = list.find(p => p.artworkId === id).brightness;
    assert.equal(mine.length, 2);
    assert.ok(mine[0].action.value <= before * 0.35 + 1e-9);
    assert.equal(mine[1].action.value, before);
    assert.ok(mine.every(entry => entry.action.value <= before));
  }
  assert.equal(log[0].id, 'b');
  assert.deepEqual(results.map(r => r.status), ['changed', 'changed', 'changed']);
});

test('sendGlow restores a piece whose dip failed, skips unknown or too dim ones, and leaves missing ones alone', async () => {
  const c = clock();
  const calls = [];
  const send = async (p, action) => {
    calls.push([p.artworkId, action.value]);
    if (p.artworkId === 'a' && calls.filter(call => call[0] === 'a').length === 1) throw new Error('lost');
    return { status: 'changed' };
  };
  const list = [piece('a', { brightness: 0.7 }), piece('b', { brightness: null }), piece('c', { brightness: GLOW_MIN_BRIGHTNESS / 2 }), gone('d')];
  const { results } = await sendGlow(list, { send, wait: c.wait, now: c.now });
  assert.deepEqual(calls.filter(call => call[0] === 'a').map(call => call[1]), [0.7 * 0.35, 0.7]);
  assert.deepEqual(results.map(r => r.status), ['failed', 'skipped', 'skipped', 'not-found']);
  assert.ok(!calls.some(call => ['b', 'c', 'd'].includes(call[0])));
});

test('sendGlow restores even when the wait between dip and return throws', async () => {
  const calls = [];
  const send = async (p, action) => { calls.push(action.value); return { status: 'changed' }; };
  const wait = async ms => { if (ms === 500) throw new Error('stopped'); };
  const { results } = await sendGlow([piece('a', { brightness: 0.9 })], { send, wait });
  assert.deepEqual(calls, [0.9 * 0.35, 0.9]);
  assert.equal(results[0].status, 'failed');
});

test('sendGlow leaves a piece alone when its brightness is above its own ceiling, since it could not be put back exactly', async () => {
  const c = clock();
  const { log, send } = sender(c);
  const { results } = await sendGlow([piece('a', { brightness: 0.65, ceiling: 0.5 }), piece('b', { brightness: 0.4, ceiling: 0.5 })], { send, wait: c.wait, now: c.now });
  assert.deepEqual(results.map(r => r.status), ['skipped', 'changed']);
  assert.ok(!log.some(entry => entry.id === 'a'));
});

test('glowSentence is plain', () => {
  assert.equal(glowSentence([{ status: 'changed', name: 'A' }, { status: 'changed', name: 'B' }]), 'The glow went through 2 of 2 pieces.');
  assert.equal(
    glowSentence([{ status: 'changed', name: 'A' }, { status: 'not-found', name: 'B' }, { status: 'failed', name: 'C' }]),
    'The glow went through 1 of 3 pieces. B was not found on this network. C did not answer.',
  );
  assert.equal(glowSentence([{ status: 'changed', name: 'A' }, { status: 'skipped', name: 'B' }]), 'The glow went through 1 of 2 pieces. B was left as it is.');
});

test('a glow leaves a piece alone when its parts are set to different brightnesses', async () => {
  const { sendGlow } = await import('./placeRipple.js');
  const sent = [];
  const pieces = [
    { artworkId: 'a', name: 'Lotus', reachable: true, brightness: 0.5, ceiling: 1, mixedBrightness: true },
    { artworkId: 'b', name: 'Tree', reachable: true, brightness: 0.5, ceiling: 1, mixedBrightness: false },
  ];
  const { results } = await sendGlow(pieces, { startArtworkId: 'b', holdMs: 0, wait: async () => {}, send: async (piece, action) => { sent.push([piece.artworkId, action.value]); return { status: 'changed' }; } });
  assert.deepEqual(sent, [['b', 0.175], ['b', 0.5]]);
  assert.equal(results.find(result => result.artworkId === 'a').status, 'skipped');
});

test('a stopped ripple never writes to the rings that had not started', async () => {
  const stop = new AbortController();
  const log = [];
  const send = async p => { log.push(p.artworkId); return { status: 'changed' }; };
  // The first wait is the moment the panel closes.
  const wait = async () => { stop.abort(); };
  const list = [piece('a'), piece('b'), piece('c')];
  const { results } = await sendRipple(list, () => ({ kind: 'look', name: 'Ember' }), { startArtworkId: 'a', signal: stop.signal, send, wait });
  assert.deepEqual(log, ['a']);
  assert.deepEqual(results.map(r => r.status), ['changed', 'skipped', 'skipped']);
});

test('a ripple stopped during a real wait ends at once', async () => {
  const stop = new AbortController();
  const log = [];
  const send = async p => { log.push(p.artworkId); return { status: 'changed' }; };
  setTimeout(() => stop.abort(), 10);
  const began = Date.now();
  await sendRipple([piece('a'), piece('b')], () => ({ kind: 'look', name: 'Ember' }), { startArtworkId: 'a', stepMs: 2000, signal: stop.signal, send });
  assert.deepEqual(log, ['a']);
  assert.ok(Date.now() - began < 1500);
});

test('a stopped glow still puts back the piece that already dipped', async () => {
  const stop = new AbortController();
  const calls = [];
  const send = async (p, action) => { calls.push([p.artworkId, action.value]); return { status: 'changed' }; };
  const wait = async () => { stop.abort(); };
  await sendGlow([piece('a', { brightness: 0.8 }), piece('b', { brightness: 0.8 })], { startArtworkId: 'a', signal: stop.signal, send, wait });
  assert.deepEqual(calls, [['a', 0.8 * 0.35], ['a', 0.8]]);
});

test('sendGlow reads each piece again and puts back what it has now, and leaves a piece that does not answer', async () => {
  const c = clock();
  const { log, send } = sender(c);
  const refresh = async p => (p.artworkId === 'b' ? { ...p, reachable: false } : { ...p, brightness: 0.3 });
  const { results } = await sendGlow([piece('a', { brightness: 0.8 }), piece('b')], { refresh, send, wait: c.wait, now: c.now });
  assert.deepEqual(log.map(entry => [entry.id, entry.action.value]), [['a', 0.3 * 0.35], ['a', 0.3]]);
  assert.deepEqual(results.map(r => r.status), ['changed', 'failed']);
});
