// The recovery drill: lose everything on a practice library, bring it back on
// an empty one, and compare. Real D1 and R2, in memory. docs/recovery.md
import assert from 'node:assert/strict';
import test from 'node:test';

import { createLocalCloud } from './helpers/localCloud.mjs';
import { serializeSessionCookie } from '../functions/api/library/_shared/accountAuth.js';
import { createD1AccountStore } from '../functions/api/library/_shared/accountStore.js';
import { BACKUP_TABLES } from '../functions/api/library/_shared/recovery.js';
import { createD1R2LibraryStore } from '../functions/api/library/_shared/store.js';
import { handleLibraryPagesRequest } from '../functions/api/library/[[path]].js';
import { createCloudLibraryClient } from '../src/lib/cloudLibraryClient.js';
import { isFullBackup, readFullBackup, restoreFullBackup, restoreSentence } from '../src/lib/fullBackup.js';
import { ownerRecoverySql } from '../scripts/studio-owner-recovery.mjs';

const ORIGIN = 'https://led.mandalacodes.com';
const CARD = 'lw-b0fe81f61b44';
const key = () => crypto.randomUUID();

function portable(id, name, svgText = '<svg/>') {
  return {
    version: 3, id, name,
    layout: { strips: [], starterPending: false, viewBox: '0 0 640 400', svgText },
    pattern: { activePatternId: 'aurora', masterBrightness: 1 },
    show: {}, live: {}, devices: {},
  };
}

async function cloud(t, { bucket } = {}) {
  const local = await createLocalCloud();
  t.after(() => local.dispose());
  const env = { ...local.env, ...(bucket ? { PROJECT_BLOBS: bucket(local.bucket) } : {}), STUDIO_PASSWORDLESS_AUTH_ENABLED: 'true' };
  return { ...local, env, accounts: createD1AccountStore(env), store: createD1R2LibraryStore(env) };
}

// Signs an account in for real and speaks to the real routes as that person.
async function signedIn(env, email) {
  const accounts = createD1AccountStore(env);
  const row = await env.PROJECTS_DB.prepare(`
    SELECT a.*, e.email FROM accounts a JOIN account_sign_in_emails e ON e.account_id = a.id WHERE e.email = ?
  `).bind(email).first();
  const session = await accounts.createSession(row.id, { expectedGeneration: row.session_generation, passwordlessEmail: email });
  const cookie = serializeSessionCookie(session.token).split(';')[0];
  const fetchImpl = (url, init) => handleLibraryPagesRequest({
    request: new Request(new URL(url, ORIGIN), {
      method: init.method, body: init.body,
      headers: { ...init.headers, origin: ORIGIN, cookie },
    }),
    env, params: {},
  });
  const client = createCloudLibraryClient({ fetchImpl, currentUsername: () => row.username });
  return { client, row, actor: { accountId: row.id, role: row.role, username: row.username, displayName: row.display_name, email: row.display_name, subject: `account:${row.id}`, mustChangePassword: false } };
}

