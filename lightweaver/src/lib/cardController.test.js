import assert from 'node:assert/strict';
import test from 'node:test';
import { beginControllerTest, cardControlBinding, controllerForCommand, controllerMenuScope, createCardController,
  holdConfigCommand, requestCardControl, observeCardController, setCardControllerTest } from './cardController.js';
import { createTransportAuthority } from './cardTransport.js';
import { beginCardSwitch } from './cardSwitch.js';
import { normalizeCardReadiness } from './cardReadiness.js';
import { findPiece, pieceFromReads, readCardTab } from './placeSession.js';

const sky = 'lw-40402bad4f7c';
const spirit = 'lw-283e4e8fee68';
const free = { active: false, generation: 0, label: '', screen: '', expiresInMs: 0, busy: false };
const head = 'a'.repeat(64);
function status(id = sky, fields = {}) {
  return {
    app: 'Lightweaver', cardId: id, bootId: 'first', projectId: id === sky ? 'tree' : 'mandala',
    projectHead: head, projectRevision: 1, projectFingerprint: 'a'.repeat(16),
    capabilities: { controllerLease: 1 }, controller: { ...free }, ...fields,
  };
}
function link(readiness = status()) {
  return { state: 'connected-direct', host: readiness.cardId === sky ? '192.168.1.50' : '192.168.1.51',
    card: { id: readiness.cardId }, validatedBootId: readiness.bootId, readiness, transport: 'direct' };
}
function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}
function bench(overrides = {}) {
  const sent = [];
  let now = 1000;
  const request = async (target, body) => {
    sent.push(body);
    const release = body.action === 'release';
    return { ok: true, cardId: body.cardId, bootId: body.bootId,
      controller: { ...free, active: !release, generation: body.expectedGeneration + (body.action === 'renew' ? 0 : 1),
        label: release ? '' : body.label, screen: release ? '' : body.screen, busy: !!body.busy, expiresInMs: release ? 0 : 15000 } };
  };
  const controls = createCardController({ request, now: () => now, storage: storage(), schedule: false,
    tabId: 'a', controllerId: 'not-a-public-secret-012345', ...overrides });
  return { ...controls, sent, advance: ms => { now += ms; } };
}

test('output samples from existing active and group reads distinguish missing FPS from zero without controlling anything', () => {
  const room = bench();
  const readings = id => room.rows().find(row => row.id === id)?.readings;
  const raw = status(sky, { uptimeMs: 8500, lwOutput: {
    contract: 1, measuredFps: 45, sourceClass: 'local', timing: { loopPassMaxUs: 8900, showMaxUs: 1800, privateValue: 'private' },
  } });
  const active = link(normalizeCardReadiness(normalizeCardReadiness(raw)));
  room.select(active);
  room.observe(active);
  const sight = (id, fields) => room.sight(pieceFromReads({ id: 'wall', cardId: id },
    link(status(id)).host, status(id, fields), {}, {}));
  sight(spirit, { lwOutput: { contract: 1, measuredFps: 22 } });
  const first = readings(sky).output;
  assert.deepEqual(first, { count: 1, zero: 0, lastFps: 45, source: 'local', uptimeMs: 8500, maxLoopUs: 8900, maxShowUs: 1800 });
  room.advance(30000);
  sight(sky, { uptimeMs: 38500, lwOutput: { contract: 1, measuredFps: 0, sourceClass: 'external',
    timing: { loopPassMaxUs: 1500000, showMaxUs: 900 } } });
  assert.deepEqual(readings(sky).output, { count: 2, zero: 1, lastFps: 0, source: 'external', uptimeMs: 38500, maxLoopUs: 1500000, maxShowUs: 1800 });
  assert.equal(first.count, 1);
  assert.deepEqual(readings(spirit).output, { count: 1, zero: 0, lastFps: 22 });
  sight(sky, { bootId: 'second' });
  assert.equal(readings(sky).bootChanges, 1);
  assert.deepEqual(readings(sky).output, { count: 2, zero: 1, maxLoopUs: 1500000, maxShowUs: 1800 });
  assert.equal(room.canControl(active), false);
  assert.deepEqual(room.sent, []);
});

test('ignore the startup FPS window and count one status per card, boot and uptime', () => {
  const room = bench();
  const sample = (uptimeMs, bootId = 'first') => status(sky, { uptimeMs, bootId,
    lwOutput: { contract: 1, measuredFps: 0, timing: { loopPassMaxUs: 0, showMaxUs: 0 } } });
  const readings = () => room.rows()[0].readings;
  room.select(link(normalizeCardReadiness(sample(999))));
  assert.equal(readings().count, 1);
  assert.equal(readings().output, undefined);
  room.advance(1000);
  room.observe(link(normalizeCardReadiness(sample(1999))));
  room.advance(7);
  room.sight(pieceFromReads({ cardId: sky }, link().host, sample(1999), {}, {}));
  assert.equal(readings().count, 2);
  assert.deepEqual(readings().output, { count: 1, zero: 1, lastFps: 0, uptimeMs: 1999, maxLoopUs: 0, maxShowUs: 0 });
  room.sight(pieceFromReads({ cardId: sky }, link().host, sample(1999, 'second'), {}, {}));
  assert.equal(readings().count, 3);
  assert.equal(readings().output.count, 2);
  assert.equal(readings().bootChanges, 1);
  assert.deepEqual(room.sent, []);
});

test('only bounded output readings from a matching card enter the history', () => {
  const room = bench();
  for (const measuredFps of [null, false, '', '0', NaN, -1, 2.5, 65536, Infinity]) {
    room.select(link(status(sky, { lwOutput: { contract: 1, measuredFps } })));
  }
  room.select(link(status(sky, { lwOutput: { contract: 2, measuredFps: 0 } })));
  assert.equal(room.rows()[0].readings.output, undefined);
  const bad = status(sky, { uptimeMs: 2 ** 32, lwOutput: { contract: 1, measuredFps: 23, sourceClass: 'private',
    timing: { loopPassMaxUs: '9000', showMaxUs: -1 } } });
  assert.equal(pieceFromReads({ cardId: spirit }, 'other.local', bad, {}, {}).outputSample, undefined);
  room.select(link(bad));
  assert.deepEqual(room.rows()[0].readings.output, { count: 1, zero: 0, lastFps: 23 });
});

test('the same lost connection counts once, even with several miss reports and an independent group lookup', () => {
  const room = bench();
  const target = link(status(sky));
  room.select(target);
  const check = linkState => room.noteConnection(linkState);
  const lost = { ...target, readiness: null, state: 'reconnecting', reason: 'card-stopped-answering', missedPings: 2 };
  const readings = () => room.rows()[0].readings;
  for (const change of [{ host: '192.168.1.60' }, { validatedBootId: 'retired' },
    { expectedCard: { id: spirit } }, { state: 'revalidating' }, { reason: 'saving' }, { handoffCorrelation: 'wifi' }]) {
    check({ ...lost, ...change });
    assert.equal(readings().reconnects, 0);
  }
  check(lost);
  check({ ...lost, missedPings: 3 });
  room.sight({ ...target.readiness, host: target.host, reachable: true });
  check({ ...lost, missedPings: 4 });
  assert.equal(readings().reconnects, 1);
  check(target);
  check(lost);
  assert.equal(readings().reconnects, 2);
  assert.equal(readings().count, 2);
  assert.equal(room.canControl(target), false);
  assert.deepEqual(room.sent, []);
});

test('a failed first tab lookup stays distinct from verified readings and later misses', async () => {
  const room = bench();
  const art = { id: 'wall', cardId: spirit };
  const found = { [spirit]: ['fixture.local', 'other.local'] };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([new URL(url).pathname, init.method || 'GET']);
    throw new Error('unavailable');
  };
  const { piece } = await readCardTab(art, { found, fetchImpl });
  room.sight(piece);
  room.sight(piece);
  assert.equal(room.hasRows(), false);
  assert.equal(room.version(), 0);
  assert.equal(room.lookup(spirit), undefined);
  assert.deepEqual(calls, [['/api/status', 'GET'], ['/api/status', 'GET']]);
  room.advance(30000);
  room.select(link(status(sky)));
  const readings = id => room.rows().find(row => row.id === id).readings;
  assert.equal(readings(sky).beforeFirst, undefined);
  const other = { ...status(spirit), host: 'fixture.local', reachable: true };
  room.sight(other);
  const beforeFirst = { notFound: 1, wrongCard: 0, wifiPending: 0 };
  assert.deepEqual(readings(spirit), { count: 1, spanMs: 0, longestMs: 0, missed: 0, bootChanges: 0, reconnects: 0, beforeFirst });
  assert.equal(room.rows().find(row => row.id === spirit).stale, false);
  room.sight(piece);
  assert.equal(readings(spirit).missed, 0, 'the original result cannot also count as a later miss');
  readings(spirit).beforeFirst.notFound = 99;
  room.advance(500);
  room.sight((await readCardTab(art, { found, fetchImpl })).piece);
  assert.equal(room.rows().find(row => row.id === spirit).stale, true);
  room.advance(500);
  room.sight({ ...other });
  assert.deepEqual(readings(spirit), { count: 2, spanMs: 1000, longestMs: 1000, missed: 1, bootChanges: 0, reconnects: 0, beforeFirst });
  assert.equal(room.canControl(link(status(spirit))), false);
  assert.deepEqual(room.sent, []);
  room.close();
});

test('a valid alternative address and a fresh tab start without a failed first reading', async () => {
  const room = bench();
  const art = { id: 'wall', cardId: sky };
  const fetchImpl = async url => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'missing.local') throw new Error('unavailable');
    return { ok: true, json: async () => pathname === '/api/status' ? status(sky) : {} };
  };
  const read = async hosts => (await readCardTab(art, { fetchImpl, found: { [sky]: hosts } })).piece;
  room.sight(await read(['missing.local']));
  assert.equal(room.hasRows(), false);
  room.close();
  const fresh = bench();
  fresh.sight(await read(['missing.local', 'fixture.local']));
  const [row] = fresh.rows();
  assert.equal(row.readings.count, 1);
  assert.equal(row.readings.missed, 0);
  assert.equal(row.readings.beforeFirst, undefined);
  assert.equal(row.stale, false);
  assert.deepEqual(fresh.sent, []);
  fresh.close();
});

test('early lookups count only attempted rounds and keep wrong-card and pending Wi-Fi separate', async () => {
  const room = bench();
  const art = { id: 'wall', cardId: spirit };
  const found = { [spirit]: ['fixture.local'] };
  let answer = status(sky);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([new URL(url).pathname, init.method || 'GET']);
    return { ok: true, json: async () => answer };
  };
  room.sight((await readCardTab(art, { fetchImpl })).piece);
  room.sight(await findPiece(art, { fetchImpl }));
  room.sight({ cardId: spirit, reachable: false, reason: 'assignment-changed' });
  assert.deepEqual(calls, []);
  room.sight((await readCardTab(art, { found, fetchImpl })).piece);
  answer = status(spirit, { wifi: { transitionPending: true } });
  room.sight(await findPiece(art, { found, fetchImpl }));
  assert.equal(room.hasRows(), false);
  assert.deepEqual(calls, ['/api/status', '/api/status', '/api/patterns', '/api/zones'].map(path => [path, 'GET']));
  room.select(link(status(spirit)));
  const [row] = room.rows();
  assert.deepEqual(row.readings.beforeFirst, { notFound: 0, wrongCard: 1, wifiPending: 1 });
  assert.equal(row.readings.missed, 0);
  assert.equal(row.readings.count, 1);
  assert.equal(row.owned, false);
  assert.equal(row.stale, false);
  assert.doesNotMatch(JSON.stringify(room.rows()), /fixture\.local|40402bad4f7c/);
  assert.deepEqual(room.sent, []);
  room.close();
});

test('control details retain gaps, failed lookups and boot changes per card after a return without counting the same status twice', () => {
  const room = bench();
  const first = link(status(sky));
  const other = { ...status(spirit), host: '192.168.1.51', reachable: true };
  const readings = id => room.rows().find(row => row.id === id)?.readings;
  room.select(first);
  room.sight(other);
  room.advance(1000);
  room.observe(first);
  room.sight(other);
  assert.equal(readings(sky)?.count, 1);
  assert.equal(readings(spirit)?.count, 1);
  room.advance(29000);
  room.sight({ ...other });
  room.sight({ cardId: sky, reachable: false });
  assert.equal(room.rows().find(row => row.id === sky).stale, true);
  room.advance(12000);
  room.observe(link(status(sky)));
  room.advance(8000);
  room.sight({ ...other, bootId: 'another-private-boot' });
  assert.deepEqual(readings(sky), { count: 2, spanMs: 42000, longestMs: 42000, missed: 1, bootChanges: 0, reconnects: 0 });
  assert.deepEqual(readings(spirit), { count: 3, spanMs: 50000, longestMs: 30000, missed: 0, bootChanges: 1, reconnects: 0 });
  assert.equal(room.rows().find(row => row.id === sky).stale, false);
  room.advance(36000);
  assert.equal(room.rows().every(row => row.stale), true);
  assert.equal(readings(sky).spanMs, 42000, 'clock time alone is not evidence');
  assert.doesNotMatch(JSON.stringify(room.rows()), /another-private-boot|192\.168/);
  assert.deepEqual(room.sent, []);
  room.close();
  assert.deepEqual(room.rows(), []);
});

