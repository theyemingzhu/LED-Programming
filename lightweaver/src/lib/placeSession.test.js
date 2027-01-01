import test from 'node:test';
import assert from 'node:assert/strict';
import { recordStatusRead } from './cardConnection.js';
import { studioWindowId } from './studioStreamIdentity.js';
import { playingAfterPlaceLook, preparePlaceLook, watchPlaceLooks } from './placeLook.js';
import {
  boundControlRequest, candidateHosts, controlBody, findPiece, findPlace, findingSentence, lookChoiceLabel,
  lookChoices, lookIdFor, nothingFoundSentence, pieceFromReads, placeArtworks, recallScene, sceneActions, sceneFromPieces, sceneSentence,
  pieceCheckHint, reservePlace, sceneMembers, sendSentence, sendToAll, sendToOne,
} from './placeSession.js';
import { recallRipple } from './placeRipple.js';
import * as session from './placeSession.js';
import { groupControlLine, groupLookReport, playingAfter, pieceLookLine } from './placePlaying.js';
import { groupControlSummary } from './placeController.js';
import { livePatternBlocksMood } from './placeLivePatterns.js';
import { resumeOf } from './pieceResume.js';
import { beginGroupLook, finishGroupLook } from './editorTrail.js';
import { readCardActionTrail, subscribeCardActionTrail } from './cardActionTrail.js';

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
          cardId: state.id, bootId: state.boot, buildNumber: 1700, currentLookId: looks[0].id, wifi: state.wifi,
          led: ceiling === null ? {} : { brightnessLimit: ceiling },
          playlist: { configured: true, playing },
          ...(exact ? { capabilities: { exactWrites: { version: 1 } } } : {}),
        });
      }
      if (path === '/api/patterns') return json({ currentId: looks[0].id, patterns: looks });
      if (path === '/api/zones') return json({ zones: [{ id: 'zone-all', brightness }] });
      if (path.endsWith('/control') && init.method === 'POST') {
        const body = JSON.parse(init.body);
        writes.push({ url, init, body });
        if (exact && body.patternId) return json({
          ok: true, cardId: state.id, patternId: body.patternId, appliedPatternId: body.patternId,
        });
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

// Distinct installed looks, each card with the same built-in pattern bank.
// /api/firmware-info, not /api/status, vouches for the complete inventory.
function liveRoom(number = 0) {
  const calls = [];
  const cards = [1, 2].map(index => {
    const id = 'piece-' + index;
    const cardId = 'lw-0200000000' + number + index;
    const host = 'piece-' + index + '.local';
    const status = {
      app: 'Lightweaver', cardId, bootId: 'boot-' + index, firmwareVersion: '1.9.1', buildNumber: 3500,
      buildId: 'a'.repeat(40), knownGoodProject: true, safeMode: false, provisionalSetup: false,
      commandReady: true, playbackReady: true, configValid: true, outputReady: true,
      capabilities: { exactWrites: { version: 1 }, patternBank: 4, controllerLease: 1, warmFade: 1 },
      controller: { active: false, busy: false, generation: 0, label: '', screen: '', expiresInMs: 0 },
      projectId: id, projectRevision: 1, projectFingerprint: String(index).repeat(16),
      currentLookId: id, currentPatternId: id, streaming: false, frameSource: 'internal',
    };
    return {
      artwork: { ...ART(id, id, cardId), cardHostname: host }, host, status,
      info: { ...status, projectId: undefined, piece: { id }, lookCount: 1 },
      patterns: { currentId: id, patterns: [{ id, label: 'Custom ' + index }] },
      zones: { blackout: false, zones: [{ id: 'a', brightness: 0.5, patternId: id }] },
    };
  });
  const fetchImpl = async (url, init) => {
    const { host, pathname } = new URL(url);
    const card = cards.find(item => item.host === host);
    calls.push({ host, pathname, init });
    const { cardId, bootId } = card.status;
    if (pathname === '/api/controller') {
      const body = JSON.parse(init.body);
      card.status.controller = { active: body.action !== 'release', busy: false, generation: 1, label: body.label, screen: body.screen, expiresInMs: 15000 };
      return { ok: true, json: async () => ({ ok: true, cardId, bootId, controller: card.status.controller }) };
    }
    if (pathname === '/api/exact/v1/control') {
      const { patternId } = JSON.parse(init.body);
      const appliedPatternId = card.refuse ? 'other' : patternId;
      card.patterns.currentId = card.status.currentLookId = card.status.currentPatternId = appliedPatternId;
      return { ok: true, json: async () => ({ ok: true, cardId, appliedPatternId, affectedOutputCount: 1,
        patternId, confirmedLook: { patternId, zone: '', syncZones: true } }) };
    }
    const response = { '/api/status': card.status, '/api/patterns': card.patterns,
      '/api/zones': card.zones, '/api/firmware-info': card.info }[pathname];
    return { ok: !!response, json: async () => structuredClone(response) };
  };
  return { cards, calls, fetchImpl, read: () => findPlace(cards.map(item => item.artwork), { fetchImpl }) };
}

test('a tab poll reads only status on alternate routes and looks from the one matching card', async () => {
  const { cards, calls, fetchImpl } = liveRoom(2);
  const [first, other] = cards;
  const result = await session.readCardTab(first.artwork, { fetchImpl,
    found: { [first.status.cardId]: [other.host, first.host] } });
  assert.equal(result.status.cardId, first.status.cardId);
  assert.equal(result.piece.host, first.host);
  assert.equal(result.piece.looks[0].name, first.patterns.patterns[0].label);
  assert.deepEqual(calls.filter(c => c.host === other.host).map(c => c.pathname), ['/api/status']);
  assert.deepEqual(calls.filter(c => c.host === first.host).map(c => c.pathname), ['/api/status', '/api/patterns']);
  assert.ok(calls.every(c => !c.init.method || c.init.method === 'GET'));
});

test('a startup tab needs every route to miss before response, never an HTTP or identity failure', async () => {
  const cardId = 'lw-283e4e8fee68';
  const hosts = ['192.168.18.73', 'lightweaver-ee68.local'];
  const interrupted = () => { throw new TypeError('fetch failed'); };
  const poll = async second => {
    const calls = [];
    const result = await session.readCardTab({ cardId }, { found: { [cardId]: hosts }, fetchImpl: async (url, init) => {
      const { hostname, pathname } = new URL(url);
      calls.push([hostname, pathname, init.method || 'GET', init.credentials, init.redirect]);
      return hostname === hosts[0] ? interrupted() : second();
    } });
    assert.deepEqual(calls, hosts.map(host => [host, '/api/status', 'GET', 'omit', 'error']));
    return result.noStatusReply === true;
  };
  assert.equal(await poll(interrupted), true);
  for (const reply of [
    () => ({ ok: false, status: 403 }),
    () => ({ ok: false, status: 503 }),
    () => ({ ok: true, json: async () => { throw new TypeError('unreadable response body'); } }),
    () => ({ ok: true, json: async () => ({}) }),
    () => ({ ok: true, json: async () => ({ cardId: 'lw-40402bad4f7c' }) }),
    () => ({ ok: true, json: async () => ({ cardId, wifi: { transition: 'handoff-ready' } }) }),
    () => ({ ok: true, json: async () => ({ cardId, bootId: 'joined' }) }),
    () => { throw new DOMException('denied', 'NotAllowedError'); },
  ]) assert.equal(await poll(reply), false);
});

test('a tab that timed out on status alone can be checked later, a missing route cannot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cardId = 'lw-283e4e8fee68';
  let calls = 0;
  const fetchImpl = (_, { signal }) => new Promise((_, reject) => {
    calls++;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const missing = await session.readCardTab({ cardId }, { fetchImpl });
  assert.notEqual(missing.noStatusReply, true);
  const waiting = session.readCardTab({ cardId }, { fetchImpl, found: { [cardId]: '192.168.18.73' } });
  t.mock.timers.tick(session.PLACE_TIMEOUT_MS);
  assert.equal((await waiting).noStatusReply, true);
  assert.equal(calls, 1);
});

function reloadRoom(number) {
  const room = liveRoom(number);
  const card = room.cards[1];
  for (const item of room.cards) item.patterns.patterns.push({ id: 'evening', label: 'Evening' });
  Object.assign(card.status, { streaming: true, frameSource: 'studio' });
  const abort = new AbortController();
  const options = { fetchImpl: room.fetchImpl, signal: abort.signal, guardControllers: true,
    initialDiscovery: () => true, editorFollowing: () => false,
    connected: { cardId: card.status.cardId, host: card.host } };
  return { ...room, card, abort, options,
    discover: () => findPlace(room.cards.map(item => item.artwork), options),
    reads: () => room.calls.filter(call => call.host === card.host && call.pathname === '/api/status').length,
    posts: () => room.calls.filter(call => call.init.method === 'POST') };
}

test('reload discovery checks an anonymous Studio lease once before offering the linked cards', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'getEntriesByType', () => [{ type: 'reload' }]);
  t.mock.method(performance, 'now', () => 4000);
  const room = reloadRoom('c');
  let offered = false;
  const ready = room.discover().then(pieces => { offered = true; return pieces; });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1999);
  assert.equal(room.reads(), 1);
  assert.equal(offered, false);
  Object.assign(room.card.status, { streaming: false, frameSource: 'internal' });
  t.mock.timers.tick(251);
  const pieces = await ready;
  assert.equal(room.reads(), 2);
  assert.equal(pieces[1].stream, undefined);
  assert.deepEqual(room.posts(), []);
  const sent = await sendToAll(pieces, { kind: 'look', name: 'Evening' }, room.options);
  assert.equal(sent.summary.verified, 2, JSON.stringify(sent.results));
  assert.ok(room.reads() >= 3, 'the press must still check the target again');
  assert.equal(room.posts().filter(call => call.pathname.endsWith('/control')).length, 2);
});

