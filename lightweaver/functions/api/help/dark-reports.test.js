// Reports that a piece is dark, on real SQL (node:sqlite behind the D1 shape).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createDarkReports, makerEmail } from '../library/_shared/darkReports.js';
import { handleLibraryRequest } from '../library/_shared/router.js';
import { createD1R2LibraryStore } from '../library/_shared/store.js';
import { handleHelpRequest } from './[[path]].js';

const ORIGIN = 'https://led.mandalacodes.com';
const PLATE = 'AR-7K2M9QXP';
const OTHER_PLATE = 'AR-7K2M9QXQ';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const MIGRATIONS = new URL('../../../migrations/', import.meta.url);

function d1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  const prepare = sql => {
    const bound = values => ({
      bind: (...next) => bound(next),
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
      run: async () => sqlite.prepare(sql).run(...values),
      runNow: () => sqlite.prepare(sql).all(...values),
    });
    return bound([]);
  };
  return { prepare, exec: sql => sqlite.exec(sql), batch: async list => list.map(item => ({ results: item.runNow() })) };
}

function setup({ emailStatus = () => 200 } = {}) {
  const db = d1();
  const files = new Map();
  const sent = [];
  const env = {
    PROJECTS_DB: db,
    PROJECT_BLOBS: {
      put: async (key, value) => { files.set(key, value); },
      get: async key => (files.has(key) ? { body: files.get(key) } : null),
      delete: async key => { for (const one of [key].flat()) files.delete(one); },
    },
    STUDIO_EMAIL_PROVIDER: 'resend', STUDIO_EMAIL_API_TOKEN: 'token', STUDIO_EMAIL_FROM: 'studio@example.test',
  };
  db.exec(`
    INSERT INTO places (id, name, created_at, updated_at) VALUES ('p1', 'Austin', 'x', 'x');
    INSERT INTO projects (id, embedded_project_id, title, current_revision, current_object_key, current_hash, current_bytes, created_at, updated_at, created_by, last_editor)
      VALUES ('j1', 'lwproj-1', 'Lotus project', 1, 'k', 'h', 1, 'x', 'x', 'o', 'o');
    INSERT INTO artworks (id, name, place_id, project_id, registry_code, seen_at, installed_revision, firmware_version, created_at, updated_at)
      VALUES ('a1', 'Lotus <b>', 'p1', 'j1', '${PLATE}', '2026-12-09T08:00:00.000Z', 4, '1.6.0', 'x', 'x');
    INSERT INTO accounts (id, username, normalized_username, display_name, role, password_hash, must_change_password, created_at, updated_at)
      VALUES ('c1', 'client', 'client', 'Client', 'customer', 'h', 0, 'x', 'x'), ('c2', 'other', 'other', 'Other', 'customer', 'h', 0, 'x', 'x');
    INSERT INTO account_sign_in_emails (email, account_id) VALUES ('client@example.test', 'c1');
    INSERT INTO artwork_access (id, account_id, artwork_id, created_by, created_at) VALUES ('g1', 'c1', 'a1', 'o', 'x');
  `);
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    const status = emailStatus(body);
    if (status === 200) sent.push(body);
    return new Response(JSON.stringify({ id: 'email-1' }), { status });
  };
  let clock = Date.parse('2026-12-22T19:12:00.000Z');
  const now = () => clock;
  const reports = createDarkReports(env, { fetchImpl, now });
  const store = createD1R2LibraryStore(env);
  const library = async (identity, method, path, body) => {
    const response = await handleLibraryRequest({
      identity, store, reports,
      request: new Request(`${ORIGIN}/api/library/${path}`, {
        method, headers: { origin: ORIGIN, 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }),
      }),
    });
    const type = response.headers.get('content-type');
    return { status: response.status, type, body: type.startsWith('image') ? null : await response.json() };
  };
  const plate = async (body, headers = {}) => {
    const response = await handleHelpRequest({
      env, request: new Request(`${ORIGIN}/api/help`, {
        method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5', ...headers }, body: JSON.stringify(body),
      }),
    }, { fetchImpl, now, registryPlates: async query => (query === OTHER_PLATE ? [{ code: OTHER_PLATE, title: 'Heron', edition: 1 }] : []) });
    return { status: response.status, body: await response.json() };
  };
  return { db, env, files, sent, store, library, plate, pass: ms => { clock += ms; } };
}