test('report the firmware and boot label of each observed card without claiming it or retaining the hardware suffix on screen', () => {
  const room = bench();
  const tree = link(status(sky, { bootId: 'boot-0012abef-123456789abc', buildNumber: 3500 }));
  const mandala = link(status(spirit, { bootId: 'boot-bf1499c7-ecba00777777', firmwareBuild: 3490 }));
  room.observe(tree);
  room.sight({ ...mandala.readiness, host: mandala.host, reachable: true });
  const reports = () => room.rows().map(r => [r.id, r.buildNumber, r.bootLabel]);
  assert.deepEqual(reports(), [[sky, 3500, '0012ABEF'], [spirit, 3490, 'BF1499C7']]);
  assert.doesNotMatch(JSON.stringify(room.rows()), /123456789abc|ecba00777777/);
  room.observe(link(status(sky, { bootId: 'boot-7788aabb-123456789abc', buildNumber: 3500 })));
  assert.equal(room.rows()[0].bootLabel, '7788AABB');
  room.sight({ cardId: spirit, reachable: false });
  assert.equal(room.rows()[1].stale, true);
  room.observe(link(status(sky, { bootId: 'private', buildNumber: 'secret' })));
  assert.equal(room.rows()[0].bootLabel, undefined);
  assert.equal(room.rows()[0].buildNumber, undefined);
  assert.deepEqual(room.sent, []);
});

test('only the old named stream can retire its own current browser-only editor grant', async () => {
  const target = link(status(spirit, { capabilities: { studioStreamPriority: 1 }, controller: undefined }));
  const proof = { cardId: spirit, bootId: 'first', otherWindow: true, streamWindow: 'another-window' };
  const authority = { ...target.readiness, host: target.host };
  const memory = storage(), a = bench({ storage: memory });
  a.select(target);
  assert.ok((await a.request(target, { editor: true })).ok);
  const old = a.watchEditorStream(authority);
  for (const changed of [{ streamWindow: '' }, { otherWindow: false }, { cardId: sky }, { bootId: 'second' }]) {
    old({ ...proof, ...changed });
    assert.ok(a.canControl(target));
  }
  a.select(null);
  a.select(target);
  old(proof);
  assert.ok(a.canControl(target), 'a late answer cannot follow a switch and return');
  const earlier = a.watchEditorStream(authority);
  await a.release(target);
  assert.ok((await a.request(target, { take: true })).ok);
  earlier(proof);
  assert.ok(a.canControl(target), 'a new grant must survive');
  const current = a.watchEditorStream(authority);
  const b = bench({ storage: memory, tabId: 'b' });
  b.select(target);
  assert.ok((await b.request(target, { take: true })).ok);
  current(proof);
  a.observe(target);
  assert.equal(a.get(spirit).state, 'other');
  assert.ok(b.canControl(target), 'the new owner in the same browser is not affected');
  assert.equal(a.sent.length + b.sent.length, 0);
});

test('after another browser takes the stream, Take control works before the next status poll but never over a newer local holder', async () => {
  for (const newer of [false, true]) {
    const memory = storage();
    const a = bench({ storage: memory });
    const target = link(status(spirit, { capabilities: { studioStreamPriority: 1 }, controller: undefined }));
    a.select(target);
    assert.ok((await a.request(target, { editor: true })).ok);
    const lost = a.watchEditorStream({ ...target.readiness, host: target.host });
    lost({ cardId: spirit, bootId: 'first', otherWindow: true, streamWindow: 'second-device' });
    assert.equal(a.canControl(target), false);
    assert.equal(a.get(spirit).state, 'view');
    assert.match(a.get(spirit).message, /Another Studio window/);
    // No poll, selection, attempted write or navigation between loss and Take.
    const b = bench({ storage: memory, tabId: 'newer' });
    if (newer) {
      b.select(target);
      assert.ok((await b.request(target, { editor: true })).ok);
    }
    const answer = await a.request(target, { take: true, screen: 'Patterns' });
    if (newer) assert.equal(answer.reason, 'controller-changed');
    else assert.equal(answer.ok, true, answer.message);
    assert.equal(a.canControl(target), !newer);
    assert.equal(b.canControl(target), newer);
    assert.deepEqual(a.sent, []);
  }
});

test('a refused binding retires just the old browser grant even if the stream labels were copied', async () => {
  const c = bench();
  const target = link(status(spirit, { capabilities: { studioStreamPriority: 1 }, controller: undefined }));
  const owner = { cardId: spirit, bootId: 'first', streamWindow: 'same', otherWindow: false, bindingChanged: true };
  c.select(target);
  assert.ok((await c.request(target, { editor: true })).ok);
  const old = c.watchEditorStream({ ...target.readiness, host: target.host });
  for (const patch of [{ cardId: sky }, { bootId: 'second' }, { bindingChanged: false }]) {
    old({ ...owner, ...patch });
    assert.ok(c.canControl(target));
  }
  old(owner);
  assert.equal(c.canControl(target), false);
  assert.equal(c.get(spirit).state, 'view');
  assert.match(c.get(spirit).message, /Take control/);
  assert.equal((await c.request(target, { editor: true })).ok, false);
  assert.ok((await c.request(target, { take: true })).ok);
  old(owner);
  assert.ok(c.canControl(target), 'a late refusal must leave the new grant alone');
  assert.deepEqual(c.sent, []);
});

test('a rival frame report cannot release a firmware lease, a group, a light test or a write', async () => {
  for (const mode of ['firmware', 'group', 'test', 'saving']) {
    const c = bench();
    const target = mode === 'firmware' ? link() : link(status(sky, { capabilities: {}, controller: undefined }));
    c.select(target);
    assert.ok((await c.request(target, { group: mode === 'group' })).ok);
    const watch = c.watchEditorStream({ ...target.readiness, host: target.host });
    if (mode === 'test') assert.ok((await c.setTest(target, true)).ok);
    const done = mode === 'saving' ? c.holdCommand(target, c.get(sky).generation) : null;
    watch?.({ cardId: sky, bootId: 'first', otherWindow: true, streamWindow: 'stage-pc' });
    watch?.({ cardId: sky, bootId: 'first', bindingChanged: true });
    assert.ok(c.canControl(target), mode);
    done?.();
  }
});

test('a browser-only group rejoin claims only the free generation shown at release', async () => {
  const memory = storage();
  const a = bench({ storage: memory });
  const b = bench({ storage: memory, tabId: 'b' });
  const target = link(status(spirit, { capabilities: {} }));
  a.observe(target);
  assert.ok((await a.request(target, { group: true })).ok);
  assert.ok((await a.release(target)).ok);
  assert.equal((await a.request(target, { group: true })).reason, 'controller-required');
  const rejoin = a.rows()[0].rejoin;
  assert.ok(rejoin);
  b.observe(target);
  assert.ok((await b.request(target, { group: true })).ok);
  assert.equal((await a.request(target, { group: true, rejoin })).ok, false);
  assert.equal(b.canControl(target), true);
  assert.ok((await b.release(target)).ok);
  a.observe(target);
  assert.equal((await a.request(target, { group: true, rejoin })).ok, false);
  assert.ok((await a.request(target, { group: true, rejoin: a.rows()[0].rejoin })).ok);
  assert.equal(a.get(spirit).reason, 'group');
});

test('a 3500 rejoin through a local name cannot use a stale claim after another tab takes control', async () => {
  const memory = storage();
  const room = bench({ storage: memory });
  const other = bench({ storage: memory, tabId: 'b' });
  const original = link(status(spirit, { capabilities: { exactWrites: { version: 1 } }, controller: undefined }));
  room.observe(original);
  assert.ok((await room.request(original, { group: true })).ok);
  assert.ok((await room.release(original)).ok);
  const alias = { ...original, host: spirit + '.local' };
  room.sight({ ...alias.readiness, host: alias.host, reachable: true });
  const { rejoin } = room.rows()[0];
  assert.ok(rejoin);
  const routeCurrent = room.watchRejoinRoute(alias);
  assert.ok(routeCurrent());
  other.observe(original);
  assert.ok((await other.request(original, { editor: true })).ok);
  // No storage notification reached the first tab while its status read was pending.
  room.observe(alias);
  assert.equal((await room.request(alias, { group: true, rejoin })).ok, false);
  assert.ok(other.canControl(original));
  assert.ok((await other.release(original)).ok);
  room.observe(alias);
  assert.equal((await room.request(alias, { group: true, rejoin })).ok, false);
  assert.ok((await room.request(alias, { group: true, rejoin: room.rows()[0].rejoin })).ok);
  assert.equal(room.sent.length + other.sent.length, 0);
});

test('a room can explicitly rejoin a 3500 member after another window takes it for 140 seconds and releases it', async () => {
  const memory = storage();
  const room = bench({ storage: memory });
  const editor = bench({ storage: memory, tabId: 'b', controllerId: 'other-private-1234567' });
  const member = id => link(status(id, { capabilities: {}, controller: undefined }));
  const target = member(spirit);
  const panel = new AbortController();
  for (const selected of [member(sky), target]) {
    room.observe(selected);
    assert.ok((await room.request(selected, { group: true })).ok);
    room.note(selected, 'All together', { groupSignal: panel.signal, source: 'Ocean' });
  }
  editor.select(target);
  assert.ok((await editor.request(target, { take: true, screen: 'Patterns' })).ok);
  room.observe(member(spirit));
  const row = () => room.rows().find(item => item.id === spirit);
  assert.equal(room.get(spirit).reason, 'lost');
  assert.equal(row().rejoin, undefined, 'the editor is still playing');
  for (let elapsed = 0; elapsed < 140000; elapsed += 5000) {
    room.advance(5000);
    editor.advance(5000);
    assert.ok((await room.renew(sky)).ok);
    assert.ok((await editor.renew(spirit)).ok);
  }
  assert.ok((await editor.release(target)).ok);
  room.observe(member(spirit));
  assert.equal(row().owned, false);
  assert.equal(row().label, '');
  assert.equal((await room.request(target, { group: true })).reason, 'controller-required', 'All cannot reclaim automatically');
  const { rejoin } = row();
  assert.ok(rejoin, 'offer Take control after the other window released this card');
  assert.ok((await room.request(target, { group: true, rejoin })).ok);
  assert.equal(room.get(spirit).reason, 'group');
  assert.equal(room.get(spirit).source, '');
  assert.ok(room.canControl(member(sky)));
  assert.equal(editor.canControl(target), false);
  assert.equal(room.sent.length + editor.sent.length, 0, 'legacy grants stay in this browser');
});

test('after 310 seconds a foreground room can play again on the next press if only its own heartbeat expired', async () => {
  for (const wake of ['on time', 'late timer', 'fresh read']) {
    const events = { document: { hidden: false } };
    const room = bench({ events });
    const panel = new AbortController();
    const members = [sky, spirit].map(id => link(status(id, { capabilities: {}, controller: undefined })));
    for (const member of members) {
      assert.ok((await room.request(member, { group: true })).ok);
      room.note(member, 'All together', { groupSignal: panel.signal, source: 'Ocean' });
    }
    for (let elapsed = 0; elapsed < 310000; elapsed += 5000) {
      room.advance(5000);
      if (wake !== 'on time' && elapsed >= 290000) continue; // One 20-second gap before returning.
      for (const id of [sky, spirit]) assert.ok((await room.renew(id)).ok);
    }
    for (const member of members) {
      const id = member.card.id;
      if (wake === 'late timer') await room.renew(id);
      room.observe({ ...member, readiness: structuredClone(member.readiness) });
      assert.equal(room.canControl(member), wake === 'on time', 'observation itself never renews an expired grant');
      assert.equal(room.get(id).state, wake === 'on time' ? 'owned' : 'free', wake);
      assert.ok((await room.request(member, { group: true, screen: 'All together' })).ok, wake);
      assert.equal(room.get(id).reason, 'group');
    }
  }
});

test('a room that slept during its shared clock can explicitly rejoin only after the requests settle', async () => {
  const memory = storage();
  const room = bench({ storage: memory });
  const panel = new AbortController();
  const members = [sky, spirit].map(id => link(status(id, { capabilities: { sharedClock: 1 }, controller: undefined })));
  const finish = [];
  for (const target of members) {
    assert.ok((await room.request(target, { group: true })).ok);
    room.note(target, 'All together', { groupSignal: panel.signal, source: 'Ocean' });
    finish.push(room.holdCommand(target, room.get(target.card.id).generation, { groupClock: true }));
  }
  room.advance(310000);
  for (const target of members) await room.renew(target.card.id);
  assert.deepEqual(room.rows().map(row => row.rejoin), [undefined, undefined]);
  for (const end of finish) end();
  for (const target of members) {
    const id = target.card.id;
    room.observe(target);
    assert.equal(room.get(id).state, 'view');
    assert.equal(room.canControl(target), false);
    assert.equal((await room.request(target, { group: true })).reason, 'controller-required');
    const row = room.rows().find(row => row.id === id);
    assert.equal(row.label, '');
    assert.equal(row.owned, false);
    assert.ok(row.rejoin, 'Take control must be reachable on each unclaimed row');
    assert.ok((await room.request(target, { group: true, rejoin: row.rejoin })).ok);
    assert.equal(room.canControl(target), true);
    assert.equal(room.get(id).source, '');
  }
  assert.deepEqual(room.sent, [], 'rejoining never replays Ocean or a clock');
});