test('reload discovery uses the new document age when navigation entries are unavailable', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'getEntriesByType', () => []);
  t.mock.method(performance, 'now', () => 27049);
  const before = { navigation: globalThis.navigation, document: globalThis.document };
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  globalThis.navigation = { activation: { navigationType: 'reload' } };
  globalThis.document = { timeline: { currentTime: 746.6 } };
  const room = reloadRoom('d');
  delete room.card.status.controller;
  delete room.card.status.capabilities.controllerLease;
  const ready = room.discover();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(5200);
  assert.equal(room.reads(), 1);
  Object.assign(room.card.status, { streaming: false, frameSource: 'internal' });
  t.mock.timers.tick(300);
  assert.equal((await ready)[1].stream, undefined);
  assert.equal(room.reads(), 2);
  assert.deepEqual(room.posts(), []);
});

test('reload discovery skips normal, foreign, busy, unrelated and later checks', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let type, age;
  t.mock.method(performance, 'getEntriesByType', () => [{ type }]);
  t.mock.method(performance, 'now', () => age);
  for (const setup of [
    () => { type = 'navigate'; }, () => { age = 6500; },
    ({ card }) => { card.status.streaming = false; },
    ({ card }) => { card.status.frameSource = 'artnet'; },
    ({ card }) => { card.status.streamWindow = 'other-window'; },
    ({ card }) => { card.status.controller.busy = true; },
    ({ card }) => { card.status.controller.active = true; },
    ({ card }) => { delete card.status.capabilities.exactWrites; },
    ({ options }) => { options.connected = null; },
    ({ options }) => { options.initialDiscovery = () => false; },
    ({ options }) => { options.editorFollowing = () => true; },
    ({ options }) => { options.linked = ['piece-2']; },
  ]) {
    const room = reloadRoom('e');
    type = 'reload';
    age = 4000;
    setup(room);
    await room.discover();
    assert.equal(room.reads(), 1);
    assert.deepEqual(room.posts(), []);
  }
});

test('reload discovery never clears a stream on cancelled, changed, incomplete or continuing replies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'getEntriesByType', () => [{ type: 'reload' }]);
  t.mock.method(performance, 'now', () => 4000);
  for (const change of ['cancel', 'selection', 'failed', { bootId: 'new' }, { cardId: 'other' },
    { projectRevision: 2 }, { streaming: undefined }, { streaming: true, frameSource: 'studio' },
    { streaming: true, frameSource: 'artnet' }]) {
    const room = reloadRoom('f');
    let active = true;
    room.options.current = () => active;
    room.options.fetchImpl = async (url, init) => {
      const response = await room.fetchImpl(url, init);
      if (change === 'failed' && room.reads() >= 2) throw new Error('lost read');
      return response;
    };
    const ready = room.discover();
    await new Promise(resolve => setImmediate(resolve));
    if (change === 'cancel') room.abort.abort();
    if (change === 'selection') active = false;
    if (typeof change === 'object') Object.assign(room.card.status, { streaming: false, frameSource: 'internal' }, change);
    t.mock.timers.tick(2200);
    const pieces = await ready;
    assert.equal(pieces[1].stream, 'Studio stream');
    assert.equal(room.reads(), ['cancel', 'selection'].includes(change) ? 1 : 2);
    assert.deepEqual(room.posts(), []);
    if (typeof change === 'object' && 'streaming' in change) {
      const blocked = await sendToAll(pieces, { kind: 'look', name: 'Evening' }, room.options);
      assert.equal(blocked.results[1].reason, change.streaming ? 'stream-active' : 'unconfirmed');
      assert.deepEqual(room.posts(), []);
    }
  }
});

test('a complete disjoint group offers verified built-ins for live play without adding installed looks', async () => {
  const { read, calls } = liveRoom();
  const pieces = await read();
  const choices = lookChoices(pieces).filter(item => item.onAll);
  assert.deepEqual(choices.map(item => item.name), ['Aurora', 'Fire', 'Ocean', 'Plasma', 'Ripple', 'Warm Fade']);
  assert.equal(calls.filter(call => call.pathname === '/api/firmware-info').length, 2);
  assert.ok(calls.every(call => !call.init.method || call.init.method === 'GET'));
  for (const piece of pieces) {
    assert.equal(piece.looks.length, 1);
    assert.equal(lookIdFor(piece, 'Aurora'), null);
    assert.equal(controlBody(piece, { kind: 'look', name: 'Aurora' }), null);
    assert.deepEqual(controlBody(piece, choices[0]), { patternId: 'aurora', syncZones: true });
  }
});

test('a stock request cannot reinterpret custom IDs or labels, a solo or a shared installed choice', async () => {
  const r = liveRoom();
  r.cards[0].patterns.patterns = [{ id: 'aurora', label: ' Custom ' }];
  r.cards[1].patterns.patterns = [{ id: 'other', label: ' fIRe ' }];
  const pieces = await r.read();
  assert.deepEqual(lookChoices(pieces).filter(c => c.onAll).map(c => c.name), ['Ocean', 'Plasma', 'Ripple', 'Warm Fade']);
  assert.deepEqual(lookChoices([pieces[0]]).map(c => c.name), ['Custom']);
  assert.ok(!lookChoices([...pieces, { artworkId: 'unknown', reachable: false }]).some(c => c.livePatternId));
  r.cards[1].patterns.patterns = [{ id: 'other', label: 'CUSTOM' }];
  r.calls.length = 0;
  const installed = await r.read();
  assert.deepEqual(lookChoices(installed).map(c => c.name), ['Custom']);
  assert.equal(controlBody(installed[1], { kind: 'look', name: 'Custom' }).patternId, 'other');
  assert.ok(!r.calls.some(call => call.pathname === '/api/firmware-info'));
});