// One of everything a studio builds up.
async function furnish(place) {
  const { env, accounts, store } = place;
  await accounts.createPasswordlessAccount({ email: 'maker@example.test', displayName: 'Maker', role: 'owner' });
  await accounts.createPasswordlessAccount({ email: 'helper@example.test', displayName: 'Helper', role: 'worker' });
  const keeper = await accounts.createPasswordlessAccount({ email: 'keeper@example.test', displayName: 'Keeper', role: 'customer' });
  await env.PROJECTS_DB.prepare("UPDATE account_sign_in_emails SET google_subject = 'google-keeper' WHERE account_id = ?").bind(keeper.id).run();
  const { client, actor } = await signedIn(env, 'maker@example.test');

  const moon = await client.createProject({ title: 'Moon mandala', project: portable('lwproj-moon', 'Moon mandala') });
  await client.updateProject(moon.id, { baseRevision: 1, project: portable('lwproj-moon', 'Moon mandala, brighter') });
  const old = await client.createProject({ title: 'Old sketch', project: portable('lwproj-old', 'Old sketch') });
  await client.setArchived(old.id, true, { baseRevision: 1 });
  await client.writeAsset('custom-patterns', { baseRevision: 0, value: { version: 1, customPatterns: [{ id: 'custom-glow', name: 'Glow' }], customPatternRevisions: {} } });

  await store.assignCustomerProject({ targetAccount: keeper, projectId: moon.id, actor, idempotencyKey: key() });
  const home = await store.createPlace({ place: { name: 'Austin' }, actor, idempotencyKey: key() });
  const piece = await store.createArtwork({ artwork: { name: 'Moon', placeId: home.id, projectId: moon.id, cardId: CARD, registryCode: 'AR-ABCDEFGH' }, actor, idempotencyKey: key() });
  await store.publishArtwork({ id: piece.id, revision: 2, actor, idempotencyKey: key() });
  await store.grantArtworkAccess({ targetAccount: keeper, artworkId: piece.id, placeId: null, actor, idempotencyKey: key() });
  await store.createArtworkLink({ id: piece.id, tokenHash: 'a'.repeat(64), actor, idempotencyKey: key() });
  await store.createPlaceScene({ placeId: home.id, scene: { name: 'Evening', payload: { version: 1, pieces: [], playing: null } }, actor, idempotencyKey: key() });
  await store.savePlaceLink({ placeId: home.id, change: { linked: [piece.id] }, actor, idempotencyKey: key() });
  const check = await store.addOwnCheck({ label: 'Oil the frame', identity: actor });
  const insert = (sql, ...values) => env.PROJECTS_DB.prepare(sql).bind(...values).run();
  const at = '2026-12-01T00:00:00.000Z';
  await insert('INSERT INTO artwork_checks VALUES (?, ?, 1, ?, ?, ?)', piece.id, check.id, '{}', 'Maker', at);
  await insert('INSERT INTO artwork_owner_sets VALUES (?, ?, 3, ?)', piece.id, '{"version":1,"added":["aurora"]}', at);
  await insert("INSERT INTO account_cards (account_id, card_id, name, last_seen_at, created_at) VALUES (?, ?, 'Moon card', ?, ?)", keeper.id, CARD, at, at);
  await insert("INSERT INTO artwork_reports (id, artwork_id, reply_email, saw, photo_key, created_at) VALUES ('report-1', ?, 'keeper@example.test', 'dark', 'photo', ?)", piece.id, at);
  return { client, actor, keeper, moon, old, home, piece };
}

const TABLES = ['accounts', 'account_sign_in_emails', 'projects', 'project_revisions', 'project_assignments', 'places', 'artworks',
  'artwork_access', 'artwork_links', 'artwork_owner_sets', 'artwork_reports', 'place_scenes', 'place_links', 'piece_checks', 'artwork_checks', 'account_cards'];
const NOT_COMPARED = new Set(['object_key', 'current_object_key', 'photo_key', 'password_hash', 'session_generation']);

async function contents(db, tables = TABLES) {
  const all = {};
  for (const table of tables) {
    const { results } = await db.prepare(`SELECT * FROM ${table}`).all();
    all[table] = results
      .map(row => Object.fromEntries(Object.entries(row).filter(([column]) => !NOT_COMPARED.has(column)
        && !(column === 'id' && ['project_revisions', 'project_assignments'].includes(table)))))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  }
  return all;
}

const run = async (db, statements) => { for (const statement of statements) await db.prepare(statement).run(); };