test('a late shared clock cannot offer control for a different grant, draft, closed room or protected write', async () => {
  for (const change of ['look', 'save', 'busy', 'draft', 'closed', 'rival', 'new expiry', 'removed', 'route', 'boot', 'project', 'interrupted']) {
    const memory = storage();
    let busy = false;
    const room = bench({ storage: memory, blocked: () => busy });
    const panel = new AbortController();
    const target = link(status(spirit, { capabilities: { sharedClock: 1 }, controller: undefined }));
    await room.request(target, { group: true });
    room.note(target, 'All together', { groupSignal: panel.signal });
    const end = room.holdCommand(target, room.get(spirit).generation, { groupClock: change !== 'look' });
    const save = change === 'save' && room.holdCommand(target, room.get(spirit).generation, { config: true });
    room.advance(310000);
    await room.renew(spirit);
    const key = 'lw_card_controller_v1:' + spirit;
    const previous = JSON.parse(memory.getItem(key));
    if (change === 'busy') busy = true;
    if (change === 'draft') room.view(target);
    if (change === 'closed') panel.abort();
    if (change === 'removed') memory.removeItem(key);
    if (change === 'new expiry') memory.setItem(key, JSON.stringify({ ...previous, expiresAt: previous.expiresAt + 1 }));
    if (change === 'route') room.observe({ ...target, host: '192.168.1.71' });
    if (change === 'boot') room.observe(link({ ...target.readiness, bootId: 'next' }));
    if (change === 'project') room.observe(link({ ...target.readiness, projectRevision: 2 }));
    if (change === 'rival') {
      const peer = bench({ storage: memory, tabId: 'b' });
      peer.advance(310000);
      assert.ok((await peer.request(target, { group: true })).ok);
      assert.ok((await peer.release(target)).ok);
    }
    end(change === 'interrupted');
    if (save) save();
    assert.equal(room.rows()[0].rejoin, undefined, change);
    assert.equal(room.canControl(target), false, change);
    assert.deepEqual(room.sent, [], change);
  }
});

test('a sleeping room must not treat a newer or missing local record as its own idle expiry', async () => {
  for (const change of ['released by peer', 'different expiry', 'missing']) {
    const memory = storage();
    const room = bench({ storage: memory, events: { document: { hidden: true } } });
    const target = link(status(spirit, { capabilities: {}, controller: undefined }));
    await room.request(target, { group: true });
    room.note(target, 'All together', { groupSignal: new AbortController().signal, source: 'Ocean' });
    const key = 'lw_card_controller_v1:' + spirit;
    if (change === 'released by peer') {
      const peer = bench({ storage: memory, tabId: 'b' });
      assert.ok((await peer.request(target, { take: true })).ok);
      assert.ok((await peer.release(target)).ok);
    } else if (change === 'different expiry') {
      const lease = JSON.parse(memory.getItem(key));
      memory.setItem(key, JSON.stringify({ ...lease, expiresAt: lease.expiresAt + 1 }));
    } else memory.removeItem(key);
    room.advance(310000);
    await room.renew(spirit);
    room.observe(target);
    assert.equal((await room.request(target, { group: true })).ok, false, change);
    assert.equal(room.canControl(target), false, change);
    if (change === 'released by peer') assert.ok(room.rows()[0].rejoin);
  }
});

test('a lost group cannot override a draft, unfinished save, test or later local write', async () => {
  for (const mode of ['draft', 'writing', 'interrupted', 'testing', 'pending save', 'later write', 'ordinary editor']) {
    let writing = false;
    const memory = storage();
    const room = bench({ storage: memory, blocked: (_id, own) => own && writing });
    const target = link(status(spirit, { capabilities: {}, controller: undefined }));
    const group = mode !== 'ordinary editor';
    assert.ok((await room.request(target, { group })).ok);
    if (group) room.note(target, 'All together', { groupSignal: new AbortController().signal });
    const generation = room.get(spirit).generation;
    if (mode === 'writing') room.holdCommand(target, generation);
    if (mode === 'interrupted') room.holdCommand(target, generation)(true);
    if (mode === 'testing') await room.setTest(target, true);
    if (mode === 'pending save') room.accepted(target, generation, '/api/config',
      { piece: { id: 'mandala' }, projectFingerprint: 'b'.repeat(16), projectRevision: 2 });
    const handedOff = ['interrupted', 'later write'].includes(mode);
    if (handedOff) {
      const peer = bench({ storage: memory, tabId: 'b' });
      assert.ok((await peer.request(target, { take: true })).ok);
      assert.ok((await peer.release(target)).ok);
    } else room.advance(15001);
    room.observe(target);
    if (mode === 'draft') room.view(target);
    const row = room.rows()[0];
    if (mode === 'later write') {
      assert.ok(row.rejoin);
      writing = true;
      assert.equal(room.rows()[0].busy, true);
    } else assert.equal(row.rejoin, undefined, mode);
    const rejoin = { id: spirit, generation: room.get(spirit).generation, wireGeneration: handedOff ? 3 : 1 };
    assert.equal((await room.request(target, { group: true, rejoin })).ok, false, mode);
    assert.equal(room.canControl(target), false, mode);
  }
});

test('Return to Card waits for the one busy-off reply and never touches a restarted test', async () => {
  const id = 'lw-0000000001be';
  const first = link(status(id));
  const sent = [];
  let reply;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (body.busy === false) await new Promise(resolve => { reply = resolve; });
    return Response.json({ ok: true, cardId: id, bootId: body.bootId, controller: {
      ...free, active: true, generation: 1, busy: !!body.busy, expiresInMs: 15000,
    } });
  };
  observeCardController(first);
  await requestCardControl(first, { fetchImpl });
  const check = await beginControllerTest(first, 'Check the lights');
  assert.ok(check.current());
  let closed = false;
  const closing = Promise.resolve(check.end()).then(() => { closed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, false, 'the dialog cannot confirm closure during busy-off');
  reply();
  await closing;
  assert.equal(closed, true);
  await check.end();
  assert.deepEqual(sent.map(body => body.busy), [undefined, true, false]);

  const previous = await beginControllerTest(first, 'Check the lights');
  const restarted = link(status(id, { bootId: 'second' }));
  observeCardController(restarted);
  await requestCardControl(restarted, { fetchImpl });
  await previous.end();
  assert.deepEqual(sent.map(body => [body.bootId, body.busy]), [
    ['first', undefined], ['first', true], ['first', false], ['first', true], ['second', undefined],
  ]);
  observeCardController(link(status(id, { bootId: 'retired' })));
});

test('the controller list follows verified answers without claiming or altering an active target', async () => {
  const c = bench();
  const current = link();
  c.select(current);
  await c.request(current, { screen: 'Patterns' });
  const remote = status(spirit, { cardName: 'Spirit', cardNameSupported: true, controller: {
    ...free, label: 'Stage PC', screen: 'Layout', active: true, generation: 7, expiresInMs: 10000,
  } });
  const piece = { ...remote, host: link(remote).host, reachable: true };
  c.sight(piece);
  c.sight({ ...piece, cardId: 'lw-wrong' });
  c.sight({ ...piece, cardId: 'lw-222222222222', bootId: '' });
  const [local, other] = c.rows();
  assert.equal(c.rows().length, 2);
  assert.equal(local.id, sky);
  assert.equal(local.owned, true);
  assert.equal(other.id, spirit);
  assert.equal(other.name, 'Spirit');
  assert.equal(other.label, 'Stage PC');
  assert.equal(other.screen, 'Layout');
  assert.equal(other.revision, 1);
  assert.equal(other.stale, false);
  assert.equal(c.lookup(spirit), undefined);
  assert.equal(c.canControl(current), true);
  assert.equal(c.sent.length, 1);
  assert.doesNotMatch(JSON.stringify(c.rows()), /not-a-public-secret|192\.168|bootId|controllerId/);
  c.advance(11000);
  assert.equal(c.rows()[1].stale, true);
  c.sight({ ...piece, reachable: false });
  assert.equal(c.rows()[1].stale, true);
});

test('releasing a second row cannot release the newer grant or a busy test', async () => {
  const c = bench();
  c.select(link());
  await c.request(link());
  const spiritLink = link(status(spirit));
  c.select(spiritLink);
  await c.request(spiritLink);
  const [old] = c.rows();
  assert.equal((await c.release(link(), { generation: old.generation })).ok, true);
  assert.equal(c.canControl(spiritLink), true);
  await c.request(link(), { take: true });
  assert.equal(c.canControl(link()), true);
  assert.equal((await c.release(link(), { generation: old.generation })).ok, false);
  await c.setTest(link(), true);
  assert.equal((await c.release(link())).reason, 'controller-busy');
  assert.equal(c.sent.filter(body => body.action === 'release').length, 1);
  assert.equal(c.canControl(spiritLink), true);
});

test('a background controller stops renewing when left, except during tests and active writes', async () => {
  let saving = false;
  const c = bench({ blocked: () => saving });
  const other = link(status(spirit));
  c.select(link());
  await c.request(link());
  c.select(other);
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 1);
  c.select(link());
  await c.renew(sky);
  assert.equal(c.sent.length, 2);
  await c.setTest(link(), true);
  c.select(other);
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 4);
  await c.setTest(link(), false);
  saving = true;
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 6);
  saving = false;
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 6);
  c.advance(11000);
  await c.renew(sky);
  assert.equal(c.canControl(link()), false);
  c.select(link(status(sky, { controller: { ...free, generation: 2 } })));
  assert.equal(c.get(sky).state, 'free');
  assert.equal(c.get(sky).message, '');
  assert.equal(c.sent.length, 6);
});

test('an idle local save grant can expire off-screen before its timer wakes, without reclaiming on return', async () => {
  for (const earlyRead of [false, true]) {
    const c = bench();
    const tree = link(status(sky, { capabilities: {}, controller: undefined }));
    const mandala = link(status(spirit, { capabilities: {}, controller: undefined }));
    c.select(tree);
    await c.request(tree, { screen: 'Save to card', save: true });
    const old = c.get(sky).generation;
    c.select(null);
    c.select(mandala);
    await c.request(mandala, { screen: 'Save to card', save: true });
    c.advance(11000);
    await c.renew(spirit);
    c.advance(4010);
    c.select(null);
    if (earlyRead) c.observe(tree);
    c.select(tree);
    assert.equal(c.get(sky).state, 'free');
    assert.equal(c.canControl(tree), false);
    assert.throws(() => c.headers(tree), { reason: 'controller-required' });
    assert.equal(c.canControl(mandala), true);
    assert.equal((await c.request(tree, { screen: 'Layout', editor: true })).ok, true);
    assert.equal(c.get(sky).reason, 'tap');
    assert.ok(c.get(sky).generation > old);
    assert.equal(c.get(spirit).reason, 'save');
    assert.equal(c.sent.length, 0);
  }
});

test('a final Stop between tabs cannot renew the idle editor, while other work keeps its heartbeat', async () => {
  for (const action of ['idle', 'selected again', 'group', 'command', 'save']) {
    const memory = storage();
    const c = bench({ storage: memory });
    const target = link(status(sky, { capabilities: {} }));
    const other = link(status(spirit, { capabilities: {} }));
    const expiry = id => JSON.parse(memory.getItem('lw_card_controller_v1:' + id)).expiresAt;
    c.select(target);
    await c.request(target, { screen: 'Layout', editor: true, save: action === 'save' });
    if (action === 'group') c.note(target, 'All together', { groupSignal: new AbortController().signal });
    const finish = action === 'command' && c.holdCommand(target, c.get(sky).generation);
    c.select(null);
    c.advance(1000);
    c.headers(target); // Last Stop after the opening dialog removed the live controls.
    c.select(action === 'selected again' ? target : other);
    if (action !== 'selected again') await c.request(other, { screen: 'Layout', editor: true });
    c.advance(4000);
    await c.renew(sky);
    assert.equal(expiry(sky), action === 'idle' ? 16000 : 21000, action);
    if (finish) finish();
    if (action !== 'selected again') {
      await c.renew(spirit);
      assert.equal(expiry(spirit), 21000);
      assert.equal(c.canControl(other), true);
    }
  }
});

test('a read-only return can span only the natural expiry of this window’s idle local destination', async () => {
  for (const action of ['idle', 'rival', 'rival after expiry', 'release', 'busy', 'missing', 'deadline', 'inactive',
    'route', 'boot', 'remote', 'unparked', 'group', 'used', 'other layout', 'cancelled']) {
    const memory = storage();
    let busy = false;
    const c = bench({ storage: memory, blocked: () => busy });
    const target = link(status(sky, action === 'remote' ? {} : { capabilities: {} }));
    const key = 'lw_card_controller_v1:' + sky;
    c.select(target);
    await c.request(target, { screen: 'Layout', editor: true });
    if (action === 'group') c.note(target, 'All together', { groupSignal: new AbortController().signal });
    c.select(action === 'unparked' ? null : link(status(spirit)));
    if (action === 'used') c.headers(target);
    c.advance(14900);
    const generation = c.get(sky).generation;
    const finish = beginCardSwitch(sky);
    const current = c.watchTabDestination({ ...target.readiness, host: target.host,
      ...(action === 'other layout' && { projectHead: 'b'.repeat(64) }) });
    assert.equal(current(), true, action);
    c.select(null);
    const before = memory.getItem(key);
    const other = () => memory.setItem(key, JSON.stringify({ ...JSON.parse(before), owner: 'other', generation: 2, expiresAt: 20000 }));
    if (action === 'rival') other();
    if (action === 'release') await c.release(target);
    if (action === 'busy') busy = true;
    if (action === 'cancelled') finish();
    if (action === 'missing') memory.removeItem(key);
    c.advance(200);
    await c.renew(sky);
    if (action === 'rival after expiry') other();
    if (action === 'deadline') memory.setItem(key, JSON.stringify({ ...JSON.parse(before), expiresAt: 15999 }));
    if (action === 'inactive') memory.setItem(key, JSON.stringify({ ...JSON.parse(before), active: false }));
    if (action === 'route') c.observe({ ...target, host: '192.168.1.55' });
    if (action === 'boot') c.observe(link({ ...target.readiness, bootId: 'other' }));
    assert.ok(c.get(sky).generation > generation, action);
    assert.equal(current(), action === 'idle', action);
    finish();
    assert.equal(c.canControl(target), false, action);
    if (action === 'idle') {
      assert.equal(memory.getItem(key), before);
      assert.equal(c.get(sky).state, 'free');
      assert.throws(() => c.headers(target), { reason: 'controller-required' });
      assert.deepEqual(c.sent, []);
    }
  }
});