test('a reported live pattern still blocks saving a mood after a shared installed look hides the live choices', async () => {
  const room = liveRoom();
  for (const card of room.cards) card.patterns.patterns[0].label = 'Fire';
  const [first] = room.cards;
  first.patterns.currentId = first.status.currentPatternId = first.status.currentLookId = 'aurora';
  const pieces = await room.read();
  assert.deepEqual(lookChoices(pieces).map(choice => choice.name), ['Fire']);
  assert.ok(!room.calls.some(call => call.pathname === '/api/firmware-info'));
  assert.equal(pieces[0].liveGroup, undefined);
  assert.equal(pieces.some(livePatternBlocksMood), true);
  assert.equal(pieces.slice(1).some(livePatternBlocksMood), false);
});

test('a mood needs the exact installed ID for a group live pattern, even with an incomplete discovery', () => {
  const piece = { reachable: true, liveGroup: { choices: [] }, looks: [] };
  for (const id of ['aurora', 'fire', 'ocean', 'plasma', 'ripple', 'warm-fade']) {
    const current = { ...piece, currentLookId: id };
    assert.equal(livePatternBlocksMood(current), true, id);
    assert.equal(livePatternBlocksMood({ ...current, looks: [{ id: id.toUpperCase(), name: id }] }), true);
    assert.equal(livePatternBlocksMood({ ...current, looks: [{ id, name: 'Custom' }] }), false);
    assert.equal(livePatternBlocksMood({ ...current, reachable: false }), false);
  }
  for (const currentLookId of ['', 'custom', 'Aurora', 'constructor', '__proto__', null]) {
    assert.equal(livePatternBlocksMood({ ...piece, currentLookId }), false);
  }
});

test('after five overlapping names only Warm Fade remains, with explicit support and no ID or name collision', async () => {
  const r = liveRoom();
  const [a, b] = r.cards;
  a.patterns.patterns = ['aurora', 'plasma', 'ripple'].map(id => ({ id, label: id }));
  b.patterns.patterns = ['ocean', 'fire'].map(id => ({ id, label: id }));
  a.info.lookCount = 3;
  b.info.lookCount = 2;
  const choices = async () => lookChoices(await r.read()).filter(c => c.onAll);
  const live = await choices();
  assert.deepEqual(live.map(c => c.livePatternId), ['warm-fade']);
  b.info.capabilities = { ...b.info.capabilities, warmFade: undefined };
  assert.deepEqual(await choices(), []);
  b.info.capabilities.warmFade = 1;
  a.status.capabilities = { ...a.status.capabilities, warmFade: undefined };
  assert.deepEqual(await choices(), []);
  a.status.capabilities.warmFade = 1;
  a.info.lookCount++;
  a.patterns.patterns.push({ id: 'other', label: ' Warm Fade ' });
  assert.deepEqual(await choices(), []);
  a.patterns.patterns[3] = { id: 'warm-fade', label: 'Custom' };
  assert.deepEqual(await choices(), []);
});

test('a partial, mixed or conflicting group cannot advertise a live pattern', async () => {
  for (const change of [
    card => { card.info = null; },
    card => { card.zones = null; },
    card => { card.patterns = null; },
    card => { card.info.lookCount = 2; },
    card => { card.patterns.patterns[0].label = ''; },
    card => { card.info.piece.id = 'other'; },
    card => { card.info.projectRevision++; },
    card => { card.info.projectFingerprint = 'other'; },
    card => { card.info.cardId = 'lw-111111111111'; },
    card => { card.info.bootId = 'newer'; },
    card => { card.info.buildId = 'newer'; },
    card => { card.info.buildNumber = card.status.buildNumber = 3501; },
    card => { card.info.firmwareVersion = card.status.firmwareVersion = 'newer'; },
    card => { card.status.capabilities.patternBank = 3; },
    card => { card.status.capabilities.exactWrites = null; },
    card => { card.status.outputReady = false; },
    card => { card.status.safeMode = true; },
    card => { card.zones.blackout = true; },
    card => { card.patterns.currentId = 'other'; },
    card => { card.status.wifi = { transitionPending: true }; },
  ]) {
    const r = liveRoom();
    change(r.cards[1]);
    assert.ok(!lookChoices(await r.read()).some(c => c.livePatternId), String(change));
    assert.ok(r.calls.every(call => call.init.method !== 'POST'), String(change));
  }
});

test('live choices are bound to the complete discovery and a fresh matching preflight before any writes', async () => {
  const r = liveRoom(1);
  const pieces = await r.read();
  const choice = lookChoices(pieces)[0];
  assert.equal(choice.livePatternId, 'aurora');
  const denied = await reservePlace(pieces, { fetchImpl: r.fetchImpl, liveChoice: choice, ready: () => false });
  assert.equal(denied.stopped, true);
  await sendToOne(pieces[0], choice, { fetchImpl: r.fetchImpl });
  await sendToAll(await r.read(), choice, { fetchImpl: r.fetchImpl });
  await sendToAll(pieces, { ...choice }, { fetchImpl: r.fetchImpl });
  for (const change of [{ bootId: 'later' }, { projectRevision: 2 }, { projectHead: 'new' },
    { projectFingerprint: 'changed' }, { commandReady: false }, { capabilities: { exactWrites: { version: 1 }, patternBank: 2 } }]) {
    const original = r.cards[1].status;
    r.cards[1].status = { ...original, ...change };
    const sent = await sendToAll(pieces, choice, { fetchImpl: r.fetchImpl, allowPartial: true });
    assert.equal(sent.summary.accepted, 0);
    r.cards[1].status = original;
  }
  assert.ok(r.calls.every(call => call.init.method !== 'POST'));
});

test('a foreign stream blocks a room look before any claims or commands, including an installed look', async () => {
  const r = liveRoom(5);
  const pieces = await r.read();
  const choice = lookChoices(pieces)[0];
  for (const details of [
    { frameSource: 'artnet' }, { frameSource: 'wled-realtime' },
    { frameSource: 'studio', studioStream: true, streamWindow: 'another-window' },
    { frameSource: 'studio', studioStream: true },
  ]) {
    Object.assign(r.cards[1].status, { streaming: true, streamWindow: '', ...details });
    const sent = await sendToAll(pieces, choice, { fetchImpl: r.fetchImpl });
    assert.equal(sent.stopped, true, JSON.stringify(sent.results));
    assert.equal(sent.results[1].reason, 'stream-active');
    assert.match(sendSentence(sent.results), /live stream/i);
    assert.equal(sent.summary.discovered, 2);
    assert.equal(sent.summary.available, 1);
    const solo = await sendToOne(pieces[1], { kind: 'look', name: 'Custom 2' },
      { guardControllers: true, fetchImpl: r.fetchImpl });
    assert.equal(solo.reason, 'stream-active');
  }
  assert.ok(r.calls.every(call => call.init.method !== 'POST'));
});

test('only this editor may hand over its own live stream to a room look', async () => {
  const r = liveRoom(6);
  const own = r.cards[0].status;
  Object.assign(own, { streaming: true, frameSource: 'studio', studioStream: true, streamWindow: 'other' });
  const pieces = await r.read();
  const choice = lookChoices(pieces)[0];
  const handoffs = [];
  const options = { fetchImpl: r.fetchImpl, editorFollowing: cardId => cardId === own.cardId,
    withLook: async (piece, write) => {
      if (piece.cardId === own.cardId) {
        handoffs.push(piece.cardId);
        Object.assign(own, { streaming: false, frameSource: 'internal', studioStream: false });
      }
      return write();
    } };
  const blocked = await sendToAll(pieces, choice, options);
  assert.equal(blocked.results[0].reason, 'stream-active');
  assert.deepEqual(handoffs, []);
  own.streamWindow = studioWindowId();
  const sent = await sendToAll(pieces, choice, options);
  assert.equal(sent.summary.verified, 2);
  assert.deepEqual(handoffs, [own.cardId]);
  assert.ok(r.calls.every(call => !call.pathname.includes('/stream/')));
});

