import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Miniflare } from 'miniflare';

import {
  createRegistryEmailPersonReader,
  createRegistryGoogleSubjectsReader,
  googleSubjectsForPerson,
  createRegistryHeldReader,
  createRegistryKeeperReader,
  heldPlateCodes,
  createRegistryPersonReader,
  keptPlateCodes,
  personIdForEmail,
  personIdForGoogle,
} from './_shared/registryKeepers.js';
import { createRegistryPlateReader, listRegistryPlates } from './_shared/registryPlates.js';
import { createRegistryStaffReader, isStaffListed } from './_shared/registryStaff.js';
import { createPieceLightWriter, writePieceLight } from './_shared/registryLight.js';

// The registry readers and the light writer, run unmodified against the art
// site's real table shapes (registry-schema.snapshot.sql, refreshed with
// scripts/snapshot-registry-schema.mjs; see docs/registry-keepers.md) on
// Miniflare's D1. The art site's own repo is not needed.

const SNAPSHOT = new URL('./_shared/registry-schema.snapshot.sql', import.meta.url);
const NOW = 1_765_000_000_000;

async function registryDb(miniflare, name) {
  const db = await miniflare.getD1Database(name);
  const sql = await readFile(SNAPSHOT, 'utf8');
  for (const statement of sql.split(';\n\n').map(part => part.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
  return db;
}

let counter = 0;
async function addUser(db, id, email, googleSubject) {
  await db.prepare('INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?,?,?,1,?,?)')
    .bind(id, id, email, NOW, NOW).run();
  if (googleSubject) {
    await db.prepare('INSERT INTO account (id, userId, accountId, providerId, createdAt, updatedAt) VALUES (?,?,?,?,?,?)')
      .bind(`acc-${id}`, id, googleSubject, 'google', NOW, NOW).run();
  }
}

async function addPlate(db, plate) {
  counter += 1;
  const row = {
    edition: 0, keeper: null, claimed: null, released: null, status: 'active',
    disposition: null, supersededBy: null, replacedAt: null, ...plate,
  };
  await db.prepare(`INSERT INTO keeper_pieces
    (id, piece_id, edition_number, keeper_user_id, recovery_code_hash, claimed_at, released_at,
     public_code, issuance_key, plate_status, physical_disposition, superseded_by_keeper_piece_id, replaced_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(row.id, row.piece, row.edition, row.keeper, `hash-${counter}`, row.claimed, row.released,
      row.code, `issue-${counter}`, row.status, row.disposition, row.supersededBy, row.replacedAt).run();
}

async function fixture(t) {
  const miniflare = new Miniflare({
    compatibilityDate: '2026-07-15',
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['REGISTRY_DB', 'EMPTY_DB'],
  });
  t.after(() => miniflare.dispose());
  const db = await registryDb(miniflare, 'REGISTRY_DB');
  const empty = await miniflare.getD1Database('EMPTY_DB');

  await addUser(db, 'u-ada', 'ada@example.org', 'g-ada');
  await addUser(db, 'u-ben', 'ben@example.org', 'g-ben');
  await addUser(db, 'u-eve', 'eve@example.org', null);
  await db.prepare('INSERT INTO account (id, userId, accountId, providerId, createdAt, updatedAt) VALUES (?,?,?,?,?,?)')
    .bind('acc-eve-credential', 'u-eve', 'g-eve', 'credential', NOW, NOW).run();

  const art = (id, title, edition) => db.prepare(
    'INSERT INTO registry_artworks (id, title, series, edition_size, created_at) VALUES (?,?,?,?,?)')
    .bind(id, title, null, edition, '2026-01-01T00:00:00.000Z').run();
  await art('UL-001', 'Dawn Gate', null);
  await art('UL-003', 'Cracked Plate', null);
  await art('UL-004', 'Released Moon', null);
  await art('UL-005', 'Handed On', null);
  await art('UL-007', 'Twice Made', null);
  await art('UL-009', '100% Real_Gold', null);
  await art('UL-010', '100X RealXgold', null);

  const claimed = '2026-02-01T00:00:00.000Z';
  await addPlate(db, { id: 'p1', piece: 'UL-001', code: 'AR-AAAA2222', keeper: 'u-ada', claimed });
  await addPlate(db, { id: 'p2', piece: 'CAT-002', edition: 3, code: 'AR-BBBB3333', keeper: 'u-ada', claimed });
  await addPlate(db, {
    id: 'p3', piece: 'UL-003', code: 'AR-CCCC4444', keeper: 'u-ada', claimed, status: 'void', disposition: 'Destroyed',
  });
  await addPlate(db, {
    id: 'p4', piece: 'UL-004', code: 'AR-DDDD5555', keeper: 'u-ada', claimed, released: '2026-03-01T00:00:00.000Z',
  });
  // The state a completed transfer leaves: the new person holds it, the old one is gone.
  await addPlate(db, { id: 'p5', piece: 'UL-005', code: 'AR-EEEE6666', keeper: 'u-ben', claimed: '2026-04-01T00:00:00.000Z' });
  await addPlate(db, { id: 'p6', piece: 'UL-006', code: 'AR-FFFF7777', status: 'generated' });
  await addPlate(db, { id: 'p8', piece: 'UL-007', code: 'AR-HHHH9999', keeper: 'u-ada', claimed });
  await addPlate(db, {
    id: 'p7', piece: 'UL-007', code: 'AR-GGGG8888', keeper: 'u-ada', claimed, status: 'superseded',
    disposition: 'Replaced', supersededBy: 'p8', replacedAt: '2026-05-01T00:00:00.000Z',
  });
  await addPlate(db, { id: 'p9', piece: 'UL-009', code: 'AR-JJJJ2223' });
  await addPlate(db, { id: 'p10', piece: 'UL-010', code: 'AR-KKKK2224' });

  await db.prepare('INSERT INTO staff_members (email, role, added_by, added_at, removed_at) VALUES (?,?,?,?,?)')
    .bind('worker@example.org', 'worker', 'adrian', NOW, null).run();
  await db.prepare('INSERT INTO staff_members (email, role, added_by, added_at, removed_at) VALUES (?,?,?,?,?)')
    .bind('boss@example.org', 'admin', 'adrian', NOW, null).run();
  await db.prepare('INSERT INTO staff_members (email, role, added_by, added_at, removed_at) VALUES (?,?,?,?,?)')
    .bind('gone@example.org', 'worker', 'adrian', NOW, NOW + 1).run();
  return { db, empty };
}

const sorted = list => [...list].sort();

test('the snapshot is the shape the readers expect', async t => {
  const { db } = await fixture(t);
  const status = (await db.prepare("SELECT sql FROM sqlite_master WHERE name = 'keeper_pieces'").first()).sql;
  assert.match(status, /plate_status IN \('legacy', 'generated', 'active', 'void', 'superseded'\)/);
  const light = (await db.prepare('PRAGMA table_info(piece_lights)').all()).results.map(column => column.name);
  assert.deepEqual(light, ['public_code', 'look_name', 'colors', 'updated_at', 'hidden_at']);
});

test('a person sees only the plates they keep now', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryKeeperReader({ REGISTRY_DB: db });
  assert.deepEqual(sorted(await keptPlateCodes(reader, ['u-ada'])), ['AR-AAAA2222', 'AR-BBBB3333', 'AR-HHHH9999']);
  assert.deepEqual(await keptPlateCodes(reader, ['u-ben']), ['AR-EEEE6666']);
  assert.deepEqual(sorted(await keptPlateCodes(reader, ['u-ben', 'u-ada'])),
    ['AR-AAAA2222', 'AR-BBBB3333', 'AR-EEEE6666', 'AR-HHHH9999']);
  assert.deepEqual(await keptPlateCodes(reader, ['u-nobody']), []);
  assert.deepEqual(await keptPlateCodes(reader, ["x') OR 1=1 --"]), []);
});

test('which plates someone holds now: claimed ones only, never who', async t => {
  const { db, empty } = await fixture(t);
  const all = ['AR-AAAA2222', 'AR-CCCC4444', 'AR-DDDD5555', 'AR-EEEE6666', 'AR-FFFF7777', 'AR-GGGG8888', 'AR-JJJJ2223'];
  assert.deepEqual(sorted(await heldPlateCodes(createRegistryHeldReader({ REGISTRY_DB: db }), all)), ['AR-AAAA2222', 'AR-EEEE6666']);
  assert.deepEqual(await heldPlateCodes(createRegistryHeldReader({ REGISTRY_DB: empty }), all), []);
  assert.equal(createRegistryHeldReader({}), null);
});

test('released, transferred, void, superseded and unclaimed plates give no access to the old person', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryKeeperReader({ REGISTRY_DB: db });
  const ada = await keptPlateCodes(reader, ['u-ada']);
  for (const code of ['AR-DDDD5555', 'AR-EEEE6666', 'AR-CCCC4444', 'AR-GGGG8888', 'AR-FFFF7777']) {
    assert.equal(ada.includes(code), false, code);
  }
  // A plate released and then claimed again by the same person is kept again.
  await db.prepare("UPDATE keeper_pieces SET released_at = NULL WHERE id = 'p4'").run();
  assert.equal((await keptPlateCodes(reader, ['u-ada'])).includes('AR-DDDD5555'), true);
});

test('a Google subject finds its person, and only through a google account row', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryPersonReader({ REGISTRY_DB: db });
  assert.equal(await personIdForGoogle(reader, 'g-ada'), 'u-ada');
  assert.equal(await personIdForGoogle(reader, 'g-ben'), 'u-ben');
  assert.equal(await personIdForGoogle(reader, 'g-nobody'), null);
  assert.equal(await personIdForGoogle(reader, 'g-eve'), null);
});

test('a mailbox finds its person only when the registry verified it, whatever the case', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryEmailPersonReader({ REGISTRY_DB: db });
  await db.prepare('INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?,?,?,?,?,?)')
    .bind('u-mail', 'Mail', 'Holder@Example.test', 1, NOW, NOW).run();
  await db.prepare('INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?,?,?,?,?,?)')
    .bind('u-unproven', 'Unproven', 'unproven@example.test', 0, NOW, NOW).run();
  assert.equal(await personIdForEmail(reader, 'holder@example.test'), 'u-mail');
  assert.equal(await personIdForEmail(reader, 'unproven@example.test'), null);
  assert.equal(await personIdForEmail(reader, 'nobody@example.test'), null);
  assert.equal(await personIdForEmail(createRegistryEmailPersonReader({}), 'holder@example.test'), null);
});

test('a person lists their Google subjects only through google account rows', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryGoogleSubjectsReader({ REGISTRY_DB: db });
  assert.deepEqual(await googleSubjectsForPerson(reader, 'u-ada'), ['g-ada']);
  assert.deepEqual(await googleSubjectsForPerson(reader, 'u-eve'), []);
  assert.deepEqual(await googleSubjectsForPerson(reader, 'u-nobody'), []);
  assert.equal(await googleSubjectsForPerson(createRegistryGoogleSubjectsReader({}), 'u-ada'), null);
});

test('the plate list shows titles and editions and searches by code and by title', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryPlateReader({ REGISTRY_DB: db });
  const all = await listRegistryPlates(reader, '');
  const codes = all.map(plate => plate.code);
  assert.equal(codes.includes('AR-CCCC4444'), false, 'void is hidden');
  assert.equal(codes.includes('AR-GGGG8888'), false, 'superseded is hidden');
  assert.equal(codes.includes('AR-HHHH9999'), true, 'its replacement is listed');
  assert.equal(codes.includes('AR-FFFF7777'), true, 'a generated, unclaimed plate can be picked');
  assert.deepEqual(all.find(plate => plate.code === 'AR-AAAA2222'), { code: 'AR-AAAA2222', title: 'Dawn Gate', edition: 'Unique' });
  assert.deepEqual(all.find(plate => plate.code === 'AR-BBBB3333'), { code: 'AR-BBBB3333', title: 'CAT-002', edition: 'Edition 3' });

  assert.deepEqual((await listRegistryPlates(reader, 'aaaa')).map(plate => plate.code), ['AR-AAAA2222']);
  assert.deepEqual((await listRegistryPlates(reader, 'AR-BBBB')).map(plate => plate.code), ['AR-BBBB3333']);
  assert.deepEqual((await listRegistryPlates(reader, 'dawn')).map(plate => plate.code), ['AR-AAAA2222']);
  assert.deepEqual((await listRegistryPlates(reader, 'cat-002')).map(plate => plate.code), ['AR-BBBB3333']);
  assert.deepEqual(await listRegistryPlates(reader, 'cracked'), []);
  assert.deepEqual(await listRegistryPlates(reader, 'zzzz-no-match'), []);
});

test('percent and underscore in a search are literal', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryPlateReader({ REGISTRY_DB: db });
  assert.deepEqual((await listRegistryPlates(reader, '100% Real_')).map(plate => plate.code), ['AR-JJJJ2223']);
  assert.deepEqual((await listRegistryPlates(reader, '%')).map(plate => plate.code), ['AR-JJJJ2223']);
  assert.deepEqual((await listRegistryPlates(reader, '_')).map(plate => plate.code), ['AR-JJJJ2223']);
  assert.deepEqual((await listRegistryPlates(reader, 'Real\\')).map(plate => plate.code), []);
});

test('the staff list counts only live rows, whatever the case', async t => {
  const { db } = await fixture(t);
  const reader = createRegistryStaffReader({ REGISTRY_DB: db });
  assert.equal(await reader('worker@example.org'), 'worker');
  assert.equal(await reader('  Worker@Example.ORG '), 'worker');
  assert.equal(await reader('boss@example.org'), 'admin');
  assert.equal(await reader('gone@example.org'), null);
  assert.equal(await reader('nobody@example.org'), null);
  assert.equal(await isStaffListed(reader, 'Worker@Example.org'), true);
  assert.equal(await isStaffListed(reader, 'gone@example.org'), false);
  await db.prepare("UPDATE staff_members SET removed_at = ? WHERE email = 'worker@example.org'").bind(NOW).run();
  assert.equal(await isStaffListed(reader, 'worker@example.org'), false);
  await db.prepare("UPDATE staff_members SET removed_at = NULL WHERE email = 'worker@example.org'").run();
  assert.equal(await isStaffListed(reader, 'worker@example.org'), true);
});

// What the art site's pieceLight.js accepts when it reads a row.
function artSiteReads(row) {
  const updatedAt = Number(row.updated_at);
  const colors = JSON.parse(row.colors);
  return {
    nameOk: typeof row.look_name === 'string' && row.look_name.trim().length > 0 && row.look_name.length <= 80,
    timeOk: Number.isSafeInteger(updatedAt) && updatedAt > 0,
    colorsOk: Array.isArray(colors) && colors.length <= 6 && colors.every(color => /^#[0-9a-f]{6}$/.test(color)),
  };
}

test('the light writer inserts, replaces, and leaves hidden_at to the art site', async t => {
  const { db } = await fixture(t);
  let clock = NOW;
  const writer = createPieceLightWriter({ REGISTRY_DB: db }, () => clock);
  const code = 'AR-AAAA2222';

  assert.equal(await writePieceLight(writer, code, { name: 'Slow dawn', colors: ['#ff8800', '#112233'] }), true);
  let row = await db.prepare('SELECT *, typeof(updated_at) AS time_type FROM piece_lights WHERE public_code = ?').bind(code).first();
  assert.equal(row.look_name, 'Slow dawn');
  assert.equal(row.colors, '["#ff8800","#112233"]');
  assert.equal(row.updated_at, NOW);
  assert.equal(row.time_type, 'integer');
  assert.equal(row.hidden_at, null);
  assert.deepEqual(artSiteReads(row), { nameOk: true, timeOk: true, colorsOk: true });

  clock = NOW + 5000;
  assert.equal(await writePieceLight(writer, code, { name: "Moon's \"edge\"", colors: [] }), true);
  row = await db.prepare('SELECT * FROM piece_lights WHERE public_code = ?').bind(code).first();
  assert.equal(row.look_name, "Moon's \"edge\"");
  assert.equal(row.colors, '[]');
  assert.equal(row.updated_at, NOW + 5000);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM piece_lights').first()).n, 1);

  await db.prepare('UPDATE piece_lights SET hidden_at = ? WHERE public_code = ?').bind(777, code).run();
  clock = NOW + 9000;
  assert.equal(await writePieceLight(writer, code, { name: 'Third', colors: ['#abcdef'] }), true);
  row = await db.prepare('SELECT * FROM piece_lights WHERE public_code = ?').bind(code).first();
  assert.equal(row.look_name, 'Third');
  assert.equal(row.hidden_at, 777);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM piece_lights').first()).n, 1);

  assert.equal(await writePieceLight(writer, 'not-a-plate', { name: 'x', colors: [] }), false);
});

test('a registry without the tables answers nothing and never throws', async t => {
  const { empty } = await fixture(t);
  const env = { REGISTRY_DB: empty };
  assert.deepEqual(await keptPlateCodes(createRegistryKeeperReader(env), ['u-ada']), []);
  assert.equal(await personIdForGoogle(createRegistryPersonReader(env), 'g-ada'), null);
  assert.deepEqual(await listRegistryPlates(createRegistryPlateReader(env), 'a'), []);
  assert.equal(await isStaffListed(createRegistryStaffReader(env), 'worker@example.org'), false);
  assert.equal(await writePieceLight(createPieceLightWriter(env), 'AR-AAAA2222', { name: 'x', colors: [] }), false);
});
