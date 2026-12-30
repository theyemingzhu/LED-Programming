import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ClientLoadError } from '../client/clientProjectLoad.js';
import { addCollectionLook, keepMadeLook, newPlaylist, normalizeOwnerSet, ownerLooks } from './ownerSet.js';
import { DEFAULT_MAKE } from './ownerMake.js';
import { pieceSentence, playPlaylist, putLooks, sendThroughPage, startTry } from './ownerPiece.js';
import { openPieceControls, openPieceWindow } from './pieceWindow.js';
import { CARD_BRIDGE_APP } from './cardBridge.js';

const project = JSON.parse(readFileSync(new URL('../../tests/fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const capabilities = { layerRecipes: 1, layerFlow: 1, patternBank: 3, largeTables: 1, configFileStore: 1 };
const piece = { host: 'piece.local', cardId: 'lw-1', capabilities, lookLimit: 64, brightness: 0.5, ceiling: 0.4, currentLookId: 'fire', playing: false };

function session(answers = {}) {
  const calls = [];
  return {
    calls,
    connect: async (host, options) => { calls.push(['connect', host, options.expectedCardId]); return {
      host, identity: { cardId: 'lw-1', bootId: 'b1' }, status: { cardId: 'lw-1', capabilities },
      request: async path => { calls.push(['get', path]); if (answers[path] instanceof Error) throw answers[path]; return answers[path]; },
      write: async (path, body) => { calls.push(['post', path, body]); return { ok: true }; },
      writeConfig: async () => { calls.push(['config']); throw new Error('stop here'); },
    }; },
  };
}

test('a piece that cannot take the looks is told why before anything is sent', async () => {
  const made = keepMadeLook(project, normalizeOwnerSet({}), { make: DEFAULT_MAKE, name: 'Mine' }).set;
  const link = session();
  await assert.rejects(putLooks({ piece: { ...piece, capabilities: {} }, project, set: made, connect: link.connect }), { code: 'needs-card-update' });
  await assert.rejects(putLooks({ piece: { ...piece, lookLimit: 3 }, project, set: made, connect: link.connect }), /holds 3 looks\. Take \d+ off/);
  assert.deepEqual(link.calls, []);
});

test('a playlist is sent against the list the card holds now, then played, with no project write', async () => {
  let set = addCollectionLook(project, normalizeOwnerSet({}), 'deep-sea', 'Deep sea');
  set = newPlaylist(set, { lookIds: ['fire', 'deep-sea'] }).set;
  const link = session({ '/api/client-playlist': { ok: true, revision: 'r7' } });
  assert.deepEqual(await playPlaylist({ piece, playlist: set.playlists[0], connect: link.connect }), { id: set.playlists[0].id, revision: 'r7' });
  assert.deepEqual(link.calls, [
    ['connect', 'piece.local', 'lw-1'], ['get', '/api/client-playlist'],
    ['post', '/api/client-playlist', {
      enabled: true, fadeMs: 4000, expectedCardId: 'lw-1', expectedRevision: 'r7',
      entries: [{ patternId: 'fire', dwellSeconds: 300 }, { patternId: 'deep-sea', dwellSeconds: 300 }],
    }],
    ['get', '/api/client-playlist'],
    ['post', '/api/control', { playlist: 'play' }],
  ]);
  const old = session({ '/api/client-playlist': new Error('404') });
  await assert.rejects(playPlaylist({ piece, playlist: set.playlists[0], connect: old.connect }), { code: 'needs-card-update' });
});

test('seeing a look needs a known brightness, and every failure is one plain sentence', async () => {
  await assert.rejects(startTry({ piece: { ...piece, brightness: null }, project, getMake: () => DEFAULT_MAKE, connect: session().connect }), { code: 'no-answer' });
  assert.match(pieceSentence(new ClientLoadError('storage-full', 'x')), /is full/);
  assert.match(pieceSentence(new TypeError('Failed to fetch')), /did not answer/);
});

// A distinct, short-lived card window. All activity must be carried by
// messages to that window, even when the opening page has no LAN access.
async function phone(id, { held = false, busy = false, ack, statusChange } = {}) {
  const set = normalizeOwnerSet({});
  const target = { artworkId: 'art', name: 'Lotus', cardId: id, bootId: 'b1', exact: true, host: 'lotus.local',
    reachable: true, capabilities: { controllerLease: 1, exactWrites: { version: 1 } }, looks: ownerLooks(project, set),
    projectId: 'lotus', projectRevision: 7, projectHead: 'h1', projectFingerprint: 'f1', buildId: 'test' };
  const lookId = target.looks[1].id;
  const status = { ...target, app: 'Lightweaver', playbackReady: true,
    controller: { active: held, busy, label: held ? 'Studio' : '', generation: 1, expiresInMs: held ? 15000 : 0 } };
  const messages = [];
  let receive;
  const send = data => queueMicrotask(() => receive?.({ origin: 'http://lotus.local', source: tab, data: { app: CARD_BRIDGE_APP, ...data } }));
  const tab = { closed: false, close() { this.closed = true; }, postMessage(message, origin) {
    assert.equal(origin, 'http://lotus.local');
    messages.push(message);
    const { type, id: requestId, payload } = message;
    if (type === 'release-bridge') return;
    if (type === 'controller') status.controller = { ...status.controller, active: payload.action !== 'release',
      generation: status.controller.generation + 1, expiresInMs: 15000 };
    const response = type === 'status' ? structuredClone({ ...status, ...statusChange })
      : type === 'controller' ? { ok: true, cardId: id, bootId: target.bootId, controller: { ...status.controller } }
        : { ok: true, cardId: id, appliedPatternId: lookId, ...ack };
    send({ id: requestId, type, ok: true, response });
  } };
  const win = { open() { send({ type: 'ready' }); return tab; },
    addEventListener(_, fn) { receive = fn; }, removeEventListener() { receive = null; } };
  const page = openPieceWindow([target.host], { win });
  const { fetch: fetchImpl, connect } = await page.ready;
  const play = async () => {
    try { return await sendThroughPage({ piece: target, project, set, lookId, connect, fetchImpl, onStep() {} }); }
    finally { await page.close(); }
  };
  return { target, page, connect, play, messages, status };
}

test('direct controls only open the local home page and detach before navigation', () => {
  const calls = [];
  const tab = {
    location: { href: 'about:blank', replace(href) { calls.push([href, tab.opener]); } },
    close() { calls.push('closed'); },
  };
  const win = { open(...args) { calls.push(args); return tab; } };
  const href = 'http://lotus.local/';
  for (const other of ['http://example.org/', 'http://name@lotus.local/', href + 'api/status', href + '?command', href + '#command', 'about:blank']) {
    assert.equal(openPieceControls(other, win), false);
  }
  assert.deepEqual(calls, []);
  tab.opener = win;
  assert.equal(openPieceControls(href, win), true);
  assert.deepEqual(calls, [['about:blank', '_blank'], [href, null]]);
  calls.length = 0;
  Object.defineProperty(tab, 'opener', { get: () => win, set() {} });
  assert.equal(openPieceControls(href, win), false);
  assert.deepEqual(calls, [['about:blank', '_blank'], 'closed']);
  assert.equal(openPieceControls(href, { open: () => null }), false);
});

test('the phone opens read-only and attaches a single provisional controller grant to the installed look', async () => {
  const { target, play, messages } = await phone('lw-012345678901');
  assert.deepEqual(messages, []);
  assert.equal((await play()).saved, false);
  assert.deepEqual(messages.filter(m => m.type !== 'status').map(m => m.payload.action || m.type), ['claim', 'control', 'release', 'release-bridge']);
  const claim = messages.find(m => m.type === 'controller').payload;
  assert.equal(claim.expectedProjectHead, target.projectHead);
  const command = messages.find(m => m.type === 'control');
  assert.deepEqual(command.controller, { cardId: target.cardId, bootId: target.bootId, generation: 2, controllerId: claim.controllerId });
  assert.deepEqual(command.payload, { patternId: target.looks[1].id, syncZones: true });
});

test('a phone cannot evict another window or play across a different boot or project', async () => {
  for (const [suffix, fields, reason] of [
    ['2', { held: true }, /Another window has control/], ['3', { busy: true }, /save or test/],
    ['4', { statusChange: { bootId: 'b2' } }, /changed/], ['5', { statusChange: { projectRevision: 8 } }, /changed/],
  ]) {
    const { play, messages } = await phone('lw-01234567890' + suffix, fields);
    await assert.rejects(play(), error => reason.test(pieceSentence(error)));
    assert.equal(messages.every(m => ['status', 'release-bridge'].includes(m.type)), true);
  }
});

test('a phone does not report an unconfirmed look, retry, or skip releasing its temporary grant', async () => {
  const { play, messages } = await phone('lw-012345678906', { ack: { appliedPatternId: undefined } });
  await assert.rejects(play(), error => /could not confirm/.test(pieceSentence(error)));
  assert.deepEqual(messages.filter(m => m.type !== 'status').map(m => m.payload.action || m.type), ['claim', 'control', 'release', 'release-bridge']);
});

test('a popup save cannot interrupt a protected job, even after a successful playlist read', async () => {
  const { page, target, connect, status, messages } = await phone('lw-012345678907');
  try {
    const session = await connect(target.host, { expectedCardId: target.cardId, expectedPiece: target });
    await session.request('/api/client-playlist');
    status.controller.busy = true;
    await assert.rejects(session.writeConfig({}), error => error instanceof ClientLoadError && /save or test/.test(error.message));
  } finally { await page.close(); }
  assert.equal(messages.some(m => m.type === 'controller' || m.type === 'config'), false);
});

test('a protected job starting after the first write blocks the second write on that grant', async () => {
  const { page, target, connect, status, messages } = await phone('lw-012345678908');
  try {
    const session = await connect(target.host, { expectedCardId: target.cardId, expectedPiece: target });
    await session.write('/api/client-playlist', { expectedRevision: 'r1' });
    status.controller.busy = true;
    await assert.rejects(session.write('/api/control', { playlist: 'play' }), error => /save or test/.test(pieceSentence(error)));
  } finally { await page.close(); }
  assert.equal(messages.filter(m => m.type === 'client-playlist' && m.controller).length, 1);
  assert.equal(messages.some(m => m.type === 'control'), false);
});