test('a live look acknowledgement under a late stream is accepted but cannot verify or replace the editor', async () => {
  const r = liveRoom(7);
  const pieces = await r.read();
  const confirmed = [];
  const sent = await sendToAll(pieces, lookChoices(pieces)[0], {
    prepareLook: piece => () => confirmed.push(piece.cardId),
    fetchImpl: async (url, init) => {
      const reply = await r.fetchImpl(url, init);
      if (url.endsWith('/control') && new URL(url).host === pieces[1].host) {
        // Firmware accepts the underlying pattern without streamKept when Studio sent the command.
        Object.assign(r.cards[1].status, { streaming: true, frameSource: 'artnet', lwOutput: { sourceClass: 'external' } });
      }
      return reply;
    },
  });
  assert.equal(sent.summary.accepted, 2);
  assert.equal(sent.summary.verified, 1);
  assert.equal(sent.results[1].status, 'failed');
  assert.equal(sent.results[1].reason, 'stream-active');
  assert.equal(sent.results[1].reportedLookId, undefined);
  assert.deepEqual(confirmed, [pieces[0].cardId]);
  assert.equal(r.calls.filter(call => call.pathname.endsWith('/control')).length, 2);
});

test('installed group looks verify each card’s own look ID and never credit a late foreign stream', async () => {
  const r = liveRoom(9);
  for (const card of r.cards) {
    card.patterns.patterns.push({ id: 'evening-' + card.artwork.id, label: 'Evening', zones: [{ patternId: 'ocean' }] });
  }
  const pieces = await r.read();
  const confirmed = [];
  const sent = await sendToAll(pieces, { kind: 'look', name: 'Evening' }, {
    prepareLook: (piece, id) => () => confirmed.push([piece.cardId, id]),
    fetchImpl: async (url, init) => {
      const reply = await r.fetchImpl(url, init);
      if (url.endsWith('/control') && new URL(url).host === pieces[1].host) {
        Object.assign(r.cards[1].status, { streaming: true, frameSource: 'studio', streamWindow: 'another-window' });
      }
      return reply;
    },
  });
  assert.equal(sent.summary.accepted, 2);
  assert.equal(sent.summary.verified, 1);
  assert.equal(sent.results[1].reason, 'stream-active');
  assert.equal(sent.results[1].reportedLookId, undefined);
  assert.deepEqual(confirmed, [[pieces[0].cardId, 'evening-piece-1']]);
  assert.deepEqual(r.calls.filter(c => c.pathname.endsWith('/control')).map(c => JSON.parse(c.init.body)), [
    { patternId: 'evening-piece-1', syncZones: true }, { patternId: 'evening-piece-2', syncZones: true },
  ]);
});

test('a late solo receipt can update the previous piece only after its installed look is uncovered', async () => {
  const r = liveRoom('a');
  const [piece] = await r.read();
  for (const streaming of [true, false]) {
    let current = true;
    const updates = [];
    Object.assign(r.cards[0].status, { streaming: false, frameSource: 'internal' });
    r.calls.length = 0;
    await sendToOne(piece, { kind: 'look-id', lookId: 'piece-1' }, {
      current: () => current,
      onLateReceipt: previous => { updates.push(previous.cardId); return true; },
      fetchImpl: async (url, init) => {
        const reply = await r.fetchImpl(url, init);
        if (url.endsWith('/control')) {
          current = false;
          if (streaming) Object.assign(r.cards[0].status, { streaming: true, frameSource: 'artnet' });
        }
        return reply;
      },
    });
    assert.deepEqual(updates, streaming ? [] : [piece.cardId]);
    assert.equal(r.calls.filter(call => call.pathname.endsWith('/control')).length, 1);
    assert.equal(r.calls.filter(call => call.pathname.endsWith('/status')).length, 2);
  }
});

test('the installed look survives an editor handoff, but a zone preset cannot prove its selection', async () => {
  const r = liveRoom('b');
  const own = r.cards[0].status;
  Object.assign(own, { streaming: true, frameSource: 'studio', studioStream: true, streamWindow: studioWindowId() });
  r.cards[0].patterns.patterns.push({ id: 'evening', label: 'Evening', zones: [{ patternId: 'ocean' }] });
  const [piece] = await r.read();
  const seen = [];
  const options = {
    editorFollowing: id => id === own.cardId && own.streaming,
    withLook: async (target, write) => {
      assert.equal(target.cardId, own.cardId);
      Object.assign(own, { streaming: false, frameSource: 'internal', studioStream: false });
      return write();
    },
    prepareLook: (_, id) => () => seen.push(id),
    fetchImpl: r.fetchImpl,
  };
  const action = { kind: 'look-id', lookId: 'evening' };
  assert.equal((await sendToOne(piece, action, options)).status, 'changed');
  const result = await sendToOne(piece, action, { ...options, fetchImpl: async (url, init) => {
    const reply = await r.fetchImpl(url, init);
    if (url.endsWith('/control')) own.currentLookId = own.currentPatternId = 'ocean';
    return reply;
  } });
  assert.equal(result.readback, 'different');
  assert.deepEqual(seen, ['evening']);
  assert.equal(r.calls.filter(c => c.pathname.endsWith('/control')).length, 2);
});

test('live play checks the exact output once even after a missing reply, without retrying a command', async () => {
  const r = liveRoom(8);
  const pieces = await r.read();
  const choice = lookChoices(pieces)[0];
  for (const change of [
    null, { streaming: undefined }, { projectHead: 'another' }, { currentPatternId: 'other' },
    { streaming: true, controller: { active: true, generation: 77 } },
  ]) {
    r.calls.length = 0;
    let sent = false;
    const result = await sendToAll(pieces, choice, { fetchImpl: async (url, init) => {
      const reply = await r.fetchImpl(url, init);
      if (new URL(url).host === pieces[1].host) {
        if (url.endsWith('/control')) {
          sent = true;
          if (change?.streaming) throw new Error('reply lost');
        } else if (sent && url.endsWith('/status')) {
          if (!change) throw new Error('status lost');
          return { ok: true, json: async () => ({ ...await reply.json(), ...change }) };
        }
      }
      return reply;
    } });
    assert.equal(result.summary.verified, 1);
    assert.equal(result.results[1].status, 'failed');
    assert.notEqual(result.results[1].reason, 'stream-active', 'a different controller does not confirm our readback');
    assert.equal(r.calls.filter(call => call.pathname.endsWith('/control')).length, 2);
    assert.equal(r.calls.filter(call => call.pathname.endsWith('/status')).length, 4);
  }
});

test('a live pattern receipt must apply to all sections with a positive output count', async () => {
  const pieces = await liveRoom(4).read();
  const choice = lookChoices(pieces)[0];
  const report = { ok: true, cardId: pieces[0].cardId, appliedPatternId: 'aurora', affectedOutputCount: 1,
    confirmedLook: { patternId: 'aurora', zone: '', syncZones: true } };
  const check = change => session.checkControlReply({ ok: true, json: async () => ({ ...report, ...change }) },
    pieces[0], controlBody(pieces[0], choice), choice);
  await check({});
  for (const wrong of [{ affectedOutputCount: undefined }, { affectedOutputCount: 0 },
    { confirmedLook: undefined }, { confirmedLook: { ...report.confirmedLook, zone: 'only-one' } },
    { confirmedLook: { ...report.confirmedLook, syncZones: false } }, { appliedPatternId: 'fire' }]) {
    await assert.rejects(check(wrong), { reason: 'unconfirmed' });
  }
});