test('everything lost: an empty library, one owner let back in, and the backup file bring the studio back', async t => {
  const studio = await cloud(t);
  const { client, keeper, moon, piece } = await furnish(studio);
  const before = await contents(studio.db);
  const file = JSON.stringify(await readFullBackup(client));
  assert.equal(isFullBackup(JSON.parse(file)), true);
  assert.doesNotMatch(file, /password_hash|token_hash":"(?!a{64})|session|object_key|photo_key/);

  const empty = await cloud(t);
  // Nobody has an account here, so nobody could sign in and press Restore.
  await run(empty.db, ownerRecoverySql({ email: 'maker@example.test', name: 'Maker' }));
  const back = await signedIn(empty.env, 'maker@example.test');
  const total = await restoreFullBackup(back.client, JSON.parse(file));
  assert.equal(total.failed, 0);
  assert.equal(total.missingVersions, 0);
  assert.match(restoreSentence(total), /^Put back 3 projects, 1 piece, 2 people and \d+ other records\.$/);

  // The owner has a new account id and the same everything else.
  const wasId = before.accounts.find(row => row.role === 'owner').id;
  const isId = back.row.id;
  assert.notEqual(wasId, isId);
  const after = JSON.parse(JSON.stringify(await contents(empty.db)).replaceAll(isId, wasId));
  for (const table of TABLES.slice(2)) assert.deepEqual(after[table], before[table], table);
  assert.deepEqual(after.accounts.filter(row => row.role !== 'owner'), before.accounts.filter(row => row.role !== 'owner'));
  assert.equal(after.account_sign_in_emails.find(row => row.email === 'keeper@example.test').google_subject, 'google-keeper');

  // Not only rows: it opens, its history opens, and the keeper sees the piece.
  assert.equal((await back.client.readProject(moon.id)).document.name, 'Moon mandala, brighter');
  const earlier = await back.client.restoreRevision(moon.id, 1, { baseRevision: 2 });
  assert.equal(earlier.title, 'Moon mandala');
  assert.equal((await back.client.readAsset('custom-patterns')).value.customPatterns[0].id, 'custom-glow');
  const person = await signedIn(empty.env, 'keeper@example.test');
  assert.equal(person.row.id, keeper.id);
  assert.equal((await person.client.listArtworks()).artworks[0].id, piece.id);

  // Running it again changes nothing.
  const steady = await contents(empty.db);
  const again = await restoreFullBackup(back.client, JSON.parse(file));
  assert.equal(restoreSentence(again), 'Everything in this backup is already here.');
  assert.deepEqual(await contents(empty.db), steady);
});

test('a restore into a working library adds what is gone and leaves newer work alone', async t => {
  const studio = await cloud(t);
  const { client, actor, moon, old, piece } = await furnish(studio);
  const backup = await readFullBackup(client);
  await client.updateProject(moon.id, { baseRevision: 2, project: portable('lwproj-moon', 'Newer than the backup') });
  await client.writeAsset('custom-patterns', { baseRevision: 1, value: { version: 1, customPatterns: [{ id: 'custom-new', name: 'New' }], customPatternRevisions: {} } });
  await studio.store.deleteArtwork({ id: piece.id, actor, idempotencyKey: key() });
  await client.deleteProject(old.id, { baseRevision: 2, confirmation: 'DELETE' });
  await client.eraseDeletedProject(old.id);

  const total = await restoreFullBackup(client, backup);
  assert.equal(total.failed, 0);
  assert.equal(total.projects, 1);
  assert.equal(total.pieces, 1);
  assert.equal((await client.readProject(moon.id)).document.name, 'Newer than the backup');
  assert.equal((await client.readProject(old.id)).document.name, 'Old sketch');
  assert.deepEqual((await client.readAsset('custom-patterns')).value.customPatterns.map(item => item.id), ['custom-new', 'custom-glow']);
});

test('a library far over the old 8 MB limit backs up and comes back', async t => {
  const studio = await cloud(t);
  await studio.accounts.createPasswordlessAccount({ email: 'maker@example.test', displayName: 'Maker', role: 'owner' });
  const { client } = await signedIn(studio.env, 'maker@example.test');
  const big = await client.createProject({ title: 'Big', project: portable('lwproj-big', 'Big 1', 'x'.repeat(1_500_000)) });
  for (let revision = 1; revision < 9; revision += 1) {
    await client.updateProject(big.id, { baseRevision: revision, project: portable('lwproj-big', `Big ${revision + 1}`, 'x'.repeat(1_500_000)) });
  }
  await assert.rejects(client.downloadBackup(), error => error.code === 'backup_too_large');
  const backup = await readFullBackup(client);
  assert.ok(JSON.stringify(backup).length > 13_000_000);

  const empty = await cloud(t);
  await run(empty.db, ownerRecoverySql({ email: 'maker@example.test' }));
  const back = await signedIn(empty.env, 'maker@example.test');
  assert.equal((await restoreFullBackup(back.client, backup)).projects, 1);
  assert.equal((await back.client.listRevisions(big.id)).length, 9);
  assert.equal((await back.client.readProject(big.id)).document.name, 'Big 9');
});

