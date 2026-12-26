// The owner's looks and playlists of a piece: real SQL (node:sqlite behind the
// D1 shape) and the memory store, through the same requests.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createD1R2LibraryStore } from './_shared/store.js';
import { createMemoryLibraryStore } from './_shared/memoryStore.js';
import { handleLibraryRequest } from './_shared/router.js';

const ORIGIN = 'https://led.mandalacodes.com';
const MIGRATIONS = new URL('../../../migrations/', import.meta.url);
const maker = { email: 'owner@example.test', role: 'owner', subject: 'o' };
const person = id => ({ accountId: id, username: id, displayName: id, role: 'customer', mustChangePassword: false, subject: `account:${id}` });

function sqlStore() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  const bound = (sql, values) => ({
    bind: (...next) => bound(sql, next),
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => sqlite.prepare(sql).run(...values),
    runNow: () => sqlite.prepare(sql).all(...values),
  });
  sqlite.exec(`
    INSERT INTO places (id, name, created_at, updated_at) VALUES ('p1', 'Austin', 'x', 'x');
    INSERT INTO projects (id, embedded_project_id, title, current_revision, current_object_key, current_hash, current_bytes, created_at, updated_at, created_by, last_editor)
      VALUES ('j1', 'lwproj-1', 'Lotus', 1, 'k', 'h', 1, 'x', 'x', 'o', 'o');
    INSERT INTO artworks (id, name, place_id, project_id, created_at, updated_at) VALUES ('a1', 'Lotus', 'p1', 'j1', 'x', 'x');
    INSERT INTO accounts (id, username, normalized_username, display_name, role, password_hash, must_change_password, created_at, updated_at)
      VALUES ('c1', 'c1', 'c1', 'C1', 'customer', 'h', 0, 'x', 'x'), ('c2', 'c2', 'c2', 'C2', 'customer', 'h', 0, 'x', 'x');
    INSERT INTO artwork_access (id, account_id, artwork_id, created_by, created_at) VALUES ('g1', 'c1', 'a1', 'o', 'x');
  `);
  const db = { prepare: sql => bound(sql, []), batch: async list => list.map(item => ({ results: item.runNow() })) };
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: { get: async () => null, put: async () => {}, delete: async () => {} } });
  return { store, id: 'a1', count: () => sqlite.prepare('SELECT COUNT(*) AS n FROM artwork_owner_sets').get().n, ungrant: () => sqlite.exec('DELETE FROM artwork_access') };
}

async function memoryStore() {
  const store = createMemoryLibraryStore();
  const call = caller(store);
  const project = await store.createProject({
    title: 'Lotus', actor: maker, idempotencyKey: crypto.randomUUID(),
    project: { version: 3, id: 'lwproj-1', name: 'Lotus', layout: { strips: [], starterPending: false, viewBox: '0 0 1 1' }, pattern: { activePatternId: 'aurora', masterBrightness: 1 }, show: {}, live: {}, devices: {} },
  });
  const place = (await call(maker, 'POST', 'places', { name: 'Austin' })).body.place;
  const artwork = (await call(maker, 'POST', 'artworks', { name: 'Lotus', placeId: place.id, projectId: project.id })).body.artwork;
  return { store, id: artwork.id };
}

const caller = store => async (identity, method, path, body) => {
  const response = await handleLibraryRequest({
    identity, store,
    request: new Request(`${ORIGIN}/api/library/${path}`, {
      method, headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-lightweaver-request': crypto.randomUUID() }, ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }),
    }),
  });
  return { status: response.status, body: await response.json() };
};

const SET = { added: [{ id: 'tide', name: 'Tide', patternId: 'tide' }], removed: ['fire'], layout: { strips: [] } };

for (const [name, make, who] of [['the live database', sqlStore, person('c1')], ['the memory store', memoryStore, maker]]) {
  test(`${name}: nothing yet, a save, a second save, and a save from an older copy is refused`, async () => {
    const { store, id } = await make();
    const call = caller(store);
    const path = `artworks/${id}/owner-set`;
    const empty = await call(who, 'GET', path);
    assert.deepEqual([empty.status, empty.body.version, empty.body.updatedAt, empty.body.set.added], [200, 0, null, []]);
    const first = await call(who, 'PUT', path, { set: SET, baseVersion: 0 });
    assert.deepEqual([first.status, first.body.version], [200, 1]);
    assert.deepEqual(first.body.set.added, SET.added);
    // Nothing about the maker's layout can be stored here.
    assert.equal('layout' in first.body.set, false);
    assert.equal((await call(who, 'PUT', path, { set: {}, baseVersion: 1 })).body.version, 2);
    for (const baseVersion of [0, 1, 5]) {
      const stale = await call(who, 'PUT', path, { set: SET, baseVersion });
      assert.deepEqual([stale.status, stale.body.error.code], [409, 'set_changed'], String(baseVersion));
    }
    assert.deepEqual((await call(who, 'GET', path)).body.set.added, []);
    assert.equal((await call(who, 'PUT', path, { set: [], baseVersion: 2 })).status, 400);
    assert.equal((await call(who, 'PUT', path, { set: {} })).status, 400);
    assert.equal((await call(who, 'POST', path, {})).status, 405);
    // What the piece was playing: kept whole, or refused. A set without it has no such field.
    const resume = { look: 'tide', brightness: 0.4, on: true, mode: 'look', updatedAt: '2026-12-26T10:00:00.000Z' };
    assert.deepEqual((await call(who, 'PUT', path, { set: { ...SET, resume }, baseVersion: 2 })).body.set.resume, resume);
    assert.deepEqual((await call(who, 'GET', path)).body.set.resume, resume);
    for (const bad of [{ ...resume, brightness: 2 }, { ...resume, brightness: '0.4' }, { ...resume, look: 'x'.repeat(97) }, { ...resume, on: 'yes' }, { ...resume, mode: 'x' }, { ...resume, updatedAt: 'now' }, { ...resume, wiring: {} }, 'tide']) {
      assert.equal((await call(who, 'PUT', path, { set: { resume: bad }, baseVersion: 3 })).status, 400, JSON.stringify(bad));
    }
    assert.equal('resume' in (await call(who, 'PUT', path, { set: SET, baseVersion: 3 })).body.set, false);
  });
}

test('a save that names a version nobody has made is refused, a stranger sees nothing, and the row goes with its artwork', async () => {
  const { store, id, count, ungrant } = sqlStore();
  const call = caller(store);
  const path = `artworks/${id}/owner-set`;
  assert.equal((await call(person('c1'), 'PUT', path, { set: SET, baseVersion: 3 })).status, 409);
  assert.equal(count(), 0);
  assert.equal((await call(person('c2'), 'GET', path)).status, 404);
  assert.equal((await call(person('c2'), 'PUT', path, { set: SET, baseVersion: 0 })).status, 404);
  await call(person('c1'), 'PUT', path, { set: SET, baseVersion: 0 });
  assert.equal(count(), 1);
  ungrant();
  assert.equal((await call(maker, 'DELETE', `artworks/${id}`)).status, 200);
  assert.equal(count(), 0);
});
