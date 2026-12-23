import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ClientLoadError } from '../client/clientProjectLoad.js';
import { addCollectionLook, keepMadeLook, newPlaylist, normalizeOwnerSet } from './ownerSet.js';
import { DEFAULT_MAKE } from './ownerMake.js';
import { pieceSentence, playPlaylist, putLooks, startTry } from './ownerPiece.js';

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