test('verified built-ins use exact per-card control and remain live after a fresh read without touching memory', async () => {
  const r = liveRoom(2);
  const pieces = await r.read();
  const choice = lookChoices(pieces)[0];
  const sent = await sendToAll(pieces, choice, { fetchImpl: r.fetchImpl });
  assert.deepEqual(sent.results.map(item => item.status), ['changed', 'changed'], JSON.stringify(sent.results));
  assert.equal(sent.summary.verified, 2);
  const controls = r.calls.filter(call => call.pathname.endsWith('/control'));
  assert.equal(controls.length, 2);
  for (const { init, pathname, host } of controls) {
    assert.equal(pathname, '/api/exact/v1/control');
    const piece = pieces.find(p => p.host === host);
    assert.equal(init.headers.get('X-Lightweaver-Card-Id'), piece.cardId);
    assert.equal(init.headers.get('X-Lightweaver-Boot-Id'), piece.bootId);
    assert.deepEqual(JSON.parse(init.body), { patternId: 'aurora', syncZones: true });
  }
  const read = await r.read();
  assert.equal(groupLookReport(read).playing, 'Aurora');
  assert.equal(pieceLookLine(read[0]), 'Aurora · Live only');
  assert.equal(resumeOf(read[0]), null);
  assert.equal(read.some(livePatternBlocksMood), true);
  const remembered = { all: { look: 'Custom', brightness: 0.3 }, own: {} };
  assert.equal(playingAfter(remembered, { who: 'all', pieces: read }), remembered);
  assert.equal(groupLookReport([{ ...read[0], stream: 'Live stream' }, read[1]]).playing, null);
  r.cards[1].refuse = true;
  const partial = await sendToAll(read, lookChoices(read)[1], { fetchImpl: r.fetchImpl });
  assert.equal(partial.summary.accepted, 1);
  assert.equal(partial.summary.verified, 1);
  assert.equal(r.calls.filter(call => call.pathname.endsWith('/control')).length, 4);
});

test('warm All and solo presses dispatch before synchronous diagnostics and verify exactly the chosen cards', async t => {
  const r = liveRoom('f');
  for (const card of r.cards) card.patterns.patterns.push({ id: 'evening', label: 'Evening' });
  const pieces = await r.read();
  const action = { kind: 'look', name: 'Evening' };
  const options = { fetchImpl: r.fetchImpl, guardControllers: true };
  assert.equal((await sendToAll(pieces, action, options)).summary.verified, 2);
  let elapsed = 0;
  t.after(subscribeCardActionTrail(() => {
    // Session-storage serialization and synchronous subscribers must not
    // sit between the two dispatches. Model their cost without sleeping.
    if (readCardActionTrail().recent.at(-1).step === 'sent') elapsed += 20;
  }));
  for (const chosen of [pieces, [pieces[0]], [pieces[1]], pieces]) {
    r.calls.length = 0;
    const actionId = beginGroupLook(action);
    const start = elapsed;
    const dispatches = [];
    const config = { ...options, actionId, now: () => elapsed, fetchImpl: (url, init) => {
      if (url.endsWith('/control')) dispatches.push(elapsed - start);
      return r.fetchImpl(url, init);
    } };
    const results = chosen.length === 1 ? [await sendToOne(chosen[0], action, config)]
      : (await sendToAll(chosen, action, config)).results;
    finishGroupLook(actionId, results, chosen, true);
    assert.ok(results.every(result => result.status === 'changed'));
    assert.deepEqual(dispatches, chosen.map(() => 0));
    assert.deepEqual(r.calls.map(call => call.host), [...chosen, ...chosen, ...chosen].map(piece => piece.host));
    for (const piece of chosen) {
      const calls = r.calls.filter(call => call.host === piece.host);
      assert.deepEqual(calls.map(call => call.pathname), ['/api/status', '/api/exact/v1/control', '/api/status']);
      assert.ok(calls.every(call => call.init.priority === 'high'));
      assert.equal(calls[1].init.headers.get('X-Lightweaver-Card-Id'), piece.cardId);
      assert.equal(calls[1].init.headers.get('X-Lightweaver-Boot-Id'), piece.bootId);
    }
    const { recent } = readCardActionTrail();
    const events = recent.filter(entry => entry.click === recent.at(-1).click);
    assert.deepEqual(events.map(entry => entry.step), ['start', ...chosen.map(() => 'sent'), ...chosen.map(() => 'reply'), 'ok']);
    for (const sent of events.filter(entry => entry.step === 'sent')) {
      assert.ok(sent.cardId && sent.bootId && sent.projectId);
      assert.ok(events.some(reply => reply.step === 'reply' && reply.cardId === sent.cardId && reply.bootId === sent.bootId));
    }
  }
});

test('an in-progress look is immediate feedback for this press only, never a playback receipt', () => {
  const all = { target: 'all' };
  const right = { target: 'piece-2' };
  for (const choice of [all, right]) {
    const waiting = { choice, pendingLook: 'Evening' };
    const pending = session.placeFeedback(choice, waiting, null);
    assert.equal(pending.pendingLook, 'Evening');
    assert.equal(pending.report, null);
    assert.equal(pending.sentence, '');
    assert.equal(session.placeFeedback({ ...choice }, waiting, null).pendingLook, undefined);
    assert.equal(session.placeFeedback(choice, { choice, text: 'Failed.' }, null).pendingLook, undefined);
  }
});

test('group status checks do not look like failed commands, including after a verified send', () => {
  const totals = { discovered: 2, available: 2 };
  const sent = { ...totals, accepted: 2, verified: 2 };
  const checked = { ...totals, accepted: 0, verified: 0, statusOnly: true };
  assert.equal(groupControlLine(checked), '2 discovered · 2 available · Status only');
  assert.equal(groupControlLine({ ...checked, pending: true }), '2 discovered · 2 available');
  assert.equal(groupControlLine(sent), '2 discovered · 2 available · 2 accepted · 2 verified');
  assert.equal(groupControlLine({ ...sent, historical: true, available: 1 }),
    '2 discovered · 1 available · Last command · 2 accepted · 2 verified');
  assert.equal(groupControlLine({ ...totals, available: 1, accepted: 0, verified: 0 }),
    '2 discovered · 1 available · 0 accepted · 0 verified');
});

test('returning to All after a solo play has no group receipt until the next All command', async () => {
  const pieces = await liveRoom(3).read();
  const all = { target: 'all' };
  const right = { target: 'piece-2' };
  const back = { ...all };
  const line = (scope, feedback, outcome, pending = false) => {
    const { report } = session.placeFeedback(scope, feedback, outcome);
    return groupControlLine(groupControlSummary(report, pieces, pending));
  };
  const sent = { choice: all, summary: { discovered: 2, available: 2, accepted: 2, verified: 2 } };
  const read = { choice: all, statusOnly: true };
  const solo = { choice: right, text: 'Changed on Mandala.' };
  assert.equal(line(all, null, sent), '2 discovered · 2 available · 2 accepted · 2 verified');
  assert.equal(line(all, null, { ...sent, summary: { ...sent.summary, historical: true, available: 1 } }),
    '2 discovered · 1 available · Last command · 2 accepted · 2 verified');
  assert.equal(line(all, null, read), '2 discovered · 2 available · Status only');
  assert.equal(line(back, solo, read), '2 discovered · 2 available · Status only');
  assert.equal(line(back, solo, sent), '2 discovered · 2 available · Status only');
  assert.equal(line(back, solo, null, true), '2 discovered · 2 available');
  const blocked = { choice: back, summary: { discovered: 2, available: 1, accepted: 0, verified: 0 } };
  assert.equal(line(back, null, blocked), '2 discovered · 1 available · 0 accepted · 0 verified');
  const retake = { choice: back, statusOnly: false };
  assert.equal(line(back, null, retake), '2 discovered · 2 available · 0 accepted · 0 verified');
  assert.equal(line({ ...back }, solo, retake), '2 discovered · 2 available · Status only');
});

