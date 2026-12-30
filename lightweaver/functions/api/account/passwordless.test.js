import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Miniflare } from 'miniflare';

import { handleAccountPagesRequest } from './[[path]].js';
import { handleLibraryPagesRequest } from '../library/[[path]].js';
import { createD1AccountStore } from '../library/_shared/accountStore.js';
import { handleOwnerStudio } from '../owner/studio.js';

const ROOT = 'https://studio.example.test';
const EMAIL = 'founder@example.test';
const clockStart = Date.parse('2026-08-01T00:00:00.000Z');

const credentials = {
  STUDIO_PASSWORDLESS_AUTH_ENABLED: 'true',
  STUDIO_GOOGLE_CLIENT_ID: 'lightweaver-test.apps.googleusercontent.com',
  STUDIO_GOOGLE_CLIENT_SECRET: 'google-test-client-secret',
  STUDIO_AUTH_CODE_KEY: 'test-key-that-is-32-characters-long',
  STUDIO_EMAIL_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  STUDIO_EMAIL_API_TOKEN: 'email-test-token',
  STUDIO_EMAIL_FROM: 'studio@example.test',
};

async function fixture(t) {
  const miniflare = new Miniflare({
    compatibilityDate: '2026-07-15',
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'],
    r2Buckets: ['PROJECT_BLOBS'],
  });
  t.after(() => miniflare.dispose());
  const db = await miniflare.getD1Database('PROJECTS_DB');
  for (const name of ['0001_cloud_project_library', '0002_account_access', '0003_account_session_generation', '0006_project_bound_card', '0007_project_summary', '0009_project_shares', '0010_artworks', '0011_artwork_registry_code', '0012_account_staff_list', '0015_artwork_card_place', '0016_artwork_reports']) {
    const migration = await readFile(new URL(`../../../migrations/${name}.sql`, import.meta.url), 'utf8');
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  const env = { PROJECTS_DB: db, PROJECT_BLOBS: await miniflare.getR2Bucket('PROJECT_BLOBS'), ...credentials };
  let time = clockStart;
  // The art site's staff list, as the tests stand it in: email => 'admin' | 'worker' | null.
  const staff = { ask: async () => null };
  const staffList = email => staff.ask(email);
  const accountStore = createD1AccountStore(env, { now: () => time, passwordIterations: 1000, staffList });
  const owner = await accountStore.createAccount({
    username: 'founder', displayName: 'Studio founder', role: 'owner', temporaryPassword: 'unused-temporary-password',
  });
  const mail = [];
  let exchange;
  const waits = [];
  const providerFetch = async (url, options) => {
    assert.equal(options.redirect, 'manual', 'Workers require manual handling of provider redirects');
    if (String(url) === 'https://oauth2.googleapis.com/token') {
      assert.ok(exchange, 'unexpected Google token exchange');
      return exchange(options);
    }
    assert.equal(String(url), 'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/email/sending/send');
    const sent = JSON.parse(options.body);
    assert.equal(options.headers.authorization, 'Bearer email-test-token');
    mail.push(sent);
    return Response.json({ success: true, result: { queued: [sent.to], delivered: [] } });
  };
  async function request(path, { body, sameOrigin = true, headers = {}, options = {}, onResponse } = {}) {
    const response = await handleAccountPagesRequest({
      env,
      request: new Request(`${ROOT}/api/account/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'cf-connecting-ip': '192.0.2.2', ...headers, ...(body ? {
          'content-type': 'application/json',
          origin: sameOrigin ? ROOT : 'https://other.example.test',
        } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      waitUntil: promise => waits.push(promise),
    }, { accountStore, now: () => time, providerFetch, staffList, ...options });
    onResponse?.(response);
    await Promise.all(waits.splice(0));
    return response;
  }
  async function migrateAndLink(email = EMAIL) {
    const migration = await readFile(new URL('../../../migrations/0004_studio_passwordless.sql', import.meta.url), 'utf8');
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
    await db.prepare('INSERT INTO account_sign_in_emails (email, account_id) VALUES (?, ?)')
      .bind(email, owner.id).run();
  }
  function library(path, cookie, body, method = body ? 'POST' : 'GET', options = {}, headers = {}) {
    return handleLibraryPagesRequest({
      env,
      request: new Request(`${ROOT}/api/library/${path}`, {
        method,
        headers: { cookie, ...headers, ...(body ? { 'content-type': 'application/json', origin: ROOT } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
    }, { accountStore, ...options });
  }
  return { env, db, owner, mail, request, library, staff, accountStore, migrateAndLink, now: () => time, advance: ms => { time += ms; },
    setExchange: handler => { exchange = handler; } };
}

function codeFrom(mail) { return mail.text.match(/\b\d{6}\b/)[0]; }
function cookieFrom(response) {
  const header = response.headers.getSetCookie().find(value => value.startsWith('__Host-lightweaver_session='));
  assert.ok(header);
  return header.split(';')[0];
}

const DAY = 86400_000;
const expected = username => ({ 'X-Lightweaver-Account': username });
async function savedFixture(t) {
  const f = await fixture(t);
  await f.migrateAndLink();
  const worker = await f.accountStore.createPasswordlessAccount({
    email: 'alex@example.test', displayName: 'Studio founder', role: 'worker',
  });
  const jar = new Map();
  const cookie = () => [...jar].map(([name, value]) => name + '=' + value).join('; ');
  function apply(response) {
    for (const value of response.headers.getSetCookie()) {
      const [name, token] = value.split(';')[0].split('=');
      assert.match(name, /^__Host-lightweaver_/);
      if (name === '__Host-lightweaver_oauth') {
        assert.match(value, /^__Host-lightweaver_oauth=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Lax$/);
        continue;
      }
      assert.match(value, /Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
      if (token) jar.set(name, token);
      else jar.delete(name);
    }
    return response;
  }
  async function call(path, username, body, extra = {}) {
    const headers = { cookie: cookie(), 'sec-fetch-site': 'same-origin', ...(username && expected(username)), ...extra };
    return apply(await f.request(path, { headers, body }));
  }
  async function login(email = EMAIL) {
    await call('email/start', null, { email });
    assert.equal(f.mail.at(-1).to, email);
    const response = await call('email/verify', null, { email, code: codeFrom(f.mail.at(-1)) });
    assert.equal(response.status, 200);
    return (await response.json()).session;
  }
  async function current() {
    const response = await call('session');
    if (response.status === 401) return '-';
    assert.equal(response.status, 200);
    return (await response.json()).session.username;
  }
  async function list(username) {
    const response = await call('saved', username);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(response.headers.getSetCookie(), []);
    const { accounts, limit } = await response.json();
    assert.equal(limit, 3);
    for (const account of accounts) {
      assert.deepEqual(Object.keys(account).sort(), ['displayName', 'mustChangePassword', 'role', 'username']);
    }
    return accounts.map(account => account.username);
  }
  return { ...f, worker, jar, cookie, apply, call, login, current, list };
}

async function failure(response, status, code) {
  assert.equal(response.status, status);
  assert.deepEqual(response.headers.getSetCookie(), []);
  assert.equal((await response.json()).error.code, code);
}

test('saved accounts require trusted consent, keep Google callback state separate and switch the exact chosen account', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  const b = f.worker.username;
  assert.deepEqual(await f.list(a), []);
  await failure(await f.call('remember', a, {}), 400, 'invalid_request');
  await failure(await f.call('remember', a, { trusted: false }), 400, 'invalid_request');
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await f.call('remember', a, { trusted: true })).json(), { remembered: true });
  }
  assert.deepEqual(await f.list(a), []);
  // Google returns with only the Lax OAuth cookie, without prior Strict cookies.
  for (let i = 0; i < 2; i++) {
    const login = await googleVisitor(f, { email: 'alex@example.test', subject: 'approved-alex', hd: 'example.test' });
    assert.equal(login.headers.get('location'), '/?lwSignIn=success');
    f.apply(login);
    assert.equal(await f.current(), b);
    assert.equal([...f.jar.keys()].filter(key => key.includes('_active_')).length, 1);
    assert.deepEqual(await f.list(b), [a]);
  }
  for (const [from, to] of [[b, a], [a, b], [b, a]]) {
    const result = await f.call('switch', from, { username: to });
    assert.equal((await result.json()).session.username, to);
    assert.equal(await f.current(), to);
    assert.deepEqual(await f.list(to), [from]);
    assert.equal([...f.jar.keys()].filter(key => key.includes('_active_')).length, 1);
  }
  const before = f.cookie();
  assert.deepEqual(await (await f.call('logout', a, {})).json(), { loggedOut: true });
  assert.equal(await f.current(), '-');
  assert.equal((await f.request('session', { headers: { cookie: before } })).status, 401);
  assert.deepEqual(await f.list('-'), [b]);
  assert.equal((await f.call('switch', '-', { username: b })).status, 200);
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), []);
});

test('a library session lookup outage refuses reads and writes without reporting an invalid login', async t => {
  const f = await savedFixture(t);
  const user = (await f.login()).username;
  const cookie = f.cookie();
  const interrupted = { accountStore: { async authenticateSession() { throw new Error('private test outage'); } } };
  for (const [path, method, body] of [
    ['projects?state=active', 'GET'],
    ['projects', 'POST', { title: 'Never sent' }],
  ]) {
    const response = await f.library(path, cookie, body, method, interrupted, expected(user));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.clone().text(), /private test outage/);
    await failure(response, 503, 'library_unavailable');
  }
  const withoutStore = await handleLibraryPagesRequest({
    env: credentials,
    request: new Request(ROOT + '/api/library/projects', { headers: { cookie } }),
  });
  await failure(withoutStore, 503, 'library_unavailable');
  const again = await f.library('projects?state=active', cookie);
  assert.equal(again.status, 200);
  assert.deepEqual((await again.json()).projects, []);
  assert.equal(await f.current(), user);
  await f.call('logout', user, {});
  await failure(await f.library('projects?state=active', cookie), 401, 'unauthenticated');
});

test('saved account changes reject stale identities, cross-origin reads, unsafe bodies and mismatched project writes before mutation', async t => {
  const f = await savedFixture(t);
  await failure(await f.call('remember', '-', { trusted: true }), 401, 'unauthenticated');
  const a = (await f.login()).username;
  await f.call('remember', a, { trusted: true });
  const b = (await f.login('alex@example.test')).username;
  const stale = expected(a);
  const ownerPage = await handleOwnerStudio({
    env: f.env, request: new Request(ROOT + '/api/owner/studio', { headers: { cookie: f.cookie() } }),
  }, { accountStore: f.accountStore });
  assert.equal(ownerPage.status, 403);
  assert.ok((await ownerPage.text()).includes('data-account="' + b + '"'));
  for (const headers of [{ origin: 'https://other.example.test' }, { 'sec-fetch-site': 'same-site' }]) {
    await failure(await f.call('saved', b, undefined, headers), 403, 'invalid_origin');
  }
  await failure(await f.request('saved', { headers: { cookie: f.cookie() } }), 403, 'invalid_origin');
  await failure(await f.call('saved', a), 409, 'account_changed');
  await failure(await f.call('email/start', a, { email: EMAIL }), 409, 'account_changed');
  for (const [path, body] of [
    ['remember', { trusted: true }], ['switch', { username: a }], ['forget', { username: a }],
    ['logout', {}], ['logout', { all: true }], ['password', { password: 'fixture-new-password' }],
  ]) {
    await failure(await f.call(path, a, body), 409, 'account_changed');
    await failure(await f.call(path, null, body), 409, 'account_changed');
    await failure(await f.request(path, {
      headers: { cookie: f.cookie(), ...expected(b) }, body, sameOrigin: false,
    }), 403, 'invalid_origin');
  }
  await failure(await f.call('switch', b, { username: b }), 401, 'account_unavailable');
  await failure(await f.call('forget', b, { username: b }), 401, 'account_unavailable');
  await failure(await f.call('switch', b, { username: [] }), 400, 'invalid_request');
  await failure(await f.library('projects', f.cookie(), undefined, 'GET', {}, stale), 409, 'account_changed');
  for (const headers of [stale, {}]) {
    for (const path of ['projects', 'accounts', 'firmware-update-grant']) {
      await failure(await f.library(path, f.cookie(), {}, 'POST', {}, headers), 409, 'account_changed');
    }
  }
  const draft = {
    title: 'One worker draft',
    project: { version: 3, id: 'lwproj-worker-new', name: 'One worker draft',
      layout: { strips: [] }, pattern: {}, show: {}, live: {}, devices: {} },
  };
  await failure(await f.library('projects', f.cookie(), draft, 'POST', {}, stale), 409, 'account_changed');
  assert.equal((await f.library('projects', f.cookie(), draft, 'POST', {}, expected(b))).status, 201);
  const result = await f.library('projects', f.cookie(), undefined, 'GET', {}, expected(b));
  assert.equal((await result.json()).projects.length, 1);
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), [a]);
});

test('saved accounts never make an old session active when renewal arrives after a switch, login or logout', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  await f.call('remember', a, { trusted: true });
  f.advance(2 * DAY);
  const delayedA = await f.request('session', { headers: { cookie: f.cookie() } });
  assert.ok(delayedA.headers.getSetCookie().length);
  const b = (await f.login('alex@example.test')).username;
  f.apply(delayedA);
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), [a]);
  f.advance(2 * DAY);
  const delayedB = await f.request('session', { headers: { cookie: f.cookie() } });
  assert.ok(delayedB.headers.getSetCookie().length);
  const switchToA = await f.call('switch', b, { username: a });
  assert.equal(switchToA.status, 200);
  for (const header of switchToA.headers.getSetCookie().filter(value => value.includes('_active_') && !value.includes('Max-Age=0'))) {
    assert.ok(header.endsWith('Max-Age=' + 88 * 86400), 'Switching itself must not add lifetime.');
  }
  f.apply(delayedB);
  const withoutGuard = f.cookie().split('; ').filter(value => !value.startsWith('__Host-lightweaver_choice=')).join('; ');
  assert.equal((await f.request('session', { headers: { cookie: withoutGuard } })).status, 401);
  assert.equal(await f.current(), a);
  assert.deepEqual(await f.list(a), [b]);
  assert.equal((await f.call('logout', a, {})).status, 200);
  f.apply(delayedB);
  assert.equal(await f.current(), '-');
  assert.deepEqual(await f.list('-'), [b]);
  f.advance(181 * DAY);
  f.jar.delete('__Host-lightweaver_choice');
  assert.equal(await f.current(), '-');
  assert.deepEqual(await f.list('-'), []);
});

test('saved account cap is three peers, a full swap keeps every peer and sign-out-all revokes each copied session', async t => {
  const f = await savedFixture(t);
  const users = [(await f.login()).username];
  const cookies = [f.cookie()];
  for (const email of ['alex@example.test', 'lin@example.test', 'eve@example.test']) {
    if (!email.startsWith('alex')) {
      await f.accountStore.createPasswordlessAccount({ email, displayName: 'Another worker', role: 'worker' });
    }
    assert.equal((await f.call('remember', users.at(-1), { trusted: true })).status, 200);
    users.push((await f.login(email)).username);
    cookies.push(f.cookie());
  }
  const [a, b, c, d] = users;
  assert.deepEqual(await f.list(d), [a, b, c]);
  await failure(await f.call('remember', d, { trusted: true }), 409, 'account_limit');
  assert.equal((await f.call('switch', d, { username: b })).status, 200);
  assert.deepEqual(await f.list(b), [a, d, c]);
  assert.deepEqual(await (await f.call('forget', b, { username: a })).json(), { removed: true });
  assert.deepEqual(await f.list(b), [d, c]);
  assert.equal((await f.request('session', { headers: { cookie: cookies[0] } })).status, 401);
  assert.equal((await f.call('remember', b, { trusted: true })).status, 200);
  assert.deepEqual(await (await f.call('logout', b, { all: true })).json(), { loggedOut: true });
  assert.deepEqual(await f.list('-'), []);
  assert.equal(await f.current(), '-');
  for (const cookie of cookies) assert.equal((await f.request('session', { headers: { cookie } })).status, 401);
});

test('saved accounts become unavailable on disabled, unlisted, unlinked and elapsed sessions without disturbing the active one', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  await f.call('remember', a, { trusted: true });
  f.advance(2 * DAY);
  const b = (await f.login('alex@example.test')).username;
  async function unavailable() {
    assert.deepEqual(await f.list(b), []);
    await failure(await f.call('switch', b, { username: a }), 401, 'account_unavailable');
    assert.equal(await f.current(), b);
  }
  const change = statement => f.db.prepare('UPDATE accounts SET ' + statement + ' WHERE id = ?').bind(f.owner.id).run();
  await change("status = 'disabled'");
  await unavailable();
  await change("status = 'active', staff_list_email = 'founder@example.test'");
  await unavailable();
  f.staff.ask = async () => { throw new Error('staff unavailable'); };
  await unavailable();
  await change('staff_list_email = NULL');
  await f.db.prepare('DELETE FROM account_sign_in_emails WHERE email = ?').bind(EMAIL).run();
  await unavailable();
  await f.db.prepare('INSERT INTO account_sign_in_emails (email, account_id) VALUES (?, ?)').bind(EMAIL, f.owner.id).run();
  assert.deepEqual(await f.list(b), [a]);
  f.advance(87 * DAY);
  assert.deepEqual(await f.list(b), [a]);
  f.advance(DAY);
  await unavailable();
});

test('saved account operations stay out of legacy mode and cannot retain a password-only login', async t => {
  const f = await savedFixture(t);
  const login = await f.call('login', '-', { username: 'founder', password: 'unused-temporary-password' });
  assert.equal(login.status, 200);
  await failure(await f.call('remember', 'founder', { trusted: true }), 401, 'account_unavailable');
  f.env.STUDIO_PASSWORDLESS_AUTH_ENABLED = 'false';
  await failure(await f.call('saved', 'founder'), 404, 'not_found');
  await failure(await f.call('remember', 'founder', { trusted: true }), 404, 'not_found');
  assert.equal((await f.call('logout', null, {})).status, 200);
  assert.equal(await f.current(), '-');
  assert.equal((await f.call('login', '-', { username: 'founder', password: 'unused-temporary-password' })).status, 200);
  assert.equal(await f.current(), 'founder');
});

test('saved accounts stay opt-in and the selected login keeps rolling past the selection guard lifetime', async t => {
  const f = await savedFixture(t);
  await f.login();
  const b = (await f.login('alex@example.test')).username;
  assert.deepEqual(await f.list(b), []);
  for (const days of [89, 89]) {
    f.advance(days * DAY);
    assert.equal(await f.current(), b);
  }
  f.advance(3 * DAY);
  f.jar.delete('__Host-lightweaver_choice');
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), []);
  assert.equal([...f.jar.keys()].filter(key => key.includes('_active_')).length, 0);
  assert.equal((await f.call('logout', b, {})).status, 200);
  assert.equal(await f.current(), '-');
});

test('saved account logout-all also revokes a pre-callback cookie and works from signed out', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  const previous = f.cookie();
  f.apply(await googleVisitor(f, { email: 'alex@example.test', subject: 'approved-alex', hd: 'example.test' }));
  const b = f.worker.username;
  assert.equal((await f.call('logout', b, { all: true })).status, 200);
  assert.equal((await f.request('session', { headers: { cookie: previous } })).status, 401);
  f.advance(61_000); // The first address is still inside its one-minute resend window.
  await f.login();
  await f.call('remember', a, { trusted: true });
  const copied = f.cookie();
  await f.login('alex@example.test');
  await f.call('logout', b, {});
  assert.deepEqual(await f.list('-'), [a]);
  await failure(await f.call('logout', a, { all: true }), 409, 'account_changed');
  assert.equal((await f.call('logout', '-', { all: true })).status, 200);
  assert.equal((await f.request('session', { headers: { cookie: copied } })).status, 401);
  assert.deepEqual(await f.list('-'), []);
});

test('a pre-switch Studio tab can still sign out its original single session after deployment', async t => {
  const f = await savedFixture(t);
  const { username } = await f.login();
  const only = '__Host-lightweaver_session';
  const previous = only + '=' + f.jar.get(only);
  // A browser that has selected an account already needs an exact assertion.
  await failure(await f.call('logout', null, {}), 409, 'account_changed');
  // The previous Studio build sends only the original HttpOnly cookie and
  // an empty body on logout. It has no switcher or account header.
  for (const key of f.jar.keys()) if (key !== only) f.jar.delete(key);
  assert.equal(await f.current(), username);
  await failure(await f.call('logout', null, { all: true }), 409, 'account_changed');
  await failure(await f.call('logout', 'someone-else', {}), 409, 'account_changed');
  assert.equal((await f.call('logout', null, {})).status, 200);
  assert.equal(await f.current(), '-');
  assert.equal((await f.request('session', { headers: { cookie: previous } })).status, 401);
});

test('saved account switch checks revocation after listing and never falls back to an invalidated session', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  const first = f.jar.get('__Host-lightweaver_session');
  await f.call('remember', a, { trusted: true });
  const b = (await f.login('alex@example.test')).username;
  assert.deepEqual(await f.list(b), [a]);
  await f.accountStore.revokeSession(first);
  await failure(await f.call('switch', b, { username: a }), 401, 'account_unavailable');
  assert.deepEqual(await f.list(b), []);
  assert.equal(await f.current(), b);
});

async function addingThird(t) {
  const f = await savedFixture(t);
  const c = (await f.login()).username;
  await f.call('remember', c, { trusted: true });
  const a = (await f.login('alex@example.test')).username;
  const email = 'beth@example.test';
  const b = (await f.accountStore.createPasswordlessAccount({ email, displayName: 'Beth', role: 'worker' })).username;
  await f.call('remember', a, { trusted: true });
  return { f, a, b, c, email };
}

test('delayed Add email verification cannot choose B after A switched to C', async t => {
  const { f, a, b, c, email } = await addingThird(t);
  async function verify() {
    await f.call('email/start', a, { email });
    return f.request('email/verify', {
      headers: { cookie: f.cookie(), ...expected(a) },
      body: { email, code: codeFrom(f.mail.at(-1)) },
    });
  }
  const delayed = await verify();
  assert.equal((await delayed.json()).session.username, b);
  assert.equal((await f.call('switch', a, { username: c })).status, 200);
  f.apply(delayed);
  assert.equal(await f.current(), c);
  assert.deepEqual(await f.list(c), [a]);
  await failure(await f.call('email/verify', a, { email, code: '000000' }), 409, 'account_changed');

  await f.call('switch', c, { username: a });
  await f.call('remember', a, { trusted: true });
  f.advance(2 * DAY);
  const oldRenewal = await f.request('session', { headers: { cookie: f.cookie() } });
  f.apply(await verify());
  f.apply(oldRenewal);
  assert.equal(await f.current(), b);
  assert.deepEqual((await f.list(b)).sort(), [c, a].sort());
  for (const days of [89, 89]) {
    f.advance(days * DAY);
    assert.equal(await f.current(), b);
  }
  f.advance(4 * DAY);
  f.jar.delete('__Host-lightweaver_choice');
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), []);
});

test('delayed Add Google callback with no Strict cookies cannot choose B after A switched to C or signed out', async t => {
  const { f, a, b, c, email } = await addingThird(t);
  const add = () => googleVisitor(f, { email, hd: 'example.test', subject: 'fixture-beth', addFrom: f.cookie() });
  const delayed = await add();
  assert.equal(delayed.headers.get('location'), '/?lwSignIn=success');
  assert.equal((await f.call('switch', a, { username: c })).status, 200);
  f.apply(delayed);
  assert.equal(await f.current(), c);
  assert.deepEqual(await f.list(c), [a]);
  await f.call('logout', c, {});
  f.apply(delayed);
  f.jar.delete('__Host-lightweaver_choice');
  assert.equal(await f.current(), '-');
  await f.call('switch', '-', { username: a });
  await f.call('remember', a, { trusted: true });
  f.apply(await add());
  assert.equal(await f.current(), b);
  assert.deepEqual(await f.list(b), [a]);
});

test('Add Google requires the trusted account and binds its selection to the challenge without leaking it to Google', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  const start = () => f.request('google/start?add=1', { headers: { cookie: f.cookie() } });
  assert.equal((await start()).headers.get('location'), '/?lwSignIn=error');
  await f.call('remember', a, { trusted: true });
  const started = await start();
  const url = new URL(started.headers.get('location'));
  const state = url.searchParams.get('state');
  const cookie = started.headers.getSetCookie()[0].split(';')[0];
  const choice = f.jar.get('__Host-lightweaver_choice');
  assert.equal(cookie, '__Host-lightweaver_oauth=' + state + '.' + choice);
  assert.equal(url.href.includes(choice), false);
  let exchanges = 0;
  f.setExchange(async () => { exchanges++; return new Response(null, { status: 400 }); });
  for (const invalid of [cookie.split('.')[0], cookie + '.extra', cookie + '; ' + cookie]) {
    const response = await f.request('google/callback?state=' + state + '&code=fixture', { headers: { cookie: invalid } });
    assert.equal(response.headers.get('location'), '/?lwSignIn=error');
  }
  assert.equal(exchanges, 0);
  const failed = f.apply(await f.request('google/callback?state=' + state + '&error=access_denied', { headers: { cookie } }));
  assert.equal(failed.headers.get('location'), '/?lwSignIn=error');
  assert.equal(await f.current(), a);
  assert.deepEqual(await f.list(a), []);
  f.advance(90 * DAY);
  assert.equal(await f.current(), '-');
  assert.deepEqual(await f.list('-'), []);
  await failure(await f.call('switch', '-', { username: a }), 401, 'account_unavailable');
});

test('Add uses native revocation on role change, disable and password reset without choosing a saved fallback', async t => {
  const f = await savedFixture(t);
  const a = (await f.login()).username;
  for (const [name, revoke] of [
    ['role', id => f.accountStore.setAccountRole({ id, role: 'customer' })],
    ['disable', id => f.accountStore.setAccountStatus({ id, status: 'disabled' })],
    ['reset', id => f.accountStore.resetPassword({ id, temporaryPassword: 'test-only-new-password' })],
  ]) {
    const email = name + '@example.test';
    const account = await f.accountStore.createPasswordlessAccount({ email, displayName: name, role: 'worker' });
    await f.call('remember', a, { trusted: true });
    await f.call('email/start', a, { email });
    const response = await f.call('email/verify', a, { email, code: codeFrom(f.mail.at(-1)) });
    assert.equal(response.status, 200);
    assert.equal(await f.current(), account.username);
    await revoke(account.id);
    assert.equal(await f.current(), '-');
    assert.deepEqual(await f.list('-'), [a]);
    assert.equal((await f.call('switch', '-', { username: a })).status, 200);
  }
});

test('passwordless readiness fails closed until D1 migration and an approved owner exist', async t => {
  const f = await fixture(t);
  const pending = await f.request('methods');
  assert.equal(pending.status, 200);
  assert.deepEqual(await pending.json(), { enabled: true, google: false, email: false });
  await f.migrateAndLink();
  const response = await f.request('methods');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { enabled: true, google: true, email: true });
  f.env.STUDIO_PASSWORDLESS_AUTH_ENABLED = 'false';
  assert.deepEqual(await (await f.request('methods')).json(), { enabled: false, google: false, email: false });
});

test('a temporary owner lookup failure does not hide sign-in options or skip the active owner check', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  let reads = 0;
  let outcome = 'recover';
  f.env.PROJECTS_DB = {
    prepare(sql) {
      const query = f.db.prepare(sql);
      if (!sql.includes('FROM account_sign_in_emails AS e JOIN accounts')) return query;
      return { async first() {
        reads++;
        if (outcome === 'absent') return null;
        if (outcome === 'down' || reads === 1) throw new Error('Temporary read failure');
        return query.first();
      } };
    },
  };
  const methods = async () => (await f.request('methods')).json();
  assert.deepEqual(await methods(), { enabled: true, google: true, email: true });
  assert.equal(reads, 2);
  outcome = 'down';
  reads = 0;
  assert.deepEqual(await methods(), { enabled: true, google: false, email: false });
  assert.equal(reads, 2);
  outcome = 'absent';
  reads = 0;
  assert.deepEqual(await methods(), { enabled: true, google: false, email: false });
  assert.equal(reads, 1);
  assert.equal(f.mail.length, 0);
});

test('only an owner can invite buyers by email, and a buyer can open only the artwork assigned to their account', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  async function signIn(email) {
    await f.request('email/start', { body: { email } });
    assert.equal(f.mail.at(-1).to, email);
    return cookieFrom(await f.request('email/verify', { body: { email, code: codeFrom(f.mail.at(-1)) } }));
  }
  const owner = await signIn(EMAIL);
  const buyerEmail = 'buyer@custom.example';
  const invite = { email: buyerEmail, displayName: 'Artwork buyer', role: 'customer' };
  const invited = await f.library('accounts', owner, invite);
  assert.equal(invited.status, 201);
  const { account: buyerAccount } = await invited.json();
  assert.equal(buyerAccount.email, buyerEmail);
  assert.equal(buyerAccount.mustChangePassword, false);
  const duplicate = await f.library('accounts', owner, invite);
  assert.equal(duplicate.status, 409);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM accounts').first()).count, 2);

  async function art(id) {
    const response = await f.library('projects', owner, {
      title: id, project: { version: 3, id, name: id, layout: { strips: [] }, pattern: {}, show: {}, live: {}, devices: {} },
    });
    assert.equal(response.status, 201);
    return (await response.json()).project;
  }
  const assignedArt = await art('assigned-artwork');
  const unassignedArt = await art('unassigned-artwork');
  const assigned = await f.library(`accounts/${buyerAccount.id}/assignments`, owner, { projectId: assignedArt.id });
  assert.equal(assigned.status, 201);
  const { assignment } = await assigned.json();

  const buyer = await signIn(buyerEmail);
  const visible = await (await f.library('projects', buyer)).json();
  assert.deepEqual(visible.projects.map(project => project.id), [assignment.draftProjectId]);
  assert.equal((await f.library(`projects/${assignment.draftProjectId}`, buyer)).status, 200);
  assert.equal((await f.library(`projects/${unassignedArt.id}`, buyer)).status, 404);
  assert.equal((await f.library('accounts', buyer, { ...invite, email: 'else@custom.example' })).status, 403);
  await f.db.prepare('DELETE FROM account_sign_in_emails WHERE email = ?').bind(buyerEmail).run();
  assert.equal((await f.library('projects', buyer)).status, 401);
});

test('two additional owners can sign in independently after creation and promotion', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  async function signIn(email) {
    const previous = f.mail.length;
    await f.request('email/start', { body: { email } });
    assert.equal(f.mail.length, previous + 1);
    assert.equal(f.mail.at(-1).to, email);
    return cookieFrom(await f.request('email/verify', { body: { email, code: codeFrom(f.mail.at(-1)) } }));
  }
  const founder = await signIn(EMAIL);
  const first = { email: 'one@example.test', displayName: 'First member', role: 'owner' };
  const second = { email: 'two@example.test', displayName: 'Second member', role: 'worker' };
  const created = await f.library('accounts', founder, first);
  assert.equal(created.status, 201);
  const added = await f.library('accounts', founder, second);
  assert.equal(added.status, 201);
  const { account } = await added.json();
  assert.equal(f.mail.length, 1, 'creating an account does not request a code');
  const worker = await signIn(second.email);
  assert.equal((await f.library('accounts', worker)).status, 403);
  const rolePath = `accounts/${account.id}/role`;
  assert.equal((await f.library(rolePath, worker, { role: 'owner' })).status, 403);
  const firstSession = await signIn(first.email);
  assert.equal((await f.library(rolePath, firstSession, { role: 'owner' })).status, 200);
  assert.equal((await f.library('accounts', worker)).status, 401, 'the worker session is revoked');
  f.advance(90_000);
  const secondSession = await signIn(second.email);
  for (const [cookie, expectedName] of [[firstSession, first.displayName], [secondSession, second.displayName]]) {
    const { session } = await (await f.request('session', { headers: { cookie } })).json();
    assert.equal(session.displayName, expectedName);
    assert.equal(session.role, 'owner');
    const { accounts } = await (await f.library('accounts', cookie)).json();
    assert.equal(accounts.length, 3);
    assert.deepEqual(accounts.map(row => row.email).sort(), [EMAIL, first.email, second.email].sort());
    assert.ok(accounts.every(row => row.role === 'owner' && row.status === 'active'));
  }
  assert.equal((await f.library('accounts', founder, { ...first, email: first.email.toUpperCase() })).status, 409);
});

test('email code is delivered only for approved addresses and creates the same native owner session exactly once', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  const unknown = await f.request('email/start', { body: { email: 'other@example.test' } });
  const crossSite = await f.request('email/start', { body: { email: EMAIL }, sameOrigin: false });
  assert.equal(crossSite.status, 403);
  assert.equal(f.mail.length, 0);
  const issued = await f.request('email/start', { body: { email: EMAIL.toUpperCase() } });
  assert.deepEqual(await issued.json(), await unknown.json());
  assert.equal(issued.status, unknown.status);
  assert.equal(f.mail.length, 1);
  assert.equal(f.mail[0].to, EMAIL);
  await f.request('email/start', { body: { email: EMAIL } });
  assert.equal(f.mail.length, 1, 'resend respects the cooldown');

  const code = codeFrom(f.mail[0]);
  const stored = await f.db.prepare('SELECT * FROM account_email_challenges').first();
  assert.equal(JSON.stringify(stored).includes(code), false);
  const attempts = await Promise.all([1, 2].map(() => f.request('email/verify', { body: { email: EMAIL, code } })));
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 401]);
  const cookie = cookieFrom(attempts.find(response => response.ok));
  assert.match(cookie, /^__Host-lightweaver_session=/);
  const verified = await (await f.request('session', { headers: { cookie } })).json();
  assert.deepEqual(verified.session, {
    username: 'founder', displayName: 'Studio founder', role: 'owner', mustChangePassword: false,
  });
  const sessions = (await f.db.prepare('SELECT account_id FROM account_sessions').all()).results;
  assert.deepEqual(sessions, [{ account_id: f.owner.id }]);
  f.env.STUDIO_PASSWORDLESS_AUTH_ENABLED = 'false';
  // Use the rollback deployment's store rather than the injected enabled store.
  const disabledSession = await handleAccountPagesRequest({
    env: f.env,
    request: new Request(`${ROOT}/api/account/session`, { headers: { cookie } }),
  }, { accountStore: createD1AccountStore(f.env, { now: () => clockStart, passwordIterations: 1000 }) });
  assert.equal(disabledSession.status, 401);
});

test('Resend delivers a Studio code using its sending key without a Cloudflare account ID', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  f.env.STUDIO_EMAIL_PROVIDER = 'resend';
  delete f.env.STUDIO_EMAIL_ACCOUNT_ID;
  assert.equal((await (await f.request('methods')).json()).email, true);
  let sent;
  const start = await f.request('email/start', {
    body: { email: EMAIL },
    options: { providerFetch: async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers.authorization, 'Bearer email-test-token');
      sent = JSON.parse(options.body);
      return Response.json({ id: 'c4ad7fce-4210-4ed6-b404-6dddb83ba94b' });
    } },
  });
  assert.equal(start.status, 202);
  assert.equal(sent.to, EMAIL);
  assert.equal(sent.from, credentials.STUDIO_EMAIL_FROM);
  const verified = await f.request('email/verify', { body: { email: EMAIL, code: codeFrom(sent) } });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).session.role, 'owner');
});

test('email codes expire, run out of attempts, and fail after the approved account changes', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  await f.request('email/start', { body: { email: EMAIL } });
  const expired = codeFrom(f.mail.at(-1));
  f.advance(10 * 60 * 1000 + 1);
  assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: expired } })).status, 401);

  await f.request('email/start', { body: { email: EMAIL } });
  const correct = codeFrom(f.mail.at(-1));
  const wrong = correct === '000000' ? '111111' : '000000';
  for (let n = 0; n < 5; n += 1) {
    assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: wrong } })).status, 401);
  }
  assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: correct } })).status, 401);

  f.advance(60_001);
  await f.request('email/start', { body: { email: EMAIL } });
  const oldGeneration = codeFrom(f.mail.at(-1));
  await f.db.prepare('UPDATE accounts SET session_generation = 1 WHERE id = ?').bind(f.owner.id).run();
  assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: oldGeneration } })).status, 401);
});

test('an unmapped legacy owner cannot be the only owner with sign-in enabled', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  const accounts = createD1AccountStore(f.env, { passwordIterations: 1000 });
  await accounts.createAccount({
    username: 'legacy-owner', displayName: 'Legacy owner', role: 'owner', temporaryPassword: 'unused-temporary-password',
  });
  await assert.rejects(accounts.setAccountRole({ id: f.owner.id, role: 'worker' }), { code: 'last_owner_required' });
  await assert.rejects(accounts.setAccountStatus({ id: f.owner.id, status: 'disabled' }), { code: 'last_owner_required' });
  assert.equal((await accounts.getAccount(f.owner.id)).role, 'owner');
  assert.equal((await accounts.getAccount(f.owner.id)).status, 'active');
});

test('Google returns to Studio only after matching browser state, PKCE, nonce and an approved Google subject', async t => {
  const f = await fixture(t);
  await f.migrateAndLink('founder@gmail.com');
  const keys = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(keys.publicKey), kid: 'tests' };
  const googleJwks = createLocalJWKSet({ keys: [jwk] });

  async function attempt({
    wrongState, wrongNonce, subject = 'known-google-sub', email = 'founder@gmail.com',
    issueDelayMs = 0, deliveryMs = 0, lifetimeSeconds = 60,
  } = {}) {
    const started = await f.request('google/start?returnTo=https://other.example.test/');
    assert.equal(started.status, 302);
    const authorization = new URL(started.headers.get('location'));
    assert.equal(authorization.origin, 'https://accounts.google.com');
    assert.equal(authorization.searchParams.get('redirect_uri'), `${ROOT}/api/account/google/callback`);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    const state = authorization.searchParams.get('state');
    const nonce = authorization.searchParams.get('nonce');
    const cookie = started.headers.getSetCookie()[0].split(';')[0];

    f.setExchange(async options => {
      const body = new URLSearchParams(options.body);
      assert.equal(body.get('redirect_uri'), `${ROOT}/api/account/google/callback`);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.get('code_verifier')));
      assert.equal(Buffer.from(digest).toString('base64url'), authorization.searchParams.get('code_challenge'));
      f.advance(issueDelayMs);
      const issued = Math.floor(f.now() / 1000);
      const token = await new SignJWT({
        nonce: wrongNonce ? 'invalid' : nonce, email, email_verified: true,
      }).setProtectedHeader({ alg: 'RS256', kid: 'tests' })
        .setSubject(subject).setIssuer('https://accounts.google.com').setAudience(credentials.STUDIO_GOOGLE_CLIENT_ID)
        .setIssuedAt(issued).setExpirationTime(issued + lifetimeSeconds).sign(keys.privateKey);
      f.advance(deliveryMs);
      return Response.json({ id_token: token });
    });
    const callbackPath = `google/callback?state=${wrongState ? 'wrong' : state}&code=google-code`;
    const response = await f.request(callbackPath, { headers: { cookie }, options: { googleJwks } });
    return { response, callbackPath, cookie };
  }

  for (const bad of [{ wrongState: true }, { wrongNonce: true }, { email: 'other@example.com' }]) {
    const { response } = await attempt(bad);
    assert.equal(response.headers.get('location'), '/?lwSignIn=error');
    assert.equal(response.headers.getSetCookie().some(value => value.startsWith('__Host-lightweaver_session=')), false);
  }
  const { response, callbackPath, cookie } = await attempt();
  assert.equal(response.headers.get('location'), '/?lwSignIn=success');
  const existing = await f.db.prepare('SELECT account_id, google_subject FROM account_sign_in_emails').first();
  assert.deepEqual(existing, { account_id: f.owner.id, google_subject: 'known-google-sub' });
  assert.equal((await f.request('session', { headers: { cookie: cookieFrom(response) } })).status, 200);
  assert.equal((await f.request(callbackPath, { headers: { cookie }, options: { googleJwks } })).headers.get('location'), '/?lwSignIn=error');
  // A verified Google account that is not approved for Studio is told so, not "try again".
  assert.equal((await attempt({ subject: 'different-google-sub' })).response.headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal((await attempt({ email: 'stranger@gmail.com', subject: 'stranger-sub' })).response.headers.get('location'), '/?lwSignIn=not-approved');

  await t.test('an approved sign-in can cross a second while Google prepares its response', async () => {
    f.advance(999);
    const { response } = await attempt({ issueDelayMs: 2 });
    assert.equal(response.headers.get('location'), '/?lwSignIn=success');
    assert.equal((await f.request('session', { headers: { cookie: cookieFrom(response) } })).status, 200);
  });
  await t.test('an identity that expires during delivery is refused', async () => {
    const { response } = await attempt({ lifetimeSeconds: 1, deliveryMs: 1000 });
    assert.equal(response.headers.get('location'), '/?lwSignIn=error');
    assert.equal(response.headers.getSetCookie().some(value => value.startsWith('__Host-lightweaver_session=')), false);
  });
});

test('Mandala returns a Studio session for the same approved identity and role', async t => {
  const f = await fixture(t);
  f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
  delete f.env.STUDIO_GOOGLE_CLIENT_SECRET;
  await f.migrateAndLink('founder@gmail.com');
  const migration = await readFile(new URL('../../../migrations/0005_mandala_account_link.sql', import.meta.url), 'utf8');
  for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
    await f.db.prepare(statement).run();
  }
  assert.equal((await (await f.request('methods')).json()).google, true);
  const claims = { email: 'founder@gmail.com', email_verified: true, subject: 'mandala-founder', google_subject: 'google-founder' };
  async function start() {
    const started = await f.request('google/start');
    const authorize = new URL(started.headers.get('location'));
    assert.equal(authorize.origin + authorize.pathname, 'https://mandalacodes.com/api/auth/lightweaver/authorize');
    assert.equal(authorize.searchParams.get('prompt'), 'select_account');
    const state = authorize.searchParams.get('state');
    const path = `mandala/callback?code=grant&state=${state}`;
    const cookie = started.headers.getSetCookie()[0].split(';')[0];
    const callback = (body = claims, overrides = {}) => f.request(path, {
      headers: { cookie },
      options: { async providerFetch(url, options) {
        assert.equal(url, 'https://mandalacodes.com/api/auth/lightweaver/exchange');
        assert.equal(options.redirect, 'manual');
        const payload = JSON.parse(options.body);
        assert.equal(payload.code, 'grant');
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload.code_verifier));
        assert.equal(Buffer.from(digest).toString('base64url'), authorize.searchParams.get('code_challenge'));
        return Response.json(body);
      } }, ...overrides,
    });
    return { callback, path, cookie };
  }

  const { callback, path, cookie } = await start();
  assert.equal((await callback(claims, { headers: {} })).headers.get('location'), '/?lwSignIn=error');
  assert.equal((await f.request(path.replace('mandala/callback', 'google/callback'), { headers: { cookie } })).headers.get('location'), '/?lwSignIn=error');
  const signedIn = await callback();
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  const session = await (await f.request('session', { headers: { cookie: cookieFrom(signedIn) } })).json();
  assert.equal(session.session.role, 'owner');
  assert.equal((await callback()).headers.get('location'), '/?lwSignIn=error');
  for (const identity of [
    { ...claims, subject: 'another-mandala-user' },
    { ...claims, google_subject: 'another-google-user' },
    { ...claims, google_subject: null },
    { ...claims, email: 'unapproved@gmail.com', role: 'owner' },
  ]) {
    assert.equal((await (await start()).callback(identity)).headers.get('location'), '/?lwSignIn=not-approved');
  }
  assert.equal((await (await start()).callback({ ...claims, email_verified: false })).headers.get('location'), '/?lwSignIn=error');
  const expired = await start();
  f.advance(10 * 60_000 + 1);
  assert.equal((await expired.callback()).headers.get('location'), '/?lwSignIn=error');
});

async function shareFixture(t, { mandala = false } = {}) {
  const f = await fixture(t);
  if (mandala) {
    f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
    delete f.env.STUDIO_GOOGLE_CLIENT_SECRET;
  }
  await f.migrateAndLink('founder@gmail.com');
  if (mandala) {
    const migration = await readFile(new URL('../../../migrations/0005_mandala_account_link.sql', import.meta.url), 'utf8');
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await f.db.prepare(statement).run();
    }
  }
  await f.request('email/start', { body: { email: 'founder@gmail.com' } });
  const verified = await f.request('email/verify', {
    body: { email: 'founder@gmail.com', code: codeFrom(f.mail.at(-1)) },
  });
  const owner = cookieFrom(verified);
  const created = await f.library('projects', owner, {
    title: 'Shared artwork',
    project: {
      version: 3, id: 'lwproj-shared-artwork', name: 'Shared artwork',
      layout: { strips: [] }, pattern: {}, show: {}, live: {}, devices: {},
      cardBinding: { cardId: 'lw-b0fe81f61b44', projectRevision: 2, at: 1 },
    },
  });
  assert.equal(created.status, 201);
  const official = (await created.json()).project;
  const shared = await f.library(`projects/${official.id}/share`, owner, {});
  assert.equal(shared.status, 201);
  const { share, url } = await shared.json();
  assert.match(url, /^https:\/\/studio\.example\.test\/\?share=[A-Za-z0-9_-]{43}$/);
  const token = new URL(url).searchParams.get('share');
  assert.equal(JSON.stringify(await f.db.prepare('SELECT * FROM project_shares').all()).includes(token), false);
  return { f, owner, official, share, token };
}

async function googleVisitor(f, { email, subject, share, hd, addFrom, verified = true, onStart, options = {}, accessFrom }) {
  const keys = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(keys.publicKey), kid: 'tests' };
  const googleJwks = createLocalJWKSet({ keys: [jwk] });
  const started = addFrom
    ? await f.request('google/start?add=1', { headers: { cookie: addFrom } })
    : accessFrom !== undefined
      ? await f.request('google/start?access=1', { headers: { cookie: accessFrom, 'sec-fetch-site': 'same-origin' } })
      : await f.request(`google/start${share ? `?share=${share}` : ''}`);
  assert.equal(started.status, 302);
  onStart?.(started);
  const authorization = new URL(started.headers.get('location'));
  assert.equal(authorization.searchParams.has('share'), false, 'the share token never goes to Google');
  const state = authorization.searchParams.get('state');
  const nonce = authorization.searchParams.get('nonce');
  const cookie = started.headers.getSetCookie()[0].split(';')[0];
  f.setExchange(async () => Response.json({
    id_token: await new SignJWT({ nonce, email, email_verified: verified, hd })
      .setProtectedHeader({ alg: 'RS256', kid: 'tests' })
      .setSubject(subject).setIssuer('https://accounts.google.com').setAudience(credentials.STUDIO_GOOGLE_CLIENT_ID)
      .setIssuedAt(clockStart / 1000).setExpirationTime(clockStart / 1000 + 60).sign(keys.privateKey),
  }));
  return f.request(`google/callback?state=${state}&code=google-code`, { headers: { cookie }, options: { googleJwks, ...options } });
}

async function accountCount(f) {
  return (await f.db.prepare('SELECT COUNT(*) AS count FROM accounts').first()).count;
}

const APPLICANT = { email: 'applicant@example.test', subject: 'verified-applicant', hd: 'example.test' };
const PROOF_COOKIE = '__Host-lightweaver_access_proof';

async function accessFixture(t) {
  const f = await fixture(t);
  await f.migrateAndLink();
  for (const name of ['0005_mandala_account_link', '0018_studio_access_requests']) {
    const sql = await readFile(new URL(`../../../migrations/${name}.sql`, import.meta.url), 'utf8');
    for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await f.db.prepare(statement).run();
  }
  const session = async (id, email) => {
    const value = await f.accountStore.createSession(id, { expectedGeneration: 0, passwordlessEmail: email });
    return '__Host-lightweaver_session=' + value.token;
  };
  const owner = await session(f.owner.id, EMAIL);
  const review = (suffix = '', body, cookie = owner, headers = {}, options = {}) =>
    f.library('access-requests' + suffix, cookie, body, body ? 'POST' : 'GET', { now: f.now, ...options },
      { 'sec-fetch-site': 'same-origin', ...expected('founder'), ...headers });
  const offer = cookie => f.request('request-access', { headers: { cookie, 'sec-fetch-site': 'same-origin' } });
  const submit = (cookie, id, body = {}, sameOrigin = true) => f.request('request-access', {
    headers: { cookie, 'X-Lightweaver-Offer': id }, body, sameOrigin,
  });
  let marker;
  function onStart(start) {
    const proof = start.headers.getSetCookie().find(value => value.startsWith(PROOF_COOKIE + '='));
    assert.ok(proof && /=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/.test(proof));
    marker = proof.split(';')[0];
    assert.equal(start.headers.get('location').includes(marker.split('=')[1]), false);
  }
  const google = (claims = {}) => googleVisitor(f, { ...APPLICANT, ...claims, onStart });
  const mandala = async (claims = {}, cookie = '') => {
    f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
    const start = await f.request('google/start', { headers: { cookie } });
    onStart(start);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const binding = start.headers.getSetCookie().find(item => item.startsWith('__Host-lightweaver_oauth=')).split(';')[0];
    return f.request('mandala/callback?code=grant&state=' + state, {
      headers: { cookie: binding },
      options: { providerFetch: async () => Response.json({
        subject: 'verified-mandala', email: APPLICANT.email, email_verified: true, google_subject: null, ...claims,
      }) },
    });
  };
  async function application(callback) {
    const response = await callback;
    assert.equal(response.headers.get('location'), '/?lwSignIn=not-approved');
    const credentials = response.headers.getSetCookie();
    assert.equal(credentials.some(value => value.startsWith(PROOF_COOKIE + '=')), false);
    assert.equal(credentials.some(value => /_session=|_active_|_choice=/.test(value)), false);
    const cookie = marker;
    const status = await offer(cookie);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    const invitation = await status.json();
    assert.deepEqual(Object.keys(invitation).sort(), ['canRequest', 'email', 'offerId']);
    assert.equal(invitation.canRequest, true);
    assert.match(invitation.offerId, /^[a-f0-9-]{36}$/);
    return { cookie, ...invitation };
  }
  async function confirmedWorker(email) {
    const listing = await f.library('accounts', owner, undefined, 'GET', {}, expected('founder'));
    assert.equal(listing.status, 200);
    const matches = (await listing.json()).accounts.filter(row => row.email === email);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].role, 'worker');
    assert.equal(matches[0].status, 'active');
    assert.equal(matches[0].studioAdmin, undefined);
    return matches[0].username;
  }
  async function noOffer() {
    assert.deepEqual(await (await offer(marker)).json(), { canRequest: false });
  }
  return { ...f, review, offer, submit, application, google, mandala, noOffer, session, ownerCookie: owner, confirmedWorker };
}

test('worker application requires two explicit steps and creates a normal Worker only on native Owner approval', async t => {
  const f = await accessFixture(t);
  const invalid = await f.google({ verified: false });
  assert.equal(invalid.headers.get('location'), '/?lwSignIn=error');
  await f.noOffer();
  const a = await f.application(f.google());
  assert.equal(a.email, APPLICANT.email);
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  assert.equal(await accountCount(f), 1);
  await failure(await f.request('session', { headers: { cookie: a.cookie } }), 401, 'unauthenticated');
  const sent = await f.submit(a.cookie, a.offerId);
  assert.deepEqual(await sent.json(), { requested: true });
  assert.equal(sent.headers.getSetCookie().some(item => item.startsWith(PROOF_COOKIE + '=;') && item.endsWith('Max-Age=0')), true);
  await failure(await f.submit(a.cookie, a.offerId), 409, 'access_request_unavailable');
  assert.deepEqual(await (await f.offer(a.cookie)).json(), { canRequest: false });
  const waiting = await f.google();
  assert.equal(waiting.headers.get('location'), '/?lwSignIn=worker-pending');
  await f.noOffer();
  const { requests } = await (await f.review()).json();
  assert.equal(requests.length, 1);
  const [{ id }] = requests;
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(requests, [{ id, email: a.email, createdAt: new Date(f.now()).toISOString() }]);
  assert.equal(await accountCount(f), 1);
  await failure(await f.review('/' + id + '/approve', { role: 'owner' }), 400, 'invalid_request');
  const decisions = await Promise.all([f.review('/' + id + '/approve', {}), f.review('/' + id + '/approve', {})]);
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual(await decisions.find(r => r.ok).json(), { approved: true });
  assert.equal(await accountCount(f), 2);
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  const worker = await googleVisitor(f, APPLICANT);
  assert.equal(worker.headers.get('location'), '/?lwSignIn=success');
  const verified = await f.request('session', { headers: { cookie: cookieFrom(worker) } });
  const { session } = await verified.json();
  assert.equal(session.role, 'worker');
  assert.equal(session.username, await f.confirmedWorker(a.email));
  assert.equal(f.mail.length, 0);
});

test('worker application accepts a verified Mandala identity, rejects unverified or known accounts, and decline grants nothing', async t => {
  const f = await accessFixture(t);
  const invalid = await f.mandala({ email_verified: false });
  assert.equal(invalid.headers.get('location'), '/?lwSignIn=error');
  await f.noOffer();
  const a = await f.application(f.mandala({ role: 'owner' }));
  assert.deepEqual(await (await f.submit(a.cookie, a.offerId)).json(), { requested: true });
  const [{ id }] = (await (await f.review()).json()).requests;
  const duplicate = await f.mandala();
  assert.equal(duplicate.headers.get('location'), '/?lwSignIn=worker-pending');
  await f.noOffer();
  assert.deepEqual(await (await f.review('/' + id + '/decline', {})).json(), { declined: true });
  await failure(await f.review('/' + id + '/approve', {}), 409, 'access_request_unavailable');
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  assert.equal(await accountCount(f), 1);
  const b = await f.application(f.mandala());
  assert.equal((await f.submit(b.cookie, b.offerId)).status, 200);
  const [next] = (await (await f.review()).json()).requests;
  assert.equal((await f.review('/' + next.id + '/approve', {})).status, 200);
  const signedIn = await f.mandala();
  const status = await f.request('session', { headers: { cookie: cookieFrom(signedIn) } });
  const { session } = await status.json();
  assert.equal(session.role, 'worker');
  assert.equal(session.username, await f.confirmedWorker(b.email));
  const changed = await f.mandala({ subject: 'different-subject' });
  assert.equal(changed.headers.get('location'), '/?lwSignIn=not-approved');
  await f.noOffer();
});

test('worker application requires a same-origin explicit click for the verified offer in this tab', async t => {
  const f = await accessFixture(t);
  const a = await f.application(f.mandala({}, f.ownerCookie));
  const other = await f.application(f.mandala({ subject: 'another-person', email: 'second@example.test' }));
  const cookies = f.ownerCookie + '; ' + a.cookie;
  assert.deepEqual(await (await f.offer('')).json(), { canRequest: false });
  assert.deepEqual(await (await f.offer(a.cookie + '; ' + other.cookie)).json(), { canRequest: false });
  await failure(await f.request('request-access', { headers: { cookie: cookies, 'sec-fetch-site': 'cross-site' } }),
    403, 'invalid_origin');
  await failure(await f.submit(cookies, a.offerId, {}, false), 403, 'invalid_origin');
  await failure(await f.submit(cookies, a.offerId, { email: other.email }), 400, 'invalid_request');
  await failure(await f.submit(cookies, a.offerId, { role: 'owner' }), 400, 'invalid_request');
  await failure(await f.submit('', a.offerId), 409, 'access_request_unavailable');
  await failure(await f.submit(other.cookie, a.offerId), 409, 'access_request_unavailable');
  await failure(await f.request('request-access', { headers: { cookie: cookies }, body: {} }), 409, 'access_request_unavailable');
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  const replies = await Promise.all([f.submit(cookies, a.offerId), f.submit(cookies, a.offerId)]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  assert.equal((await (await f.request('session', { headers: { cookie: cookies } })).json()).session.username, 'founder');
  const [pending] = (await (await f.review()).json()).requests;
  assert.equal(pending.email, a.email);
  assert.notEqual(pending.id, a.offerId);
  assert.deepEqual(await f.db.prepare('SELECT proof_hash FROM studio_access_requests WHERE id = ?').bind(pending.id).first(),
    { proof_hash: null });
  assert.equal((await f.submit(other.cookie, other.offerId)).status, 200);
  assert.equal((await (await f.review()).json()).requests.length, 2);
});

test('worker application invalidates an earlier proof on provider cancellation, failed sign-in and saved account switch', async t => {
  const f = await accessFixture(t);
  const a = await f.application(f.mandala());
  const start = await f.request('google/start', { headers: { cookie: a.cookie } });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const binding = start.headers.getSetCookie()[0].split(';')[0];
  const canceled = await f.request('mandala/callback?error=access_denied&state=' + state, { headers: { cookie: binding } });
  assert.equal(canceled.headers.get('location'), '/?lwSignIn=error');
  await failure(await f.submit(a.cookie, a.offerId), 409, 'access_request_unavailable');
  const b = await f.application(f.mandala());
  const failed = await f.request('email/verify', { headers: { cookie: b.cookie }, body: { email: b.email, code: '123456' } });
  assert.equal(failed.status, 401);
  assert.ok(failed.headers.getSetCookie().some(item => item.startsWith(PROOF_COOKIE + '=;')));
  await failure(await f.submit(b.cookie, b.offerId), 409, 'access_request_unavailable');
  const worker = await f.accountStore.createPasswordlessAccount({
    email: 'saved@example.test', displayName: 'Saved worker', role: 'worker',
  });
  const saved = (await f.session(worker.id, 'saved@example.test')).replace('_session=', '_saved_0=');
  const c = await f.application(f.mandala());
  const switched = await f.request('switch', {
    headers: { cookie: [f.ownerCookie, saved, c.cookie].join('; '), ...expected('founder') },
    body: { username: worker.username },
  });
  assert.equal(switched.status, 200);
  assert.ok(switched.headers.getSetCookie().some(item => item.startsWith(PROOF_COOKIE + '=;')));
  await failure(await f.submit(c.cookie, c.offerId), 409, 'access_request_unavailable');
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  assert.equal(f.mail.length, 0);
});

test('worker application requires a native Owner and rechecks that session during approval', async t => {
  const f = await accessFixture(t);
  const migration = await readFile(new URL('../../../migrations/0019_studio_admin.sql', import.meta.url), 'utf8');
  await f.db.prepare(migration).run();
  const a = await f.application(f.mandala());
  assert.equal((await f.submit(a.cookie, a.offerId)).status, 200);
  const [{ id }] = (await (await f.review()).json()).requests;
  const approve = '/' + id + '/approve';
  await failure(await f.review('', undefined, ''), 401, 'unauthenticated');
  await failure(await f.review('', undefined, f.ownerCookie, { 'sec-fetch-site': 'cross-site' }), 403, 'invalid_origin');
  await failure(await f.review(approve, {}, f.ownerCookie, { 'sec-fetch-site': 'cross-site' }), 403, 'invalid_origin');
  await failure(await f.review(approve, {}, f.ownerCookie, expected('wrong-user')), 409, 'account_changed');
  for (const role of ['worker', 'admin', 'customer']) {
    const email = role + '@example.test';
    const account = await f.accountStore.createPasswordlessAccount({ role, email, displayName: role });
    const cookie = await f.session(account.id, email);
    const headers = expected(account.username);
    await failure(await f.review('', undefined, cookie, headers), 403, 'forbidden');
    await failure(await f.review(approve, {}, cookie, headers), 403, 'forbidden');
    await failure(await f.review('/' + id + '/decline', {}, cookie, headers), 403, 'forbidden');
  }
  const before = await accountCount(f);
  const revoked = await f.review(approve, {}, f.ownerCookie, {}, {
    accountStore: {
      async authenticateSession(token) {
        const identity = await f.accountStore.authenticateSession(token);
        await f.db.prepare('UPDATE account_sessions SET revoked_at = ? WHERE account_id = ?')
          .bind(new Date(f.now()).toISOString(), identity.accountId).run();
        return identity;
      },
    },
  });
  await failure(revoked, 409, 'access_request_unavailable');
  assert.equal(await accountCount(f), before);
  const fresh = await f.session(f.owner.id, EMAIL);
  assert.equal((await (await f.review('', undefined, fresh)).json()).requests.length, 1);
});

test('worker application cannot approve a changed provider identity or promote an existing disabled account', async t => {
  const f = await accessFixture(t);
  const original = await f.application(f.mandala({ google_subject: 'first-google-binding' }));
  assert.equal((await f.submit(original.cookie, original.offerId)).status, 200);
  const [old] = (await (await f.review()).json()).requests;
  // A new verified response for the same person no longer has the Google binding.
  await f.mandala();
  await failure(await f.review('/' + old.id + '/approve', {}), 409, 'access_request_unavailable');
  assert.equal(await accountCount(f), 1);
  const a = await f.application(f.mandala());
  assert.equal((await f.submit(a.cookie, a.offerId)).status, 200);
  const [{ id }] = (await (await f.review()).json()).requests;
  const existing = await f.accountStore.createPasswordlessAccount({
    email: a.email, role: 'customer', displayName: 'Existing art owner',
  });
  await f.db.prepare("UPDATE accounts SET status = 'disabled' WHERE id = ?").bind(existing.id).run();
  await failure(await f.review('/' + id + '/approve', {}), 409, 'access_request_unavailable');
  assert.deepEqual(await f.db.prepare('SELECT role, status FROM accounts WHERE id = ?').bind(existing.id).first(),
    { role: 'customer', status: 'disabled' });
  const declined = await f.mandala();
  assert.equal(declined.headers.get('location'), '/?lwSignIn=not-approved');
  await f.noOffer();
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  const other = await f.application(f.mandala({ subject: 'new-person', email: 'other@example.test' }));
  await f.db.prepare('UPDATE account_sign_in_emails SET mandala_subject = ? WHERE account_id = ?')
    .bind('new-person', existing.id).run();
  await failure(await f.submit(other.cookie, other.offerId), 409, 'access_request_unavailable');
  assert.equal(await accountCount(f), 2);
});

test('worker application expires unsubmitted and pending offers, limits repeated submissions and prunes expired records', async t => {
  const f = await accessFixture(t);
  const a = await f.application(f.mandala());
  f.advance(600_000);
  assert.deepEqual(await (await f.offer(a.cookie)).json(), { canRequest: false });
  await failure(await f.submit(a.cookie, a.offerId), 409, 'access_request_unavailable');
  for (let index = 0; index < 3; index++) {
    const offer = await f.application(f.mandala());
    assert.equal((await f.submit(offer.cookie, offer.offerId)).status, 200);
    const [{ id }] = (await (await f.review()).json()).requests;
    assert.equal((await f.review('/' + id + '/decline', {})).status, 200);
  }
  const limited = await f.application(f.mandala());
  await failure(await f.submit(limited.cookie, limited.offerId), 429, 'rate_limited');
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  f.advance(DAY);
  const allowed = await f.application(f.mandala());
  assert.equal((await f.submit(allowed.cookie, allowed.offerId)).status, 200);
  const [{ id }] = (await (await f.review()).json()).requests;
  f.advance(14 * DAY);
  await failure(await f.review('/' + id + '/approve', {}), 409, 'access_request_unavailable');
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM studio_access_requests').first()).count, 0);
  assert.equal(await accountCount(f), 1);
});

test('worker application cannot revive a late provider response after the browser switched accounts', async t => {
  const f = await accessFixture(t);
  f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
  const worker = await f.accountStore.createPasswordlessAccount({
    email: 'late@example.test', role: 'worker', displayName: 'Later sign-in',
  });
  const saved = (await f.session(worker.id, 'late@example.test')).replace('_session=', '_saved_0=');
  const jar = new Map([f.ownerCookie, saved].map(cookie => cookie.split('=')));
  const cookies = () => [...jar].map(([key, value]) => key + '=' + value).join('; ');
  function accept(response) {
    for (const value of response.headers.getSetCookie()) {
      const [key, token] = value.split(';')[0].split('=');
      if (token) jar.set(key, token);
      else jar.delete(key);
    }
  }
  const start = await f.request('google/start', { headers: { cookie: cookies() } });
  accept(start);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  assert.deepEqual(await (await f.offer(cookies())).json(), { canRequest: false });
  // Hold the provider's response while another tab completes a normal switch.
  const late = await f.request('mandala/callback?code=grant&state=' + state, {
    headers: { cookie: '__Host-lightweaver_oauth=' + jar.get('__Host-lightweaver_oauth') },
    options: { providerFetch: async () => Response.json({
      subject: 'late-applicant', email: APPLICANT.email, email_verified: true, google_subject: null,
    }) },
  });
  assert.equal(late.headers.get('location'), '/?lwSignIn=not-approved');
  const switched = await f.request('switch', {
    headers: { cookie: cookies(), ...expected('founder') }, body: { username: worker.username },
  });
  assert.equal(switched.status, 200);
  accept(switched);
  accept(late);
  assert.deepEqual(await (await f.offer(cookies())).json(), { canRequest: false });
  const session = await f.request('session', { headers: { cookie: cookies() } });
  assert.equal((await session.json()).session.username, worker.username);
});

test('worker application stays optional during a staged queue migration', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  let cookie;
  const result = await googleVisitor(f, {
    ...APPLICANT,
    onStart(start) {
      cookie = start.headers.getSetCookie().find(value => value.startsWith(PROOF_COOKIE + '=')).split(';')[0];
    },
  });
  assert.equal(result.headers.get('location'), '/?lwSignIn=not-approved');
  const status = await f.request('request-access', { headers: { cookie, 'sec-fetch-site': 'same-origin' } });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { canRequest: false });
  assert.equal(await accountCount(f), 1);
});

async function linkFixture(t) {
  const f = await accessFixture(t);
  for (const name of ['0019_studio_admin', '0020_studio_access_links']) {
    const sql = await readFile(new URL(`../../../migrations/${name}.sql`, import.meta.url), 'utf8');
    for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await f.db.prepare(statement).run();
  }
  const manage = (body, suffix = '', cookie = f.ownerCookie, headers = {}, options = {}) =>
    f.library('access-links' + suffix, cookie, body, body ? 'POST' : 'GET', { now: f.now, ...options },
      { 'sec-fetch-site': 'same-origin', ...expected('founder'), ...headers });
  const links = async () => (await (await manage()).json()).links;
  async function issue() {
    const response = await manage({});
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const issued = await response.json();
    assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(issued.link.id, /^[a-f0-9-]{36}$/);
    assert.equal(Date.parse(issued.link.expiresAt) - Date.parse(issued.link.createdAt), DAY);
    return issued;
  }
  function visitor(cookie = '', username = '-') {
    const jar = new Map(cookie ? cookie.split('; ').map(value => value.split('=')) : []);
    const cookies = () => [...jar].map(([key, value]) => key + '=' + value).join('; ');
    function apply(response) {
      for (const value of response.headers.getSetCookie()) {
        const [key, token] = value.split(';')[0].split('=');
        if (token) jar.set(key, token);
        else jar.delete(key);
      }
      return response;
    }
    const session = () => f.request('session', { headers: { cookie: cookies() } });
    async function google(claims = {}) {
      const response = apply(await googleVisitor(f, { ...APPLICANT, ...claims, accessFrom: cookies(), onStart: apply }));
      const state = await session();
      if (state.ok) username = (await state.json()).session.username;
      return response.headers.get('location');
    }
    async function mandala(claims = {}) {
      f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
      const start = apply(await f.request('google/start?access=1', {
        headers: { cookie: cookies(), 'sec-fetch-site': 'same-origin' },
      }));
      const state = new URL(start.headers.get('location')).searchParams.get('state');
      const response = apply(await f.request('mandala/callback?code=grant&state=' + state, {
        headers: { cookie: '__Host-lightweaver_oauth=' + jar.get('__Host-lightweaver_oauth') },
        options: { providerFetch: async () => Response.json({
          subject: 'mandala-applicant', email: APPLICANT.email, email_verified: true,
          google_subject: APPLICANT.subject, ...claims,
        }) },
      }));
      const status = await session();
      if (status.ok) username = (await status.json()).session.username;
      return response.headers.get('location');
    }
    const call = (body, suffix, options) => f.request('access-link' + suffix, {
      headers: { cookie: cookies(), ...expected(username) }, body, ...options,
    });
    const preview = (token, options) => call({ token }, '', options);
    const accept = (token, offerId, options) => call({ token, offerId }, '/accept', options);
    return { google, mandala, apply, cookies, preview, accept, session };
  }
  return { ...f, manage, links, issue, visitor };
}

test('one-use Admin link requires a verified recipient, exact confirmation, and one atomic winner', async t => {
  const f = await linkFixture(t);
  const { token, link } = await f.issue();
  assert.deepEqual(await f.links(), [link]);
  assert.equal(JSON.stringify(await f.db.prepare('SELECT * FROM studio_access_links').all()).includes(token), false);
  const a = f.visitor();
  const b = f.visitor();
  assert.deepEqual(await (await a.preview(token)).json(), { available: true, recipient: null, reason: 'verify_google' });
  await failure(await a.accept(token, crypto.randomUUID()), 409, 'account_changed');
  await failure(await a.preview(token, { sameOrigin: false }), 403, 'invalid_origin');
  await failure(await f.request('google/start?access=1', { headers: { 'sec-fetch-site': 'cross-site' } }), 403, 'invalid_origin');
  await failure(await f.request('access-link'), 405, 'method_not_allowed');
  assert.equal(await a.google(), '/?lwSignIn=not-approved&studio-access=1');
  assert.equal(await b.google({ email: 'second@example.test', subject: 'second-google' }), '/?lwSignIn=not-approved&studio-access=1');
  const first = (await (await a.preview(token)).json()).recipient;
  const second = (await (await b.preview(token)).json()).recipient;
  assert.equal(first.email, APPLICANT.email);
  assert.equal(second.email, 'second@example.test');
  assert.deepEqual(Object.keys(first).sort(), ['email', 'offerId']);
  assert.notEqual(first.offerId, second.offerId);
  await failure(await a.accept(token, second.offerId), 409, 'account_changed');
  await failure(await a.accept(token, first.offerId, { sameOrigin: false }), 403, 'invalid_origin');
  await failure(await a.accept(token, first.offerId, { body: { token, offerId: first.offerId, role: 'owner' } }), 400, 'invalid_request');
  await failure(await a.accept(token, first.offerId, { body: { token, offerId: first.offerId, email: second.email } }), 400, 'invalid_request');
  assert.equal(await accountCount(f), 1);
  assert.deepEqual(await f.links(), [link]);
  const results = await Promise.all([a.accept(token, first.offerId), b.accept(token, second.offerId)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const winner = results[0].ok ? 0 : 1;
  const browser = [a, b][winner];
  const { accepted, session } = await browser.apply(results[winner]).json();
  assert.equal(accepted, true);
  assert.equal(session.role, 'worker');
  assert.equal(session.studioAdmin, true);
  assert.equal(session.mustChangePassword, false);
  assert.deepEqual((await (await browser.session()).json()).session, session);
  assert.equal(await accountCount(f), 2);
  assert.deepEqual(await f.links(), [{ ...link, claimedAt: new Date(f.now()).toISOString(), email: [first, second][winner].email }]);
  const unused = [b, a][winner];
  await failure(await unused.preview(token), 409, 'access_link_unavailable');
  await failure(await unused.accept(token, [second, first][winner].offerId), 409, 'access_link_unavailable');
  assert.equal((await unused.session()).status, 401);
  assert.equal(f.mail.length, 0);
});

test('one-use Admin link promotes a fresh active Worker and retires every older session', async t => {
  const f = await linkFixture(t);
  const row = await f.accountStore.createPasswordlessAccount({
    email: APPLICANT.email, displayName: 'Original worker', role: 'worker',
  });
  const first = await f.session(row.id, APPLICANT.email);
  const other = await f.session(row.id, APPLICANT.email);
  const { token } = await f.issue();
  const worker = f.visitor(first, row.username);
  assert.equal((await (await worker.preview(token)).json()).recipient, null);
  assert.equal(await worker.google(), '/?lwSignIn=success&studio-access=1');
  const { recipient } = await (await worker.preview(token)).json();
  assert.equal(recipient.email, APPLICANT.email);
  const success = worker.apply(await worker.accept(token, recipient.offerId));
  const { session } = await success.json();
  assert.equal(session.username, row.username);
  assert.equal(session.studioAdmin, true);
  assert.equal(session.role, 'worker');
  assert.deepEqual((await (await worker.session()).json()).session, session);
  for (const cookie of [first, other]) await failure(await f.request('session', { headers: { cookie } }), 401, 'unauthenticated');
  assert.equal(await accountCount(f), 2);
  await failure(await f.manage({}, '', worker.cookies(), expected(row.username)), 403, 'forbidden');
});

test('one-use Admin link rejects non-Owners, stale account headers, cancellation, expiry and issuer revocation', async t => {
  const f = await linkFixture(t);
  await failure(await f.manage({}, '', ''), 401, 'unauthenticated');
  await failure(await f.manage({ role: 'owner' }), 400, 'invalid_request');
  await failure(await f.manage({}, '', f.ownerCookie, expected('another-account')), 409, 'account_changed');
  await failure(await f.manage({}, '', f.ownerCookie, { 'sec-fetch-site': 'cross-site' }), 403, 'invalid_origin');
  await failure(await f.manage(undefined, '', f.ownerCookie, { 'sec-fetch-site': 'cross-site' }), 403, 'invalid_origin');
  const cancelled = await f.issue();
  const cancel = '/' + cancelled.link.id + '/cancel';
  for (const role of ['worker', 'admin', 'customer']) {
    const email = role + '@example.test';
    const account = await f.accountStore.createPasswordlessAccount({ email, role, displayName: role });
    const cookie = await f.session(account.id, email);
    for (const [body, path] of [[undefined, ''], [{}, ''], [{}, cancel]]) {
      await failure(await f.manage(body, path, cookie, expected(account.username)), 403, 'forbidden');
    }
  }
  const browser = f.visitor();
  await browser.google();
  const { recipient } = await (await browser.preview(cancelled.token)).json();
  assert.deepEqual(await (await f.manage({}, cancel)).json(), { cancelled: true });
  await failure(await f.manage({}, cancel), 409, 'access_link_unavailable');
  await failure(await browser.accept(cancelled.token, recipient.offerId), 409, 'access_link_unavailable');
  const active = [];
  for (let i = 0; i < 10; i++) active.push(await f.issue());
  await failure(await f.manage({}), 409, 'access_link_limit');
  assert.equal((await f.links()).length, 10);
  f.advance(DAY);
  await failure(await browser.preview(active[0].token), 409, 'access_link_unavailable');
  assert.deepEqual(await f.links(), []);
  const expiring = await f.issue();
  await browser.mandala();
  const { recipient: offer } = await (await browser.preview(expiring.token)).json();
  for (const change of ["role = 'worker'", "status = 'disabled'", 'session_generation = session_generation + 1']) {
    await f.db.prepare('UPDATE accounts SET ' + change + ' WHERE id = ?').bind(f.owner.id).run();
    await failure(await browser.accept(expiring.token, offer.offerId), 409, 'access_link_unavailable');
    await f.db.prepare("UPDATE accounts SET status = 'active', role = 'owner' WHERE id = ?").bind(f.owner.id).run();
  }
  assert.equal(await accountCount(f), 4);
});

test('one-use Admin link accepts a verified pending Google applicant without a second pending account', async t => {
  const f = await linkFixture(t);
  const proof = { subject: 'mandala-applicant', google_subject: APPLICANT.subject };
  const applicant = await f.application(f.mandala(proof));
  assert.equal((await f.submit(applicant.cookie, applicant.offerId)).status, 200);
  const [{ id }] = (await (await f.review()).json()).requests;
  const { token } = await f.issue();
  const guest = f.visitor();
  assert.equal(await guest.mandala(), '/?lwSignIn=worker-pending&studio-access=1');
  const { recipient } = await (await guest.preview(token)).json();
  assert.equal(recipient.email, APPLICANT.email);
  assert.equal((await (await f.review()).json()).requests[0].id, id);
  const result = await guest.apply(await guest.accept(token, recipient.offerId)).json();
  assert.equal(result.session.studioAdmin, true);
  assert.deepEqual(await (await f.review()).json(), { requests: [] });
  await failure(await f.review('/' + id + '/approve', {}), 409, 'access_request_unavailable');
  assert.equal(await accountCount(f), 2);
  const second = await f.issue();
  const { reason } = await (await guest.preview(second.token, {
    headers: { cookie: guest.cookies(), ...expected(result.session.username) },
  })).json();
  assert.equal(reason, 'not_eligible');
  f.advance(7 * DAY);
  assert.deepEqual(await f.links(), []);
});

test('one-use Admin link refuses unverified, expired and conflicting identities, stale tabs and account races', async t => {
  const f = await linkFixture(t);
  const { token, link } = await f.issue();
  const guest = f.visitor();
  assert.equal(await guest.google({ verified: false }), '/?lwSignIn=error&studio-access=1');
  assert.equal((await (await guest.preview(token)).json()).recipient, null);
  await guest.mandala({ email_verified: false });
  assert.equal((await (await guest.preview(token)).json()).recipient, null);
  await guest.mandala({ google_subject: null });
  assert.equal((await (await guest.preview(token)).json()).recipient, null);
  await guest.mandala();
  const first = (await (await guest.preview(token)).json()).recipient;
  await guest.mandala();
  await failure(await guest.accept(token, first.offerId), 409, 'account_changed');
  const second = (await (await guest.preview(token)).json()).recipient;
  await failure(await guest.accept(token, second.offerId, { headers: { cookie: guest.cookies() } }), 409, 'account_changed');
  f.advance(600_000);
  await failure(await guest.accept(token, second.offerId), 409, 'account_changed');
  await guest.mandala();
  const third = (await (await guest.preview(token)).json()).recipient;
  const customer = await f.accountStore.createPasswordlessAccount({
    email: APPLICANT.email, displayName: 'An art owner', role: 'customer',
  });
  await failure(await guest.accept(token, third.offerId), 403, 'ineligible_account');
  const customerBrowser = f.visitor();
  await customerBrowser.mandala();
  assert.equal((await (await customerBrowser.preview(token)).json()).reason, 'not_eligible');
  assert.equal((await f.accountStore.getAccount(customer.id)).role, 'customer');
  await f.accountStore.setAccountStatus({ id: customer.id, status: 'disabled' });
  await guest.mandala();
  assert.equal((await (await guest.preview(token)).json()).recipient, null);
  await guest.mandala({ email: 'new-address@example.test' });
  assert.equal((await (await guest.preview(token)).json()).recipient, null);
  assert.deepEqual(await f.links(), [link]);
  assert.equal(await accountCount(f), 2);
});

test('one-use Admin link preserves staff checks at acceptance and on future sessions', async t => {
  const f = await linkFixture(t);
  f.staff.ask = async email => email === APPLICANT.email ? 'worker' : null;
  const { token, link } = await f.issue();
  const staff = f.visitor();
  assert.equal(await staff.google(), '/?lwSignIn=success&studio-access=1');
  const { recipient } = await (await staff.preview(token)).json();
  assert.equal(recipient.email, APPLICANT.email);
  f.staff.ask = async () => null;
  await failure(await staff.accept(token, recipient.offerId), 409, 'account_changed');
  assert.deepEqual(await f.links(), [link]);
  f.staff.ask = async () => 'worker';
  const { session } = await staff.apply(await staff.accept(token, recipient.offerId)).json();
  assert.equal(session.studioAdmin, true);
  assert.equal((await staff.session()).status, 200);
  f.staff.ask = async () => null;
  assert.equal((await staff.session()).status, 401);
  const again = f.visitor();
  assert.equal(await again.google(), '/?lwSignIn=error&studio-access=1');
  assert.equal((await again.session()).status, 401);
});

test('one-use Admin link rechecks a staff-backed Owner and rejects an unlinked issuer', async t => {
  const f = await linkFixture(t);
  const owner = await f.accountStore.createPasswordlessAccount({
    email: 'promoted@example.test', displayName: 'Promoted', role: 'owner',
  });
  await f.db.prepare('UPDATE accounts SET staff_list_email = ? WHERE id = ?').bind(owner.email, owner.id).run();
  f.staff.ask = async email => email === owner.email ? 'worker' : null;
  const cookie = await f.session(owner.id, owner.email);
  const created = await f.manage({}, '', cookie, expected(owner.username));
  assert.equal(created.status, 201);
  const { token } = await created.json();
  const browser = f.visitor();
  await browser.google();
  const { recipient } = await (await browser.preview(token)).json();
  assert.equal(recipient.email, APPLICANT.email);
  f.staff.ask = async () => null;
  await failure(await browser.accept(token, recipient.offerId), 409, 'access_link_unavailable');
  f.staff.ask = async () => { throw new Error('registry unavailable'); };
  await failure(await browser.accept(token, recipient.offerId), 409, 'access_link_unavailable');
  f.staff.ask = async () => 'worker';
  await f.db.prepare('DELETE FROM account_sign_in_emails WHERE account_id = ?').bind(owner.id).run();
  await failure(await browser.accept(token, recipient.offerId), 409, 'access_link_unavailable');
  assert.equal(await accountCount(f), 2);
});

test('one-use Admin link leaves the current identity alone and rechecks a competing role change during claim', async t => {
  const f = await linkFixture(t);
  const { token, link } = await f.issue();
  const worker = await f.accountStore.createPasswordlessAccount({
    email: APPLICANT.email, displayName: 'Current worker', role: 'worker',
  });
  const cookie = await f.session(worker.id, worker.email);
  const browser = f.visitor(cookie, worker.username);
  await browser.google({ email: 'someone-else@example.test', subject: 'someone-else' });
  assert.equal((await (await browser.session()).json()).session.username, worker.username);
  assert.equal((await (await browser.preview(token)).json()).recipient, null);
  await browser.google();
  const { recipient } = await (await browser.preview(token)).json();
  const attempt = await browser.accept(token, recipient.offerId, { options: {
    accountStore: {
      ...f.accountStore,
      async authenticateSession(value, options) {
        const active = await f.accountStore.authenticateSession(value, options);
        await f.accountStore.setAccountRole({ id: worker.id, role: 'owner' });
        return active;
      },
    },
  } });
  await failure(attempt, 409, 'access_link_unavailable');
  assert.equal((await f.accountStore.getAccount(worker.id)).role, 'owner');
  assert.deepEqual(await f.links(), [link]);
});

test('one-use Admin link rolls back a failed grant and reports a committed grant even if sign-in fails', async t => {
  const f = await linkFixture(t);
  const { token, link } = await f.issue();
  const browser = f.visitor();
  await browser.google();
  const { recipient } = await (await browser.preview(token)).json();
  await f.db.prepare(`
    CREATE TRIGGER fail_test_binding BEFORE INSERT ON account_sign_in_emails
    BEGIN SELECT RAISE(ABORT, 'fixture binding failed'); END
  `).run();
  await failure(await browser.accept(token, recipient.offerId), 500, 'internal_error');
  assert.equal(await accountCount(f), 1);
  assert.deepEqual(await f.links(), [link]);
  await f.db.prepare('DROP TRIGGER fail_test_binding').run();
  const accepted = await browser.accept(token, recipient.offerId, { options: {
    accountStore: { ...f.accountStore, async createSession() { throw new Error('fixture login failed'); } },
  } });
  assert.deepEqual(await accepted.json(), { accepted: true, session: null });
  await failure(await browser.accept(token, recipient.offerId), 409, 'access_link_unavailable');
  assert.equal(await accountCount(f), 2);
  const later = await googleVisitor(f, APPLICANT);
  const active = await f.request('session', { headers: { cookie: cookieFrom(later) } });
  assert.equal((await active.json()).session.studioAdmin, true);
});

test('one-use Admin link cancellation is distinct from ordinary sign-in and cannot be replayed', async t => {
  const f = await linkFixture(t);
  const { token, link } = await f.issue();
  f.env.STUDIO_MANDALA_SIGN_IN_ENABLED = 'true';
  const start = await f.request('google/start?access=1', { headers: { 'sec-fetch-site': 'same-origin' } });
  const url = new URL(start.headers.get('location'));
  assert.equal(url.href.includes(token), false);
  assert.equal(url.searchParams.has('access'), false);
  const state = url.searchParams.get('state');
  const cookie = start.headers.getSetCookie()[0].split(';')[0];
  const canceled = await f.request('mandala/callback?error=access_denied&state=' + state, { headers: { cookie } });
  assert.equal(canceled.headers.get('location'), '/?lwSignIn=error&studio-access=1');
  const replay = await f.request('mandala/callback?code=old&state=' + state, {
    headers: { cookie },
    options: { providerFetch: async () => Response.json({
      subject: 'canceled', email: APPLICANT.email, email_verified: true, google_subject: APPLICANT.subject,
    }) },
  });
  assert.equal(replay.headers.get('location'), '/?lwSignIn=error&studio-access=1');
  const ordinary = await f.mandala({ google_subject: APPLICANT.subject });
  assert.equal(ordinary.headers.get('location'), '/?lwSignIn=not-approved');
  assert.deepEqual(await f.links(), [link]);
});

test('one-use Admin link cannot select a delayed acceptance over a later Google login', async t => {
  const f = await linkFixture(t);
  const { token } = await f.issue();
  const browser = f.visitor();
  await browser.google();
  const { recipient } = await (await browser.preview(token)).json();
  const delayed = await browser.accept(token, recipient.offerId);
  assert.equal(delayed.status, 200);
  const current = await googleVisitor(f, { email: EMAIL, subject: 'founder-google', hd: 'example.test' });
  assert.equal(current.headers.get('location'), '/?lwSignIn=success');
  browser.apply(current);
  browser.apply(delayed);
  assert.equal((await (await browser.session()).json()).session.username, 'founder');
});

test('a Google sign-in that begins from a valid share link creates a customer account and a private copy', async t => {
  const { f, owner, official, token } = await shareFixture(t);
  assert.equal(await accountCount(f), 1);

  // Without a share token an unknown Google account is still not approved.
  const plain = await googleVisitor(f, { email: 'guest@gmail.com', subject: 'guest-sub' });
  assert.equal(plain.headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), 1);

  // A malformed share parameter is ignored.
  const malformed = await googleVisitor(f, { email: 'guest@gmail.com', subject: 'guest-sub', share: 'x'.repeat(43).replace(/x/g, '*') });
  assert.equal(malformed.headers.get('location'), '/?lwSignIn=not-approved');
  const unknown = await googleVisitor(f, { email: 'guest@gmail.com', subject: 'guest-sub', share: 'C'.repeat(43) });
  assert.equal(unknown.headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), 1);

  const signedIn = await googleVisitor(f, { email: 'Guest@gmail.com', subject: 'guest-sub', share: token });
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), 2);
  const guest = cookieFrom(signedIn);
  const session = await (await f.request('session', { headers: { cookie: guest } })).json();
  assert.equal(session.session.role, 'customer');
  assert.equal(session.session.mustChangePassword, false);
  const row = await f.db.prepare("SELECT email, google_subject FROM account_sign_in_emails WHERE email = 'guest@gmail.com'").first();
  assert.deepEqual(row, { email: 'guest@gmail.com', google_subject: 'guest-sub' });
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM project_share_sign_ins').first()).count, 0);

  // Before redeeming, the guest sees nothing, and cannot read the original.
  assert.deepEqual((await (await f.library('projects', guest)).json()).projects, []);
  assert.equal((await f.library(`projects/${official.id}`, guest)).status, 404);

  const redeemed = await f.library(`shares/${token}/redeem`, guest, {});
  assert.equal(redeemed.status, 201);
  const { project: copy } = await redeemed.json();
  assert.notEqual(copy.id, official.id);
  assert.equal(copy.boundCardId, null);
  assert.equal(JSON.stringify(copy).includes(official.id), false);
  const again = await f.library(`shares/${token}/redeem`, guest, {});
  assert.equal(again.status, 200);
  assert.equal((await again.json()).project.id, copy.id);

  const opened = await (await f.library(`projects/${copy.id}`, guest)).json();
  assert.equal('cardBinding' in opened.project.document, false);
  assert.notEqual(opened.project.document.id, 'lwproj-shared-artwork');
  assert.equal(opened.project.document.id, copy.embeddedProjectId);
  assert.equal((await f.library(`projects/${official.id}`, guest)).status, 404);
  assert.equal((await f.library(`projects/${official.id}/revisions`, guest)).status, 404);
  assert.equal((await f.library(`projects/${official.id}/share`, guest, {})).status, 403);

  // The original is untouched and the owner sees the redemption count.
  const original = await (await f.library(`projects/${official.id}`, owner)).json();
  assert.equal(original.project.revision, 1);
  assert.equal(original.project.document.cardBinding.cardId, 'lw-b0fe81f61b44');
  const shares = await (await f.library(`projects/${official.id}/shares`, owner)).json();
  assert.equal(shares.shares[0].redeemCount, 1);

  // The guest can sign in again later with no share token.
  const later = await googleVisitor(f, { email: 'guest@gmail.com', subject: 'guest-sub' });
  assert.equal(later.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), 2);
});

test('a revoked or expired share link, or a mismatched identity, never creates an account', async t => {
  const { f, official, share, token } = await shareFixture(t);
  await f.db.prepare('UPDATE project_shares SET expires_at = ? WHERE id = ?')
    .bind('2020-01-01T00:00:00.000Z', share.id).run();
  const expired = await googleVisitor(f, { email: 'late@gmail.com', subject: 'late-sub', share: token });
  assert.equal(expired.headers.get('location'), '/?lwSignIn=not-approved');

  await f.db.prepare('UPDATE project_shares SET expires_at = ?, revoked_at = ? WHERE id = ?')
    .bind('2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', share.id).run();
  const revoked = await googleVisitor(f, { email: 'late@gmail.com', subject: 'late-sub', share: token });
  assert.equal(revoked.headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), 1);

  await f.db.prepare('UPDATE project_shares SET revoked_at = NULL WHERE id = ?').bind(share.id).run();
  // The existing owner email cannot be taken over by a different Google identity.
  assert.equal((await googleVisitor(f, { email: 'founder@gmail.com', subject: 'founder-sub' })).headers.get('location'), '/?lwSignIn=success');
  const takeover = await googleVisitor(f, { email: 'founder@gmail.com', subject: 'impostor-sub', share: token });
  assert.equal(takeover.headers.get('location'), '/?lwSignIn=not-approved');
  // An address that is neither Gmail nor a managed Google domain still fails verification.
  const unmanaged = await googleVisitor(f, { email: 'someone@example.net', subject: 'net-sub', share: token });
  assert.equal(unmanaged.headers.get('location'), '/?lwSignIn=error');
  assert.equal(await accountCount(f), 1);

  // Once the project is gone the link no longer creates accounts either.
  await f.db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').bind('2026-01-01T00:00:00.000Z', official.id).run();
  const gone = await googleVisitor(f, { email: 'late@gmail.com', subject: 'late-sub', share: token });
  assert.equal(gone.headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), 1);
});

test('Mandala sign-in carries a share link and creates an account only for a Google-verified identity', async t => {
  const { f, token } = await shareFixture(t, { mandala: true });
  async function visit(claims, share = token) {
    const started = await f.request(`google/start${share ? `?share=${share}` : ''}`);
    const authorize = new URL(started.headers.get('location'));
    assert.equal(authorize.searchParams.has('share'), false);
    const state = authorize.searchParams.get('state');
    const cookie = started.headers.getSetCookie()[0].split(';')[0];
    return f.request(`mandala/callback?code=grant&state=${state}`, {
      headers: { cookie },
      options: { providerFetch: async () => Response.json(claims) },
    });
  }
  const claims = { email: 'viewer@gmail.com', email_verified: true, subject: 'mandala-viewer', google_subject: 'google-viewer' };
  assert.equal((await visit(claims, null)).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal((await visit({ ...claims, google_subject: null })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal((await visit({ ...claims, email_verified: false })).headers.get('location'), '/?lwSignIn=error');
  assert.equal(await accountCount(f), 1);
  const signedIn = await visit(claims);
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  const session = await (await f.request('session', { headers: { cookie: cookieFrom(signedIn) } })).json();
  assert.equal(session.session.role, 'customer');
  assert.equal((await f.library(`shares/${token}/redeem`, cookieFrom(signedIn), {})).status, 201);
  assert.equal((await visit(claims, null)).headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), 2);
});

test('in the real store, a share-born copy stays out of review, cannot be applied, and survives deleting the original', async t => {
  const { f, owner, official, token } = await shareFixture(t);
  const signedIn = await googleVisitor(f, { email: 'keeper@gmail.com', subject: 'keeper-sub', share: token });
  const guest = cookieFrom(signedIn);
  const { project: copy } = await (await f.library(`shares/${token}/redeem`, guest, {})).json();
  assert.equal((await f.db.prepare('SELECT share_id FROM projects WHERE id = ?').bind(copy.id).first()).share_id !== null, true);

  assert.deepEqual((await (await f.library(`projects/${official.id}/drafts`, owner)).json()).drafts, []);
  const refused = await f.library(`projects/${copy.id}/promote`, owner, { officialBaseRevision: 1, draftBaseRevision: 1 });
  assert.equal(refused.status, 403);
  assert.equal((await (await f.library(`projects/${official.id}`, owner)).json()).project.revision, 1);

  const removed = await f.library(`projects/${official.id}`, owner, { baseRevision: 1, confirmation: 'DELETE' }, 'DELETE');
  assert.equal(removed.status, 200);
  assert.equal((await f.library(`projects/${official.id}`, owner)).status, 404);
  assert.deepEqual((await (await f.library('projects', owner)).json()).projects, []);

  const mine = await (await f.library('projects', guest)).json();
  assert.deepEqual(mine.projects.map(project => project.id), [copy.id]);
  const opened = await f.library(`projects/${copy.id}`, guest);
  assert.equal(opened.status, 200);
  assert.equal((await f.library(`projects/${copy.id}/revisions`, guest)).status, 200);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM project_shares').first()).count, 0);
  assert.equal((await f.library(`shares/${token}/redeem`, guest, {})).status, 404);
});

test('the registered keeper of a plate an artwork carries gets a customer account and sees only that artwork', async t => {
  const { f, owner, official } = await shareFixture(t, { mandala: true });
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  async function artwork(name, registryCode) {
    const made = await f.library('artworks', owner, { name, placeId: place.id, projectId: official.id, registryCode });
    assert.equal(made.status, 201);
    return (await made.json()).artwork;
  }
  const mine = await artwork('Mine', PLATE);
  await artwork('Theirs', 'AR-ABCDEFGH');
  const claims = { email: 'keeper@gmail.com', email_verified: true, subject: 'person-keeper', google_subject: 'google-keeper' };
  let kept = [];
  const registryKeepers = async subjects => (subjects.includes('person-keeper') ? kept : []);
  async function visit(overrides = {}, options = {}) {
    const started = await f.request('google/start');
    const authorize = new URL(started.headers.get('location'));
    const cookie = started.headers.getSetCookie()[0].split(';')[0];
    return f.request(`mandala/callback?code=grant&state=${authorize.searchParams.get('state')}`, {
      headers: { cookie },
      options: { providerFetch: async () => Response.json({ ...claims, ...overrides }), ...options },
    });
  }
  const accounts = () => accountCount(f);
  const before = await accounts();
  // The registry says nothing, or is not bound: still refused, nothing created.
  assert.equal((await visit({}, { registryKeepers })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal((await visit({})).headers.get('location'), '/?lwSignIn=not-approved');
  kept = ['AR-ZZZZZZZZ'];
  assert.equal((await visit({}, { registryKeepers })).headers.get('location'), '/?lwSignIn=not-approved');
  kept = [PLATE];
  // A registry that throws, or an identity not verified by Google, is refused.
  assert.equal((await visit({}, { registryKeepers: async () => { throw new Error('down'); } })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal((await visit({ google_subject: null }, { registryKeepers })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accounts(), before);
  const signedIn = await visit({}, { registryKeepers });
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accounts(), before + 1);
  const cookie = cookieFrom(signedIn);
  const session = await (await f.request('session', { headers: { cookie } })).json();
  assert.equal(session.session.role, 'customer');
  const listed = await (await f.library('artworks', cookie, undefined, 'GET', { registryKeepers })).json();
  assert.deepEqual(listed.artworks.map(item => item.id), [mine.id]);
  assert.equal(listed.places.length, 1);
  // The registry stops returning the plate: access goes with it.
  const gone = await (await f.library('artworks', cookie, undefined, 'GET', { registryKeepers: async () => [] })).json();
  assert.deepEqual(gone, { places: [], artworks: [] });
  const none = await (await f.library('artworks', cookie)).json();
  assert.deepEqual(none, { places: [], artworks: [] });
  // Signing in again reuses the account.
  assert.equal((await visit({}, { registryKeepers })).headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accounts(), before + 1);
});

test('a direct Google sign-in finds the shared person, links it once, and a registered keeper gets their account', async t => {
  const { f, owner, official } = await shareFixture(t);
  const migration = await readFile(new URL('../../../migrations/0005_mandala_account_link.sql', import.meta.url), 'utf8');
  for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
    await f.db.prepare(statement).run();
  }
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  const made = await f.library('artworks', owner, { name: 'Mine', placeId: place.id, projectId: official.id, registryCode: PLATE });
  assert.equal(made.status, 201);
  const mine = (await made.json()).artwork;
  const people = { 'google-keeper': 'person-keeper', 'google-founder': 'person-founder', 'google-other': 'person-other' };
  const looked = [];
  const registryPeople = async sub => { looked.push(sub); return people[sub] ?? null; };
  const kept = { 'person-keeper': [PLATE] };
  const registryKeepers = async subjects => subjects.flatMap(person => kept[person] || []);
  const accounts = () => accountCount(f);
  const before = await accounts();

  // A person the registry does not know, no registry at all, a registry that
  // throws, and a person who keeps nothing: refused, nothing created.
  const stranger = { email: 'stranger@gmail.com', subject: 'google-stranger' };
  for (const options of [{ registryPeople, registryKeepers }, { registryKeepers }, { registryPeople: async () => { throw new Error('down'); }, registryKeepers }]) {
    assert.equal((await googleVisitor(f, { ...stranger, options })).headers.get('location'), '/?lwSignIn=not-approved');
  }
  assert.equal((await googleVisitor(f, { email: 'other@gmail.com', subject: 'google-other', options: { registryPeople, registryKeepers } })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accounts(), before);

  // The registered keeper signs in directly with Google and gets the account.
  const keeper = { email: 'keeper@gmail.com', subject: 'google-keeper' };
  assert.equal((await googleVisitor(f, { ...keeper, options: { registryPeople } })).headers.get('location'), '/?lwSignIn=not-approved');
  const signedIn = await googleVisitor(f, { ...keeper, options: { registryPeople, registryKeepers } });
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accounts(), before + 1);
  const row = await f.db.prepare('SELECT mandala_subject, google_subject FROM account_sign_in_emails WHERE email = ?').bind(keeper.email).first();
  assert.deepEqual({ ...row }, { mandala_subject: 'person-keeper', google_subject: 'google-keeper' });
  const cookie = cookieFrom(signedIn);
  assert.equal((await (await f.request('session', { headers: { cookie } })).json()).session.role, 'customer');
  const listed = await (await f.library('artworks', cookie, undefined, 'GET', { registryKeepers })).json();
  assert.deepEqual(listed.artworks.map(item => item.id), [mine.id]);
  // Signing in again reuses the account.
  assert.equal((await googleVisitor(f, { ...keeper, options: { registryPeople, registryKeepers } })).headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accounts(), before + 1);

  // An existing account with no person gets it linked on a direct sign-in...
  assert.equal((await googleVisitor(f, { email: 'founder@gmail.com', subject: 'google-founder', options: { registryPeople } })).headers.get('location'), '/?lwSignIn=success');
  const founder = () => f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE email = ?').bind('founder@gmail.com').first();
  assert.equal((await founder()).mandala_subject, 'person-founder');
  // ...and a stored person is never replaced, nor looked up again.
  const lookups = looked.length;
  const changed = { ...people, 'google-founder': 'person-different' };
  assert.equal((await googleVisitor(f, { email: 'founder@gmail.com', subject: 'google-founder', options: { registryPeople: async sub => changed[sub] } })).headers.get('location'), '/?lwSignIn=success');
  assert.equal((await founder()).mandala_subject, 'person-founder');
  assert.equal(looked.length, lookups);
  // A failing lookup never stops an existing account from signing in.
  await f.db.prepare('UPDATE account_sign_in_emails SET mandala_subject = NULL WHERE email = ?').bind('founder@gmail.com').run();
  assert.equal((await googleVisitor(f, { email: 'founder@gmail.com', subject: 'google-founder', options: { registryPeople: async () => { throw new Error('down'); } } })).headers.get('location'), '/?lwSignIn=success');
  assert.equal((await founder()).mandala_subject, null);
});

test('the registry person lookup reads only, asks for the Google subject, and fails closed', async () => {
  const { createRegistryPersonReader, personIdForGoogle } = await import('../library/_shared/registryKeepers.js');
  const calls = [];
  const db = { prepare(sql) { calls.push({ sql }); return { bind: (...args) => ({ first: async () => { calls.at(-1).args = args; return { userId: 'person-1' }; } }) }; } };
  const reader = createRegistryPersonReader({ REGISTRY_DB: db });
  assert.equal(await reader('google-sub'), 'person-1');
  assert.match(calls[0].sql, /SELECT userId FROM account WHERE providerId = 'google' AND accountId = \? LIMIT 1/);
  assert.deepEqual(calls[0].args, ['google-sub']);
  assert.equal(createRegistryPersonReader({}), null);
  assert.equal(await reader(''), null);
  const broken = createRegistryPersonReader({ REGISTRY_DB: { prepare() { throw new Error('no such table'); } } });
  assert.equal(await broken('google-sub'), null);
  const empty = createRegistryPersonReader({ REGISTRY_DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } });
  assert.equal(await empty('google-sub'), null);
  assert.equal(await personIdForGoogle(null, 'x'), null);
  assert.equal(await personIdForGoogle(async () => { throw new Error('x'); }, 'x'), null);
});

// ---- The staff list ---------------------------------------------------------

const STAFF = { email: 'crew@gmail.com', subject: 'google-crew' };

test('a listed email with no account gets a worker account marked as from the staff list, and an unlisted one is refused as before', async t => {
  const { f } = await shareFixture(t);
  const before = await accountCount(f);
  // Not listed, no list at all, and a list that throws: refused, nothing created.
  assert.equal((await googleVisitor(f, STAFF)).headers.get('location'), '/?lwSignIn=not-approved');
  f.staff.ask = async () => { throw new Error('down'); };
  assert.equal((await googleVisitor(f, STAFF)).headers.get('location'), '/?lwSignIn=not-approved');
  f.staff.ask = async email => (email === 'someone-else@gmail.com' ? 'worker' : null);
  assert.equal((await googleVisitor(f, STAFF)).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), before);

  // Listed as an admin on the art site: a worker here, never an owner.
  f.staff.ask = async email => (email === STAFF.email ? 'admin' : null);
  const signedIn = await googleVisitor(f, STAFF);
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), before + 1);
  const row = await f.db.prepare(
    'SELECT a.role, a.staff_list_email FROM accounts a JOIN account_sign_in_emails e ON e.account_id = a.id WHERE e.email = ?',
  ).bind(STAFF.email).first();
  assert.deepEqual({ ...row }, { role: 'worker', staff_list_email: STAFF.email });
  const session = await (await f.request('session', { headers: { cookie: cookieFrom(signedIn) } })).json();
  assert.equal(session.session.role, 'worker');
  // Signing in again reuses the account.
  assert.equal((await googleVisitor(f, STAFF)).headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), before + 1);
});

test('the account list marks a staff-list account for owners and workers only', async t => {
  const { f, owner } = await shareFixture(t);
  f.staff.ask = async email => (email === STAFF.email ? 'worker' : null);
  assert.equal((await googleVisitor(f, STAFF)).headers.get('location'), '/?lwSignIn=success');
  const listed = (await (await f.library('accounts', owner)).json()).accounts;
  const crew = listed.find(account => account.email === STAFF.email);
  assert.equal(crew.fromStaffList, true);
  assert.equal(Object.hasOwn(crew, 'staff_list_email'), false);
  assert.equal(listed.filter(account => account.fromStaffList).length, 1);
  const store = createD1AccountStore(f.env, { passwordIterations: 1000 });
  for (const viewerRole of ['owner', 'worker']) {
    assert.equal((await store.listAccounts({ viewerRole })).find(account => account.email === STAFF.email).fromStaffList, true);
  }
  for (const viewerRole of ['customer', null, undefined, 'admin']) {
    const accounts = await store.listAccounts({ viewerRole });
    assert.equal(accounts.some(account => 'fromStaffList' in account), false, String(viewerRole));
  }
  assert.equal((await store.listAccounts()).some(account => 'fromStaffList' in account), false);
});

test('the mandala flow also makes a worker for a listed worker, and refuses an identity Google did not verify', async t => {
  const { f } = await shareFixture(t, { mandala: true });
  const claims = { email: STAFF.email, email_verified: true, subject: 'person-crew', google_subject: STAFF.subject };
  async function visit(overrides = {}) {
    const started = await f.request('google/start');
    const authorize = new URL(started.headers.get('location'));
    const cookie = started.headers.getSetCookie()[0].split(';')[0];
    return f.request(`mandala/callback?code=grant&state=${authorize.searchParams.get('state')}`, {
      headers: { cookie },
      options: { providerFetch: async () => Response.json({ ...claims, ...overrides }) },
    });
  }
  const before = await accountCount(f);
  assert.equal((await visit()).headers.get('location'), '/?lwSignIn=not-approved');
  f.staff.ask = async email => (email === STAFF.email ? 'worker' : null);
  assert.equal((await visit({ google_subject: null })).headers.get('location'), '/?lwSignIn=not-approved');
  assert.equal(await accountCount(f), before);
  const signedIn = await visit();
  assert.equal(signedIn.headers.get('location'), '/?lwSignIn=success');
  assert.equal(await accountCount(f), before + 1);
  const row = await f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE email = ?').bind(STAFF.email).first();
  assert.equal(row.mandala_subject, 'person-crew');
  assert.equal((await (await f.request('session', { headers: { cookie: cookieFrom(signedIn) } })).json()).session.role, 'worker');
});

test('a staff-list account loses access the moment the list stops naming it, or cannot be read, and gets it back with the list', async t => {
  const { f } = await shareFixture(t);
  f.staff.ask = async email => (email === STAFF.email ? 'worker' : null);
  const cookie = cookieFrom(await googleVisitor(f, STAFF));
  const read = async () => ({
    session: (await f.request('session', { headers: { cookie } })).status,
    library: (await f.library('artworks', cookie)).status,
  });
  assert.deepEqual(await read(), { session: 200, library: 200 });
  // A removed row: removed_at is set on the art site, so the list answers nothing.
  f.staff.ask = async () => null;
  assert.deepEqual(await read(), { session: 401, library: 401 });
  // Back on the list: the same session works again, nothing was stored here.
  f.staff.ask = async email => (email === STAFF.email ? 'admin' : null);
  assert.deepEqual(await read(), { session: 200, library: 200 });
  // The list cannot be read: fail closed.
  f.staff.ask = async () => { throw new Error('registry down'); };
  assert.deepEqual(await read(), { session: 401, library: 401 });
  // No reader at all (the binding is missing): fail closed.
  f.staff.ask = undefined;
  assert.deepEqual(await read(), { session: 401, library: 401 });
});

test('a hand-made account is never touched by the staff list, listed or not, readable or not', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  await f.request('email/start', { body: { email: EMAIL } });
  const cookie = cookieFrom(await f.request('email/verify', { body: { email: EMAIL, code: codeFrom(f.mail.at(-1)) } }));
  const marked = await f.db.prepare('SELECT staff_list_email FROM accounts WHERE id = ?').bind(f.owner.id).first();
  assert.equal(marked.staff_list_email, null);
  for (const ask of [async () => null, async () => { throw new Error('down'); }, async () => 'worker', undefined]) {
    f.staff.ask = ask;
    const session = await (await f.request('session', { headers: { cookie } })).json();
    assert.equal(session.session.role, 'owner');
    assert.equal((await f.library('artworks', cookie)).status, 200);
  }
});

test('the staff list reader selects one live row by lowercase email, never writes, and fails closed', async () => {
  const { createRegistryStaffReader, isStaffListed } = await import('../library/_shared/registryStaff.js');
  const calls = [];
  let answer = { role: 'admin' };
  const db = { prepare(sql) { calls.push({ sql }); return { bind: (...args) => ({ first: async () => { calls.at(-1).args = args; if (answer instanceof Error) throw answer; return answer; } }) }; } };
  const reader = createRegistryStaffReader({ REGISTRY_DB: db });
  assert.equal(await reader('  Crew@Gmail.com '), 'admin');
  assert.match(calls[0].sql, /SELECT role FROM staff_members WHERE email = \? AND removed_at IS NULL LIMIT 1/);
  assert.deepEqual(calls[0].args, ['crew@gmail.com']);
  assert.equal(createRegistryStaffReader({}), null);
  assert.equal(await reader(''), null);
  answer = { role: 'owner' };
  assert.equal(await reader('crew@gmail.com'), null);
  answer = null;
  assert.equal(await reader('crew@gmail.com'), null);
  answer = new Error('no such table');
  assert.equal(await reader('crew@gmail.com'), null);
  assert.equal(await isStaffListed(async () => { throw new Error('down'); }, 'crew@gmail.com'), false);
  assert.equal(await isStaffListed(undefined, 'crew@gmail.com'), false);
  assert.equal(await isStaffListed(async () => 'worker', 'crew@gmail.com'), true);
  const source = await readFile(new URL('../library/_shared/registryStaff.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i);
});

test('asking for a code answers before any registry read, so the answer time does not tell a known email from an unknown one', async t => {
  const { f, owner, official } = await shareFixture(t, { mandala: true });
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  assert.equal((await f.library('artworks', owner, { name: 'Mine', placeId: place.id, projectId: official.id, registryCode: PLATE })).status, 201);
  const HOLDER = 'holder@example.test';
  let responded = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let answeredFirst = null;
  const registryEmailPeople = async email => {
    await Promise.race([gate, new Promise(resolve => setTimeout(resolve, 2000))]);
    answeredFirst = responded;
    return email === HOLDER ? 'person-holder' : null;
  };
  const registryKeepers = async subjects => (subjects.includes('person-holder') ? [PLATE] : []);
  const mailBefore = f.mail.length;
  const response = await f.request('email/start', {
    body: { email: HOLDER },
    options: { registryKeepers, registryEmailPeople, registryGoogleSubjects: async () => [] },
    onResponse: () => { responded = true; release(); },
  });
  assert.equal(response.status, 202);
  assert.equal(answeredFirst, true);
  // The work still finishes after the answer: the account exists and the code was sent.
  assert.equal(f.mail.length, mailBefore + 1);
  const verified = await f.request('email/verify', { body: { email: HOLDER, code: codeFrom(f.mail.at(-1)) } });
  assert.equal(verified.status, 200);
});

test('a registered holder with a verified registry email signs in by email code, and nobody else gets an account that way', async t => {
  const { f, owner, official } = await shareFixture(t, { mandala: true });
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  const made = await f.library('artworks', owner, { name: 'Mine', placeId: place.id, projectId: official.id, registryCode: PLATE });
  assert.equal(made.status, 201);
  const mine = (await made.json()).artwork;
  const HOLDER = 'holder@example.test';
  let kept = [];
  const registryKeepers = async subjects => (subjects.includes('person-holder') ? kept : []);
  const registryEmailPeople = async email => (email === HOLDER ? 'person-holder' : null);
  const registryGoogleSubjects = async () => [];
  const start = (email, options) => f.request('email/start', {
    body: { email }, options: options && { registryGoogleSubjects, ...options },
  });
  const before = await accountCount(f);
  const mailBefore = f.mail.length;
  // No registry, a registry that throws, a stranger, a holder of a plate no artwork here carries: nothing.
  assert.equal((await start(HOLDER)).status, 202);
  assert.equal((await start(HOLDER, { registryKeepers, registryEmailPeople: async () => { throw new Error('down'); } })).status, 202);
  assert.equal((await start('stranger@example.test', { registryKeepers, registryEmailPeople })).status, 202);
  kept = ['AR-ZZZZZZZZ'];
  assert.equal((await start(HOLDER, { registryKeepers, registryEmailPeople })).status, 202);
  assert.equal(await accountCount(f), before);
  assert.equal(f.mail.length, mailBefore);
  // The registry names the plate: one account, one code, and the code opens it.
  kept = [PLATE];
  assert.equal((await start(HOLDER, { registryKeepers, registryEmailPeople })).status, 202);
  assert.equal(await accountCount(f), before + 1);
  assert.equal(f.mail.length, mailBefore + 1);
  const verified = await f.request('email/verify', { body: { email: HOLDER, code: codeFrom(f.mail.at(-1)) } });
  assert.equal(verified.status, 200);
  const cookie = cookieFrom(verified);
  const session = await (await f.request('session', { headers: { cookie } })).json();
  assert.equal(session.session.role, 'customer');
  const listed = await (await f.library('artworks', cookie, undefined, 'GET', { registryKeepers })).json();
  assert.deepEqual(listed.artworks.map(item => item.id), [mine.id]);
  // The piece passes to someone else: the lights go with it.
  const gone = await (await f.library('artworks', cookie, undefined, 'GET', { registryKeepers: async () => [] })).json();
  assert.deepEqual(gone, { places: [], artworks: [] });
});

test('a holder who already signs in here with Google under another email gets no second account, and the person is linked once', async t => {
  const { f, owner, official } = await shareFixture(t, { mandala: true });
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  assert.equal((await f.library('artworks', owner, { name: 'Mine', placeId: place.id, projectId: official.id, registryCode: PLATE })).status, 201);
  const HOLDER = 'holder@example.test';
  const registryKeepers = async subjects => (subjects.includes('person-holder') ? [PLATE] : []);
  const registryEmailPeople = async email => (email === HOLDER ? 'person-holder' : null);
  // The same person once signed in here with Google under another mailbox. That
  // row has no person on it, so the old guard did not see it.
  const existing = await f.db.prepare('SELECT id FROM accounts WHERE role = ?').bind('owner').first();
  await f.db.prepare('INSERT INTO accounts (id, username, normalized_username, display_name, role, status, password_hash, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind('acct-holder-google', 'holder-google', 'holder-google', 'Holder', 'customer', 'active', 'passwordless', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z').run();
  await f.db.prepare('INSERT INTO account_sign_in_emails (email, account_id, google_subject) VALUES (?, ?, ?)')
    .bind('holder.other@gmail.com', 'acct-holder-google', 'google-holder').run();
  assert.ok(existing);
  const asked = [];
  const registryGoogleSubjects = async person => { asked.push(person); return person === 'person-holder' ? ['google-holder'] : []; };
  const before = await accountCount(f);
  const mailBefore = f.mail.length;
  const start = options => f.request('email/start', { body: { email: HOLDER }, options: { registryKeepers, registryEmailPeople, ...options } });

  // The registry cannot say which Google sign-ins are this person's: nothing is made, nothing is linked.
  assert.equal((await start({})).status, 202);
  assert.equal((await start({ registryGoogleSubjects: async () => { throw new Error('down'); } })).status, 202);
  assert.equal((await start({ registryGoogleSubjects: async () => 'not a list' })).status, 202);
  assert.equal(await accountCount(f), before);
  const unlinked = await f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE account_id = ?').bind('acct-holder-google').first();
  assert.equal(unlinked.mandala_subject, null);

  // The registry names the Google sign-in: no second account, no code, and the old row now carries the person.
  assert.equal(f.mail.length, mailBefore);
  const response = await start({ registryGoogleSubjects });
  assert.equal(response.status, 202);
  assert.deepEqual(asked, ['person-holder']);
  assert.equal(await accountCount(f), before);
  // They are told, in that same mailbox, which sign-in opens their piece. No code, and not the whole address.
  assert.equal(f.mail.length, mailBefore + 1);
  const told = JSON.stringify(f.mail.at(-1));
  assert.ok(told.includes(HOLDER) && told.includes('h…@gmail.com') && told.includes('Use Google'));
  assert.ok(!told.includes('holder.other@gmail.com') && !/\b\d{6}\b/.test(told));
  const linked = await f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE account_id = ?').bind('acct-holder-google').first();
  assert.equal(linked.mandala_subject, 'person-holder');
  // Asking again changes nothing; a stored person is never replaced.
  assert.equal((await start({ registryGoogleSubjects })).status, 202);
  assert.equal((await start({ registryGoogleSubjects: async () => ['google-holder'], registryEmailPeople: async () => 'person-other', registryKeepers: async () => [PLATE] })).status, 202);
  assert.equal(await accountCount(f), before);
  // Not again within the minute, and never to a person the account does not belong to.
  assert.equal(f.mail.length, mailBefore + 1);
  const kept = await f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE account_id = ?').bind('acct-holder-google').first();
  assert.equal(kept.mandala_subject, 'person-holder');
});

test('a holder whose Google sign-ins match two accounts here gets no new account and no link', async t => {
  const { f, owner, official } = await shareFixture(t, { mandala: true });
  const PLATE = 'AR-7K2M9QXP';
  const place = (await (await f.library('places', owner, { name: 'Austin' })).json()).place;
  assert.equal((await f.library('artworks', owner, { name: 'Mine', placeId: place.id, projectId: official.id, registryCode: PLATE })).status, 201);
  const HOLDER = 'holder@example.test';
  for (const [id, email, subject] of [['acct-a', 'a@gmail.com', 'google-a'], ['acct-b', 'b@gmail.com', 'google-b']]) {
    await f.db.prepare('INSERT INTO accounts (id, username, normalized_username, display_name, role, status, password_hash, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id, id, id, id, 'customer', 'active', 'passwordless', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z').run();
    await f.db.prepare('INSERT INTO account_sign_in_emails (email, account_id, google_subject) VALUES (?, ?, ?)').bind(email, id, subject).run();
  }
  const before = await accountCount(f);
  const mailBefore = f.mail.length;
  const response = await f.request('email/start', { body: { email: HOLDER }, options: {
    registryKeepers: async () => [PLATE],
    registryEmailPeople: async () => 'person-holder',
    registryGoogleSubjects: async () => ['google-a', 'google-b'],
  } });
  assert.equal(response.status, 202);
  assert.equal(await accountCount(f), before);
  assert.equal(f.mail.length, mailBefore);
  const { results } = await f.db.prepare('SELECT mandala_subject FROM account_sign_in_emails WHERE account_id IN (?, ?)').bind('acct-a', 'acct-b').all();
  assert.deepEqual(results.map(row => row.mandala_subject), [null, null]);
});

test('the registry Google subject lookup reads only, tells none from could not tell, and fails closed', async () => {
  const { createRegistryGoogleSubjectsReader, googleSubjectsForPerson } = await import('../library/_shared/registryKeepers.js');
  const calls = [];
  const db = { prepare(sql) { calls.push({ sql }); return { bind: (...args) => ({ all: async () => { calls.at(-1).args = args; return { results: [{ accountId: 'g-1' }, { accountId: 'g-1' }, { accountId: '' }, {}] }; } }) }; } };
  const reader = createRegistryGoogleSubjectsReader({ REGISTRY_DB: db });
  assert.deepEqual(await googleSubjectsForPerson(reader, 'person-1'), ['g-1']);
  assert.match(calls[0].sql, /SELECT accountId FROM account WHERE userId = \? AND providerId = 'google' LIMIT 20/);
  assert.deepEqual(calls[0].args, ['person-1']);
  assert.equal(createRegistryGoogleSubjectsReader({}), null);
  assert.equal(await googleSubjectsForPerson(null, 'person-1'), null);
  assert.equal(await googleSubjectsForPerson(reader, ''), null);
  const broken = createRegistryGoogleSubjectsReader({ REGISTRY_DB: { prepare() { throw new Error('no such table'); } } });
  assert.equal(await googleSubjectsForPerson(broken, 'person-1'), null);
  const empty = createRegistryGoogleSubjectsReader({ REGISTRY_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) } });
  assert.deepEqual(await googleSubjectsForPerson(empty, 'person-1'), []);
});

test('one mailbox can only be guessed at ten times an hour, from any number of network addresses', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  const from = n => ({ 'cf-connecting-ip': `198.51.100.${n}` });
  let attempts = 0;
  // Two fresh codes, five wrong tries each, every try from a different address.
  for (let round = 0; round < 2; round += 1) {
    await f.request('email/start', { body: { email: EMAIL }, headers: from(200 + round) });
    const correct = codeFrom(f.mail.at(-1));
    const wrong = correct === '000000' ? '111111' : '000000';
    for (let n = 0; n < 5; n += 1) {
      attempts += 1;
      assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: wrong }, headers: from(attempts) })).status, 401);
    }
    f.advance(60_001);
  }
  // A third fresh code would have given five more tries. The hour is spent,
  // so even the right code answers like a wrong one, with the same words.
  await f.request('email/start', { body: { email: EMAIL }, headers: from(202) });
  const third = codeFrom(f.mail.at(-1));
  const refused = await f.request('email/verify', { body: { email: EMAIL, code: third }, headers: from(99) });
  assert.equal(refused.status, 401);
  assert.deepEqual((await refused.json()).error, { code: 'invalid_code', message: 'This code is invalid or has expired.' });
  // The refused try did not spend the code: once the hour passes, a new code signs in.
  f.advance(60 * 60_000 + 1);
  await f.request('email/start', { body: { email: EMAIL }, headers: from(203) });
  const verified = await f.request('email/verify', { body: { email: EMAIL, code: codeFrom(f.mail.at(-1)) }, headers: from(98) });
  assert.equal(verified.status, 200);
  cookieFrom(verified);
});

test('one mailbox gets at most six code emails an hour, whoever asks, and the answer never changes', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  for (let n = 0; n < 6; n += 1) {
    const response = await f.request('email/start', { body: { email: EMAIL }, headers: { 'cf-connecting-ip': `203.0.113.${n}` } });
    assert.equal(response.status, 202);
    f.advance(60_001);
  }
  assert.equal(f.mail.length, 6);
  const seventh = await f.request('email/start', { body: { email: EMAIL }, headers: { 'cf-connecting-ip': '203.0.113.77' } });
  assert.equal(seventh.status, 202);
  assert.deepEqual(await seventh.json(), { accepted: true });
  assert.equal(f.mail.length, 6);
  // The newest code that was sent still works within its ten minutes.
  f.advance(-60_001);
  assert.equal((await f.request('email/verify', { body: { email: EMAIL, code: codeFrom(f.mail.at(-1)) } })).status, 200);
  f.advance(60 * 60_000 + 60_001);
  assert.equal((await f.request('email/start', { body: { email: EMAIL } })).status, 202);
  assert.equal(f.mail.length, 7);
});

test('first email code for a listed worker opens a worker session that can create a project', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  const email = STAFF.email;
  f.staff.ask = async address => address === email ? 'worker' : null;
  assert.equal((await f.request('email/start', { body: { email } })).status, 202);
  assert.equal(f.mail.length, 1);
  const login = await f.request('email/verify', { body: { email, code: codeFrom(f.mail[0]) } });
  const cookie = cookieFrom(login);
  assert.equal((await login.json()).session.role, 'worker');
  const created = await f.library('projects', cookie, {
    title: 'Worker draft',
    project: { version: 3, id: 'lwproj-worker-draft', name: 'Worker draft',
      layout: { strips: [] }, pattern: {}, show: {}, live: {}, devices: {} },
  });
  assert.equal(created.status, 201);
  f.staff.ask = async () => null;
  assert.equal((await f.library('projects', cookie)).status, 401);
});

test('removing a listed worker before code verification prevents login', async t => {
  const f = await fixture(t);
  await f.migrateAndLink();
  const email = STAFF.email;
  f.staff.ask = async () => 'worker';
  await f.request('email/start', { body: { email } });
  f.staff.ask = async () => null;
  const response = await f.request('email/verify', { body: { email, code: codeFrom(f.mail[0]) } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('set-cookie'), null);
});

async function studioRoles(t) {
  const f = await fixture(t);
  await f.migrateAndLink();
  for (const file of ['0013_place_scenes', '0014_artwork_links', '0017_piece_checks', '0019_studio_admin', '0022_place_links']) {
    const sql = await readFile(new URL(`../../../migrations/${file}.sql`, import.meta.url), 'utf8');
    for (const statement of sql.split(';').map(s => s.trim()).filter(Boolean)) {
      await f.db.prepare(statement).run();
    }
  }
  async function signIn(email) {
    const previous = f.mail.length;
    await f.request('email/start', { body: { email } });
    assert.equal(f.mail.length, previous + 1);
    assert.equal(f.mail.at(-1).to, email);
    return cookieFrom(await f.request('email/verify', { body: { email, code: codeFrom(f.mail.at(-1)) } }));
  }
  const owner = await signIn(EMAIL);
  async function api(cookie, path, body, method = body ? 'POST' : 'GET', status = 200) {
    const response = await f.library(path, cookie, body, method, {}, { origin: ROOT });
    const json = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${response.status} ${json.error?.code || ''}`);
    return json;
  }
  async function add(role) {
    const email = `${role}@example.test`;
    const { account } = await api(owner, 'accounts', { email, displayName: role, role, studioAdmin: true }, 'POST', 201);
    assert.equal(account.studioAdmin, role === 'admin' ? true : undefined);
    return { ...account, cookie: await signIn(email) };
  }
  return { f, owner, api, add, signIn };
}

test('Studio Admin handles studio work while only an Owner can grant access, change credentials or approve workers', async t => {
  const { f, owner, api, add, signIn } = await studioRoles(t);
  const admin = await add('admin');
  const worker = await add('worker');
  assert.equal(admin.role, 'worker');
  const session = (await api(admin.cookie, 'session')).session;
  assert.equal(session.studioAdmin, true);
  assert.deepEqual((await (await f.request('session', { headers: { cookie: admin.cookie } })).json()).session, session);
  const list = (await api(owner, 'accounts')).accounts;
  assert.deepEqual(list.filter(row => row.studioAdmin).map(row => row.id), [admin.id]);
  const { place } = await api(worker.cookie, 'places', { name: 'Workshop' }, 'POST', 201);
  await api(worker.cookie, `places/${place.id}`, { name: 'Showroom' }, 'PUT', 403);
  await api(admin.cookie, `places/${place.id}`, { name: 'Showroom' }, 'PUT');
  for (const cookie of [admin.cookie, worker.cookie]) {
    await api(cookie, 'accounts', undefined, 'GET', 403);
    for (const [path, body] of [
      ['accounts', { role: 'owner', displayName: 'Other', email: 'other@example.test' }],
      [`accounts/${admin.id}/role`, { role: 'owner' }],
      [`accounts/${f.owner.id}/status`, { status: 'disabled' }],
      [`accounts/${worker.id}/reset`, { temporaryPassword: 'not-a-real-password' }],
      [`accounts/${worker.id}/assignments`, { projectId: 'some-project' }],
      [`accounts/${worker.id}/artwork-access`, { placeId: place.id }],
      ['access-requests/pending/approve', {}],
    ]) await api(cookie, path, body, 'POST', 403);
  }
  await api(owner, `accounts/${f.owner.id}/role`, { role: 'admin' }, 'POST', 409);
  const path = `accounts/${admin.id}/role`;
  const demoted = await api(owner, path, { role: 'worker', studioAdmin: true });
  assert.equal(demoted.account.studioAdmin, undefined);
  await api(admin.cookie, 'projects', undefined, 'GET', 401);
  f.advance(60_001);
  const ordinary = await signIn(admin.email);
  await api(ordinary, `places/${place.id}`, { name: 'Denied' }, 'PUT', 403);
  assert.equal((await api(owner, path, { role: 'admin' })).account.studioAdmin, true);
  await api(ordinary, 'projects', undefined, 'GET', 401);
  f.advance(60_001);
  const restored = await signIn(admin.email);
  await api(restored, `places/${place.id}`, { name: 'Workshop' }, 'PUT');
  await api(owner, `accounts/${admin.id}/status`, { status: 'disabled' });
  await api(restored, 'projects', undefined, 'GET', 401);
});

test('Studio Admin reviews an isolated buyer draft without controlling the buyer’s edit or playback access', async t => {
  const { owner, api, add } = await studioRoles(t);
  const { cookie: admin } = await add('admin');
  const buyer = await add('customer');
  const { place } = await api(owner, 'places', { name: 'Gallery' }, 'POST', 201);
  async function piece(name) {
    const document = { version: 3, id: name, name, layout: { strips: [] }, pattern: {}, show: {}, live: {}, devices: {} };
    const { project } = await api(owner, 'projects', { title: name, project: document }, 'POST', 201);
    const { artwork } = await api(admin, 'artworks', { name, placeId: place.id, projectId: project.id }, 'POST', 201);
    await api(admin, `artworks/${artwork.id}/publish`, { revision: 1 });
    return { projectId: project.id, artworkId: artwork.id };
  }
  const first = await piece('Garden');
  const other = await piece('Hall');
  const edit = `accounts/${buyer.id}/assignments`;
  const play = `accounts/${buyer.id}/artwork-access`;
  const sent = `artworks/${first.artworkId}/published`;
  assert.deepEqual((await api(buyer.cookie, 'projects')).projects, []);
  assert.deepEqual((await api(buyer.cookie, 'artworks')).artworks, []);
  const { grant } = await api(owner, play, { artworkId: first.artworkId }, 'POST', 201);
  assert.equal((await api(buyer.cookie, sent)).project.name, 'Garden');
  assert.deepEqual((await api(buyer.cookie, 'projects')).projects, []);
  await api(buyer.cookie, `artworks/${other.artworkId}/published`, undefined, 'GET', 404);
  await api(buyer.cookie, `artworks/${first.artworkId}/publish`, { revision: 1 }, 'POST', 403);
  const { assignment } = await api(owner, edit, { projectId: first.projectId }, 'POST', 201);
  const draft = `projects/${assignment.draftProjectId}`;
  const main = `projects/${first.projectId}`;
  assert.deepEqual((await api(buyer.cookie, 'projects')).projects.map(p => p.id), [assignment.draftProjectId]);
  await api(buyer.cookie, main, undefined, 'GET', 404);
  await api(buyer.cookie, `projects/${other.projectId}`, undefined, 'GET', 404);
  const { project } = await api(buyer.cookie, draft);
  const revision = { baseRevision: 1, project: { ...project.document, pattern: { masterBrightness: 0.3 } } };
  await api(buyer.cookie, draft, revision, 'PUT');
  assert.equal((await api(buyer.cookie, draft)).project.document.pattern.masterBrightness, 0.3);
  assert.equal((await api(owner, main)).project.revision, 1);
  assert.deepEqual((await api(admin, main + '/drafts')).drafts.map(d => d.id), [assignment.draftProjectId]);
  await api(admin, draft, { ...revision, baseRevision: 2 }, 'PUT', 403);
  const promote = { officialBaseRevision: 1, draftBaseRevision: 2 };
  await api(buyer.cookie, draft + '/promote', promote, 'POST', 403);
  await api(admin, draft + '/promote', promote);
  assert.equal((await api(owner, main)).project.document.pattern.masterBrightness, 0.3);
  assert.equal((await api(buyer.cookie, sent)).artwork.publishedRevision, 1);
  await api(admin, `artworks/${first.artworkId}/publish`, { revision: 2 });
  assert.equal((await api(buyer.cookie, sent)).artwork.publishedRevision, 2);
  await api(admin, `${play}/${grant.id}`, undefined, 'DELETE', 403);
  await api(admin, `${edit}/${first.projectId}`, undefined, 'DELETE', 403);
  // Removal of an assigned resource would also silently revoke the buyer's access.
  await api(admin, draft, { baseRevision: 2, confirmation: 'DELETE' }, 'DELETE', 403);
  await api(admin, `artworks/${first.artworkId}`, undefined, 'DELETE', 403);
  await api(owner, `${edit}/${first.projectId}`, undefined, 'DELETE');
  await api(buyer.cookie, draft, undefined, 'GET', 404);
  assert.equal((await api(buyer.cookie, sent)).artwork.publishedRevision, 2);
  await api(owner, `${play}/${grant.id}`, undefined, 'DELETE');
  await api(buyer.cookie, sent, undefined, 'GET', 404);
  assert.deepEqual((await api(buyer.cookie, 'artworks')).artworks, []);
});