test('a deferred idle expiry still settles if the worker returns just before its timer wakes', async () => {
  for (const action of ['timer', 'poll', 'renewed', 'rival', 'used', 'busy', 'writing', 'other timer']) {
    const shared = storage();
    let busy = false;
    const c = bench({ storage: shared, blocked: () => busy });
    const target = link(status(sky, { capabilities: {}, controller: undefined }));
    c.select(target);
    await c.request(target, { screen: 'Save to card', save: true });
    c.select(link(status(spirit)));
    c.advance(5000);
    await c.renew(sky);
    c.advance(5000);
    if (action !== 'other timer') await c.renew(sky);
    c.advance(4000);
    c.select(target);
    assert.equal(c.get(sky).state, 'owned');
    c.headers(target, { layoutRead: true });
    if (action === 'busy') busy = true;
    if (action === 'writing') c.holdCommand(target, c.get(sky).generation);
    if (action === 'renewed') {
      await c.renew(sky);
      c.advance(14000);
    }
    if (action === 'used') c.headers(target);
    if (action === 'rival') {
      const rival = bench({ storage: shared, tabId: 'b' });
      rival.advance(14000);
      await rival.request(target, { take: true });
    }
    c.advance(1001);
    if (action === 'poll' || action === 'rival') c.observe(target);
    else await c.renew(sky);
    const available = ['timer', 'poll'].includes(action);
    assert.equal(c.canControl(target), false, action);
    assert.equal(c.get(sky).state, available ? 'free' : action === 'rival' ? 'other' : 'view', action);
    assert.equal((await c.request(target, { screen: 'Layout', editor: true })).ok, available, action);
  }
});

test('a delayed idle timer may settle only this exact local save on an editor input', async () => {
  for (const change of ['none', 'used', 'rival', 'new expiry', 'gone', 'view', 'busy', 'writing',
    'release', 'switched', 'route', 'different boot', 'different piece', 'different head', 'hidden']) {
    const memory = storage();
    const events = { document: { hidden: false } };
    let busy = false;
    const c = bench({ storage: memory, events, blocked: () => busy, locks: {
      request: async (name, options, grant) => grant({}),
    } });
    const card = link(status(sky, { capabilities: {} }));
    const other = link(status(spirit));
    const key = 'lw_card_controller_v1:' + sky;
    c.select(card);
    assert.ok((await c.request(card, { screen: 'Wiring', save: true })).ok);
    c.select(other);
    c.advance(10000);
    await c.renew(sky);
    c.advance(2000);
    c.select(card);
    const original = JSON.parse(memory.getItem(key));
    if (change === 'used') c.headers(card);
    if (change === 'rival') memory.setItem(key, JSON.stringify({ ...original, owner: 'b', generation: 2, expiresAt: 22000 }));
    if (change === 'new expiry') memory.setItem(key, JSON.stringify({ ...original, expiresAt: original.expiresAt + 1 }));
    if (change === 'gone') memory.removeItem(key);
    if (change === 'release' || change === 'view') assert.ok((await c.release(card)).ok);
    if (change === 'view') {
      c.view(card);
      assert.equal(c.get(sky).reason, 'view');
    }
    if (change === 'busy') busy = true;
    if (change === 'writing') c.holdCommand(card, c.get(sky).generation);
    if (change === 'switched') c.select(other);
    if (change === 'hidden') events.document.hidden = true;
    const current = structuredClone(card);
    if (change === 'route') current.host = '192.168.1.52';
    if (change === 'different boot') current.validatedBootId = current.readiness.bootId = 'other';
    if (change === 'different piece') current.readiness.projectId = 'other';
    if (change === 'different head') current.readiness.projectHead = 'b'.repeat(64);
    c.advance(3083);
    const stored = memory.getItem(key);
    const result = await c.request(current, { editor: true, screen: 'Layout', currentEdit: () => true });
    assert.equal(result.ok, change === 'none', change);
    if (result.ok) assert.equal(JSON.parse(memory.getItem(key)).generation, original.generation + 1);
    else assert.equal(memory.getItem(key), stored, change);
    assert.deepEqual(c.sent, [], change);
  }
});

test('an edit just before the deferred expiry of a local save keeps the same grant alive', async () => {
  const shared = storage();
  const c = bench({ storage: shared });
  const tree = link(status(sky, { capabilities: {} }));
  const expires = () => JSON.parse(shared.getItem('lw_card_controller_v1:' + sky)).expiresAt;
  let clock = 1000;
  const tick = ms => { c.advance(ms - clock); clock = ms; };
  tick(2287);
  c.select(tree);
  await c.request(tree, { screen: 'Wiring', save: true });
  const original = c.get(sky).generation;
  tick(6798);
  c.select(link(status(spirit)));
  tick(7298);
  await c.renew(sky);
  tick(12298);
  await c.renew(sky);
  tick(14887);
  c.select(tree);
  c.headers(tree, { layoutRead: true });
  tick(16182);
  assert.equal(c.get(sky).reason, 'save');
  assert.equal(expires(), 17287, 'opening the layout never renews control');
  tick(16354);
  assert.ok((await c.request(tree, { screen: 'Layout', editor: true })).ok);
  assert.equal(c.get(sky).reason, 'tap');
  tick(17339);
  c.observe(tree);
  assert.equal(c.canControl(tree), true);
  assert.equal(c.get(sky).generation, original);
  assert.equal(expires(), 31354);
  assert.deepEqual(c.sent, []);
});

test('a deferred edit cannot promote a grant lost or superseded while waiting for the browser lock', async t => {
  for (const condition of ['expired', 'rival', 'busy', 'hidden', 'new boot', 'new project', 'switched back']) {
    await t.test(condition, async () => {
      const shared = storage();
      const events = { document: { hidden: false } };
      const target = link(status(sky, { capabilities: {} }));
      const elsewhere = link(status(spirit));
      let busy = false;
      let interrupt;
      const c = bench({ storage: shared, events, blocked: () => busy, locks: {
        request: async (key, options, grant) => { if (interrupt) await interrupt(); return grant({}); },
      } });
      c.select(target);
      await c.request(target, { save: true });
      c.select(elsewhere);
      c.advance(10000);
      await c.renew(sky);
      c.advance(4000);
      c.select(target);
      interrupt = async () => {
        if (condition === 'expired') c.advance(1001);
        if (condition === 'rival') {
          const rival = bench({ storage: shared, tabId: 'b' });
          rival.advance(14000);
          assert.ok((await rival.request(target, { take: true })).ok);
        }
        if (condition === 'busy') busy = true;
        if (condition === 'hidden') events.document.hidden = true;
        if (condition === 'new boot') c.select(link({ ...target.readiness, bootId: 'second' }));
        if (condition === 'new project') c.select(link({ ...target.readiness, projectId: 'replacement' }));
        if (condition === 'switched back') { c.select(elsewhere); c.select(target); }
      };
      const result = await c.request(target, { screen: 'Layout', editor: true });
      assert.equal(result.ok, false);
      assert.notEqual(c.get(sky).reason, 'tap');
      const saved = JSON.parse(shared.getItem('lw_card_controller_v1:' + sky));
      assert.equal(saved.owner, condition === 'rival' ? 'b' : 'a');
      if (condition !== 'rival') assert.equal(saved.expiresAt, 16000);
      assert.deepEqual(c.sent, []);
    });
  }
});

test('one still-current edit can claim a fresh generation if the idle deadline falls inside the browser lock wait', async () => {
  for (const change of ['none', 'timer first', 'on time', 'new input', 'rival', 'altered expiry', 'release', 'hidden',
    'busy', 'write', 'route', 'boot', 'project', 'switched back', 'no lock', 'removed']) {
    const memory = storage();
    const events = { document: { hidden: false } };
    const card = link(status(sky, { capabilities: {} }));
    const other = link(status(spirit));
    const key = 'lw_card_controller_v1:' + sky;
    let busy = false;
    let current = true;
    let interrupt;
    let attempts = 0;
    const c = bench({ storage: memory, events, blocked: () => busy, locks: {
      request: async (name, options, grant) => {
        attempts++;
        const waiting = !!interrupt;
        if (waiting) await interrupt();
        return grant(change === 'no lock' && waiting ? null : {});
      },
    } });
    c.select(card);
    assert.ok((await c.request(card, { screen: 'Wiring', save: true })).ok);
    const generation = c.get(sky).generation;
    c.select(other);
    c.advance(10000);
    await c.renew(sky);
    c.advance(2800);
    c.select(card);
    c.advance(2100);
    const before = JSON.parse(memory.getItem(key));
    let held;
    interrupt = async () => {
      interrupt = null;
      if (change === 'rival') memory.setItem(key, JSON.stringify({ ...before, owner: 'b', generation: 2, expiresAt: 30600 }));
      if (change === 'altered expiry') memory.setItem(key, JSON.stringify({ ...before, expiresAt: before.expiresAt + 1 }));
      if (change === 'removed') memory.removeItem(key);
      if (change === 'release') await c.release(card);
      if (change === 'hidden') events.document.hidden = true;
      if (change === 'busy') busy = true;
      if (change === 'write') c.holdCommand(card, generation);
      if (change === 'route') c.select({ ...card, host: '192.168.1.52' });
      if (change === 'boot') c.select(link({ ...card.readiness, bootId: 'next' }));
      if (change === 'project') c.select(link({ ...card.readiness, projectId: 'other' }));
      if (change === 'switched back') { c.select(other); c.select(card); }
      if (change === 'new input') current = false;
      c.advance(change === 'on time' ? 95 : 125);
      if (change === 'timer first') await c.renew(sky);
      held = memory.getItem(key);
    };
    const result = await c.request(card, { screen: 'Layout', editor: true, currentEdit: () => current });
    const fresh = change === 'none' || change === 'timer first';
    assert.equal(result.ok, fresh || change === 'on time', change);
    if (result.ok) {
      const saved = JSON.parse(memory.getItem(key));
      assert.equal(saved.generation, before.generation + (fresh ? 1 : 0), change);
      assert.equal(c.get(sky).generation, generation + (fresh ? 2 : 0), change);
      assert.equal(c.get(sky).reason, 'tap', change);
      assert.equal(c.canControl(card), true, change);
      assert.equal(attempts, 2, 'one initial lock, one for the fresh input');
    } else {
      assert.equal(memory.getItem(key), held, change);
      assert.notEqual(c.get(sky).reason, 'tap', change);
    }
    assert.deepEqual(c.sent, []);
  }
});

test('waiting for a browser lock cannot extend a local lease beyond its control deadline', async () => {
  const shared = storage();
  const c = bench({ storage: shared, locks: {
    request: async (name, options, grant) => { c.advance(15); return grant({}); },
  } });
  const tree = link(status(sky, { capabilities: {}, controller: undefined }));
  c.select(tree);
  assert.ok((await c.request(tree, { save: true })).ok);
  c.select(link(status(spirit)));
  c.advance(10000);
  await c.renew(sky);
  c.advance(4000);
  c.select(tree);
  c.advance(987);
  await c.renew(sky);
  assert.equal(c.canControl(tree), false);
  assert.equal(JSON.parse(shared.getItem('lw_card_controller_v1:' + sky)).expiresAt, 16000);
  c.advance(100);
  c.observe(tree);
  assert.equal(c.get(sky).state, 'free');
});

test('a browser lock granted past the deadline cannot leave a phantom owner', async () => {
  const shared = storage();
  const c = bench({ storage: shared, locks: {
    request: async (name, options, grant) => { c.advance(15001); return grant({}); },
  } });
  const tree = link(status(sky, { capabilities: {}, controller: undefined }));
  c.select(tree);
  assert.equal((await c.request(tree, { save: true })).ok, false);
  assert.equal(c.canControl(tree), false);
  assert.equal(shared.getItem('lw_card_controller_v1:' + sky), null);
});

test('an explicit draft, released grant, missed active timer or rival must not become a free idle return', async () => {
  for (const action of ['view', 'release', 'active', 'disconnect', 'returned', 'rival', 'busy', 'writing', 'unconfirmed']) {
    const shared = storage();
    const c = bench({ storage: shared });
    const target = link(status(sky, { capabilities: {}, controller: undefined }));
    c.select(target);
    if (action === 'view') c.view(target);
    else await c.request(target, { screen: 'Layout' });
    if (action === 'busy') await c.setTest(target, true);
    if (action === 'writing') c.holdCommand(target, c.get(sky).generation);
    if (action === 'release') await c.release(target);
    if (action === 'disconnect') c.select(null);
    else if (action !== 'active') c.select(link(status(spirit)));
    if (action === 'returned') c.select(target);
    if (action === 'rival') {
      const other = bench({ tabId: 'b', storage: shared });
      await other.request(target, { take: true });
    }
    if (action === 'unconfirmed') shared.removeItem('lw_card_controller_v1:' + sky);
    c.advance(15001);
    c.select(target);
    assert.equal(c.get(sky).state, 'view', action);
    assert.equal((await c.request(target, { screen: 'Layout', editor: true })).ok, false, action);
    assert.equal(c.canControl(target), false, action);
  }
});

test('a legacy card cannot turn a project title into the hardware name', () => {
  const c = bench();
  c.observe(link(status(sky, { cardName: 'Legacy Tree', capabilities: {} })));
  assert.equal(c.rows()[0].name, '');
});

test('a group is retained only after acceptance and only while its own panel remains open', async () => {
  const c = bench();
  const target = link();
  c.select(target);
  const session = new AbortController();
  await c.request(target, { group: true, screen: 'All together' });
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 1);
  c.note(target, 'All together', { groupSignal: session.signal, source: 'Fire' });
  await c.renew(sky);
  assert.equal(c.sent.length, 2);
  assert.equal(c.rows()[0].source, 'Fire');
  session.abort();
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.sent.length, 2);
  c.advance(11000);
  await c.renew(sky);
  assert.equal(c.canControl(target), false);
});

