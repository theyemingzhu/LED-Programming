// The daily check over its real routes, with a clock and pretend cards. The
// store is the in-memory twin; tests/cloud-bindings.mjs runs the same path on D1.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { createMemoryLibraryStore } from '../library/_shared/memoryStore.js';
import { makeLinkToken } from '../library/_shared/artworkLinks.js';
import { handleLibraryRequest } from '../library/_shared/router.js';
import { handlePiecePagesRequest } from './[[path]].js';

const SITE = 'https://led.mandalacodes.com';
const owner = { email: 'owner@example.test', role: 'owner', subject: 'access-owner' };
const worker = { email: 'worker@example.test', role: 'worker', subject: 'access-worker' };
const customer = { accountId: 'account-customer', username: 'guest', displayName: 'Guest', role: 'customer', subject: 'account:account-customer', mustChangePassword: false };
const key = () => crypto.randomUUID();
const sha = value => createHash('sha256').update(value).digest('hex');
const CARD = ['lw-00000000000a', 'lw-00000000000b', 'lw-00000000000c'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CHICAGO = 'America/Chicago';
const local = (at, timeZone = CHICAGO) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at);

const project = id => ({
  version: 3, id, name: id,
  layout: { strips: [], starterPending: false, viewBox: '0 0 640 400' },
  pattern: { activePatternId: 'aurora', masterBrightness: 1 },
  show: {}, live: {}, devices: {},
});

const wiring = [{ id: 'out1', pin: 18, pixels: 400, segments: [{ id: 'a', count: 400, direction: 'forward' }] }];
const configOf = (documentId, look, extra = {}) => ({
  led: { type: 'WS2812B', maxMilliamps: 2000, outputs: wiring, ...extra.led },
  piece: { id: documentId, name: documentId },
  looks: [{ id: look }], projectRevision: 1, projectFingerprint: sha(`${documentId}:${look}`), ...extra.config,
});

// A card as the website meets it: the wire format of the contract and nothing else.
function pretendCard({ world, name, cardId, token }) {
  const card = {
    name, cardId, token,
    held: { documentId: '', revision: 0, fingerprint: '' }, build: 3500, staged: '', offer: null, last: null, next: 0, switchAt: null,
    online: true, selfInstall: true, asks: [], installs: [], wiring, wantsToFail: 0,
    info: () => ({
      app: 'Lightweaver', id: cardId, firmwareVersion: '1.9.1', buildNumber: card.build, buildId: 'c'.repeat(40),
      ip: '192.168.7.9', wifi: { ssid: 'Our home' }, hostname: 'lw-secret.local',
      capabilities: { dailyCheck: 1, powerSavesDirectly: 1, ...(card.selfInstall ? { selfInstall: 1 } : {}) },
      limits: { configJsonBytes: 65536 }, outputs: card.wiring, ledType: 'WS2812B', maxMilliamps: 1500, maxMilliampsSource: 'config',
      piece: { id: card.held.documentId }, projectRevision: card.held.revision, projectFingerprint: card.held.fingerprint,
    }),
    status: () => ({ resume: { look: 'ocean', brightness: 0.4, state: 'playing' }, network: { ssid: 'Our home' } }),
    async ask() {
      const response = await world.piece('POST', '/check', {
        token: card.token, body: { v: 1, cardId, info: card.info(), status: card.status(), staged: card.staged, last: card.last },
      });
      const answer = await response.json();
      card.asks.push({ at: world.now, status: response.status, answer });
      if (response.status !== 200) { card.next = world.now + 6 * HOUR; return answer; }
      card.last = null;
      card.next = world.now + answer.nextInS * 1000;
      if (!answer.offer) { card.staged = ''; card.offer = null; card.switchAt = null; return answer; }
      if (card.staged !== answer.offer.id) {
        card.staged = '';
        if (answer.offer.kind === 'project') {
          for (const item of [answer.offer.config, ...answer.offer.files]) {
            const file = await world.piece('GET', item.url.replace('/api/piece', ''), { token: card.token });
            assert.equal(file.status, 200);
            const bytes = Buffer.from(await file.arrayBuffer());
            assert.equal(bytes.length, item.bytes);
            assert.equal(sha(bytes), item.sha256);
            if (item === answer.offer.config) card.config = JSON.parse(bytes);
          }
        }
        card.offer = answer.offer;
        card.staged = answer.offer.id;
        card.next = world.now + 5000;
      }
      card.switchAt = answer.switchInS === null ? null : world.now + answer.switchInS * 1000;
      return answer;
    },
    change() {
      const { offer } = card;
      card.switchAt = null;
      if (card.wantsToFail > 0) {
        card.wantsToFail -= 1;
        card.last = { offer: offer.id, result: 'failed', reason: 'the lights did not start' };
      } else {
        if (offer.kind === 'software') card.build = offer.software.build;
        else card.held = { documentId: card.config.piece.id, revision: card.config.projectRevision, fingerprint: card.config.projectFingerprint };
        card.last = { offer: offer.id, result: 'installed', reason: '' };
        card.installs.push({ at: world.now, offer });
      }
      card.staged = '';
      card.offer = null;
      card.next = world.now + 3 * MINUTE; // it restarted
    },
  };
  return card;
}