const native = (accountId, role = 'customer') => ({ accountId, username: accountId, displayName: accountId, role, mustChangePassword: false, subject: `account:${accountId}` });
const client = native('c1');
const owner = { email: 'owner@example.test', role: 'owner', subject: 'o' };
const DARK = { saw: 'dark', answered: false, restarted: true };

test('an owner sends a report: it is kept, the maker is emailed with the owner as reply-to, and seen writes back once', async () => {
  const { library, sent, files } = setup();
  assert.deepEqual((await library(client, 'GET', 'artworks/a1/help')).body, { report: null, hasEmail: true });
  const made = await library(client, 'POST', 'artworks/a1/help', { ...DARK, note: 'It flickered <first>', photo: JPEG });
  assert.equal(made.status, 201);
  assert.deepEqual(Object.keys(made.body.report).sort(), ['createdAt', 'id', 'resolvedAt', 'saw', 'seenAt']);
  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.to, 'hello@mandalacodes.com');
  assert.equal(mail.reply_to, 'client@example.test');
  assert.equal(mail.subject, 'Lotus <b> is dark');
  assert.match(mail.text, /Most likely no power is reaching it\. Check the power supply first\./);
  assert.match(mail.text, /Where: Austin/);
  assert.match(mail.text, /Last answered: 9 December, version 4, card software 1\.6\.0/);
  assert.ok(!mail.html.includes('<b>') && !mail.html.includes('<first>'));
  assert.equal(mail.attachments[0].content, JPEG);
  assert.equal(files.size, 1);

  const open = await library(owner, 'GET', 'reports');
  assert.equal(open.body.reports.length, 1);
  const report = open.body.reports[0];
  assert.deepEqual([report.name, report.placeName, report.replyEmail, report.answered, report.restarted, report.hasPhoto], ['Lotus <b>', 'Austin', 'client@example.test', false, true, true]);
  assert.equal((await library(owner, 'GET', `reports/${report.id}/photo`)).type, 'image/jpeg');

  assert.ok((await library(owner, 'POST', `reports/${report.id}/seen`)).body.report.seenAt);
  await library(owner, 'POST', `reports/${report.id}/seen`);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].to, 'client@example.test');
  assert.ok((await library(client, 'GET', 'artworks/a1/help')).body.report.seenAt);

  await library(owner, 'POST', `reports/${report.id}/back-on`);
  assert.deepEqual((await library(owner, 'GET', 'reports')).body.reports, []);
  assert.equal((await library(client, 'GET', 'artworks/a1/help')).body.report, null);
});

test('who may do what: a stranger cannot see or send for the piece, a customer cannot read reports, and the owner can say it came back on', async () => {
  const { library } = setup();
  assert.equal((await library(native('c2'), 'POST', 'artworks/a1/help', DARK)).status, 404);
  assert.equal((await library(native('c2'), 'GET', 'artworks/a1/help')).status, 404);
  const { body } = await library(client, 'POST', 'artworks/a1/help', DARK);
  for (const [method, path] of [['GET', 'reports'], ['GET', `reports/${body.report.id}/photo`], ['POST', `reports/${body.report.id}/seen`], ['POST', `reports/${body.report.id}/back-on`]]) {
    assert.equal((await library(client, method, path)).status, 403, path);
  }
  assert.equal((await library(client, 'DELETE', 'artworks/a1/help')).body.report, null);
  assert.deepEqual((await library(owner, 'GET', 'reports')).body.reports, []);
  assert.equal((await library(owner, 'POST', 'reports/none/seen')).status, 404);
});

test('an email that fails never loses the report, and a refused photo is sent without it', async () => {
  const down = setup({ emailStatus: () => 500 });
  assert.equal((await down.library(client, 'POST', 'artworks/a1/help', { ...DARK, photo: JPEG })).status, 201);
  assert.equal((await down.library(owner, 'GET', 'reports')).body.reports.length, 1);
  const fussy = setup({ emailStatus: body => (body.attachments ? 422 : 200) });
  await fussy.library(client, 'POST', 'artworks/a1/help', { ...DARK, photo: JPEG });
  assert.equal(fussy.sent.length, 1);
});