test('one unreadable version costs that version, not the backup', async t => {
  const studio = await cloud(t);
  const { client, moon } = await furnish(studio);
  const lose = async where => {
    const { results } = await studio.db.prepare(`SELECT object_key FROM project_revisions WHERE ${where}`).bind(moon.id).all();
    for (const row of results) await studio.bucket.delete(row.object_key);
  };
  await lose('project_id = ? AND revision = 2');
  await assert.rejects(client.downloadBackup());
  // The keeper's copy holds the same document, so nothing is lost yet.
  assert.deepEqual((await readFullBackup(client)).missing, []);
  await lose('project_id IN (SELECT id FROM projects WHERE draft_of_project_id = ?)');
  const backup = await readFullBackup(client);
  assert.equal(backup.missing.length, 1);

  const empty = await cloud(t);
  await run(empty.db, ownerRecoverySql({ email: 'maker@example.test' }));
  const back = await signedIn(empty.env, 'maker@example.test');
  const total = await restoreFullBackup(back.client, backup);
  assert.equal(total.missingVersions, 2);
  // The keeper's copy had only that one version, so it is reported, not hidden.
  assert.match(restoreSentence(total), /could not be put back\. 2 versions could not be read\.$/);
  assert.equal((await back.client.readProject(moon.id)).document.name, 'Moon mandala');
});

test('a restore that stops halfway finishes when it is run again', async t => {
  const studio = await cloud(t);
  const { client } = await furnish(studio);
  const backup = await readFullBackup(client);
  const before = await contents(studio.db);
  let puts = 0;
  const empty = await cloud(t, {
    bucket: real => new Proxy(real, { get: (target, name) => name === 'put'
      ? (...args) => { puts += 1; if (puts === 3) throw new Error('storage went away'); return target.put(...args); }
      : typeof target[name] === 'function' ? target[name].bind(target) : target[name] }),
  });
  await run(empty.db, ownerRecoverySql({ email: 'maker@example.test' }));
  const back = await signedIn(empty.env, 'maker@example.test');
  await assert.rejects(restoreFullBackup(back.client, backup));
  assert.equal((await restoreFullBackup(back.client, backup)).failed, 0);
  assert.equal((await contents(empty.db)).project_revisions.length, before.project_revisions.length);
  assert.equal((await contents(empty.db)).artworks.length, 1);
});

test('a worker backs up and restores projects, and never sees or adds people', async t => {
  const studio = await cloud(t);
  await furnish(studio);
  const helper = await signedIn(studio.env, 'helper@example.test');
  const backup = await readFullBackup(helper.client);
  assert.deepEqual(Object.keys(backup.tables), ['projects', 'project_revisions']);
  assert.doesNotMatch(JSON.stringify(backup), /keeper@example\.test/);
  assert.equal(backup.tables.projects.length, 2);
  await assert.rejects(helper.client.backupRows('accounts', 0), error => error.status === 403);
  await assert.rejects(helper.client.restoreAccounts({ accounts: [], emails: [] }), error => error.status === 403);
  await assert.rejects(helper.client.restoreRows('places', [{ id: 'x' }]), error => error.status === 403);
  const person = await signedIn(studio.env, 'keeper@example.test');
  await assert.rejects(person.client.backupPlan(), error => error.status === 403);
  await assert.rejects(person.client.listDeletedProjects(), error => error.status === 403);
});