test('a room read distinguishes current streams from the installed look and stale source labels', () => {
  const art = ART('a', 'Tree', CARDS[0].cardId);
  const read = (status, currentId = 'l-ember') => pieceFromReads(art, CARDS[0].hostname,
    { cardId: art.cardId, currentLookId: 'l-ember', ...status }, { currentId, patterns: LOOKS.a }, null);
  for (const details of [{ studioStream: true }, { frameSource: 'studio' }]) {
    const live = read({ streaming: true, ...details });
    assert.equal(live.stream, 'Studio stream');
    assert.equal(live.currentLookId, 'l-ember');
    assert.ok(!read({ streaming: false, ...details }).stream);
    assert.ok(!read(details).stream);
  }
  for (const details of [{}, { frameSource: 'artnet' }, { frameSource: 'unknown' }, { studioStream: false, frameSource: 'studio' }]) {
    assert.equal(read({ streaming: true, ...details }).stream, 'Live stream');
  }
  assert.ok(read({ currentPatternId: 'l-drift' }).lookConflict);
  assert.ok(read({}, 'l-drift').lookConflict);
  assert.ok(!read({ currentPatternId: 'l-ember' }).lookConflict);
});

test('an assignment refresh keeps only identical piece and card pairs, including after removal or return', async () => {
  const [sky, spirit, spare] = CARDS;
  const tree = ART('a', 'Tree', sky.cardId);
  const mandala = ART('b', 'Mandala', spirit.cardId);
  const original = [tree, mandala];
  const moved = [tree, { ...mandala, cardId: spare.cardId }];
  const { fetchImpl } = network(Object.fromEntries(CARDS.map(c => [c.hostname, cardAt({ id: c.cardId })])));
  const read = await findPlace(original, { fetchImpl, cards: CARDS });
  assert.equal(session.placeMembershipKey(original), session.placeMembershipKey([mandala, tree]));
  assert.notEqual(session.placeMembershipKey(original), session.placeMembershipKey(moved));
  assert.notEqual(session.placeMembershipKey(original), session.placeMembershipKey([tree]));
  assert.deepEqual(session.currentPlacePieces([mandala, tree], read), [read[1], read[0]]);
  const next = session.currentPlacePieces(moved, read);
  assert.equal(next[0], read[0]);
  assert.equal(next[1].cardId, spare.cardId);
  assert.equal(next[1].reachable, false);
  assert.equal(next[1].host, '');
  assert.equal(next[1].bootId, '');
  assert.deepEqual(next[1].looks, []);
  assert.equal(session.controlFailureSentence(next[1]), 'The card for Mandala changed. Look again.');
  assert.equal(session.currentPlacePieces(original, next)[1].reachable, false);
  const remaining = session.currentPlacePieces([tree], read);
  assert.deepEqual(remaining, [read[0]]);
  assert.equal(session.currentPlacePieces(original, remaining)[1].reachable, false);
  const replacedPiece = { ...mandala, id: 'different' };
  assert.equal(session.currentPlacePieces([replacedPiece], read)[0].reachable, false);
  const checked = await findPlace(moved, { fetchImpl, cards: CARDS });
  assert.equal(session.currentPlacePieces(moved, checked)[1].host, spare.hostname);
});

test('feedback and a pending offer belong to the original choice, never a removed or restored membership', () => {
  const choice = { target: 'all', members: 'tree-mandala' };
  const offer = { choice, retry() { throw Error('stale'); } };
  const feedback = { choice, text: 'Tree ready.', spread: 0 };
  assert.deepEqual(session.placeFeedback(choice, feedback, offer), { report: offer, sentence: 'Tree ready.', spread: 0 });
  for (const current of [{ ...choice, members: 'tree' }, { ...choice }, { ...choice, target: 'tree' }]) {
    assert.deepEqual(session.placeFeedback(current, feedback, offer), { report: null, sentence: '', spread: null });
  }
});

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