test('a competing controller can refuse the last group heartbeat without triggering another claim', async () => {
  const actions = [];
  const c = bench({ request: async (target, body) => {
    actions.push([body.action, body.expectedGeneration]);
    const claimed = body.action === 'claim';
    return { ok: claimed, cardId: target.id, bootId: target.bootId, reason: claimed ? '' : 'controller-held',
      controller: { ...free, active: true, generation: claimed ? 1 : 2, expiresInMs: 15000,
        label: claimed ? 'Here' : 'Other window', screen: claimed ? 'All together' : 'Patterns' } };
  } });
  const first = new AbortController();
  const next = new AbortController();
  const target = link();
  await c.request(target, { group: true });
  c.note(target, 'All together', { groupSignal: first.signal });
  first.abort();
  c.advance(10000);
  await c.renew(sky);
  c.advance(3200);
  c.note(target, 'All together', { groupSignal: first.signal });
  assert.deepEqual(actions, [['claim', 0]]);
  c.note(target, 'All together', { groupSignal: next.signal, source: 'Fire' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(c.canControl(target), false);
  assert.equal(c.get(sky).label, 'Other window');
  c.note(target, 'All together', { groupSignal: next.signal, source: 'Fire' });
  await c.renew(sky);
  assert.deepEqual(actions, [['claim', 0], ['renew', 1]]);
});

test('a denied release during a newly busy job leaves the matching active lease intact', async () => {
  const c = bench({ request: async (target, body) => {
    const refused = body.action === 'release';
    return { ok: !refused, reason: refused ? 'controller-busy' : '', cardId: target.id, bootId: target.bootId,
      controller: { ...free, active: true, generation: 1, expiresInMs: 10000, busy: refused } };
  } });
  await c.request(link());
  assert.equal((await c.release(link())).reason, 'controller-busy');
  assert.equal(c.canControl(link()), true);
  assert.equal(c.get(sky).busy, true);
  c.advance(11000);
  assert.equal(c.canControl(link()), false);
});

test('a failed group reservation can be offered after a genuinely fresh free response', async () => {
  const c = bench({ request: async () => ({ ok: false, reason: 'controller-busy' }) });
  await c.request(link(), { group: true });
  c.observe(link());
  assert.equal(c.get(sky).state, 'free');
  assert.equal(c.canControl(link()), false);
});

test('source follows the accepted picture on the next renewal without an extra command or rolling back a newer picture', async () => {
  const c = bench();
  const target = link();
  c.select(target);
  await c.request(target, { screen: 'Layout' });
  c.note(target, 'Layout', { source: 'Whole piece · Plasma' });
  assert.equal(c.sent.length, 1);
  const pending = c.renew(sky);
  c.note(target, 'Patterns', { source: 'TEST · GPIO 16 Forge over Fire' });
  await pending;
  assert.equal(c.get(sky).screen, 'Patterns');
  assert.equal(c.get(sky).source, 'TEST · GPIO 16 Forge over Fire');
  assert.equal(c.sent[1].source, 'Whole piece · Plasma');
  await c.renew(sky);
  assert.equal(c.sent[2].source, c.get(sky).source);
  assert.equal(c.sent[2].screen, 'Patterns');
  await c.setTest(target, true, 'Check colors');
  assert.equal(c.sent[3].source, '');
  assert.equal(c.get(sky).source, '');
  assert.deepEqual(c.sent.map(row => row.action), ['claim', 'renew', 'renew', 'renew']);
});

test('source reaches a viewer through a fresh card report, clears on a new grant and accepts older replies', async () => {
  const c = bench();
  const source = 'Timeline · ' + '✨'.repeat(26);
  const owner = { ...free, label: 'Visitor', screen: 'Layout', source, active: true, generation: 2, expiresInMs: 10000 };
  const target = link(status(sky, { controller: owner }));
  c.observe(target);
  assert.equal(c.get(sky).source, source);
  c.sight({ ...status(spirit, { controller: owner }), reachable: true, host: '192.168.1.51' });
  assert.deepEqual(c.rows().map(row => row.source), [source, source]);
  assert.equal(c.sent.length, 0);
  await c.request(target, { take: true, screen: 'Patterns' });
  assert.equal(c.get(sky).source, '');
  assert.equal(c.sent[0].source || '', '');
  c.observe(link(status(sky, { controller: { ...owner, source: undefined, generation: 4 } })));
  assert.equal(c.get(sky).state, 'other');
  assert.equal(c.get(sky).source, '');
});

test('source survives a 3500 same-browser renewal and clears when the owner releases', async () => {
  const shared = storage();
  const a = bench({ storage: shared });
  const b = bench({ storage: shared, tabId: 'b' });
  const target = link(status(sky, { capabilities: {}, controller: undefined }));
  await a.request(target);
  a.note(target, 'Patterns', { source: 'TEST · Waves' });
  await a.renew(sky);
  b.observe(target);
  assert.equal(b.get(sky).source, 'TEST · Waves');
  assert.equal(b.rows()[0].source, 'TEST · Waves');
  await a.release(target);
  b.observe(target);
  assert.equal(b.get(sky).source, '');
  assert.equal(a.sent.length + b.sent.length, 0);
});

test('source uses only bounded display text, never addresses, raw IDs, credentials or metadata', async () => {
  const c = bench();
  const target = link();
  await c.request(target);
  c.note(target, 'Layout', { source: '💡'.repeat(25) });
  await c.renew(sky);
  assert.equal(c.sent.at(-1).source, '💡'.repeat(24));
  c.note(target, 'Layout', { source: 'Fire\n\x85Glow' });
  await c.renew(sky);
  assert.equal(c.sent.at(-1).source, 'Fire Glow');
  for (const source of [spirit, 'Desk · 192.168.1.51', 'TEST · not-a-public-secret-012345', head, 'token=private',
    'https://example.test/?abc', 'strip-generation-kKf288', 'person@example.test', { name: 'Fire' }]) {
    c.note(target, 'Layout', { source });
    await c.renew(sky);
    assert.equal(c.sent.at(-1).source, '');
  }
});

test('a new owner announcement cannot leave the old label visible in the list', async () => {
  const events = { BroadcastChannel: class { constructor() { events.channel = this; } close() {} postMessage() {} } };
  const c = bench({ events, schedule: true });
  await c.request(link());
  const info = { ...free, label: 'Visitor', screen: 'Patterns', active: true, generation: 2, expiresInMs: 10000 };
  events.channel.onmessage({ data: { id: sky, bootId: 'first', info } });
  assert.equal(c.rows()[0].label, 'Visitor');
  assert.equal(c.rows()[0].owned, false);
  c.close();
});

test('visiting, rechecking and changing tabs never claims either card', () => {
  const c = bench();
  c.observe(link());
  const before = c.get(sky);
  c.observe(link());
  c.observe(link(status(spirit)));
  c.observe(link());
  assert.equal(c.get(sky), before);
  assert.equal(c.get(sky).state, 'free');
  assert.equal(c.canControl(link()), false);
  assert.deepEqual(c.sent, []);
  assert.throws(() => c.headers(link()), { reason: 'controller-required' });
});

test('a late selection claim cannot become current after Sky to Spirit to Sky', async () => {
  let deliver;
  const c = bench({ request: () => new Promise(resolve => { deliver = resolve; }) });
  c.select(link());
  const claim = c.request(link(), { screen: 'Layout' });
  c.select(link(status(spirit)));
  c.select(link());
  deliver({ ok: true, cardId: sky, bootId: 'first',
    controller: { ...free, active: true, generation: 1, expiresInMs: 15000 } });
  assert.equal((await claim).ok, false);
  assert.equal(c.canControl(link()), false);
  assert.equal(c.canControl(link(status(spirit))), false);
});

test('missing controller fields cannot downgrade a known capable boot into local-only control', async () => {
  const c = bench();
  c.observe(link());
  const partial = link(status(sky, { capabilities: {}, controller: undefined }));
  c.observe(partial);
  assert.equal((await c.request(partial)).ok, false);
  assert.equal(c.get(sky).localOnly, false);
  assert.equal(c.canControl(partial), false);
});

test('first edit claims only its card, all control headers match, renew does not change local epoch', async () => {
  const c = bench();
  const target = link();
  c.setLabel('Stage PC');
  c.observe(target);
  const before = c.get(sky).generation;
  assert.equal((await c.request(target, { screen: 'Patterns' })).ok, true);
  const held = c.get(sky);
  assert.equal(c.canControl(target), true);
  assert.equal(c.canControl(link(status(spirit))), false);
  assert.notEqual(held.generation, before);
  assert.equal(held.state, 'owned');
  assert.equal(held.localOnly, false);
  assert.equal(c.sent[0].expectedProjectHead, head);
  assert.equal(c.sent[0].expectedGeneration, 0);
  assert.equal(c.sent[0].label, 'Stage PC · A');
  assert.deepEqual(c.headers(target), {
    'X-Lightweaver-Controller': 'not-a-public-secret-012345',
    'X-Lightweaver-Controller-Generation': '1',
    'X-Lightweaver-Card-Id': sky, 'X-Lightweaver-Boot-Id': 'first',
  });
  c.advance(5000);
  await c.renew(sky);
  assert.equal(c.get(sky).generation, held.generation);
  assert.deepEqual(c.sent.map(row => row.action), ['claim', 'renew']);
  assert.equal((await c.release(target)).ok, true);
  assert.equal(c.canControl(target), false);
  assert.equal(c.get(sky).state, 'view');
  assert.equal((await c.request(target, { screen: 'Patterns' })).ok, false);
  assert.equal(c.sent.length, 3);
});

test('another owner can only be displaced by a deliberate decision against the displayed generation', async () => {
  const c = bench();
  const other = { ...free, active: true, generation: 7, label: 'Show PC', screen: 'Patterns', expiresInMs: 14000 };
  const target = link(status(sky, { controller: other }));
  c.observe(target);
  assert.equal(c.get(sky).state, 'other');
  assert.equal(c.get(sky).label, 'Show PC');
  assert.equal((await c.request(target)).ok, false);
  assert.deepEqual(c.sent, []);
  assert.equal((await c.request(target, { screen: 'Layout', take: true })).ok, true);
  assert.equal(c.sent[0].action, 'take');
  assert.equal(c.sent[0].expectedGeneration, 7);
  c.observe(target); // A poll started before the takeover.
  assert.equal(c.canControl(target), true);
  c.observe(link(status(sky, { controller: { ...other, generation: 9 } })));
  assert.equal(c.canControl(target), false);
  await c.renew(sky);
  assert.equal(c.sent.length, 1);
  assert.throws(() => c.headers(target), { reason: 'controller-held' });
});

test('critical activity, pending joins and a changed identity never grant control', async () => {
  for (const fields of [{ controller: { ...free, busy: true } }, { controller: null },
    { wifi: { transitionPending: true } }, { bootId: '' }, { cardId: 'lw-not-a-real-card' }]) {
    const c = bench();
    const target = link(status(sky, fields));
    c.observe(target);
    assert.equal((await c.request(target, { take: true })).ok, false);
    assert.equal(c.sent.length, 0);
  }
  for (const changed of [{ bootId: 'second' }, { projectHead: 'b'.repeat(64) }, { projectRevision: 2 }]) {
    const c = bench();
    const target = link();
    c.observe(target);
    await c.request(target);
    const next = link(status(sky, changed));
    c.observe(next);
    assert.equal(c.canControl(target), false);
    assert.equal(c.canControl(next), false);
  }
});

test('a late claim, including A to B to A, and a missed heartbeat cannot reacquire control', async () => {
  let resolve;
  const c = bench({ request: () => new Promise(done => { resolve = done; }) });
  const target = link();
  c.observe(target);
  const response = c.request(target);
  await new Promise(done => setImmediate(done));
  c.observe(link(status(sky, { bootId: 'second' })));
  c.observe(target);
  resolve({ ok: true, cardId: sky, bootId: 'first', controller: { ...free, active: true, generation: 1, expiresInMs: 15000 } });
  assert.equal((await response).ok, false);
  assert.equal(c.canControl(target), false);
  const d = bench();
  d.observe(target);
  await d.request(target);
  d.advance(15001);
  assert.equal(d.canControl(target), false);
  await d.renew(sky);
  assert.equal(d.sent.length, 1);
});

test('pagehide retires only the leaving window’s exact 3500 grants before a reload', async () => {
  const shared = storage();
  const events = new EventTarget();
  const a = bench({ events, storage: shared });
  const b = bench({ storage: shared, tabId: 'b' });
  const first = link(status(sky, { capabilities: {}, controller: undefined }));
  const second = link(status(spirit, { capabilities: {}, controller: undefined }));
  await a.request(first);
  await a.request(second);
  await b.request(second, { take: true });
  const old = a.get(sky).generation;
  events.dispatchEvent(new Event('pagehide'));
  assert.equal(a.canControl(first), false);
  assert.notEqual(a.get(sky).generation, old);
  assert.equal(b.canControl(second), true);
  const next = bench({ storage: shared, tabId: 'new document' });
  next.observe(first);
  assert.equal(next.get(sky).state, 'free');
  assert.deepEqual(next.sent, []);
  assert.equal((await a.request(first, { take: true })).ok, false);
  events.dispatchEvent(new Event('pageshow'));
  assert.equal((await a.request(first)).ok, false);
  assert.equal((await next.request(first)).ok, true);
  events.dispatchEvent(new Event('pagehide'));
  assert.equal(next.canControl(first), true);
});

function legacyConfig(locks) {
  const shared = storage(), events = new EventTarget();
  let saving = false;
  const first = bench({ events, storage: shared, blocked: () => saving, locks });
  const next = bench({ storage: shared, tabId: 'fresh document' });
  const before = link(status(sky, {
    app: 'Lightweaver', ok: true, provisioningContractVersion: 1, buildId: 'old-card', firmwareVersion: '1.0.0',
    commandReady: true, outputReady: true, runtimePhase: 'ready', knownGoodProject: true,
    capabilities: {}, controller: undefined, projectHead: '', projectRevision: 0,
  }));
  const config = { piece: { id: 'tree' }, projectRevision: 1, projectFingerprint: 'b'.repeat(64) };
  const after = link({ ...before.readiness, projectRevision: 1, projectFingerprint: config.projectFingerprint });
  return { shared, events, first, next, before, after,
    async save() {
      assert.equal((await first.request(before)).ok, true);
      first.accepted(before, first.get(sky).generation, '/api/config', config);
    },
    saving: () => { saving = true; },
    hide: () => events.dispatchEvent(new Event('pagehide')),
  };
}

// The five-second heartbeat has asked for the browser lock, but the page
// leaves before Chrome delivers it. No request has gone to a card.
async function heldLocalRenewal(pendingConfig = false) {
  const locks = {};
  const setup = legacyConfig(locks);
  const { first, next, before, after } = setup;
  await setup.save();
  first.select(pendingConfig ? before : after);
  first.advance(5000);
  next.advance(5000);
  const key = 'lw_card_controller_v1:' + sky;
  let resume;
  locks.request = (name, options, change) => {
    assert.equal(name, key);
    return new Promise(resolve => { resume = () => resolve(change({})); });
  };
  const heartbeat = first.renew(sky);
  assert.ok(resume);
  return { ...setup, key, async finish() {
    resume();
    assert.equal((await heartbeat).reason, 'controller-changed');
  } };
}

test('a reload during local renewal retires the idle grant without transferring or rewriting it', async () => {
  for (const pending of [false, true]) {
    const { shared, first, next, before, after, key, hide, finish } = await heldLocalRenewal(pending);
    const grant = shared.getItem(key);
    hide();
    assert.equal(shared.getItem(key), grant);
    if (pending) {
      next.observe(before);
      assert.equal((await next.request(before, { group: true })).ok, false);
    }
    next.observe(after);
    assert.equal(next.get(sky).state, 'free');
    assert.equal(next.canControl(after), false);
    assert.equal(shared.getItem(key), grant);
    assert.equal((await next.request(after, { group: true })).ok, true);
    const current = shared.getItem(key);
    assert.equal(JSON.parse(current).generation, JSON.parse(grant).generation + 1);
    await finish();
    assert.equal(shared.getItem(key), current);
    assert.equal(first.canControl(after), false);
    assert.equal(next.canControl(after), true);
    assert.deepEqual([...first.sent, ...next.sent], []);
  }
});

test('pagehide during local renewal cannot retire a rival, stale generation, busy card, write or command', async () => {
  for (const reason of ['rival', 'generation', 'busy', 'save', 'command', 'interrupted']) {
    const { first, next, after, key, hide, finish, shared, saving } = await heldLocalRenewal();
    const grant = JSON.parse(shared.getItem(key));
    if (reason === 'rival') grant.owner = 'another tab';
    if (reason === 'generation') grant.generation++;
    if (reason === 'busy') grant.busy = true;
    if (reason === 'save') saving();
    if (reason === 'command') first.holdCommand(after, first.get(sky).generation);
    if (reason === 'interrupted') first.holdCommand(after, first.get(sky).generation)(true);
    shared.setItem(key, JSON.stringify(grant));
    hide();
    await finish();
    assert.equal(shared.getItem('lw_retired_controller_v1:' + sky), null, reason);
    assert.deepEqual(JSON.parse(shared.getItem(key)), grant);
    next.observe(after);
    assert.equal((await next.request(after, { group: true })).ok, false, reason);
  }
});

test('pagehide keeps firmware renewal and pending activation guarded', async () => {
  for (const activation of [false, true]) {
    const events = new EventTarget();
    const c = bench({ events });
    const current = link();
    await c.request(current);
    if (activation) c.holdActivation(current, c.get(sky).generation, { activationId: 'one' })({ delivery: 'unknown' });
    const heartbeat = c.renew(sky);
    events.dispatchEvent(new Event('pagehide'));
    assert.equal((await heartbeat).ok, false);
    assert.deepEqual(c.sent.map(body => body.action), activation ? ['claim'] : ['claim', 'renew']);
  }
});

test('an idle 3500 save followed by reload retires only on the expected ready config, without taking control', async () => {
  const { first, next, before, after, save, hide } = legacyConfig();
  await save();
  next.observe(after);
  assert.equal(next.get(sky).state, 'other');
  assert.equal((await next.request(after)).ok, false);
  hide();
  for (const invalid of [
    before.readiness, { ...after.readiness, projectRevision: 2 }, { ...after.readiness, projectId: 'another' },
    { ...after.readiness, projectFingerprint: 'c'.repeat(64) }, { ...after.readiness, projectHead: head },
    { ...after.readiness, buildId: 'changed' }, { ...after.readiness, commandReady: false },
    { ...after.readiness, safeMode: true }, { ...after.readiness, wiringProbation: { active: true } },
    { ...after.readiness, provisionalSetup: true }, { ...after.readiness, hasCandidate: true },
  ]) {
    next.observe(link(invalid));
    assert.equal((await next.request(link(invalid))).ok, false);
  }
  assert.equal(first.canControl(before), false);
  next.observe(after);
  assert.equal(next.get(sky).state, 'free');
  assert.equal(next.canControl(after), false);
  assert.deepEqual(next.sent, []);
  assert.equal((await next.request(after, { save: true })).ok, true);
});

test('a reload before the next config poll never interrupts a held write, command, test or newer holder', async () => {
  for (const job of ['save', 'command', 'test', 'newer']) {
    const { first, next, before, after, shared, save, saving, hide } = legacyConfig();
    const other = bench({ storage: shared, tabId: 'other' });
    await save();
    if (job === 'save') saving();
    if (job === 'command') first.holdCommand(before, first.get(sky).generation);
    if (job === 'test') assert.equal((await first.setTest(before, true)).ok, true);
    if (job === 'newer') assert.equal((await other.request(after, { take: true })).ok, true);
    hide();
    next.observe(after);
    assert.equal((await next.request(after)).ok, false, job);
    if (job === 'newer') assert.equal(other.canControl(after), true);
  }
});

test('a read-only list clears the departed owner only for a fresh confirmed config', async () => {
  const { before, after, next, save, hide } = legacyConfig();
  await save();
  hide();
  const sight = target => next.sight({ ...target.readiness, host: target.host, reachable: true });
  sight(before);
  assert.ok(next.rows()[0].label);
  sight(after);
  assert.equal(next.rows()[0].label, '');
  assert.equal(next.canControl(after), false);
  assert.deepEqual(next.sent, []);
});

test('an interrupted command stays protected only for its original grant even with a later renewal', async () => {
  const c = bench();
  const current = link();
  c.select(current);
  await c.request(current);
  const finish = c.holdCommand(current, c.get(sky).generation);
  finish(true);
  c.advance(5000);
  await c.renew(sky);
  assert.equal((await c.release(current)).reason, 'controller-busy');
  c.advance(10001);
  assert.equal((await c.release(current)).ok, true);
});

test('pagehide preserves a busy test and active save until their guards expire', async () => {
  const shared = storage();
  const events = new EventTarget();
  let saving = false;
  const c = bench({ events, storage: shared, blocked: id => saving && id === sky });
  const worker = bench({ storage: shared, tabId: 'b' });
  const first = link(status(sky, { capabilities: {}, controller: undefined }));
  const second = link(status(spirit, { capabilities: {}, controller: undefined }));
  await c.request(first);
  await c.setTest(second, true);
  saving = true;
  events.dispatchEvent(new Event('pagehide'));
  assert.equal(c.canControl(first), false);
  assert.equal(c.canControl(second), false);
  assert.equal((await worker.request(first)).ok, false);
  assert.equal((await worker.request(second, { take: true })).ok, false);
  worker.advance(15001);
  assert.equal((await worker.request(first)).ok, true);
  assert.equal((await worker.request(second)).ok, true);
});

test('pagehide releases direct firmware control only once, tied to the original boot, grant and project', async () => {
  const events = new EventTarget();
  const calls = [];
  const c = bench({ events, request: undefined });
  const target = link();
  await c.request(target, { fetchImpl: async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return Response.json({ ok: true, cardId: sky, bootId: target.validatedBootId,
      controller: { ...free, active: true, generation: 1, expiresInMs: 12000 } });
  } });
  events.dispatchEvent(new Event('visibilitychange'));
  assert.equal(calls.length, 1);
  events.dispatchEvent(new Event('pagehide'));
  events.dispatchEvent(new Event('pagehide'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.action, 'release');
  assert.equal(calls[1].body.cardId, sky);
  assert.equal(calls[1].body.bootId, target.validatedBootId);
  assert.equal(calls[1].body.expectedProjectHead, head);
  assert.equal(calls[1].body.expectedGeneration, 1);
  assert.equal(calls[1].body.controllerId, calls[0].body.controllerId);
  assert.equal(calls[1].init.keepalive, true);
  assert.equal(calls[1].init.redirect, 'error');
  assert.equal(calls[1].init.credentials, 'omit');
  assert.equal(c.canControl(target), false);
});

test('pagehide leaves a command already posted to a card protected until the lease expires', async () => {
  const events = new EventTarget();
  const c = bench({ events });
  const current = link();
  await c.request(current);
  const end = c.holdCommand(current, c.get(sky).generation);
  events.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(c.sent.map(body => body.action), ['claim']);
  assert.equal(c.canControl(current), false);
  end();
});

test('pagehide invalidates a pending grant even when the document returns before its reply', async () => {
  const events = new EventTarget();
  let finish;
  const c = bench({ events, request: () => new Promise(resolve => { finish = resolve; }) });
  const pending = c.request(link());
  events.dispatchEvent(new Event('pagehide'));
  events.dispatchEvent(new Event('pageshow'));
  finish({ ok: true, cardId: sky, bootId: 'first',
    controller: { ...free, active: true, generation: 1, expiresInMs: 12000 } });
  assert.equal((await pending).ok, false);
  assert.equal(c.canControl(link()), false);
});

test('3500 local-only control is exclusive across same-profile tabs, even on a host alias', async () => {
  const shared = storage();
  const a = bench({ storage: shared });
  const b = bench({ storage: shared, tabId: 'b', controllerId: 'other-private-1234567' });
  const target = link(status(sky, { capabilities: {}, controller: undefined }));
  const alias = { ...target, host: 'lightweaver.local' };
  a.observe(target);
  b.observe(alias);
  assert.equal((await a.request(target)).ok, true);
  b.observe(alias);
  assert.equal(b.get(sky).localOnly, true);
  assert.equal((await b.request(alias)).ok, false);
  assert.equal((await b.request(alias, { take: true })).ok, true);
  assert.equal(a.canControl(target), false);
  assert.equal((await a.release(target)).ok, false);
  assert.equal(b.canControl(alias), true);
  assert.deepEqual(b.headers(alias), {});
  assert.equal(a.sent.length + b.sent.length, 0);
});

test('custom labels keep distinct window suffixes within 48 UTF-8 bytes', async () => {
  const shared = storage();
  const first = bench({ storage: shared, tabId: 'window-bed1' });
  first.setLabel('💡'.repeat(19));
  const second = bench({ storage: shared, tabId: 'window-ea12' });
  await first.request(link());
  await second.request(link());
  assert.match(first.sent[0].label, / · BED1$/);
  assert.match(second.sent[0].label, / · EA12$/);
  assert.ok(Buffer.byteLength(first.sent[0].label, 'utf8') <= 48);
  assert.equal(first.getLabel(), second.getLabel());
});

test('a local Take cannot evict the next window after an unseen release and new claim', async () => {
  const shared = storage();
  const a = bench({ storage: shared, tabId: 'first' });
  const b = bench({ storage: shared, tabId: 'second' });
  const c = bench({ storage: shared, tabId: 'third' });
  const target = link(status(sky, { capabilities: {}, controller: undefined }));
  await a.request(target);
  b.observe(target);
  await a.release(target);
  assert.equal((await c.request(target)).ok, true);
  assert.equal((await b.request(target, { take: true })).ok, false);
  assert.equal(c.canControl(target), true);
  assert.equal(b.get(sky).label, c.get(sky).label);
  assert.equal((await b.request(target, { take: true })).ok, true);
  assert.equal(c.canControl(target), false);
});

test('a same-origin viewer remains blocked by an active test even after another status read', async () => {
  const shared = storage();
  const a = bench({ storage: shared, tabId: 'first' });
  const b = bench({ storage: shared, tabId: 'second' });
  const target = link(status(sky, { capabilities: {}, controller: undefined }));
  await a.setTest(target, true, 'Wiring');
  b.observe(target);
  assert.equal((await b.request(target, { take: true })).reason, 'controller-busy');
  await a.setTest(target, false, 'Layout');
  b.observe(target);
  assert.equal((await b.request(target, { take: true })).ok, true);
});

test('group, test and save grants do not start an editor until a real edit', async () => {
  for (const reason of ['group', 'save', 'test']) {
    const c = bench();
    await c.request(link(), { [reason]: true });
    assert.equal(c.get(sky).reason, reason);
    const epoch = c.get(sky).generation;
    await c.request(link(), { editor: true, screen: 'Layout' });
    assert.equal(c.get(sky).reason, 'tap');
    assert.equal(c.get(sky).generation, epoch);
    assert.equal(c.sent.length, 1);
  }
});

test('a zero-time controller pinned by a critical job is busy, never eligible', async () => {
  const c = bench();
  const pinned = { ...free, label: 'Desk', screen: 'Wiring', active: true, generation: 2, busy: true, expiresInMs: 0 };
  const target = link(status(sky, { controller: pinned }));
  c.observe(target);
  assert.equal(c.get(sky).state, 'busy');
  assert.equal(c.get(sky).label, 'Desk');
  assert.equal((await c.request(target, { take: true })).ok, false);
  assert.equal(c.canControl(target), false);
});

test('a draft stays a draft while an incumbent renews, and the label stays visible', async () => {
  const c = bench();
  const other = { ...free, label: 'Desk', screen: 'Layout', active: true, generation: 2, expiresInMs: 12000 };
  const target = link(status(sky, { controller: other }));
  c.observe(target);
  c.view(target);
  c.observe(target);
  assert.equal(c.get(sky).state, 'view');
  assert.equal(c.get(sky).label, 'Desk');
  assert.equal((await c.request(target)).ok, false);
});

test('a verified config on a card with no offline copy can use the config fingerprint as its reported head', async () => {
  const c = bench();
  const before = link(status(sky, { projectHead: '', projectId: '', projectFingerprint: '' }));
  await c.request(before);
  const installed = { piece: { id: 'other' }, projectRevision: 2, projectFingerprint: 'f'.repeat(64) };
  const after = link(status(sky, { projectId: installed.piece.id, projectRevision: 2, projectFingerprint: installed.projectFingerprint,
    projectHead: installed.projectFingerprint, controller: { ...free, active: true, generation: 1, expiresInMs: 9400 } }));
  c.accepted(before, c.get(sky).generation, '/api/config', installed);
  c.observe(after);
  assert.equal(c.canControl(after), true);
  assert.equal(c.canControl(before), false);
});

function linkedTransport(id, fields = {}) {
  const target = link(status(id, fields));
  const seen = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const payload = init.body ? JSON.parse(init.body) : null;
    seen.push({ path, payload, headers: new Headers(init.headers) });
    const controller = { ...free, active: payload?.action !== 'release', expiresInMs: 15000,
      generation: (payload?.expectedGeneration || 0) + 1 };
    return { ok: true, json: async () => ({ ok: true, cardId: id, bootId: target.validatedBootId, controller, capability: 'owner' }) };
  };
  const authority = createTransportAuthority({ transport: 'direct-lna', host: target.host,
    status: target.readiness, card: target.card, link: { getState: () => target }, fetchImpl });
  observeCardController(target);
  return { target, seen, fetchImpl, authority };
}

test('viewer requests cannot silently claim for previews, streams, or capability renewals', async () => {
  const { authority, seen } = linkedTransport('lw-aaaaaaaaaaaa');
  await authority.request('/api/status');
  for (const path of ['/api/control', '/api/stream/start', '/api/owner/capability']) {
    await assert.rejects(authority.request(path, { method: 'POST', body: {} }), { reason: 'controller-required' });
  }
  assert.deepEqual(seen.map(r => r.path), ['/api/status']);
});

test('a deliberate install claims only a free card and every protected request is fenced by that generation', async () => {
  const id = 'lw-bbbbbbbbbbbb';
  const { target, seen, authority } = linkedTransport(id);
  await authority.request('/api/config', { method: 'POST', body: { piece: { id: 'tree' } } });
  assert.equal(seen[0].path, '/api/controller');
  assert.equal(seen[0].payload.action, 'claim');
  await authority.issueOwnerCapability({ commissioningProof: 'deliberate' });
  await authority.request('/api/stream/start', { method: 'POST', body: {} });
  await authority.request('/api/projects/list', { headers: { 'X-Lightweaver-Capability': 'owner' } });
  assert.equal(seen.length, 5);
  for (const { headers } of seen.slice(1)) {
    assert.equal(headers.get('X-Lightweaver-Controller'), seen[0].payload.controllerId);
    assert.equal(headers.get('X-Lightweaver-Controller-Generation'), '1');
    assert.equal(headers.get('X-Lightweaver-Card-Id'), id);
    assert.equal(headers.get('X-Lightweaver-Boot-Id'), 'first');
  }
  const replacement = { ...free, active: true, generation: 2, expiresInMs: 11000, label: 'Worker' };
  observeCardController({ ...target, readiness: { ...target.readiness, controller: replacement } });
  assert.equal(authority.ownerCapability, '');
  await assert.rejects(authority.request('/api/config', { method: 'POST' }), { reason: 'controller-held' });
  assert.equal(seen.length, 5);
});

test('a delayed frame cannot exchange a stale header for a fresh permission', async () => {
  const { target, fetchImpl, seen, authority } = linkedTransport('lw-cccccccccccc');
  await requestCardControl(target, { fetchImpl });
  const old = { 'X-Lightweaver-Controller-Generation': '0' };
  await assert.rejects(authority.request('/api/stream/frame', { method: 'POST', headers: old }),
    { reason: 'controller-changed' });
  await assert.rejects(authority.request('/api/stream/frame', { method: 'POST', headers: new Headers(old) }),
    { reason: 'controller-changed' });
  assert.equal(seen.length, 1);
  observeCardController({ ...target, readiness: { ...target.readiness, controller: { ...free, generation: 2 } } });
});

const countSetup = { piece: { id: 'count' }, provisional: true, projectRevision: 2, projectFingerprint: 'c'.repeat(16) };

test('only first setup pauses a due heartbeat during the config POST and a refusal restores it', async () => {
  for (const result of ['installed', 'refused', 'staged', 'no reboot', 'lost', 'restarting']) {
    const c = bench();
    const before = link(status(sky, { knownGoodProject: result === 'installed' }));
    c.select(before);
    await c.request(before);
    const generation = c.get(sky).generation;
    const finish = holdConfigCommand({ holdCommand: options => c.holdCommand(before, generation, options) });
    c.advance(5000);
    await c.renew(sky);
    if (result === 'installed') {
      assert.equal(c.sent.at(-1).action, 'renew');
      finish({ ok: true });
      continue;
    }
    assert.deepEqual(c.sent.map(r => r.action), ['claim'], result);
    const receipt = { refused: { status: 409 }, staged: { ok: true, state: 'staged' },
      'no reboot': { ok: true, requiresReboot: false }, restarting: { ok: true, requiresReboot: true } }[result];
    if (receipt?.ok) c.accepted(before, generation, '/api/config', countSetup, receipt);
    finish(receipt);
    if (result === 'lost' || result === 'restarting') {
      assert.deepEqual(c.sent.map(r => r.action), ['claim']);
      c.observe(link({ ...before.readiness, controller: { ...free, active: true, generation: 1, expiresInMs: 9000 } }));
    }
    assert.deepEqual(c.sent.map(r => r.action), result === 'restarting' ? ['claim'] : ['claim', 'renew'], result);
  }
});

test('when a required restart never happens, expiry leaves the same boot available for a deliberate retry', async () => {
  const c = bench();
  const before = link();
  c.select(before);
  await c.request(before);
  c.accepted(before, c.get(sky).generation, '/api/config', countSetup, { ok: true, requiresReboot: true });
  c.advance(15001);
  await c.renew(sky);
  const sameBoot = link(status(sky, { controller: { ...free, generation: 2 } }));
  c.observe(sameBoot);
  assert.equal(c.canControl(sameBoot), false);
  assert.deepEqual(c.sent.map(r => r.action), ['claim']);
  assert.ok((await c.request(sameBoot, { take: true })).ok);
  assert.deepEqual(c.sent.map(r => r.action), ['claim', 'claim']);
});

test('an accepted count save cannot renew the departing boot while its reboot reply is missing', async () => {
  const c = bench();
  const before = link(status(sky, { projectId: '', projectFingerprint: '', projectHead: '', knownGoodProject: false }));
  const other = link(status(spirit));
  c.select(before);
  await c.request(before);
  await c.request(other, { group: true });
  c.note(other, 'All together', { groupSignal: new AbortController().signal });
  const generation = c.get(sky).generation;
  c.accepted(before, generation, '/api/config', countSetup, { ok: true, requiresReboot: true });
  assert.throws(() => c.headers(before), { reason: 'controller-busy' });
  // The board has restarted by itself. No status from its new boot yet.
  c.advance(5000);
  await c.renew(sky);
  assert.deepEqual(c.sent.map(r => r.action), ['claim', 'claim']);
  assert.equal((await c.renew(spirit)).ok, true, 'the other card renews normally');
  const setup = { projectId: 'count', projectRevision: 2, projectFingerprint: countSetup.projectFingerprint,
    projectHead: countSetup.projectFingerprint, provisionalSetup: true };
  const delayed = link(status(sky, { ...setup, controller: { ...free, active: true, generation: 1, expiresInMs: 9000 } }));
  c.observe(delayed);
  c.advance(5000);
  await c.renew(sky);
  assert.equal((await c.release(delayed)).ok, false);
  assert.equal((await c.setTest(delayed, false)).ok, false);
  assert.equal((await c.request(delayed, { take: true })).ok, false);
  const fresh = link(status(sky, { ...setup, bootId: 'next' }));
  c.select(fresh);
  assert.equal(c.get(sky).state, 'free');
  assert.deepEqual(c.sent.filter(r => r.cardId === sky).map(r => r.action), ['claim']);
  assert.ok((await c.request(fresh, { screen: 'Count lights' })).ok);
  c.accepted(before, generation, '/api/reboot', {}, { ok: true });
  c.accepted(before, generation, '/api/config', countSetup, { ok: true, requiresReboot: true });
  assert.ok((await c.renew(sky)).ok);
  assert.equal(c.sent.at(-1).bootId, 'next');
});

test('only a successful current config requiring a restart can defer control', async () => {
  for (const receipt of [
    { ok: false, requiresReboot: true }, { ok: true, requiresReboot: false }, { ok: true },
    { ok: true, requiresReboot: true, requiresConfirmation: true },
    { ok: true, state: 'staged', requiresReboot: true }, { ok: true, requiresReboot: true, bootId: 'previous' },
    { ok: true, requiresReboot: true, cardId: spirit },
  ]) {
    const c = bench();
    const original = link();
    c.select(original);
    await c.request(original);
    c.accepted(original, c.get(sky).generation, '/api/config', countSetup, receipt);
    c.advance(5000);
    assert.ok((await c.renew(sky)).ok, JSON.stringify(receipt));
    assert.deepEqual(c.sent.map(r => r.action), ['claim', 'renew']);
  }
  const older = bench();
  const local = link(status(sky, { capabilities: {}, knownGoodProject: false }));
  older.select(local);
  await older.request(local);
  older.accepted(local, older.get(sky).generation, '/api/config', countSetup, { ok: true, requiresReboot: true });
  older.advance(5000);
  assert.ok((await older.renew(sky)).ok);
  assert.ok(older.canControl(local));
  assert.deepEqual(older.sent, []);
});

test('the pending setup only permits its exact reboot and never borrows a fresh grant', async () => {
  const id = 'lw-010203040566';
  const target = link(status(id, { knownGoodProject: false, projectId: '', projectHead: '', projectFingerprint: '' }));
  const sent = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body.action);
    return Response.json({ ok: true, cardId: id, bootId: body.bootId,
      controller: { ...free, active: true, generation: 1, expiresInMs: 15000 } });
  };
  observeCardController(target);
  const config = await controllerForCommand(target, '/api/config', { fetchImpl });
  const finish = holdConfigCommand(config);
  const receipt = { ok: true, requiresReboot: true };
  config.accepted(countSetup, receipt);
  finish(receipt);
  const reboot = await controllerForCommand(target, '/api/reboot', { fetchImpl });
  assert.equal(reboot.generation, config.generation);
  assert.deepEqual(reboot.headers, config.headers);
  reboot.verify(target);
  assert.throws(() => reboot.verify({ ...target, host: '192.168.1.133' }), { reason: 'controller-changed' });
  assert.throws(() => reboot.verify({ ...target, transport: 'bridge' }), { reason: 'controller-changed' });
  await assert.rejects(controllerForCommand(target, '/api/config', { fetchImpl }), { reason: 'controller-busy' });
  const owned = { ...target, readiness: { ...target.readiness,
    controller: { ...free, active: true, generation: 1, expiresInMs: 10000 } } };
  observeCardController({ ...owned, host: '192.168.1.133' });
  assert.throws(() => reboot.verify(target), { reason: 'controller-changed' });
  observeCardController(owned);
  reboot.accepted({}, { ok: true, cardId: id, bootId: target.validatedBootId });
  assert.throws(() => reboot.verify(target), { reason: 'controller-changed' });
  assert.deepEqual(sent, ['claim']);
});