test('from the plate, with no account: an email is asked for, nothing about the piece comes back, and the wrong plate is refused', async () => {
  const { plate, library, sent } = setup();
  assert.equal((await plate({ ...DARK, plate: PLATE })).body.error.code, 'email_needed');
  const made = await plate({ saw: 'dark', restarted: true, plate: PLATE, email: 'Guest@Example.test' });
  assert.equal(made.status, 201);
  assert.deepEqual(Object.keys(made.body.report), ['createdAt']);
  assert.equal((await library(owner, 'GET', 'reports')).body.reports[0].replyEmail, 'guest@example.test');
  assert.equal(sent[0].reply_to, 'guest@example.test');
  // A plate the registry has but Studio has no artwork for is still heard.
  assert.equal((await plate({ saw: 'dark', plate: OTHER_PLATE, email: 'g@example.test' })).status, 201);
  assert.equal(sent[1].subject, 'Heron is dark');
  assert.equal((await plate({ saw: 'dark', plate: 'AR-ZZZZZZZZ', email: 'g@example.test' })).status, 404);
  assert.equal((await plate({ saw: 'dark', plate: PLATE, email: 'g@example.test' }, { origin: 'https://elsewhere.example' })).status, 403);
});

test('one address can send ten a day, then again the next day', async () => {
  const { plate, pass } = setup();
  const send = () => plate({ saw: 'dark', plate: OTHER_PLATE, email: 'g@example.test' });
  for (let index = 0; index < 10; index += 1) assert.equal((await send()).status, 201);
  assert.equal((await send()).status, 429);
  pass(24 * 60 * 60_000 + 1);
  assert.equal((await send()).status, 201);
});

test('what is sent is checked: fields, words, and only a JPEG', async () => {
  const { library } = setup();
  for (const bad of [{}, { saw: 'gone' }, { ...DARK, extra: 1 }, { ...DARK, note: 'x'.repeat(1001) }, { ...DARK, photo: Buffer.from('<svg/>').toString('base64') }, { ...DARK, brownouts: -1 }]) {
    assert.equal((await library(client, 'POST', 'artworks/a1/help', bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
});

test('a plug note is kept with the piece, and removing the piece removes its reports and photos', async () => {
  const { library, files } = setup();
  assert.equal((await library(owner, 'PUT', 'artworks/a1', { plugNote: ' Low on the right ' })).body.artwork.plugNote, 'Low on the right');
  assert.equal((await library(owner, 'PUT', 'artworks/a1', { name: 'Lotus' })).body.artwork.plugNote, 'Low on the right');
  assert.equal((await library(owner, 'PUT', 'artworks/a1', { plugNote: '' })).body.artwork.plugNote, null);
  await library(client, 'POST', 'artworks/a1/help', { ...DARK, photo: JPEG });
  assert.equal((await library(owner, 'DELETE', 'artworks/a1')).body.deleted, true);
  assert.equal(files.size, 0);
  assert.deepEqual((await library(owner, 'GET', 'reports')).body.reports, []);
});

test('a mended report and its photo are removed after ninety days', async () => {
  const { library, files, db, pass } = setup();
  const { body } = await library(client, 'POST', 'artworks/a1/help', { ...DARK, photo: JPEG });
  await library(owner, 'POST', `reports/${body.report.id}/back-on`);
  pass(91 * 24 * 60 * 60_000);
  await library(owner, 'GET', 'reports');
  assert.equal(files.size, 0);
  assert.equal(await db.prepare('SELECT id FROM artwork_reports').first(), null);
});

test('the email says what each pair of facts most likely means', () => {
  const base = { id: 'r', name: 'Lotus', replyEmail: 'a@b.test', restarted: false, brownouts: 0 };
  assert.match(makerEmail({ ...base, saw: 'dark', answered: true }).text, /The card has power/);
  assert.match(makerEmail({ ...base, saw: 'dark', answered: null }).text, /could not ask the card/);
  assert.equal(makerEmail({ ...base, saw: 'part', answered: true }).subject, 'Lotus is partly dark');
  assert.equal(makerEmail({ ...base, saw: 'weak', answered: true, brownouts: 2 }).subject, 'Lotus keeps losing power');
});