test('a place can read a known account card with only its full ID and refuses a suffix collision', async () => {
  const cardId = 'lw-000000000001';
  const artwork = ART('a1', 'Tree', cardId);
  const cards = [{ cardId }];
  const card = cardAt({ id: 'lw-ffffffff0001' });
  const { fetchImpl, calls } = network({ 'lightweaver-0001.local': card });
  const wrong = await findPiece(artwork, { cards, fetchImpl });
  assert.equal(wrong.reason, 'wrong-card');
  assert.equal(wrong.reachable, false);
  card.state.id = cardId;
  const right = await findPiece(artwork, { cards, fetchImpl });
  assert.equal(right.host, 'lightweaver-0001.local');
  assert.equal(right.reachable, true);
  assert.equal(card.state.statusReads, 2);
  assert.ok(calls.every(({ host, init }) => host === right.host && (init.method || 'GET') === 'GET'));
  assert.deepEqual(candidateHosts(artwork), [], 'an artwork link alone is not a remembered account card');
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

test('All requires confirmation to skip an unfinished Wi-Fi join and never replays a look after a fresh check', async () => {
  const tree = cardAt({ id: CARDS[0].cardId });
  const mandala = cardAt({ id: CARDS[1].cardId });
  const other = cardAt({ id: CARDS[2].cardId });
  mandala.state.wifi = { transition: 'handoff-ready', transitionPending: true, handoffGeneration: 7 };
  const { fetchImpl, calls } = network({
    [CARDS[0].address]: tree, [CARDS[1].hostname]: mandala, [CARDS[1].address]: other,
  });
  const arts = [ART('a1', 'Tree', tree.state.id), ART('a2', 'Mandala', mandala.state.id)];
  const pieces = await findPlace(arts, { cards: CARDS, fetchImpl });
  assert.deepEqual(pieces.map(piece => piece.reachable), [true, false]);
  assert.equal(pieces[1].reason, 'wifi-pending');
  const blocked = await sendToAll(pieces, { kind: 'look', name: 'Ember' }, { fetchImpl });
  assert.equal(sendSentence(blocked.results), 'Tree ready. No change sent. Mandala is still joining Wi-Fi.');
  assert.equal(tree.state.writes.length, 0);
  const sent = await sendToAll(pieces, { kind: 'look', name: 'Ember' }, { fetchImpl, allowPartial: true });
  assert.equal(sendSentence(sent.results), 'Changed on 1 of 2. Mandala is still joining Wi-Fi.');
  assert.deepEqual(sent.results.map(r => r.status), ['changed', 'not-found']);
  assert.equal(sent.results[1].reason, 'wifi-pending');
  assert.equal(tree.state.statusReads, 1);
  assert.equal(tree.state.writes.length, 1);
  assert.equal(mandala.state.writes.length, 0);
  assert.equal(other.state.writes.length, 0);
  assert.equal(calls.some(call => call.url.endsWith('/handoff-ack')), false);
  mandala.state.wifi = { transition: 'station', transitionPending: false };
  const fresh = await findPlace(arts, { cards: CARDS, fetchImpl });
  assert.ok(fresh.every(piece => piece.reachable));
  assert.equal(mandala.state.writes.length, 0);
  await sendToAll(fresh, { kind: 'look', name: 'Drift' }, { fetchImpl });
  assert.deepEqual(mandala.state.writes.map(w => w.body.patternId), ['l-drift']);
});

test('a pending route cannot win over a verified route or identify the wrong card', async () => {
  const [card] = CARDS;
  const art = ART('a1', 'Tree', card.cardId);
  const waiting = cardAt({ id: card.cardId });
  const ready = cardAt({ id: card.cardId });
  waiting.state.wifi = { transition: 'handoff-ready' };
  assert.equal(pieceFromReads(art, card.hostname, { cardId: card.cardId, wifi: waiting.state.wifi }).reason, 'wifi-pending');
  const { fetchImpl } = network({ [card.hostname]: waiting, [card.address]: ready });
  for (const slower of [card.address, card.hostname]) {
    const piece = await findPiece(art, { cards: CARDS, fetchImpl: async (url, init) => {
      if (new URL(url).host === slower) await new Promise(resolve => setTimeout(resolve, 20));
      return fetchImpl(url, init);
    } });
    assert.equal(piece.host, card.address);
    assert.equal(piece.reachable, true);
  }
  const wrong = await findPiece(ART('a2', 'Mandala', CARDS[1].cardId), {
    cards: CARDS, fetchImpl: network({ [CARDS[1].hostname]: waiting }).fetchImpl,
  });
  assert.equal(wrong.reason, 'wrong-card');
});

test('a legacy control recheck cannot send to a card that has started joining Wi-Fi', async () => {
  const legacy = cardAt({ id: CARDS[0].cardId, exact: false });
  const { fetchImpl } = network({ [CARDS[0].address]: legacy });
  const piece = await findPiece(ART('a1', 'Tree', legacy.state.id), { cards: CARDS, fetchImpl });
  assert.equal(piece.reachable, true);
  legacy.state.wifi = { transition: 'station', transitionPending: true };
  const result = await sendToOne(piece, { kind: 'look', name: 'Ember' }, { fetchImpl });
  assert.deepEqual([result.status, result.reason], ['failed', 'wifi-pending']);
  assert.equal(sendSentence([result]), 'Changed on 0 of 1. Tree is still joining Wi-Fi.');
  assert.equal(legacy.state.statusReads, 2);
  assert.equal(legacy.state.writes.length, 0);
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
  const stopped = await sendToAll(pieces, { kind: 'look', name: 'Ocean' }, { fetchImpl });
  assert.equal(stopped.stopped, true);
  const some = await sendToAll(pieces, { kind: 'look', name: 'Ocean' }, { fetchImpl, allowPartial: true });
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
  const stopped = await sendToAll(pieces, { kind: 'playlist', verb: 'pause' }, { fetchImpl });
  assert.equal(stopped.stopped, true);
  assert.equal(lotus.state.writes.length, 0);
  const sent = await sendToAll(pieces, { kind: 'playlist', verb: 'pause' }, { fetchImpl, allowPartial: true });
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

test('a 200 response must confirm the requested piece, boot and look before counting it', async () => {
  const id = 'lw-000000000001';
  const { fetchImpl } = network({ 'lw-000000000001.local': cardAt({ id }) });
  const piece = await findPiece(ART('a1', 'Lotus', id), { cards: CARDS, fetchImpl });
  const send = body => sendToOne(piece, { kind: 'look', name: 'Ember' }, {
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => body }),
  });
  const good = { ok: true, cardId: id, bootId: 'boot-1', patternId: 'l-ember', appliedPatternId: 'l-ember' };
  assert.equal((await send(good)).status, 'changed');
  assert.equal((await send({ ok: true, cardId: id, appliedPatternId: 'l-ember' })).status, 'changed');
  for (const [body, expected] of [
    [null, 'unconfirmed'], [{}, 'unconfirmed'], [{ ok: false }, 'unconfirmed'],
    [{ ok: true }, 'unconfirmed'],
    [{ ok: true, cardId: id, patternId: 'l-ember' }, 'unconfirmed'],
    [{ ok: true, cardId: id, confirmedLook: { patternId: 'l-ember' } }, 'unconfirmed'],
    [{ ok: true, appliedPatternId: 'l-ember' }, 'unconfirmed'],
    [{ ...good, cardId: 'lw-000000000002' }, 'wrong-card'],
    [{ ...good, bootId: 'boot-2' }, 'card-restarted'],
    [{ ...good, appliedPatternId: 'l-drift' }, 'unconfirmed'],
    [{ ...good, patternId: 'l-drift' }, 'unconfirmed'],
    [{ ...good, confirmedLook: { patternId: 'l-drift' } }, 'unconfirmed'],
    [{ ...good, streamKept: true }, 'unconfirmed'],
  ]) {
    const result = await send(body);
    assert.deepEqual([result.status, result.reason], ['failed', expected], JSON.stringify(body));
  }
});

test('an accepted look without applied evidence stops a scene on that piece without a retry', async () => {
  const id = CARDS[0].cardId;
  const { fetchImpl } = network({ [CARDS[0].hostname]: cardAt({ id }) });
  const piece = await findPiece(ART('a1', 'Lotus', id), { cards: CARDS, fetchImpl });
  const writes = [];
  const scene = { pieces: [{ artworkId: 'a1', lookId: 'l-drift', brightness: 0.4 }], playing: true };
  const [result] = await recallScene(scene, [piece], { fetchImpl: async (_, init) => {
    const body = JSON.parse(init.body);
    writes.push(body);
    return { ok: true, json: async () => ({ ok: true, cardId: id, patternId: body.patternId }) };
  } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.actions, []);
  assert.deepEqual(writes, [{ patternId: 'l-drift', syncZones: true }]);
});

test('a legacy pattern reply still works after the separate exact card and boot check', async () => {
  const id = CARDS[0].cardId;
  const old = cardAt({ id, exact: false });
  const { fetchImpl } = network({ [CARDS[0].hostname]: old });
  const piece = await findPiece(ART('a1', 'Lotus', id), { cards: CARDS, fetchImpl });
  const reads = old.state.statusReads;
  const result = await sendToOne(piece, { kind: 'look', name: 'Drift' }, { fetchImpl });
  assert.equal(result.status, 'changed');
  assert.equal(old.state.statusReads, reads + 1);
  assert.equal(old.state.writes.length, 1);
  assert.match(old.state.writes[0].url, /\/api\/control$/);
});

test('All reports the applied look for each exact card as it answers, including partial success', async () => {
  const cards = CARDS.slice(0, 2).map(({ cardId }, i) => cardAt({ id: cardId, looks: i ? LOOKS.b : LOOKS.a }));
  const { fetchImpl } = network(Object.fromEntries(cards.map((card, i) => [CARDS[i].hostname, card])));
  const pieces = await findPlace(cards.map((_, i) => ART('a' + i, 'Piece ' + i, CARDS[i].cardId)), { cards: CARDS, fetchImpl });
  const applied = [];
  const prepareLook = (piece, id) => () => applied.push([piece.cardId, piece.bootId, id]);
  const options = { prepareLook, fetchImpl: async (url, init) => {
    const reply = await fetchImpl(url, init);
    if (new URL(url).host === CARDS[1].hostname) return { ok: true, json: async () => ({ ok: true, cardId: CARDS[1].cardId }) };
    return reply;
  } };
  const { results } = await sendToAll(pieces, { kind: 'look', name: 'Ember' }, options);
  assert.deepEqual(results.map(result => result.status), ['changed', 'failed']);
  assert.deepEqual(applied, [[CARDS[0].cardId, 'boot-1', 'l-ember']]);
  assert.deepEqual(cards.map(card => card.state.writes.length), [1, 1]);
  await sendToOne(pieces[1], { kind: 'look-id', lookId: 'k-ocean' }, { fetchImpl, prepareLook });
  await sendToOne(pieces[0], { kind: 'brightness', value: 0.3 }, { fetchImpl, prepareLook });
  await sendToOne({ ...pieces[0], exact: false }, { kind: 'look', name: 'Drift' }, { fetchImpl, prepareLook });
  assert.deepEqual(applied, [[CARDS[0].cardId, 'boot-1', 'l-ember'], [CARDS[1].cardId, 'boot-1', 'k-ocean']]);
});

test('All waits for the editor on that piece only and skips a refused stop without losing the other acknowledgement', async () => {
  const cards = CARDS.slice(0, 2).map(({ cardId }, i) => cardAt({ id: cardId, looks: i ? LOOKS.b : LOOKS.a }));
  const { fetchImpl } = network(Object.fromEntries(cards.map((card, i) => [CARDS[i].hostname, card])));
  const pieces = await findPlace(cards.map((_, i) => ART('a' + i, 'Piece ' + i, CARDS[i].cardId)), { cards: CARDS, fetchImpl });
  let refuse;
  const wait = new Promise(resolve => { refuse = resolve; });
  const applied = [];
  const sending = sendToAll(pieces, { kind: 'look', name: 'Ember' }, {
    fetchImpl,
    prepareLook: piece => () => applied.push(piece.cardId),
    withLook: async (piece, write) => {
      if (piece !== pieces[0]) return write();
      await wait;
      throw Object.assign(new Error('stop failed'), { reason: 'preview-stop' });
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  refuse();
  const { results } = await sending;
  assert.deepEqual(cards.map(card => card.state.writes.length), [0, 1]);
  assert.deepEqual(applied, [pieces[1].cardId]);
  assert.deepEqual(results.map(r => r.status), ['failed', 'changed']);
  assert.match(sendSentence(results), /Changed on 1 of 2.*preview/i);
});

test('a retired preview route keeps its reason on the next All press without replaying it', async () => {
  assert.equal(pieceCheckHint('wifi-pending'), 'still joining Wi-Fi');
  assert.equal(pieceCheckHint('not-found'), '');
  for (const [reason, message] of [
    ['preview-stop', /stop the preview on Tree/i],
    ['preview-changed', /card or project for Tree changed/i],
    ['lights-busy', /light test.*Tree/i],
  ]) {
    let requests = 0;
    const { results } = await sendToAll([
      { name: 'Tree', artworkId: 'tree', reachable: false, reason },
      { name: 'Mandala', artworkId: 'mandala', reachable: false, reason: 'not-found' },
    ], { kind: 'look', name: 'Ember' }, { fetchImpl: () => { requests++; } });
    assert.equal(requests, 0);
    assert.equal(results[0].reason, reason);
    assert.match(pieceCheckHint(reason), /Look again/);
    assert.match(sendSentence(results), message);
    assert.match(sendSentence(results), /Mandala was not found on this network/);
    assert.doesNotMatch(sendSentence(results), /Tree.*not found/);
  }
});

test('a broken Patterns listener cannot block a group command or turn its acknowledgement into a failure', async () => {
  const card = cardAt({ id: CARDS[0].cardId });
  const { fetchImpl } = network({ [CARDS[0].hostname]: card });
  const piece = await findPiece(ART('one', 'Tree', CARDS[0].cardId), { cards: CARDS, fetchImpl });
  const broken = () => { throw new Error('listener unavailable'); };
  for (const prepareLook of [broken, () => broken]) {
    const reply = await sendToOne(piece, { kind: 'look', name: 'Drift' }, { fetchImpl, prepareLook });
    assert.equal(reply.status, 'changed');
  }
  assert.equal(card.state.writes.length, 2);
});

test('a pending group reply retires on a newer group command, local tap or tab change', () => {
  const piece = { exact: true, host: CARDS[0].address, cardId: CARDS[0].cardId, bootId: 'boot-1' };
  let selection = 1;
  const applied = [];
  const watch = () => watchPlaceLooks(piece, () => selection, pattern => applied.push(pattern));
  const close = watch();
  for (const change of [{ cardId: CARDS[1].cardId }, { host: CARDS[1].address }, { bootId: 'boot-2' }, { exact: false }]) {
    assert.equal(preparePlaceLook({ ...piece, ...change }, 'fire'), null);
  }
  const first = preparePlaceLook(piece, 'fire');
  preparePlaceLook(piece, 'aurora')();
  first();
  const delayed = preparePlaceLook(piece, 'fire');
  selection++;
  delayed();
  const previousTab = preparePlaceLook(piece, 'fire');
  close();
  const reopen = watch();
  previousTab();
  reopen();
  assert.deepEqual(applied, ['aurora']);
});

test('only a fresh status can replace the group confirmation, even if it repeats an earlier ID', () => {
  const before = { currentPatternId: 'plasma' };
  const applied = { patternId: 'aurora', before, confirmedAt: 30 };
  assert.equal(playingAfterPlaceLook(before, applied), 'aurora');
  assert.equal(playingAfterPlaceLook(recordStatusRead({ ...before }, 20), applied), 'aurora');
  assert.equal(playingAfterPlaceLook(recordStatusRead({ ...before }, 40), applied), 'plasma');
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

for (const ripple of [false, true]) test('explicit scene subset keeps the exact missing look and omits every action on excluded pieces' + (ripple ? ' in a ripple' : ''), async () => {
  const { lotus, tree, rings, pieces, fetchImpl } = await threePieces({ trouble: { missing: ['lw-000000000002.local'] } });
  const scene = { version: 1, playing: true, pieces: [
    { artworkId: 'a1', lookName: 'Ocean', brightness: 0.3 },
    { artworkId: 'a2', lookName: 'Ember', brightness: 0.3 },
    { artworkId: 'a3', lookName: 'Ember', brightness: 0.3 },
  ] };
  const { plans, problems } = sceneActions(scene, pieces);
  const ready = piece => {
    const missing = problems.find(issue => issue.artworkId === piece.artworkId);
    return missing ? { status: 'skipped', lookName: missing.lookName } : plans.some(plan => plan.piece === piece);
  };
  const first = await reservePlace(pieces, { fetchImpl, ready });
  assert.equal(first.stopped, true);
  const results = pieces.map(piece => ({ name: piece.name, ...(first.failures.get(piece.artworkId) || { status: 'ready' }) }));
  assert.equal(sendSentence(results), 'Rings ready. No change sent. Tree was not found on this network. Lotus does not have the look Ocean.');
  assert.equal(lotus.state.writes.length + tree.state.writes.length + rings.state.writes.length, 0);
  const reservation = await reservePlace(pieces, { fetchImpl, ready, excluded: first.failures });
  assert.equal(reservation.available, 1);
  const waits = [];
  const options = { fetchImpl, reservation, wait: async ms => waits.push(ms) };
  const outcome = ripple ? (await recallRipple(scene, pieces, options)).results : await recallScene(scene, pieces, options);
  assert.deepEqual(waits, []);
  assert.equal(sceneSentence(outcome, 'Evening'), 'Evening is on 1 of 3 pieces. Tree was not reached. Lotus does not have the look Ocean.');
  assert.equal(lotus.state.writes.length + tree.state.writes.length, 0);
  assert.equal(rings.state.writes.length, 3);
});

test('an absent or unlinked saved scene member counts in the result without entering discovery or receiving a command', async () => {
  const { lotus, tree, pieces, fetchImpl } = await threePieces();
  const scene = { version: 1, playing: true, pieces: [
    { artworkId: 'a1', lookName: 'Drift' },
    { artworkId: 'a2', lookName: 'Ember' },
    { artworkId: 'old-piece', lookName: 'Ember' },
  ] };
  const list = sceneMembers(scene, pieces, ['a1', 'a3']);
  const first = await reservePlace(list, { fetchImpl });
  assert.equal(first.stopped, true);
  assert.equal(first.available, 1);
  const reservation = await reservePlace(list, { fetchImpl, excluded: first.failures });
  const outcome = await recallScene(scene, list, { fetchImpl, reservation });
  const words = sceneSentence(outcome, 'Evening');
  assert.match(words, /^Evening is on 1 of 3 pieces\./);
  assert.match(words, /Tree is not linked/);
  assert.match(words, /saved piece is no longer here/);
  assert.equal(lotus.state.writes.length, 2);
  assert.equal(tree.state.writes.length, 0);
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