test('a first count waits for an outstanding controller renewal before it can write', async () => {
  for (const allowed of [true, false]) {
    const id = allowed ? 'lw-010203040567' : 'lw-010203040568';
    const target = link(status(id, { knownGoodProject: false, projectId: '', projectHead: '', projectFingerprint: '' }));
    const sent = [];
    let finish;
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body.action);
      if (body.action === 'renew') await new Promise(resolve => { finish = resolve; });
      const ok = allowed || body.action === 'claim';
      return Response.json({ ok, cardId: id, bootId: body.bootId,
        controller: { ...free, active: true, generation: ok ? 1 : 2, expiresInMs: 15000 } }, { status: ok ? 200 : 409 });
    };
    observeCardController(target);
    await requestCardControl(target, { fetchImpl });
    const renewing = setCardControllerTest(target, false);
    await new Promise(resolve => setImmediate(resolve));
    let ready = false;
    const preparing = controllerForCommand(target, '/api/config', { fetchImpl }).then(proof => { ready = true; return proof; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ready, false);
    finish();
    await renewing;
    if (allowed) {
      const proof = await preparing;
      proof.verify(target);
      proof.accepted(countSetup, { ok: true, rebooting: true });
      await assert.rejects(controllerForCommand(target, '/api/reboot', { fetchImpl }), { reason: 'controller-busy' });
    } else await assert.rejects(preparing, error => error.requestSent === false);
    assert.deepEqual(sent, ['claim', 'renew']);
  }
});