test('a deleted project, its history and its customer copy can be put back for 30 days, then it is gone', async t => {
  const studio = await cloud(t);
  const { client, actor, moon, piece } = await furnish(studio);
  await studio.store.deleteArtwork({ id: piece.id, actor, idempotencyKey: key() });
  // A delete marks when it happened; everything else comes back as it was.
  const library = async () => {
    const all = await contents(studio.db, ['projects', 'project_revisions', 'project_assignments']);
    return { ...all, projects: all.projects.map(({ updated_at: _at, last_editor: _who, ...row }) => row).sort((a, b) => a.id.localeCompare(b.id)) };
  };
  const before = await library();
  await client.deleteProject(moon.id, { baseRevision: 2, confirmation: 'DELETE' });
  await assert.rejects(client.readProject(moon.id), error => error.status === 404);
  const [deleted] = await client.listDeletedProjects();
  assert.equal(deleted.title, 'Moon mandala');

  const helper = await signedIn(studio.env, 'helper@example.test');
  await assert.rejects(helper.client.putBackDeletedProject(moon.id), error => error.status === 403);
  await client.putBackDeletedProject(moon.id);
  assert.deepEqual(await library(), before);
  assert.equal((await client.readProject(moon.id)).document.name, 'Moon mandala, brighter');
  assert.deepEqual(await client.listDeletedProjects(), []);

  await client.deleteProject(moon.id, { baseRevision: 2, confirmation: 'DELETE' });
  const later = createD1R2LibraryStore(studio.env, { now: () => new Date(Date.now() + 31 * 86_400_000).toISOString() });
  assert.deepEqual((await later.recovery.listDeleted({ identity: actor })).projects, []);
  assert.equal((await studio.bucket.list({ prefix: `projects/${moon.id}/` })).objects.length, 0);
  assert.equal((await studio.bucket.list({ prefix: 'deleted-projects/' })).objects.length, 0);
});

test('the owner way back in works on an address that already has an account, and only prints', async t => {
  const studio = await cloud(t);
  await furnish(studio);
  await run(studio.db, ownerRecoverySql({ email: 'Helper@Example.test', name: "O'Helper" }));
  const row = await studio.db.prepare(`
    SELECT a.role, a.status, COUNT(*) OVER () AS n FROM accounts a JOIN account_sign_in_emails e ON e.account_id = a.id
    WHERE e.email = 'helper@example.test'
  `).first();
  assert.deepEqual(row, { role: 'owner', status: 'active', n: 1 });
  assert.equal(await studio.db.prepare('SELECT COUNT(*) AS n FROM accounts').first('n'), 3);
  assert.throws(() => ownerRecoverySql({ email: 'not an address' }));
});

// A new table or column is either in the backup or named here with its reason,
// so nothing added later is quietly left out.
const LEFT_OUT_TABLES = new Set([
  'account_sessions', 'account_email_challenges', 'account_google_challenges', 'account_sign_in_rate_limits', // sign-ins in progress
  'studio_access_requests', 'studio_access_links', 'studio_access_link_proofs', // asked for again
  'project_shares', 'project_share_limits', 'project_share_sign_ins', // links that expire
  'library_mutations', 'library_imports', // the server's own record of requests
  'artwork_daily_checks', 'artwork_builds', 'place_rounds', // turned on again beside the card; the rest makes itself again
  'asset_heads', 'asset_revisions', // custom patterns, saved as `assets` in the file
]);
const LEFT_OUT_COLUMNS = {
  accounts: ['password_hash', 'must_change_password', 'session_generation', 'last_login_at',
    'failed_login_attempts', 'last_failed_login_at', 'locked_until'],
  projects: ['current_object_key', 'current_hash', 'current_bytes', 'deletion_idempotency_key'], // worked out again
  project_revisions: ['id', 'object_key'],
  project_assignments: ['id'],
  artwork_reports: ['photo_key'],
};

test('every table and column is in the backup, or left out by name', async t => {
  const { db } = await cloud(t);
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
  const missing = [];
  for (const { name } of results) {
    if (LEFT_OUT_TABLES.has(name)) continue;
    const kept = BACKUP_TABLES[name]?.columns;
    if (!kept) { missing.push(name); continue; }
    const { results: columns } = await db.prepare(`PRAGMA table_info(${name})`).all();
    for (const column of columns) {
      if (!kept.includes(column.name) && !LEFT_OUT_COLUMNS[name]?.includes(column.name)) missing.push(`${name}.${column.name}`);
    }
  }
  assert.deepEqual(missing, []);
});
