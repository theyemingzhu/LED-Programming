import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundControlRequest, candidateHosts, controlBody, findPiece, findPlace, findingSentence, lookChoiceLabel,
  lookChoices, lookIdFor, nothingFoundSentence, pieceFromReads, placeArtworks, recallScene, sceneActions, sceneFromPieces, sceneSentence,
  sendSentence, sendToAll, sendToOne,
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

test('hosts: what a search found comes first, only local hosts, no duplicates', () => {
  const art = ART('a1', 'Lotus', 'lw-000000000001');
  const hosts = candidateHosts(art, {
    found: { 'lw-000000000001': ['192.168.1.60', '8.8.8.8', '192.168.1.21'], 'lw-000000000002': '192.168.1.61' },
    cards: [{ cardId: 'lw-000000000001', hostname: 'lw-000000000001.local', address: '192.168.1.21' }],
  });
  assert.deepEqual(hosts, ['192.168.1.60', '192.168.1.21', 'lw-000000000001.local']);
  assert.deepEqual(candidateHosts(art, { found: 'nonsense' }), []);
});

test('a piece is found at the host a search remembered when the old names no longer answer', async () => {
  const card = cardAt({ id: 'lw-000000000001' });
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(String(url));
    if (!String(url).startsWith('http://192.168.1.60')) throw new TypeError('Failed to fetch');
    return card.handle(url, init);
  };
  const piece = await findPiece(ART('a1', 'Lotus', 'lw-000000000001'), { cards: CARDS, found: { 'lw-000000000001': '192.168.1.60' }, fetchImpl });
  assert.equal(piece.reachable, true);
  assert.equal(piece.host, '192.168.1.60');
  // A card that reports another id at the remembered host is still refused.
  const other = cardAt({ id: 'lw-0000000000b9' });
  const refused = await findPiece(ART('a1', 'Lotus', 'lw-000000000001'), { found: { 'lw-000000000001': '192.168.1.60' }, fetchImpl: (url, init) => other.handle(url, init) });
  assert.equal(refused.reachable, false);
  assert.equal(refused.reason, 'wrong-card');
});