test('an accepted reboot stops the old renewal and stale replies cannot touch the next count', async () => {
  const c = bench();
  const before = link();
  const other = link(status(spirit));
  c.select(before);
  await c.request(before);
  await c.request(other);
  const generation = c.get(sky).generation;
  const config = { piece: { id: 'count' }, projectRevision: 2, projectFingerprint: 'c'.repeat(16) };
  c.accepted(before, generation, '/api/config', config);
  assert.equal(c.canControl(before), true);
  const inFlight = c.renew(sky);
  c.accepted(before, generation, '/api/reboot', {}, { ok: true });
  assert.equal(c.canControl(before), false);
  assert.equal((await inFlight).ok, false);
  c.advance(5000);
  await c.renew(sky);
  const changed = { projectId: 'count', projectRevision: 2, projectFingerprint: config.projectFingerprint };
  c.select(link(status(sky, changed)));
  assert.equal((await c.request(link(status(sky, changed)), { take: true })).ok, false);
  assert.equal(c.canControl(other), true);
  const fresh = link(status(sky, { ...changed, bootId: 'restarted' }));
  c.select(fresh);
  assert.equal(c.get(sky).state, 'free');
  assert.deepEqual(c.sent.map(r => r.action), ['claim', 'claim', 'renew']);
  assert.equal((await c.request(fresh, { screen: 'Count lights' })).ok, true);
  c.accepted(before, generation, '/api/reboot', {}, { ok: true });
  assert.equal(c.canControl(fresh), true);
  assert.equal(c.sent.at(-1).bootId, 'restarted');
});