async function world({ pieces = 1, at = '2026-12-27T00:00:00Z' } = {}) {
  const w = { now: Date.parse(at), published: { build: 3600, version: '1.10.0', buildId: 'd'.repeat(40) }, timeZone: CHICAGO, cards: [] };
  w.store = createMemoryLibraryStore({ now: () => w.now });
  const env = { ASSETS: { fetch: async () => Response.json({ buildNumber: w.published.build, firmwareVersion: w.published.version, buildId: w.published.buildId }) } };
  w.piece = (method, path, { token, body, headers = {} } = {}) => {
    const request = new Request(`${SITE}/api/piece${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    Object.defineProperty(request, 'cf', { value: { timezone: w.timeZone } });
    return handlePiecePagesRequest({ request, env }, { store: w.store });
  };
  w.library = async (method, path, { identity = owner, body } = {}) => {
    const response = await handleLibraryRequest({
      request: new Request(`${SITE}/api/library/${path}`, {
        method, headers: { 'content-type': 'application/json', origin: SITE, 'x-lightweaver-request': key() }, body: body === undefined ? undefined : JSON.stringify(body),
      }),
      identity, store: w.store, readPublishedRelease: async () => w.published,
    });
    return { status: response.status, body: await response.json() };
  };
  w.place = await w.store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  for (const [index, name] of ['Left', 'Middle', 'Right'].slice(0, pieces).entries()) {
    const saved = await w.store.createProject({ title: name, project: project(`lwproj-${name}`), actor: owner, idempotencyKey: key() });
    const artwork = await w.store.createArtwork({ artwork: { name, placeId: w.place.id, projectId: saved.id, cardId: CARD[index], position: index }, actor: owner, idempotencyKey: key() });
    const { status, body } = await w.library('POST', `artworks/${artwork.id}/daily-check`, { body: {} });
    assert.equal(status, 201);
    const card = pretendCard({ world: w, name, cardId: CARD[index], token: body.token });
    Object.assign(card, { artworkId: artwork.id, projectId: saved.id, documentId: `lwproj-${name}`, revision: 1 });
    card.held = { documentId: card.documentId, revision: 7, fingerprint: sha('before') };
    card.next = w.now + 3 * MINUTE + index * 1000;
    w.cards.push(card);
  }
  w.artwork = async (card, identity = owner) => (await w.store.listArtworks({ identity })).artworks.find(item => item.id === card.artworkId);
  // What Studio does after "Send version N": publish, then prepare it in the browser.
  w.prepare = async (card, look, { identity = owner, config, ...rest } = {}) => {
    const { body: check } = await w.library('GET', `artworks/${card.artworkId}/daily-check`, { identity });
    return w.library('PUT', `artworks/${card.artworkId}/daily-check/build`, {
      identity,
      body: { revision: check.revision, ownerSetVersion: check.ownerSetVersion, evidenceKey: check.evidenceKey, config: config || configOf(card.documentId, look), files: [], ...rest },
    });
  };
  w.send = async (card, look, options) => {
    await w.store.publishArtwork({ id: card.artworkId, revision: 1, actor: owner, idempotencyKey: key() });
    return w.prepare(card, look, options);
  };
  // Let time pass. Cards ask when they are due and change at their moment.
  w.until = async (at, { every = 5000 } = {}) => {
    const end = typeof at === 'string' ? Date.parse(at) : at;
    for (; w.now < end; w.now += every) {
      for (const card of w.cards) {
        if (!card.online) continue;
        if (card.switchAt !== null && w.now >= card.switchAt) card.change();
        else if (w.now >= card.next) await card.ask();
      }
    }
  };
  return w;
}

test('one piece: it asks at night, fetches what was sent, changes on its own and says so', async () => {
  const w = await world();
  const [card] = w.cards;
  await w.until('2026-12-27T00:05:00Z');
  const first = card.asks[0].answer;
  assert.deepEqual(Object.keys(first).sort(), ['nextInS', 'offer', 'switchInS', 'v']);
  assert.equal(first.offer, null);
  assert.match(local(card.next), /^0[34]:/);
  assert.equal((await w.artwork(card)).dailyCheck.needsBuild, false); // nothing was sent

  await w.store.publishArtwork({ id: card.artworkId, revision: 1, actor: owner, idempotencyKey: key() });
  assert.equal((await w.artwork(card)).dailyCheck.needsBuild, true);
  assert.equal((await w.prepare(card, 'waves')).status, 200);
  const waiting = (await w.artwork(card)).dailyCheck;
  assert.equal(waiting.needsBuild, false);
  assert.deepEqual(waiting.waiting, { kind: 'project', staged: false, switchAt: null, pieces: 1, revision: 1, ownLooks: false });

  await w.until('2026-12-27T12:00:00Z');
  assert.equal(card.installs.length, 1);
  assert.match(local(card.installs[0].at), /^0[34]:/);
  // One revision on from what it held, and the power limit it was given at home.
  assert.equal(card.config.projectRevision, 8);
  assert.equal(card.config.led.maxMilliamps, 1500);
  const after = await w.artwork(card);
  assert.equal(after.dailyCheck.looks, 'holds');
  assert.equal(after.dailyCheck.waiting, null);
  assert.equal(after.dailyCheck.last.result, 'installed');
  assert.equal(after.installedRevision, 1);
  assert.equal(after.buildNumber, 3500);
  assert.deepEqual(after.resume, { look: 'ocean', brightness: 0.4, state: 'playing' });

  // And then it is quiet: one ask a night, and nothing is changed again.
  const asked = card.asks.length;
  await w.until('2026-12-30T12:00:00Z', { every: 30_000 });
  assert.equal(card.asks.length - asked, 3);
  assert.equal(card.installs.length, 1);
});

test('three linked pieces: all or wait, one offline for a night, one late, one that fails twice', async () => {
  const w = await world({ pieces: 3 });
  const [left, middle, right] = w.cards;
  await w.until('2026-12-27T00:10:00Z');
  right.online = false;
  for (const card of w.cards) assert.equal((await w.send(card, 'waves')).status, 200);

  // Night one: Right is unplugged, so nobody changes, and the others stop asking after a while.
  await w.until('2026-12-27T16:00:00Z');
  assert.deepEqual(w.cards.map(card => card.installs.length), [0, 0, 0]);
  assert.ok(left.asks.length <= 16, `Left asked ${left.asks.length} times`);
  assert.equal(left.staged, middle.staged.replace(sha('lwproj-Middle:waves').slice(0, 20), sha('lwproj-Left:waves').slice(0, 20)));
  const held = (await w.artwork(left)).dailyCheck;
  assert.equal(held.waiting.pieces, 3);
  assert.deepEqual(held.inTheWay.map(item => [item.name, item.why]), [['Right', 'silent']]);

  // It is back in the afternoon: it fetches at once, and all three change the same night, in the same second.
  right.online = true;
  right.next = w.now + 3 * MINUTE;
  await w.until('2026-12-27T18:00:00Z');
  assert.notEqual(right.staged, '');
  assert.deepEqual(w.cards.map(card => card.installs.length), [0, 0, 0]);
  await w.until('2026-12-28T12:00:00Z');
  assert.deepEqual(w.cards.map(card => card.installs.length), [1, 1, 1]);
  const moments = w.cards.map(card => card.installs[0].at);
  assert.ok(Math.max(...moments) - Math.min(...moments) <= 5000, 'they change together');
  assert.match(local(moments[0]), /^0[34]:/);
  assert.deepEqual((await w.artwork(left)).dailyCheck.inTheWay, []);

  // The next version. Middle loses its Wi-Fi after the moment was set and comes late.
  for (const card of w.cards) await w.prepare(card, 'embers');
  const round = async () => Boolean(w.cards.find(card => card.switchAt !== null));
  while (!await round()) await w.until(w.now + 5000);
  while (!w.cards.every(card => card.switchAt !== null)) await w.until(w.now + 5000);
  const at = middle.switchAt;
  middle.switchAt = null;
  middle.online = false;
  await w.until(at + 40 * MINUTE);
  assert.deepEqual(w.cards.map(card => card.installs.length), [2, 1, 2]);
  middle.online = true;
  middle.next = w.now;
  await w.until(w.now + MINUTE);
  assert.equal(middle.installs.length, 2);
  await w.until(w.now + 20 * MINUTE);
  assert.ok((await Promise.all(w.cards.map(card => w.artwork(card)))).every(item => item.dailyCheck.looks === 'holds'));

  // A version Right cannot start. The others have it; Right rests, tries once more and then gives up.
  for (const card of w.cards) await w.prepare(card, 'stars');
  right.wantsToFail = 5;
  await w.until('2026-12-31T12:00:00Z');
  assert.deepEqual([left.installs.length, middle.installs.length, right.installs.length], [3, 3, 2]);
  assert.equal(right.wantsToFail, 3);
  const gaveUp = (await w.artwork(right)).dailyCheck;
  assert.equal(gaveUp.looks, 'gave-up');
  assert.equal(gaveUp.waiting, null);
  assert.equal(gaveUp.last.reason, 'the lights did not start');
  // The next version waits for no one on its account.
  for (const card of w.cards) await w.prepare(card, 'leaves');
  right.wantsToFail = 0;
  await w.until('2027-01-01T12:00:00Z');
  assert.deepEqual(w.cards.map(card => card.installs.length), [4, 4, 3]);
});

test('a refusal is final for that offer, and the others are told who is in the way', async () => {
  const w = await world({ pieces: 2 });
  const [left, middle] = w.cards;
  await w.until('2026-12-27T00:10:00Z');
  for (const card of w.cards) await w.send(card, 'waves');
  // Its strips were changed by hand since: another number of lights.
  middle.wiring = [{ ...wiring[0], pixels: 390 }];
  middle.next = w.now;
  await w.until('2026-12-27T16:00:00Z');
  assert.deepEqual(w.cards.map(card => card.installs.length), [0, 0]);
  assert.equal((await w.artwork(middle)).dailyCheck.problem, 'wiring-changed');
  assert.deepEqual((await w.artwork(left)).dailyCheck.inTheWay.map(item => [item.name, item.why]), [['Middle', 'problem']]);

  middle.wiring = wiring;
  middle.next = w.now;
  await middle.ask();
  middle.last = { offer: middle.staged, result: 'refused', reason: 'this card cannot take it' };
  middle.staged = '';
  middle.offer = null;
  await middle.ask();
  assert.equal(middle.asks.at(-1).answer.offer, null);
  assert.equal((await w.artwork(middle)).dailyCheck.looks, 'gave-up');
  assert.deepEqual((await w.artwork(left)).dailyCheck.inTheWay.map(item => item.why), ['gave-up']);
  assert.ok(w.now - left.asks.at(-1).at > HOUR);
});

test('card software goes first, only where an owner chose it, and only the published one', async () => {
  const w = await world({ pieces: 2 });
  const [left, middle] = w.cards;
  await w.until('2026-12-27T00:10:00Z');
  for (const card of w.cards) await w.send(card, 'waves');
  const software = (card, body, identity) => w.library('PUT', `artworks/${card.artworkId}/daily-check/software`, { body, identity });
  assert.equal((await software(left, { build: 3600 }, worker)).status, 403);
  assert.equal((await software(left, { build: 3500 })).body.error.code, 'software_changed');
  assert.equal((await software(left, { build: 'latest' })).status, 400);
  const chosen = await software(left, { build: 3600 });
  assert.equal(chosen.status, 200);
  assert.equal(chosen.body.artwork.dailyCheck.waiting.kind, 'software');
  assert.deepEqual((await w.artwork(middle)).dailyCheck.waiting?.kind, undefined);

  await w.until('2026-12-28T12:00:00Z');
  assert.deepEqual(left.installs.map(item => item.offer.kind), ['software', 'project']);
  assert.deepEqual(left.installs[0].offer.software, { build: 3600, version: '1.10.0', manifestUrl: '/firmware/release-manifest.json' });
  assert.equal(middle.installs.length, 1);
  assert.ok(middle.installs[0].at > left.installs[0].at);
  assert.equal(middle.build, 3500, 'a release alone never reaches a piece');

  // A newer one was released before Middle asked: the choice stands as it is, and is said.
  await software(middle, { build: 3600 });
  w.published = { build: 3700, version: '1.11.0', buildId: 'e'.repeat(40) };
  await w.until('2026-12-29T12:00:00Z');
  assert.equal(middle.build, 3500);
  assert.equal((await w.artwork(middle)).dailyCheck.softwareStatus, 'replaced');
  assert.equal((await w.artwork(middle)).dailyCheck.software, 3600);
  assert.equal((await software(middle, { build: null })).body.artwork.dailyCheck.software, null);

  // A card that cannot do it by itself is never asked to.
  middle.selfInstall = false;
  middle.next = w.now;
  await w.until(w.now + MINUTE);
  assert.equal((await software(middle, { build: 3700 })).body.error.code, 'software_by_hand');
});

test('every wrong way in gets the same answer, and nothing about the home is kept', async () => {
  const w = await world({ pieces: 2 });
  const [left, middle] = w.cards;
  await w.until('2026-12-27T00:10:00Z');
  await w.send(left, 'waves');
  const body = card => ({ v: 1, cardId: card.cardId, info: card.info(), status: card.status(), staged: '', last: null });
  const answers = [];
  const wrong = async (path, options, method = 'POST') => {
    const response = await w.piece(method, path, options);
    answers.push(`${response.status} ${await response.text()}`);
  };
  await wrong('/check', { body: body(left) });
  await wrong('/check', { token: 'short', body: body(left) });
  await wrong('/check', { token: makeLinkToken(), body: body(left) });
  await wrong('/check', { token: middle.token, body: body(left) }); // another card's answers
  await wrong('/offer/p1-abc-0/config', { token: left.token }, 'GET');
  await wrong('/version', { token: left.token }, 'GET'); // not the private link
  w.now += 2 * MINUTE;
  const { offer } = await left.ask();
  await wrong(`/offer/${offer.id}/config`, { token: middle.token }, 'GET');
  await wrong(`/offer/${offer.id}/file/${'0'.repeat(64)}`, { token: left.token }, 'GET');
  await w.library('DELETE', `artworks/${left.artworkId}/daily-check`, { body: {} });
  await wrong('/check', { token: left.token, body: body(left) });
  await wrong(`/offer/${offer.id}/config`, { token: left.token }, 'GET');
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  assert.match(answers[0], /^404 /);

  // Another card in the piece: the old card's way in is closed.
  await w.store.updateArtwork({ id: middle.artworkId, changes: { cardId: CARD[2] }, actor: owner, idempotencyKey: key() });
  assert.equal((await w.piece('POST', '/check', { token: middle.token, body: body(middle) })).status, 404);
  assert.deepEqual((await w.artwork(middle)).dailyCheck, { on: false });
  assert.deepEqual((await w.artwork(middle)).resume, { look: 'ocean', brightness: 0.4, state: 'playing' }); // the new card carries on

  const again = await w.library('POST', `artworks/${left.artworkId}/daily-check`, { body: {} });
  left.token = again.body.token;
  w.now += HOUR;
  await left.ask();
  const { evidence } = (await w.library('GET', `artworks/${left.artworkId}/daily-check`)).body;
  assert.doesNotMatch(JSON.stringify(evidence), /Our home|192\.168|secret|ssid/);
  assert.doesNotMatch(JSON.stringify(await w.store.listArtworks({ identity: owner })), new RegExp(left.token));
});

test('limits: the size of a question, one a minute, and what is not a question', async () => {
  const w = await world();
  const [card] = w.cards;
  const ask = body => w.piece('POST', '/check', { token: card.token, body });
  const good = { v: 1, cardId: card.cardId, info: card.info(), status: {}, staged: '', last: null };
  assert.equal((await ask({ ...good, pad: 'x'.repeat(33_000) })).status, 413);
  assert.equal((await ask('nonsense')).status, 400);
  assert.equal((await ask({ ...good, v: 2 })).status, 400);
  assert.equal((await ask({ ...good, staged: '../../etc' })).status, 400);
  assert.equal((await w.piece('GET', '/check', { token: card.token })).status, 405);
  assert.equal((await ask(good)).status, 200);
  w.now += 10_000;
  const tooSoon = await ask(good);
  assert.equal(tooSoon.status, 429);
  assert.deepEqual(await tooSoon.json(), { v: 1, nextInS: 300, offer: null, switchInS: null });
  // News is heard at once: it has just fetched something.
  assert.equal((await ask({ ...good, staged: 'p1-abc-0' })).status, 200);
  for (let i = 0; i < 18; i += 1) { w.now += MINUTE; assert.equal((await ask(good)).status, 200); }
  w.now += MINUTE;
  assert.equal((await ask(good)).status, 429, 'twenty in an hour is enough');
});

test('who may do what, and what a customer sees', async () => {
  const w = await world({ pieces: 2 });
  const [left, middle] = w.cards;
  w.store.listArtworks({ identity: owner });
  await w.store.grantArtworkAccess({ targetAccount: { id: customer.accountId, role: 'customer', status: 'active' }, placeId: null, artworkId: left.artworkId, actor: { ...owner, accountId: 'account-owner' }, idempotencyKey: key() });
  await w.until('2026-12-27T00:10:00Z');
  assert.equal((await w.library('POST', `artworks/${left.artworkId}/daily-check`, { identity: customer, body: {} })).status, 403);
  assert.equal((await w.library('DELETE', `artworks/${left.artworkId}/daily-check`, { identity: customer, body: {} })).status, 403);
  assert.equal((await w.library('PUT', `artworks/${left.artworkId}/daily-check/software`, { identity: customer, body: { build: 3600 } })).status, 403);
  assert.equal((await w.library('GET', `artworks/${middle.artworkId}/daily-check`, { identity: customer })).status, 404);

  // A maker's browser prepares a version first; a customer may then only lay looks over it.
  await w.store.publishArtwork({ id: left.artworkId, revision: 1, actor: owner, idempotencyKey: key() });
  assert.equal((await w.prepare(left, 'waves', { identity: customer })).status, 403);
  assert.equal((await w.prepare(left, 'waves', { identity: worker })).status, 200);
  await w.store.saveOwnerSet({ id: left.artworkId, set: {}, baseVersion: 0, identity: customer });
  assert.equal((await w.artwork(left, customer)).dailyCheck.needsBuild, true);
  assert.equal((await w.prepare(left, 'mine', { identity: customer, config: configOf(left.documentId, 'mine', { led: { maxMilliamps: 9000 } }) })).status, 403);
  assert.equal((await w.prepare(left, 'mine', { identity: customer, problem: 'recordings', config: undefined, files: undefined })).status, 403);
  assert.equal((await w.prepare(left, 'mine', { identity: customer })).status, 200);
  const seen = (await w.artwork(left, customer)).dailyCheck;
  assert.deepEqual(Object.keys(seen).sort(), ['line', 'needsBuild', 'on', 'prepare']);
  assert.equal(seen.line, 'tonight');
  await w.until('2026-12-27T12:00:00Z');
  assert.equal((await w.artwork(left, customer)).dailyCheck.line, 'up-to-date');
  assert.equal(left.held.fingerprint, sha('lwproj-Left:mine'));
});

test('a prepared version is taken only for what the piece is now', async () => {
  const w = await world();
  const [card] = w.cards;
  await w.until('2026-12-27T00:10:00Z');
  await w.store.publishArtwork({ id: card.artworkId, revision: 1, actor: owner, idempotencyKey: key() });
  assert.equal((await w.prepare(card, 'waves', { revision: 2 })).body.error.code, 'build_stale');
  assert.equal((await w.prepare(card, 'waves', { evidenceKey: '0'.repeat(16) })).body.error.code, 'build_stale');
  assert.equal((await w.prepare(card, 'waves', { ownerSetVersion: 4 })).body.error.code, 'build_stale');
  assert.equal((await w.prepare(card, 'waves', { files: [{ kind: 'recording', file: '/x', sha256: sha(''), data: '' }] })).status, 400);
  assert.equal((await w.prepare(card, 'waves', { config: { led: {} } })).status, 400);
  // The browser says it fits; the website looks again.
  const moved = configOf(card.documentId, 'waves', { led: { outputs: [{ ...wiring[0], pin: 16 }] } });
  assert.equal((await w.prepare(card, 'waves', { config: moved })).status, 200);
  assert.equal((await w.artwork(card)).dailyCheck.problem, 'wiring-changed');
  // A table goes along, and only the exact bytes that were named.
  const table = Buffer.from('LWPOS table');
  const files = [{ kind: 'positions', file: `/positions/${sha(table)}.lwpos`, sha256: sha(table), data: table.toString('base64') }];
  const shaped = configOf(card.documentId, 'waves', { config: { shapeMap: { sha: sha(table), n: 400 } } });
  assert.equal((await w.prepare(card, 'waves', { config: shaped })).status, 400);
  assert.equal((await w.prepare(card, 'waves', { config: shaped, files: [{ ...files[0], data: Buffer.from('other').toString('base64') }] })).status, 400);
  assert.equal((await w.prepare(card, 'waves', { config: shaped, files })).status, 200);
  await w.until('2026-12-27T12:00:00Z');
  assert.equal(card.installs[0].offer.files.length, 1);
});