test('hosts: the artwork\'s remembered name and address come after the account\'s own, local only, no duplicates', () => {
  const art = { ...ART('a1', 'Lotus', 'lw-000000000001'), cardHostname: 'lw-000000000001.local', cardAddress: '192.168.1.21' };
  // The account knows nothing: the remembered host is enough.
  assert.deepEqual(candidateHosts(art), ['lw-000000000001.local', '192.168.1.21']);
  assert.deepEqual(candidateHosts(art, { cards: [{ cardId: 'lw-0000000000ff', hostname: 'other.local' }] }), ['lw-000000000001.local', '192.168.1.21']);
  // After the connected host and the account's cards, without repeating any.
  assert.deepEqual(candidateHosts(art, {
    connected: { cardId: 'lw-000000000001', host: '192.168.1.99' },
    cards: [{ cardId: 'lw-000000000001', hostname: 'lw-000000000001.local', address: '192.168.1.30' }],
  }), ['192.168.1.99', 'lw-000000000001.local', '192.168.1.30', '192.168.1.21']);
  // A remembered host outside the local network is never contacted.
  assert.deepEqual(candidateHosts({ ...art, cardHostname: 'evil.example.com', cardAddress: '8.8.8.8' }), []);
  assert.deepEqual(candidateHosts({ ...art, cardHostname: null, cardAddress: null }), []);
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

test('where a piece hangs is read, sent only to a card that can, and dropped when the piece is told something alone', async () => {
  const place = { x: 0.5, y: 0, s: 0.5, w: 1, h: 0.5 };
  const art = { id: 'a', name: 'A', cardId: 'c' };
  const status = { capabilities: { exactWrites: { version: 1 }, wallPicture: 1 }, bootId: 'b', shapeMap: 'ready', wall: { ...place } };
  const patterns = { patterns: [{ id: 'one', label: 'One', zones: [{ patternId: 'ocean' }, { patternId: 'ember', mirrorOf: 'z' }] },
    { id: 'parts', zones: [{ patternId: 'ocean' }, { patternId: 'ember' }] }, { id: 'film', mode: 'sequence' }, { id: 'journey', nativeRecipe: { kind: 'color-journey' } }] };
  const piece = pieceFromReads(art, 'a.local', status, patterns, null);
  assert.deepEqual([piece.wallPicture, piece.placesReady, piece.wall], [true, true, place]);
  assert.deepEqual(piece.looks.filter(look => look.staysOwn).map(look => look.id), ['parts', 'film', 'journey']);
  const old = pieceFromReads(art, 'a.local', {}, null, null);
  assert.deepEqual([old.wallPicture, old.placesReady, old.wall], [false, false, null]);
  assert.equal(pieceFromReads(art, 'a.local', { wall: { x: 'left' } }, null, null).wall, null);

  assert.deepEqual(controlBody(piece, { kind: 'wall', wall: { ...place, extra: 1 } }), { wall: place });
  assert.deepEqual(controlBody(piece, { kind: 'wall', wall: null }), { wall: null });
  assert.equal(controlBody(piece, { kind: 'wall', wall: { x: 1 } }), null);
  assert.equal(controlBody(old, { kind: 'wall', wall: null }), null);

  const sent = [];
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; };
  const look = { kind: 'look-id', lookId: 'one' };
  await sendToOne(piece, look, { fetchImpl });
  await sendToOne(piece, { kind: 'brightness', value: 0.3 }, { fetchImpl });
  await sendToOne(piece, look, { fetchImpl, keepWall: true });
  await sendToOne({ ...piece, wall: null }, look, { fetchImpl });
  const told = { patternId: 'one', syncZones: true };
  assert.deepEqual(sent, [{ wall: null }, told, { brightness: 0.3 }, told, told]);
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

// ---- scenes ----

async function threePieces({ trouble = {} } = {}) {
  const lotus = cardAt({ id: 'lw-000000000001', looks: LOOKS.a, ceiling: 0.5, brightness: 0.4, playing: true });
  const tree = cardAt({ id: 'lw-000000000002', looks: LOOKS.b, ceiling: 1, brightness: 0.8, playing: true });
  const rings = cardAt({ id: 'lw-000000000003', looks: LOOKS.c, ceiling: 1, brightness: 0.2, playing: false });
  const hosts = { 'lw-000000000001.local': lotus, 'lw-000000000002.local': tree, 'lw-000000000003.local': rings };
  for (const host of trouble.missing || []) delete hosts[host];
  const { fetchImpl } = network(hosts);
  const arts = [ART('a1', 'Lotus', 'lw-000000000001', 0), ART('a2', 'Tree', 'lw-000000000002', 1), ART('a3', 'Rings', 'lw-000000000003', 2)];
  const pieces = await findPlace(arts, { cards: CARDS, fetchImpl, timeoutMs: 50 });
  return { lotus, tree, rings, fetchImpl, pieces };
}

test('a scene takes the looks, brightness and play state of the reached pieces only', async () => {
  const { pieces } = await threePieces({ trouble: { missing: ['lw-000000000002.local'] } });
  // Tree is not reached, so it is not in the scene. Lotus plays and Rings is paused, so playing is null.
  const scene = sceneFromPieces(pieces);
  assert.equal(scene.version, 1);
  assert.deepEqual(scene.pieces.map(piece => piece.artworkId), ['a1', 'a3']);
  assert.deepEqual(scene.pieces[0], { artworkId: 'a1', lookId: 'l-ember', lookName: 'Ember', brightness: 0.4 });
  assert.equal(scene.playing, null);
  const all = await threePieces();
  assert.equal(sceneFromPieces(all.pieces.map(piece => ({ ...piece, playing: true }))).playing, true);
  assert.equal(sceneFromPieces(all.pieces.map(piece => ({ ...piece, playing: false }))).playing, false);
  // A look the piece does not list keeps its id and has no name; unknown brightness stays empty.
  const odd = sceneFromPieces([{ ...all.pieces[0], currentLookId: 'gone', brightness: null }]);
  assert.deepEqual(odd.pieces[0], { artworkId: 'a1', lookId: 'gone', lookName: null, brightness: null });
  assert.deepEqual(sceneFromPieces([]), { version: 1, pieces: [], playing: null });
});

test('scene actions: look by name first, then id, then brightness, then play, and what cannot be done', async () => {
  const { pieces } = await threePieces({ trouble: { missing: ['lw-000000000003.local'] } });
  const scene = {
    version: 1,
    playing: false,
    pieces: [
      { artworkId: 'a1', lookId: 'other-id', lookName: 'Drift', brightness: 0.9 },
      { artworkId: 'a2', lookId: 'k-ocean', lookName: 'Gone name', brightness: null },
      { artworkId: 'a3', lookId: 'm-ember', lookName: 'Ember', brightness: 0.5 },
      { artworkId: 'zz', lookId: null, lookName: null, brightness: 0.5 },
    ],
  };
  const { plans, problems } = sceneActions(scene, pieces);
  assert.deepEqual(plans.map(plan => plan.piece.artworkId), ['a1', 'a2']);
  assert.deepEqual(plans[0].actions, [
    { kind: 'look-id', lookId: 'l-drift' }, { kind: 'brightness', value: 0.9 }, { kind: 'playlist', verb: 'pause' },
  ]);
  // The name is unknown on Tree, so the id is used; no brightness is asked for.
  assert.deepEqual(plans[1].actions, [{ kind: 'look-id', lookId: 'k-ocean' }, { kind: 'playlist', verb: 'pause' }]);
  assert.deepEqual(problems, [{ artworkId: 'a3', name: 'Rings', kind: 'not-reached' }]);
  const none = sceneActions({ version: 1, playing: null, pieces: [{ artworkId: 'a1', lookId: null, lookName: 'Nope', brightness: null }] }, pieces);
  assert.deepEqual(none.plans[0].actions, []);
  assert.deepEqual(none.problems, [{ artworkId: 'a1', name: 'Lotus', kind: 'no-look', lookName: 'Nope' }]);
});

test('recall sends each piece its own writes in order, clamped, and says what happened', async () => {
  const { lotus, tree, rings, fetchImpl, pieces } = await threePieces();
  const scene = {
    version: 1,
    playing: true,
    pieces: [
      { artworkId: 'a1', lookId: 'l-drift', lookName: 'Drift', brightness: 0.9 },
      { artworkId: 'a2', lookId: 'k-ember', lookName: 'Ember', brightness: 0.7 },
      { artworkId: 'a3', lookId: 'm-drift', lookName: 'Drift', brightness: 0.1 },
    ],
  };
  const results = await recallScene(scene, pieces, { fetchImpl });
  assert.deepEqual(results.map(result => result.status), ['changed', 'changed', 'changed']);
  assert.deepEqual(lotus.state.writes.map(write => write.body), [
    { patternId: 'l-drift', syncZones: true }, { brightness: 0.5 }, { playlist: 'play' },
  ]);
  assert.deepEqual(tree.state.writes.map(write => write.body), [
    { patternId: 'k-ember', syncZones: true }, { brightness: 0.7 }, { playlist: 'play' },
  ]);
  assert.deepEqual(rings.state.writes.map(write => write.body), [
    { patternId: 'm-drift', syncZones: true }, { brightness: 0.1 }, { playlist: 'play' },
  ]);
  assert.equal(sceneSentence(results, 'Evening'), 'Evening is on all 3 pieces.');
});

test('recall names the piece that was not reached, the one without the look, and the one that failed', async () => {
  const { lotus, tree, rings, fetchImpl, pieces } = await threePieces();
  const scene = {
    version: 1,
    playing: null,
    pieces: [
      { artworkId: 'a1', lookId: null, lookName: 'Ocean', brightness: 0.3 },
      { artworkId: 'a2', lookId: 'k-ocean', lookName: 'Ocean', brightness: null },
      { artworkId: 'a3', lookId: 'm-ember', lookName: 'Ember', brightness: null },
    ],
  };
  const results = await recallScene(scene, pieces, { fetchImpl });
  assert.deepEqual(results.map(result => result.status), ['partial', 'changed', 'changed']);
  assert.deepEqual(lotus.state.writes.map(write => write.body), [{ brightness: 0.3 }]);
  assert.equal(sceneSentence(results, 'Evening'), 'Evening is on 2 of 3 pieces. Lotus does not have the look Ocean.');
  assert.equal(tree.state.writes.length + rings.state.writes.length, 2);

  // A piece that went away after it was found is reported, and the others still go.
  const away = await threePieces();
  const gone = away.pieces.map(piece => (piece.artworkId === 'a2' ? { ...piece, reachable: false } : piece));
  const sentTo = await recallScene({ version: 1, playing: true, pieces: scene.pieces.map(piece => ({ ...piece, lookName: 'Ember', brightness: null })) }, gone, { fetchImpl: away.fetchImpl });
  assert.deepEqual(sentTo.map(result => result.status), ['changed', 'not-found', 'changed']);
  assert.equal(sceneSentence(sentTo, 'Evening'), 'Evening is on 2 of 3 pieces. Tree was not reached.');
  assert.equal(away.tree.state.writes.length, 0);

  // A write that fails stops that piece's remaining writes and is named; it does not stop the others.
  const broke = await threePieces();
  const failing = (url, init) => (String(url).includes('000000000001') && init?.method === 'POST'
    ? Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    : broke.fetchImpl(url, init));
  const failed = await recallScene({ version: 1, playing: true, pieces: [
    { artworkId: 'a1', lookId: 'l-ember', lookName: 'Ember', brightness: 0.2 },
    { artworkId: 'a3', lookId: 'm-ember', lookName: 'Ember', brightness: 0.2 },
  ] }, broke.pieces, { fetchImpl: failing });
  assert.deepEqual(failed.map(result => result.status), ['failed', 'changed']);
  assert.equal(sceneSentence(failed, 'Evening'), 'Evening is on 1 of 2 pieces. Lotus was not reached.');
  assert.equal(broke.lotus.state.writes.length, 0);
  assert.equal(broke.rings.state.writes.length, 3);
});

test('scene sentences: one piece, two names, and a scene with nothing here', () => {
  assert.equal(sceneSentence([{ name: 'Lotus', status: 'changed' }], 'Evening'), 'Evening is on the piece.');
  assert.equal(
    sceneSentence([{ name: 'Tree', status: 'not-found' }, { name: 'Rings', status: 'failed' }, { name: 'Lotus', status: 'changed' }], 'Night'),
    'Night is on 1 of 3 pieces. Tree and Rings were not reached.',
  );
  assert.equal(sceneSentence([], 'Night'), 'Night has no pieces here.');
});

test('the browser\'s answer about the local network is read, never asked for', async () => {
  const { localNetworkAnswer, BROWSER_REFUSED_SENTENCE, NOT_REACHED_SENTENCE } = await import('./placeSession.js');
  const asked = [];
  const permissions = state => ({ query: async ({ name }) => { asked.push(name); if (name !== 'local-network') throw new TypeError('unknown'); return { state }; } });
  assert.equal(await localNetworkAnswer(permissions('prompt')), 'prompt');
  assert.deepEqual(asked, ['local-network-access', 'local-network']);
  assert.equal(await localNetworkAnswer(permissions('denied')), 'denied');
  assert.equal(await localNetworkAnswer({ query: async () => { throw new TypeError('no'); } }), 'unknown');
  assert.equal(await localNetworkAnswer(null), 'unknown');
  assert.equal(nothingFoundSentence({ secure: true, answer: 'denied' }), BROWSER_REFUSED_SENTENCE);
  assert.equal(nothingFoundSentence({ secure: true, answer: 'granted' }), NOT_REACHED_SENTENCE);
  assert.equal(nothingFoundSentence({ secure: false, answer: 'denied' }), 'No pieces were found on this network.');
});