async function renameBeforeNextPoll({ existing = false, capable = false, body = {}, receipt = {}, generationDelta = 0,
  delay = false, takeover = false, noHead = false, reselected = false } = {}) {
  const shared = storage();
  const c = bench({ storage: shared });
  const before = { ...link(status(sky, {
    projectName: 'Changed', projectRevision: 2, projectFingerprint: 'd'.repeat(64),
    projectHead: noHead ? '' : existing ? head : 'd'.repeat(64), ...(capable ? {} : { capabilities: {}, controller: undefined }),
  })), operationGeneration: 1 };
  c.select(before);
  assert.equal((await c.request(before, { screen: 'Patterns' })).ok, true);
  const generation = c.get(sky).generation;
  const config = { piece: { id: 'tree', name: 'From Patterns' }, projectRevision: 3, projectFingerprint: '7'.repeat(64) };
  const next = '8'.repeat(64);
  c.accepted(before, generation, '/api/config', config);
  if (delay) for (let i = 0; i < 5; i++) { c.advance(5000); await c.renew(sky); }
  const after = { ...before, readiness: { ...before.readiness, projectId: config.piece.id, projectName: config.piece.name,
    projectRevision: 3, projectFingerprint: config.projectFingerprint, projectHead: next,
    ...(capable ? { controller: { ...free, active: true, generation: 1, expiresInMs: 12000 } } : {}),
  } };
  if (takeover) {
    const other = bench({ storage: shared, tabId: 'different tab' });
    assert.equal((await other.request(after, { take: true })).ok, true);
  }
  // The backup read the fresh config directly. The shared link has not
  // polled since revision 2, so both changes arrive in a single status.
  const captured = reselected ? { ...before, operationGeneration: 2 } : before;
  c.accepted(captured, generation + generationDelta, '/api/projects/commit', {
    cardId: sky, bootId: before.validatedBootId, operationGeneration: captured.operationGeneration, projectId: 'tree',
    expectedHead: existing ? head : config.projectFingerprint, contentHash: next, ...body,
  }, { ok: true, head: next, capabilityHeadAdvanced: true, ...receipt });
  if (delay) c.advance(5100);
  assert.equal(c.canControl(after), false);
  return { c, before, after, generation, shared };
}

test('a second legacy window must see the saved project before taking a still-live grant', async () => {
  const { c: writer, before, after, shared } = await renameBeforeNextPoll();
  writer.select(after);
  const viewer = bench({ storage: shared, tabId: 'viewer' });
  viewer.select(before);
  assert.equal(viewer.get(sky).state, 'other');
  assert.equal((await viewer.request(before, { take: true })).ok, false, 'an old key would lose the grant at the next status');
  assert.equal(writer.canControl(after), true);
  assert.ok(viewer.get(sky).recheck);
  viewer.select(after);
  assert.equal(viewer.canControl(after), false, 'reading the card never takes control');
  assert.equal((await viewer.request(before, { take: true })).ok, false);
  assert.equal((await viewer.request(after, { take: true })).ok, true);
  writer.select(after);
  viewer.select(after);
  assert.equal(writer.get(sky).state, 'other');
  assert.equal(writer.canControl(after), false);
  assert.equal(viewer.get(sky).state, 'owned');
  assert.equal(viewer.canControl(after), true);
  assert.equal((await viewer.release(after)).ok, true);
  writer.select(after);
  assert.equal((await writer.request(after, { take: true })).ok, true);
});

test('an explicit release can be followed by a first-press claim in that same legacy viewer', async () => {
  const shared = storage();
  const a = bench({ storage: shared });
  const b = bench({ storage: shared, tabId: 'second' });
  const target = link(status(sky, { capabilities: {}, controller: undefined }));
  a.select(target);
  assert.equal((await a.request(target)).ok, true);
  b.select(target);
  assert.equal((await b.request(target, { take: true })).ok, true);
  assert.equal((await b.release(target)).ok, true);
  assert.equal(b.get(sky).state, 'view');
  assert.equal((await b.request(target, { take: true })).ok, true);
  assert.equal(a.canControl(target), false);
  assert.equal(b.canControl(target), true);
  assert.equal((await b.release(target)).ok, true);
  a.select(target);
  assert.equal((await a.request(target, { take: true })).ok, true);
  // The just-released view never displayed A's intervening grant.
  assert.equal((await b.request(target, { take: true })).reason, 'controller-changed');
  assert.equal(a.canControl(target), true);
});

test('a controller recheck can retain an open panel on the same verified project, never its previous actions', () => {
  const { before, after } = legacyConfig();
  const saved = link({ ...after.readiness, projectHead: '8'.repeat(64) });
  assert.equal(controllerMenuScope(before), controllerMenuScope(after));
  assert.equal(controllerMenuScope(after), controllerMenuScope(saved));
  assert.notEqual(cardControlBinding(before), cardControlBinding(after));
  assert.notEqual(cardControlBinding(after), cardControlBinding(saved));
  for (const next of [
    { ...saved, host: '192.168.1.52' }, { ...saved, operationGeneration: 2 },
    link({ ...saved.readiness, cardId: spirit }), link({ ...saved.readiness, projectId: 'other' }),
    link({ ...saved.readiness, bootId: 'other' }), link({ ...saved.readiness, outputReady: false }),
    link({ ...saved.readiness, capabilities: { controllerLease: 1 } }),
  ]) assert.notEqual(controllerMenuScope(after), controllerMenuScope(next));
});

test('a local take waiting for the browser lock cannot jump a save or a new target', async () => {
  for (const change of ['save', 'busy', 'project', 'boot', 'card']) {
    const shared = storage();
    const writer = bench({ storage: shared });
    const before = link(status(sky, { capabilities: {}, controller: undefined }));
    writer.select(before);
    await writer.request(before);
    let grantLock, busy = false;
    const viewer = bench({ storage: shared, tabId: 'viewer', blocked: () => busy, locks: {
      request: (_, __, fn) => new Promise(resolve => { grantLock = () => resolve(fn({})); }),
    } });
    viewer.select(before);
    const taking = viewer.request(before, { take: true });
    if (change === 'save') writer.accepted(before, writer.get(sky).generation, '/api/config', {
      piece: { id: 'tree' }, projectRevision: 2, projectFingerprint: 'b'.repeat(64),
    });
    if (change === 'busy') busy = true;
    if (change === 'project') viewer.select(link({ ...before.readiness, projectId: 'other' }));
    if (change === 'boot') viewer.select(link({ ...before.readiness, bootId: 'other' }));
    if (change === 'card') viewer.select(link(status(spirit)));
    grantLock();
    assert.equal((await taking).ok, false, change);
    assert.equal(writer.canControl(before), true, change);
    assert.equal(viewer.canControl(before), false, change);
  }
});

test('an intervening config read is stale once the same writer commits its layout backup', async () => {
  const { c: writer, before, after, shared } = await renameBeforeNextPoll();
  const viewer = bench({ storage: shared, tabId: 'viewer' });
  const intermediate = link({ ...after.readiness, projectHead: after.readiness.projectFingerprint });
  viewer.select(intermediate);
  assert.equal((await viewer.request(intermediate, { take: true })).ok, false);
  assert.equal(writer.canControl(before), true);
  viewer.select(after);
  assert.equal((await viewer.request(after, { take: true })).ok, true);
  writer.select(after);
  assert.equal(writer.canControl(after), false);
  assert.equal(viewer.canControl(after), true);
});

test('one poll can verify a confirmed rename and its exact confirmed offline copy without a second claim', async () => {
  for (const options of [{}, { existing: true }, { capable: true }]) {
    const { c, before, after, generation } = await renameBeforeNextPoll(options);
    c.select(after);
    assert.equal(c.canControl(after), true);
    assert.equal(c.canControl(before), false);
    assert.equal(c.get(sky).generation, generation);
    assert.equal(c.get(sky).reason, 'tap');
    assert.deepEqual(c.sent.map(row => row.action), options.capable ? ['claim'] : []);
  }
});

test('a combined read cannot excuse a foreign head, stale grant, another project or changed boot', async () => {
  for (const option of [
    { body: { expectedHead: 'c'.repeat(64) } }, { body: { projectId: 'different' } },
    { body: { cardId: spirit } }, { body: { bootId: 'restart' } }, { body: { operationGeneration: 2 } },
    { receipt: { projectHead: 'b'.repeat(64) } }, { noHead: true, body: { expectedHead: '' } }, { reselected: true },
    { receipt: { ok: false } }, { receipt: { head: 'a'.repeat(64) } }, { receipt: { capabilityHeadAdvanced: false } },
    { change: { projectHead: 'b'.repeat(64) } }, { change: { projectRevision: 4 } }, { change: { projectId: 'other' } },
    { change: { projectFingerprint: '4'.repeat(64) } }, { change: { bootId: 'other' } },
    { delay: true }, { generationDelta: 1 }, { takeover: true },
  ]) {
    const { c, after } = await renameBeforeNextPoll(option);
    const current = link({ ...after.readiness, ...option.change });
    c.select(current);
    assert.equal(c.canControl(current), false, JSON.stringify(option));
    assert.deepEqual(c.sent, []);
  }
});

test('a layout commit fences the old heartbeat until the receipt and the same live lease agree', async () => {
  for (const order of ['receipt first', 'status first', 'expired', 'rival']) {
    const c = bench();
    const before = { ...link(status(spirit, {
      capabilities: { controllerLease: 1, exactWrites: { version: 1 }, ownerNoTouch: 1 },
      buildId: 'controller-practice', buildNumber: 3500, firmwareVersion: '1.9.1', provisioningContractVersion: 1, outputReady: true,
      runtimePhase: 'ready', knownGoodProject: true, commandReady: true, configValid: true,
    })), operationGeneration: 7 };
    c.select(before);
    assert.ok((await c.request(before, { screen: 'Save' })).ok);
    const next = 'b'.repeat(64);
    const finish = c.holdLayoutCommit(before, c.get(spirit).generation, {
      cardId: spirit, bootId: 'first', operationGeneration: 7, projectId: 'mandala', expectedHead: head, contentHash: next,
    });
    assert.equal(typeof finish, 'function');
    // The card already has the new head. A heartbeat with the old one
    // would get binding-changed even though the boot and owner never moved.
    const after = { ...before, readiness: { ...before.readiness, projectHead: next,
      controller: { ...free, active: true, generation: order === 'rival' ? 2 : 1, expiresInMs: 4500 } } };
    c.advance(5000);
    await c.renew(spirit);
    assert.deepEqual(c.sent.map(r => r.action), ['claim'], 'before either answer');
    const receipt = { ok: true, head: next, capabilityHeadAdvanced: true };
    if (order === 'status first') c.observe(after);
    else finish(receipt, before);
    c.advance(5000);
    await c.renew(spirit);
    assert.deepEqual(c.sent.map(r => r.action), ['claim'], order);
    if (order === 'expired') c.advance(5001);
    if (order === 'status first') finish(receipt, after);
    else c.observe(after);
    if (c.renewing(spirit)) await c.renewing(spirit);
    const safe = order === 'receipt first' || order === 'status first';
    assert.equal(c.canControl(before), false);
    assert.equal(c.canControl(after), safe, order);
    assert.deepEqual(c.sent.slice(1).map(r => [r.action, r.expectedGeneration, r.expectedProjectHead]),
      safe ? [['renew', 1, next]] : [], order);
  }
});

test('only an accepted config or exact backup head advances the same controller, and old commands are fenced', async () => {
  const c = bench();
  const before = link();
  await c.request(before);
  const generation = c.get(sky).generation;
  const installed = { piece: { id: 'other' }, projectRevision: 2, projectFingerprint: 'f'.repeat(16) };
  const after = link(status(sky, { projectId: installed.piece.id, projectRevision: 2, projectFingerprint: installed.projectFingerprint,
    controller: { ...free, active: true, generation: 1, expiresInMs: 9400 } }));
  c.accepted(before, generation, '/api/config', installed);
  c.observe(after);
  assert.equal(c.canControl(before), false);
  assert.equal(c.canControl(after), true);
  const next = 'b'.repeat(64);
  const committed = link({ ...after.readiness, projectHead: next });
  c.accepted(after, generation, '/api/projects/commit', { contentHash: next, expectedHead: head });
  c.observe(committed);
  assert.equal(c.canControl(after), false);
  assert.equal(c.canControl(committed), true);
  await c.renew(sky);
  assert.equal(c.sent.at(-1).expectedProjectHead, next);
  const foreign = link({ ...after.readiness, projectHead: 'c'.repeat(64) });
  c.observe(foreign);
  assert.equal(c.canControl(committed), false);
  assert.equal(c.canControl(foreign), false);
});
