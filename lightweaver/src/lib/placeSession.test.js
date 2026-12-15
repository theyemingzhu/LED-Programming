import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundControlRequest, candidateHosts, controlBody, findPiece, findPlace, findingSentence, lookChoiceLabel,
  lookChoices, lookIdFor, nothingFoundSentence, placeArtworks, sendSentence, sendToAll, sendToOne,
} from './placeSession.js';

const LOOKS = {
  a: [{ id: 'l-ember', label: 'Ember' }, { id: 'l-drift', label: 'Drift' }],
  b: [{ id: 'k-ember', label: ' ember ' }, { id: 'k-ocean', label: 'Ocean' }],
  c: [{ id: 'm-drift', label: 'DRIFT' }, { id: 'm-ember', label: 'Ember' }],
};

function cardAt({ id, exact = true, boot = 'boot-1', ceiling = 0.5, brightness = 0.4, looks = LOOKS.a, playing = false }) {
  const writes = [];
  const state = { id, boot, writes, statusReads: 0 };
  return {
    state,
    handle(url, init = {}) {
      const path = new URL(url).pathname;
      const json = body => ({ ok: true, status: 200, json: async () => body });
      if (path === '/api/status') {
        state.statusReads += 1;
        return json({
          cardId: state.id, bootId: state.boot, buildNumber: 1700, currentLookId: looks[0].id,
          led: ceiling === null ? {} : { brightnessLimit: ceiling },
          playlist: { configured: true, playing },
          ...(exact ? { capabilities: { exactWrites: { version: 1 } } } : {}),
        });
      }
      if (path === '/api/patterns') return json({ currentId: looks[0].id, patterns: looks });
      if (path === '/api/zones') return json({ zones: [{ id: 'zone-all', brightness }] });
      if (path.endsWith('/control') && init.method === 'POST') {
        writes.push({ url, init, body: JSON.parse(init.body) });
        return json({ ok: true });
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
}

// hosts: { 'lw-a.local': cardAt(...) }; a host not listed does not answer at all.
function network(hosts, { hang = [] } = {}) {
  const calls = [];
  const fetchImpl = (url, init = {}) => {
    const host = new URL(url).host;
    calls.push({ host, url, init });
    if (hang.includes(host)) {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    const card = hosts[host];
    if (!card) return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(card.handle(url, init));
  };
  return { fetchImpl, calls };
}

const ART = (id, name, cardId, position = 0) => ({ id, name, cardId, placeId: 'p1', position });
const CARDS = [
  { cardId: 'lw-000000000001', hostname: 'lw-000000000001.local', address: '192.168.1.21' },
  { cardId: 'lw-000000000002', hostname: 'lw-000000000002.local', address: '192.168.1.22' },
  { cardId: 'lw-000000000003', hostname: 'lw-000000000003.local', address: null },
];

test('hosts: the connected card first, then the known name, then the last address; only local hosts', () => {
  const art = ART('a1', 'Lotus', 'lw-000000000001');
  const hosts = candidateHosts(art, {
    connected: { cardId: 'lw-000000000001', host: '192.168.1.99' },
    cards: [{ cardId: 'lw-000000000001', hostname: 'lw-000000000001.local', address: '192.168.1.21' }],
  });
  assert.deepEqual(hosts, ['192.168.1.99', 'lw-000000000001.local', '192.168.1.21']);
  // The connected card of another artwork does not count.
  assert.deepEqual(candidateHosts(art, { connected: { cardId: 'lw-0000000000ff', host: '192.168.1.99' } }), []);
  // A record that names a host outside the local network is never contacted.
  assert.deepEqual(candidateHosts(art, { cards: [{ cardId: 'lw-000000000001', hostname: 'evil.example.com', address: '8.8.8.8' }] }), []);
  assert.deepEqual(candidateHosts(art, { cards: [{ cardId: 'lw-000000000001', hostname: 'lw-000000000001.local', address: '192.168.1.21' }, { cardId: 'lw-000000000001', hostname: 'x.local' }] }).length, 2);
});

test('the pieces of a place are the ones with a card, in place order', () => {
  const list = [ART('x', 'Rings', 'lw-000000000003', 2), ART('y', 'Tree', null, 1), ART('z', 'Lotus', 'lw-000000000001', 0), { ...ART('w', 'Other', 'lw-000000000009'), placeId: 'p2' }];
  assert.deepEqual(placeArtworks(list, 'p1').map(item => item.name), ['Lotus', 'Rings']);
});

test('a card that reports another id is refused', async () => {
  const impostor = cardAt({ id: 'lw-0000000000ff' });
  const { fetchImpl } = network({ 'lw-000000000001.local': impostor });
  const piece = await findPiece(ART('a1', 'Lotus', 'lw-000000000001'), { cards: CARDS, fetchImpl });
  assert.equal(piece.reachable, false);
  assert.equal(piece.reason, 'wrong-card');
  // A refused card is never written to.
  const sent = await sendToAll([piece], { kind: 'brightness', value: 0.2 }, { fetchImpl });
  assert.equal(sent.results[0].status, 'not-found');
  assert.equal(impostor.state.writes.length, 0);
});

test('a stale address is skipped when the name answers, and the right card is read', async () => {
  const lotus = cardAt({ id: 'lw-000000000001' });
  const stranger = cardAt({ id: 'lw-0000000000ee' });
  const { fetchImpl } = network({ 'lw-000000000001.local': lotus, '192.168.1.21': stranger });
  const piece = await findPiece(ART('a1', 'Lotus', 'lw-000000000001'), { cards: CARDS, fetchImpl });
  assert.equal(piece.reachable, true);
  assert.equal(piece.host, 'lw-000000000001.local');
  assert.equal(piece.firmwareBuild, 1700);
  assert.equal(piece.ceiling, 0.5);
  assert.equal(piece.brightness, 0.4);
  assert.deepEqual(piece.looks.map(look => look.name), ['Ember', 'Drift']);
});

test('the address is used when the name does not answer', async () => {
  const lotus = cardAt({ id: 'lw-000000000001' });
  const { fetchImpl } = network({ '192.168.1.21': lotus });
  const piece = await findPiece(ART('a1', 'Lotus', 'lw-000000000001'), { cards: CARDS, fetchImpl });
  assert.equal(piece.reachable, true);
  assert.equal(piece.host, '192.168.1.21');
});

test('a card that never answers times out and the others are still found', async () => {
  const lotus = cardAt({ id: 'lw-000000000001' });
  const { fetchImpl } = network({ 'lw-000000000001.local': lotus }, { hang: ['lw-000000000002.local', '192.168.1.22'] });
  const started = Date.now();
  const pieces = await findPlace([ART('a1', 'Lotus', 'lw-000000000001', 0), ART('a2', 'Tree', 'lw-000000000002', 1)], { cards: CARDS, fetchImpl, timeoutMs: 40 });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(pieces.map(piece => piece.reachable), [true, false]);
  assert.equal(pieces[1].reason, 'not-found');
});

test('looks are matched by name, ignoring case and spaces, and each piece gets its own id', () => {
  const a = { artworkId: '1', name: 'Lotus', reachable: true, looks: [{ id: 'l-ember', name: 'Ember' }, { id: 'l-drift', name: 'Drift' }] };
  const b = { artworkId: '2', name: 'Tree', reachable: true, looks: [{ id: 'k-ember', name: 'ember' }, { id: 'k-ocean', name: 'Ocean' }] };
  assert.equal(lookIdFor(a, '  EMBER '), 'l-ember');
  assert.equal(lookIdFor(b, 'Ember'), 'k-ember');
  assert.equal(lookIdFor(b, 'Drift'), null);
  assert.deepEqual(controlBody(a, { kind: 'look', name: 'ember' }), { patternId: 'l-ember', syncZones: true });
  assert.equal(controlBody(b, { kind: 'look', name: 'Drift' }), null);
});

test('names on every reachable piece come first, the rest are marked with who lacks them', () => {
  const pieces = [
    { artworkId: '1', name: 'Lotus', reachable: true, looks: [{ id: 'a', name: 'Drift' }, { id: 'b', name: 'Ember' }] },
    { artworkId: '2', name: 'Tree', reachable: true, looks: [{ id: 'c', name: 'Ocean' }, { id: 'd', name: 'ember' }] },
    { artworkId: '3', name: 'Rings', reachable: true, looks: [{ id: 'e', name: 'EMBER' }, { id: 'f', name: 'Drift' }] },
    { artworkId: '4', name: 'Gone', reachable: false, looks: [] },
  ];
  const choices = lookChoices(pieces);
  assert.deepEqual(choices.map(choice => lookChoiceLabel(choice)), ['Ember', 'Drift (not on Tree)', 'Ocean (not on Lotus and Rings)']);
  assert.equal(choices[0].onAll, true);
});

test('send to all reaches every reachable piece in one round and reports each', async () => {
  const lotus = cardAt({ id: 'lw-000000000001', looks: LOOKS.a });
  const tree = cardAt({ id: 'lw-000000000002', looks: LOOKS.b });
  const rings = cardAt({ id: 'lw-000000000003', looks: LOOKS.c });
  const hosts = { 'lw-000000000001.local': lotus, 'lw-000000000002.local': tree, 'lw-000000000003.local': rings };
  const { fetchImpl } = network(hosts);
  const arts = [ART('a1', 'Lotus', 'lw-000000000001', 0), ART('a2', 'Tree', 'lw-000000000002', 1), ART('a3', 'Rings', 'lw-000000000003', 2)];
  const pieces = await findPlace(arts, { cards: CARDS, fetchImpl });
  const sent = await sendToAll(pieces, { kind: 'look', name: 'Ember' }, { fetchImpl });
  assert.deepEqual(sent.results.map(result => result.status), ['changed', 'changed', 'changed']);
  assert.equal(lotus.state.writes[0].body.patternId, 'l-ember');
  assert.equal(tree.state.writes[0].body.patternId, 'k-ember');
  assert.equal(rings.state.writes[0].body.patternId, 'm-ember');
  assert.equal(sendSentence(sent.results), 'Changed on 3 of 3.');
  assert.ok(sent.spreadMs >= 0);
  // A name only some pieces have skips the others and says so.
  const some = await sendToAll(pieces, { kind: 'look', name: 'Ocean' }, { fetchImpl });
  assert.deepEqual(some.results.map(result => result.status), ['skipped', 'changed', 'skipped']);
  assert.equal(sendSentence(some.results), 'Changed on 1 of 3. Lotus and Rings do not have that look.');
});

test('a card that fails does not stop the others, and nothing goes to a piece that was not found', async () => {
  const lotus = cardAt({ id: 'lw-000000000001' });
  const tree = cardAt({ id: 'lw-000000000002' });
  const hosts = { 'lw-000000000001.local': lotus, 'lw-000000000002.local': tree };
  const { fetchImpl, calls } = network(hosts);
  const arts = [ART('a1', 'Lotus', 'lw-000000000001', 0), ART('a2', 'Tree', 'lw-000000000002', 1), ART('a3', 'Rings', 'lw-000000000003', 2)];
  const pieces = await findPlace(arts, { cards: CARDS, fetchImpl });
  assert.equal(pieces[2].reachable, false);
  // The tree drops off before the send.
  delete hosts['lw-000000000002.local'];
  const before = calls.length;
  const sent = await sendToAll(pieces, { kind: 'playlist', verb: 'pause' }, { fetchImpl });
  assert.deepEqual(sent.results.map(result => result.status), ['changed', 'failed', 'not-found']);
  assert.equal(lotus.state.writes.length, 1);
  assert.equal(sendSentence(sent.results), 'Changed on 1 of 3. Rings was not found on this network. Tree did not answer.');
  // Nothing at all was sent toward the piece that was never found.
  assert.equal(calls.slice(before).filter(call => call.host === 'lw-000000000003.local').length, 0);
});

test('brightness is clamped to the ceiling the card reports and to zero', async () => {
  const lotus = cardAt({ id: 'lw-000000000001', ceiling: 0.5 });
  const open = cardAt({ id: 'lw-000000000002', ceiling: null });
  const { fetchImpl } = network({ 'lw-000000000001.local': lotus, 'lw-000000000002.local': open });
  const pieces = await findPlace([ART('a1', 'Lotus', 'lw-000000000001'), ART('a2', 'Tree', 'lw-000000000002', 1)], { cards: CARDS, fetchImpl });
  await sendToAll(pieces, { kind: 'brightness', value: 0.9 }, { fetchImpl });
  assert.equal(lotus.state.writes[0].body.brightness, 0.5);
  assert.equal(open.state.writes[0].body.brightness, 0.9);
  await sendToAll(pieces, { kind: 'brightness', value: -3 }, { fetchImpl });
  assert.equal(lotus.state.writes[1].body.brightness, 0);
  await sendToAll(pieces, { kind: 'brightness', value: 'bright' }, { fetchImpl });
  assert.equal(lotus.state.writes.length, 2);
});

test('only a look, brightness or play and pause can be sent', () => {
  const piece = { looks: [{ id: 'x', name: 'X' }], ceiling: null };
  assert.equal(controlBody(piece, { kind: 'playlist', verb: 'next' }), null);
  assert.equal(controlBody(piece, { kind: 'reboot' }), null);
  assert.equal(controlBody(piece, { kind: 'look-id', lookId: 'unknown' }), null);
  assert.deepEqual(controlBody(piece, { kind: 'playlist', verb: 'play' }), { playlist: 'play' });
});

test('every write to a card with exact writes carries the card id and boot id on the exact route', async () => {
  const lotus = cardAt({ id: 'lw-000000000001', boot: 'boot-77' });
  const { fetchImpl } = network({ 'lw-000000000001.local': lotus });
  const pieces = await findPlace([ART('a1', 'Lotus', 'lw-000000000001')], { cards: CARDS, fetchImpl });
  for (const action of [{ kind: 'look', name: 'Drift' }, { kind: 'brightness', value: 0.3 }, { kind: 'playlist', verb: 'play' }]) {
    await sendToOne(pieces[0], action, { fetchImpl });
  }
  assert.equal(lotus.state.writes.length, 3);
  for (const write of lotus.state.writes) {
    assert.match(write.url, /\/api\/exact\/v1\/control$/);
    const headers = new Headers(write.init.headers);
    assert.equal(headers.get('X-Lightweaver-Card-Id'), 'lw-000000000001');
    assert.equal(headers.get('X-Lightweaver-Boot-Id'), 'boot-77');
    assert.equal(write.init.redirect, 'error');
    assert.equal(write.init.targetAddressSpace, 'local');
  }
});

test('a card without exact writes is read again right before the write, and a restart or another card stops it', async () => {
  const old = cardAt({ id: 'lw-000000000001', exact: false, boot: 'boot-1' });
  const { fetchImpl } = network({ 'lw-000000000001.local': old });
  const pieces = await findPlace([ART('a1', 'Lotus', 'lw-000000000001')], { cards: CARDS, fetchImpl });
  assert.equal(pieces[0].exact, false);
  const readsBefore = old.state.statusReads;
  const ok = await sendToOne(pieces[0], { kind: 'brightness', value: 0.2 }, { fetchImpl });
  assert.equal(ok.status, 'changed');
  assert.equal(old.state.statusReads, readsBefore + 1);
  assert.match(old.state.writes[0].url, /\/api\/control$/);

  old.state.boot = 'boot-2';
  const restarted = await sendToOne(pieces[0], { kind: 'brightness', value: 0.2 }, { fetchImpl });
  assert.deepEqual([restarted.status, restarted.reason], ['failed', 'card-restarted']);
  old.state.boot = 'boot-1';
  old.state.id = 'lw-0000000000aa';
  const other = await sendToOne(pieces[0], { kind: 'brightness', value: 0.2 }, { fetchImpl });
  assert.deepEqual([other.status, other.reason], ['failed', 'wrong-card']);
  assert.equal(old.state.writes.length, 1);
});

test('a bound request refuses a piece with no boot id', () => {
  assert.throws(() => boundControlRequest({ cardId: 'lw-000000000001', bootId: '', host: 'lw-000000000001.local' }, { brightness: 0.1 }), /Verify the selected card/);
});

test('words: finding, nothing found, and the one-line results', () => {
  assert.equal(findingSentence(3), 'Looking for 3 pieces on this network');
  assert.equal(findingSentence(1), 'Looking for 1 piece on this network');
  assert.equal(nothingFoundSentence({ secure: true }), 'This browser could not reach the pieces directly. Open this on the same Wi-Fi as the pieces, in Chrome or Edge.');
  assert.equal(nothingFoundSentence({ secure: false }), 'No pieces were found on this network.');
  assert.equal(sendSentence([{ name: 'A', status: 'changed' }, { name: 'B', status: 'changed' }, { name: 'Rings', status: 'not-found' }]), 'Changed on 2 of 3. Rings was not found on this network.');
});
