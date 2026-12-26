import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { Miniflare } from 'miniflare';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from 'jose';

import {
  authenticateAccessRequest,
  isLocalAccessJwksRequest,
} from '../functions/api/library/_shared/auth.js';
import { createD1AccountStore } from '../functions/api/library/_shared/accountStore.js';
import {
  createD1R2LibraryStore,
} from '../functions/api/library/_shared/store.js';
import {
  handleLibraryPagesRequest,
} from '../functions/api/library/[[path]].js';
import { handleLibraryRequest } from '../functions/api/library/_shared/router.js';
import { hashLinkToken, makeLinkToken } from '../functions/api/library/_shared/artworkLinks.js';
import { readBuildBody } from '../functions/api/library/_shared/dailyCheck.js';
import { handlePiecePagesRequest } from '../functions/api/piece/[[path]].js';

const ACCESS_ENV = {
  ACCESS_TEAM_DOMAIN: 'https://lightweaver-test.cloudflareaccess.com',
  ACCESS_AUD: 'lightweaver-test-audience',
  OWNER_EMAILS: ' owner@example.test,SECOND-owner@example.test ',
  MAX_LIBRARY_BODY_BYTES: '1048576',
};
const PROJECT_DIR = fileURLToPath(new URL('..', import.meta.url));
const WRANGLER_BIN = join(PROJECT_DIR, 'node_modules', '.bin', 'wrangler');

function runWrangler(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(WRANGLER_BIN, args, {
      cwd: PROJECT_DIR,
      env: { ...process.env, CI: '1', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stderr, stdout }));
  });
}

async function availablePort() {
  const server = createServer();
  server.unref();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  let timer;
  const forced = new Promise(resolve => {
    timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3_000);
    timer.unref();
  });
  await Promise.race([exited, forced]);
  clearTimeout(timer);
  if (child.exitCode === null) await once(child, 'exit');
}

async function waitForResponse(url, child, output) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler pages dev exited early (${child.exitCode})\n${output()}`);
    }
    try {
      return await fetch(url);
    } catch {
      await delay(100);
    }
  }
  throw new Error(`wrangler pages dev did not become ready\n${output()}`);
}

function portableProject({ id = 'lwproj-cloud', name = 'Cloud Project', brightness = 1 } = {}) {
  return {
    version: 3,
    id,
    name,
    layout: { strips: [], starterPending: false, viewBox: '0 0 640 400' },
    pattern: { activePatternId: 'aurora', masterBrightness: brightness },
    show: {},
    live: {},
    devices: {},
  };
}

async function accessFixture() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  publicJwk.kid = 'test-access-key';
  const jwksDocument = { keys: [publicJwk] };
  const jwks = createLocalJWKSet(jwksDocument);

  async function token({
    audience = ACCESS_ENV.ACCESS_AUD,
    email = 'worker@example.test',
    expiresIn = '5m',
    issuer = ACCESS_ENV.ACCESS_TEAM_DOMAIN,
    key = privateKey,
    subject = 'access-user-1',
  } = {}) {
    return new SignJWT({ email, type: 'app' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-access-key', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(key);
  }

  return { jwks, jwksDocument, privateKey, token };
}

test('Access authentication validates signature, exact issuer/audience, expiry, and projects roles from normalized email', async () => {
  const fixture = await accessFixture();
  const request = async (jwt, spoofed = {}) => new Request('https://led.mandalacodes.com/api/library/session', {
    headers: {
      'Cf-Access-Jwt-Assertion': jwt,
      'Cf-Access-Authenticated-User-Email': spoofed.email || 'spoof@example.test',
      'x-lightweaver-role': spoofed.role || 'owner',
    },
  });

  const worker = await authenticateAccessRequest(await request(await fixture.token()), ACCESS_ENV, {
    jwks: fixture.jwks,
  });
  assert.deepEqual(worker, {
    email: 'worker@example.test',
    role: 'worker',
    subject: 'access-user-1',
  });

  const owner = await authenticateAccessRequest(
    await request(await fixture.token({ email: '  OWNER@EXAMPLE.TEST  ' })),
    ACCESS_ENV,
    { jwks: fixture.jwks },
  );
  assert.equal(owner.email, 'owner@example.test');
  assert.equal(owner.role, 'owner');

  const invalidTokens = [
    fixture.token({ issuer: `${ACCESS_ENV.ACCESS_TEAM_DOMAIN}/wrong` }),
    fixture.token({ audience: `${ACCESS_ENV.ACCESS_AUD}-wrong` }),
    fixture.token({ expiresIn: '-1s' }),
    fixture.token({ subject: '' }),
  ];
  for (const pendingToken of invalidTokens) {
    await assert.rejects(
      authenticateAccessRequest(await request(await pendingToken), ACCESS_ENV, { jwks: fixture.jwks }),
    );
  }

  const otherKeys = await generateKeyPair('RS256');
  await assert.rejects(
    authenticateAccessRequest(
      await request(await fixture.token({ key: otherKeys.privateKey })),
      ACCESS_ENV,
      { jwks: fixture.jwks },
    ),
  );
  await assert.rejects(
    authenticateAccessRequest(await request(await fixture.token()), {
      ...ACCESS_ENV,
      ACCESS_TEAM_DOMAIN: `${ACCESS_ENV.ACCESS_TEAM_DOMAIN}/not-an-origin`,
    }, { jwks: fixture.jwks }),
  );
});

test('local JWKS mode requires both the Wrangler-only flag and a loopback request URL', () => {
  const localEnv = { LIGHTWEAVER_LOCAL_AUTH: 'wrangler-pages-dev', LOCAL_ACCESS_JWKS: '{"keys":[]}' };
  assert.equal(isLocalAccessJwksRequest(
    new Request('http://127.0.0.1:8788/api/library/session'),
    localEnv,
  ), true);
  assert.equal(isLocalAccessJwksRequest(
    new Request('https://led.mandalacodes.com/api/library/session'),
    localEnv,
  ), false);
  assert.equal(isLocalAccessJwksRequest(
    new Request('http://localhost:8788/api/library/session'),
    { ...localEnv, LIGHTWEAVER_LOCAL_AUTH: '' },
  ), false);
});

test('Pages adapter returns a router no-store 503 when authenticated storage bindings are missing', async () => {
  const fixture = await accessFixture();
  const response = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/session', {
      headers: { 'Cf-Access-Jwt-Assertion': await fixture.token() },
    }),
    env: ACCESS_ENV,
    params: { path: ['session'] },
  }, { jwks: fixture.jwks });

  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).error.code, 'library_unavailable');
});

test('Pages adapter authenticates a signed worker for a local D1/R2 round-trip and still forbids deletion', async t => {
  const fixture = await accessFixture();
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const jwt = await fixture.token();
  const call = async (path, { method = 'GET', body } = {}) => {
    const response = await handleLibraryPagesRequest({
      request: new Request(`https://led.mandalacodes.com/api/library${path}`, {
        method,
        headers: {
          'Cf-Access-Jwt-Assertion': jwt,
          origin: 'https://led.mandalacodes.com',
          ...(body ? {
            'content-type': 'application/json',
            'x-lightweaver-request': crypto.randomUUID(),
          } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env: { ...ACCESS_ENV, PROJECTS_DB: db, PROJECT_BLOBS: bucket },
      params: {},
    }, { jwks: fixture.jwks });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { response, payload: await response.json() };
  };

  const created = await call('/projects', {
    method: 'POST',
    body: { title: 'Adapter round-trip', project: portableProject({ id: 'adapter-round-trip' }) },
  });
  assert.equal(created.response.status, 201);
  const opened = await call(`/projects/${created.payload.project.id}`);
  assert.equal(opened.payload.project.document.id, 'adapter-round-trip');
  const denied = await call(`/projects/${created.payload.project.id}`, {
    method: 'DELETE',
    body: { baseRevision: 1, confirmation: 'DELETE' },
  });
  assert.equal(denied.response.status, 403);
  assert.equal(denied.payload.error.code, 'forbidden');
});

test('Pages adapter prefers a native session and narrows Access fallback after owner bootstrap', async t => {
  const fixture = await accessFixture();
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, {
    passwordIterations: 1,
    now: () => '2026-08-01T00:00:00.000Z',
  });
  const worker = await accountStore.createAccount({
    username: 'workshop',
    displayName: 'Workshop',
    role: 'worker',
    temporaryPassword: 'temporary-passphrase',
  });
  const temporaryLogin = await accountStore.verifyLogin({
    username: worker.username,
    password: 'temporary-passphrase',
  });
  await accountStore.changePassword({
    accountId: worker.id,
    newPassword: 'personal-passphrase-456',
    expectedGeneration: temporaryLogin.observedGeneration,
  });
  const verified = await accountStore.verifyLogin({
    username: worker.username,
    password: 'personal-passphrase-456',
  });
  const nativeSession = await accountStore.createSession(worker.id, {
    expectedGeneration: verified.observedGeneration,
  });
  const env = { ...ACCESS_ENV, PROJECTS_DB: db, PROJECT_BLOBS: bucket };
  const accessOwnerJwt = await fixture.token({ email: 'owner@example.test' });

  const native = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/session', {
      headers: {
        cookie: `__Host-lightweaver_session=${nativeSession.token}`,
        'Cf-Access-Jwt-Assertion': accessOwnerJwt,
      },
    }),
    env,
    params: {},
  }, { accountStore, jwks: fixture.jwks });
  assert.equal(native.status, 200);
  assert.deepEqual((await native.json()).session, {
    username: 'workshop',
    displayName: 'Workshop',
    role: 'worker',
    mustChangePassword: false,
  });

  const bootstrap = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/accounts/bootstrap', {
      method: 'POST',
      headers: {
        origin: 'https://led.mandalacodes.com',
        'content-type': 'application/json',
        'Cf-Access-Jwt-Assertion': accessOwnerJwt,
      },
      body: JSON.stringify({
        username: 'owner',
        displayName: 'Studio Owner',
        temporaryPassword: 'temporary-passphrase',
      }),
    }),
    env,
    params: {},
  }, { accountStore, jwks: fixture.jwks });
  assert.equal(bootstrap.status, 201);
  assert.equal((await bootstrap.json()).account.role, 'owner');

  const legacyWorker = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/session', {
      headers: { 'Cf-Access-Jwt-Assertion': await fixture.token() },
    }),
    env,
    params: {},
  }, { accountStore, jwks: fixture.jwks });
  assert.equal(legacyWorker.status, 401);

  const legacyOwner = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/session', {
      headers: { 'Cf-Access-Jwt-Assertion': accessOwnerJwt },
    }),
    env,
    params: {},
  }, { accountStore, jwks: fixture.jwks });
  assert.equal(legacyOwner.status, 200);
  assert.deepEqual((await legacyOwner.json()).session, {
    email: 'owner@example.test',
    role: 'owner',
  });
});

function wrapStatement(statement, sql, prepared) {
  return {
    __statement: statement,
    bind(...values) {
      prepared.push({ sql, values });
      return wrapStatement(statement.bind(...values), sql, prepared);
    },
    first: (...args) => statement.first(...args),
    all: (...args) => statement.all(...args),
    run: (...args) => statement.run(...args),
    raw: (...args) => statement.raw(...args),
  };
}

function parameterLimitedStatement(statement, limit = 100) {
  return {
    __statement: statement,
    bind(...values) {
      if (values.length > limit) {
        throw new Error(`D1_ERROR: too many SQL variables (${values.length} > ${limit})`);
      }
      return parameterLimitedStatement(statement.bind(...values), limit);
    },
    first: (...args) => statement.first(...args),
    all: (...args) => statement.all(...args),
    run: (...args) => statement.run(...args),
    raw: (...args) => statement.raw(...args),
  };
}

function recordingBindings(db, bucket) {
  const events = [];
  const prepared = [];
  const PROJECTS_DB = {
    prepare(sql) {
      return wrapStatement(db.prepare(sql), sql, prepared);
    },
    async batch(statements) {
      events.push('d1:batch');
      return db.batch(statements.map(statement => statement.__statement || statement));
    },
  };
  const PROJECT_BLOBS = {
    async put(key, value, options) {
      events.push(`r2:put:${key}`);
      return bucket.put(key, value, options);
    },
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    async delete(key) {
      events.push(`r2:delete:${Array.isArray(key) ? key.join(',') : key}`);
      return bucket.delete(key);
    },
  };
  return { env: { PROJECTS_DB, PROJECT_BLOBS }, events, prepared };
}

async function localBindings() {
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15',
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'],
    r2Buckets: ['PROJECT_BLOBS'],
  });
  const db = await mf.getD1Database('PROJECTS_DB');
  const bucket = await mf.getR2Bucket('PROJECT_BLOBS');
  for (const migrationName of [
    '0001_cloud_project_library.sql',
    '0002_account_access.sql',
    '0003_account_session_generation.sql',
    '0004_studio_passwordless.sql',
    '0005_mandala_account_link.sql',
    '0006_project_bound_card.sql',
    '0007_project_summary.sql',
    '0008_account_cards.sql',
    '0009_project_shares.sql',
    '0010_artworks.sql',
    '0011_artwork_registry_code.sql',
    '0012_account_staff_list.sql',
    '0013_place_scenes.sql',
    '0014_artwork_links.sql',
    '0015_artwork_card_place.sql',
    '0016_artwork_reports.sql',
    '0017_piece_checks.sql',
    '0018_studio_access_requests.sql',
    '0019_studio_admin.sql',
    '0020_studio_access_links.sql',
    '0021_owner_sets.sql',
    '0022_place_links.sql',
    '0023_daily_check.sql',
  ]) {
    const migration = await readFile(new URL(`../migrations/${migrationName}`, import.meta.url), 'utf8');
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  return { mf, db, bucket };
}

test('D1 assignment races create one reusable customer draft and clean the losing R2 object', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const bindings = recordingBindings(db, bucket);
  const store = createD1R2LibraryStore(bindings.env);
  assert.equal(typeof store.assignCustomerProject, 'function');
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const ownerAccount = await accountStore.createAccount({
    username: 'draft-owner', displayName: 'Draft Owner', role: 'owner',
    temporaryPassword: 'temporary-passphrase',
  });
  const customerAccount = await accountStore.createAccount({
    username: 'draft-customer', displayName: 'Draft Customer', role: 'customer',
    temporaryPassword: 'temporary-passphrase',
  });
  const owner = {
    accountId: ownerAccount.id, role: 'owner', email: 'Draft Owner (draft-owner)',
    subject: `account:${ownerAccount.id}`,
  };
  const customer = {
    accountId: customerAccount.id, role: 'customer', email: 'Draft Customer (draft-customer)',
    subject: `account:${customerAccount.id}`,
  };
  const official = await store.createProject({
    title: 'Official Race', project: portableProject({ id: 'official-race' }),
    actor: owner, idempotencyKey: 'assignment-official',
  });

  const settled = await Promise.allSettled([
    store.assignCustomerProject({
      targetAccount: customerAccount, projectId: official.id, actor: owner,
      idempotencyKey: 'assignment-race-a',
    }),
    store.assignCustomerProject({
      targetAccount: customerAccount, projectId: official.id, actor: owner,
      idempotencyKey: 'assignment-race-b',
    }),
  ]);
  assert.deepEqual(settled.map(result => result.status), ['fulfilled', 'fulfilled']);
  const draftIds = settled.map(result => result.value.assignment.draftProjectId);
  assert.equal(new Set(draftIds).size, 1);
  assert.equal(await db.prepare(
    'SELECT COUNT(*) AS count FROM projects WHERE draft_of_project_id = ? AND draft_owner_account_id = ?',
  ).bind(official.id, customerAccount.id).first('count'), 1);
  assert.equal(await db.prepare(
    'SELECT COUNT(*) AS count FROM project_assignments WHERE customer_account_id = ? AND project_id = ?',
  ).bind(customerAccount.id, official.id).first('count'), 1);
  assert.equal((await bucket.list()).objects.length, 2);
  assert.equal(bindings.events.some(event => event.startsWith('r2:delete:projects/')), true);

  const customerList = await store.listProjects({ state: 'active', identity: customer });
  assert.deepEqual(customerList.map(project => project.id), [draftIds[0]]);
  const ownerList = await store.listProjects({ state: 'active', identity: owner });
  assert.deepEqual(ownerList.map(project => project.id), [official.id]);
  assert.equal(ownerList[0].createdBy, 'Draft Owner (draft-owner)');
  const opened = await store.readProject({ id: draftIds[0], identity: customer });
  const updated = await store.updateProject({
    id: draftIds[0], baseRevision: 1,
    project: portableProject({ id: opened.embeddedProjectId, brightness: 0.4 }),
    actor: customer, idempotencyKey: 'customer-draft-update',
  });
  const customerHistory = await store.listRevisions({ id: draftIds[0], identity: customer });
  assert.equal(customerHistory.every(revision => !('editor' in revision)), true);
  assert.doesNotMatch(
    JSON.stringify({ customerList, opened, updated, customerHistory }),
    /Draft Owner|draft-owner|Draft Customer|draft-customer/,
  );
  assert.equal((await store.readProject({ id: official.id, identity: owner })).revision, 1);

  const restored = await store.restoreRevision({
    id: draftIds[0], revision: 1, baseRevision: 2,
    actor: customer, idempotencyKey: 'customer-draft-restore',
  });
  assert.equal(restored.revision, 3);
  assert.equal('createdBy' in restored, false);
  assert.equal('lastEditor' in restored, false);
  assert.deepEqual((await store.readProject({ id: draftIds[0], identity: customer })).document, opened.document);
  assert.deepEqual((await store.listRevisions({ id: draftIds[0], identity: customer })).map(item => item.revision), [3, 2, 1]);
  assert.equal((await store.readProject({ id: official.id, identity: owner })).revision, 1);

  const racingDb = {
    prepare: query => db.prepare(query),
    batch: async statements => {
      await store.unassignCustomerProject({
        targetAccount: customerAccount, projectId: official.id, actor: owner,
        idempotencyKey: 'unassign-race-draft',
      });
      return db.batch(statements);
    },
  };
  const beforeRace = (await bucket.list()).objects.map(object => object.key);
  const racingStore = createD1R2LibraryStore({ PROJECTS_DB: racingDb, PROJECT_BLOBS: bucket });
  await assert.rejects(racingStore.restoreRevision({
    id: draftIds[0], revision: 2, baseRevision: 3,
    actor: customer, idempotencyKey: 'customer-restore-after-unassign',
  }), error => error.code === 'not_found');
  assert.deepEqual((await bucket.list()).objects.map(object => object.key), beforeRace);
  await assert.rejects(
    store.readProject({ id: draftIds[0], identity: customer }),
    error => error.code === 'not_found',
  );
  const reassigned = await store.assignCustomerProject({
    targetAccount: customerAccount, projectId: official.id, actor: owner,
    idempotencyKey: 'reassign-race-draft',
  });
  assert.equal(reassigned.assignment.draftProjectId, draftIds[0]);
  assert.equal(reassigned.assignment.project.revision, 3);

  await accountStore.setAccountStatus({ id: customerAccount.id, status: 'disabled' });
  const disabledAccount = await accountStore.getAccount(customerAccount.id);
  assert.equal((await store.listCustomerAssignments({
    targetAccount: disabledAccount, identity: owner,
  })).length, 1);
  await assert.rejects(store.assignCustomerProject({
    targetAccount: disabledAccount, projectId: official.id, actor: owner,
    idempotencyKey: 'disabled-assignment-denied',
  }), error => error.code === 'invalid_assignment');
  assert.deepEqual(await store.unassignCustomerProject({
    targetAccount: disabledAccount, projectId: official.id, actor: owner,
    idempotencyKey: 'disabled-assignment-cleanup',
  }), { unassigned: true });

  await accountStore.setAccountStatus({ id: customerAccount.id, status: 'active' });
  const activeAgain = await accountStore.getAccount(customerAccount.id);
  await store.assignCustomerProject({
    targetAccount: activeAgain, projectId: official.id, actor: owner,
    idempotencyKey: 'role-change-assignment',
  });
  await accountStore.setAccountRole({ id: customerAccount.id, role: 'worker' });
  const reRoleAccount = await accountStore.getAccount(customerAccount.id);
  assert.equal((await store.listCustomerAssignments({
    targetAccount: reRoleAccount, identity: owner,
  })).length, 1);
  assert.deepEqual(await store.unassignCustomerProject({
    targetAccount: reRoleAccount, projectId: official.id, actor: owner,
    idempotencyKey: 'role-change-assignment-cleanup',
  }), { unassigned: true });
});

test('D1 promotion preserves official identity and permanent delete cleans drafts, assignments, revisions, and R2', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  assert.equal(typeof store.promoteDraft, 'function');
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const ownerAccount = await accountStore.createAccount({
    username: 'promotion-owner', displayName: 'Promotion Owner', role: 'owner',
    temporaryPassword: 'temporary-passphrase',
  });
  const customerAccount = await accountStore.createAccount({
    username: 'promotion-customer', displayName: 'Promotion Customer', role: 'customer',
    temporaryPassword: 'temporary-passphrase',
  });
  const owner = { accountId: ownerAccount.id, role: 'owner', email: 'Promotion Owner', subject: 'owner' };
  const customer = { accountId: customerAccount.id, role: 'customer', email: 'Promotion Customer', subject: 'customer' };
  const official = await store.createProject({
    title: 'Untouched Official Title', project: portableProject({ id: 'untouched-official-id' }),
    actor: owner, idempotencyKey: 'promotion-official',
  });
  const assigned = await store.assignCustomerProject({
    targetAccount: customerAccount, projectId: official.id, actor: owner,
    idempotencyKey: 'promotion-assign',
  });
  const draftId = assigned.assignment.draftProjectId;
  await store.updateProject({
    id: draftId, baseRevision: 1,
    project: portableProject({ id: 'untouched-official-id', name: 'Customer Name', brightness: 0.17 }),
    title: 'Customer Title', actor: customer, idempotencyKey: 'promotion-draft-update',
  });

  await assert.rejects(store.promoteDraft({
    draftId, officialBaseRevision: 0, draftBaseRevision: 2,
    actor: owner, idempotencyKey: 'promotion-conflict',
  }), error => error.code === 'revision_conflict');

  await store.updateProject({
    id: draftId, baseRevision: 2,
    project: portableProject({ id: 'untouched-official-id', name: 'Later Customer Save', brightness: 0.27 }),
    title: 'Later Customer Title', actor: customer, idempotencyKey: 'promotion-concurrent-save',
  });
  await assert.rejects(store.promoteDraft({
    draftId, officialBaseRevision: 1, draftBaseRevision: 2,
    actor: owner, idempotencyKey: 'promotion-stale-draft',
  }), error => error.code === 'revision_conflict');
  assert.equal((await store.readProject({ id: official.id, identity: owner })).revision, 1);

  let injectedConcurrentSave = false;
  const racingDb = {
    prepare: (...args) => db.prepare(...args),
    async batch(statements) {
      if (!injectedConcurrentSave) {
        injectedConcurrentSave = true;
        await store.updateProject({
          id: draftId,
          baseRevision: 3,
          project: portableProject({
            id: 'untouched-official-id', name: 'Save During Promotion', brightness: 0.37,
          }),
          title: 'Save During Promotion',
          actor: customer,
          idempotencyKey: 'save-inside-promotion-window',
        });
      }
      return db.batch(statements);
    },
  };
  const racingStore = createD1R2LibraryStore({ PROJECTS_DB: racingDb, PROJECT_BLOBS: bucket });
  await assert.rejects(racingStore.promoteDraft({
    draftId, officialBaseRevision: 1, draftBaseRevision: 3,
    actor: owner, idempotencyKey: 'promotion-raced-draft',
  }), error => error.code === 'revision_conflict');
  assert.equal((await store.readProject({ id: official.id, identity: owner })).revision, 1);

  const promoted = await store.promoteDraft({
    draftId, officialBaseRevision: 1, draftBaseRevision: 4,
    actor: owner, idempotencyKey: 'promotion-success',
  });
  assert.equal(promoted.revision, 2);
  assert.equal(promoted.title, 'Untouched Official Title');
  assert.equal(promoted.embeddedProjectId, 'untouched-official-id');
  const opened = await store.readProject({ id: official.id, identity: owner });
  assert.equal(opened.document.id, 'untouched-official-id');
  assert.equal(opened.document.name, 'Untouched Official Title');
  assert.equal(opened.document.pattern.masterBrightness, 0.37);
  assert.deepEqual(
    (await store.listRevisions({ id: official.id, identity: owner })).map(revision => revision.revision),
    [2, 1],
  );
  assert.equal((await bucket.list()).objects.length, 6);

  await assert.rejects(store.promoteDraft({
    draftId, officialBaseRevision: 2, draftBaseRevision: 4,
    actor: owner, idempotencyKey: 'promotion-success',
  }), error => error.code === 'idempotency_conflict');

  assert.deepEqual(await store.deleteProject({
    id: official.id, baseRevision: 2, actor: owner, idempotencyKey: 'delete-official-and-drafts',
  }), { deleted: true });
  assert.equal(await db.prepare('SELECT COUNT(*) AS count FROM projects').first('count'), 0);
  assert.equal(await db.prepare('SELECT COUNT(*) AS count FROM project_revisions').first('count'), 0);
  assert.equal(await db.prepare('SELECT COUNT(*) AS count FROM project_assignments').first('count'), 0);
  // The documents wait in Recently deleted, and erasing takes every one.
  assert.equal((await bucket.list({ prefix: 'deleted-projects/' })).objects.length, 1);
  await store.recovery.eraseDeletedNow({ id: official.id, identity: owner });
  assert.equal((await bucket.list()).objects.length, 0);
});

test('D1/R2 store writes immutable private bodies before atomic metadata and cleans the losing optimistic write', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const bindings = recordingBindings(db, bucket);
  const store = createD1R2LibraryStore(bindings.env, {
    maxBytes: 1024 * 1024,
    now: () => '2026-08-01T00:00:00.000Z',
  });
  const actor = { email: 'worker@example.test', role: 'worker', subject: 'worker-1' };
  const title = "Parameterized '); DROP TABLE projects; --";

  const created = await store.createProject({
    title,
    project: portableProject(),
    actor,
    idempotencyKey: 'create-once',
  });
  assert.equal(created.revision, 1);
  assert.equal(created.title, title);
  assert.equal('objectKey' in created, false);
  assert.doesNotMatch(JSON.stringify(created), /r2:|https?:\/\//);
  assert.match(bindings.events[0], /^r2:put:projects\//);
  assert.equal(bindings.events[1], 'd1:batch');
  assert.equal(bindings.prepared.some(entry => entry.sql.includes(title)), false);
  assert.equal(bindings.prepared.some(entry => entry.values.includes(title)), true);

  const contenders = await Promise.allSettled([
    store.updateProject({
      id: created.id,
      baseRevision: 1,
      project: portableProject({ brightness: 0.2 }),
      actor,
      idempotencyKey: 'update-a',
    }),
    store.updateProject({
      id: created.id,
      baseRevision: 1,
      project: portableProject({ brightness: 0.8 }),
      actor,
      idempotencyKey: 'update-b',
    }),
  ]);
  assert.deepEqual(contenders.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  const rejected = contenders.find(result => result.status === 'rejected');
  assert.equal(rejected.reason.code, 'revision_conflict');
  assert.equal(bindings.events.some(event => event.startsWith('r2:delete:projects/')), true);

  const objectsAfterRace = await bucket.list({ prefix: `projects/${created.id}/` });
  assert.equal(objectsAfterRace.objects.length, 2);
  assert.equal(objectsAfterRace.objects.every(object => !/^https?:/.test(object.key)), true);

  const head = await store.readProject({ id: created.id, identity: actor });
  assert.equal(head.revision, 2);
  assert.equal(head.document.id, 'lwproj-cloud');

  const archived = await store.setArchived({
    id: created.id,
    archived: true,
    baseRevision: 2,
    actor,
    idempotencyKey: 'archive-once',
  });
  const unarchived = await store.setArchived({
    id: created.id,
    archived: false,
    baseRevision: 3,
    actor,
    idempotencyKey: 'unarchive-once',
  });
  assert.equal(archived.archived, true);
  assert.equal(unarchived.archived, false);
  assert.deepEqual(
    (await store.listRevisions({ id: created.id, identity: actor }))
      .map(({ revision, archived: revisionArchived }) => [revision, revisionArchived]),
    [[4, false], [3, true], [2, false], [1, false]],
  );
});

test('an ambiguous commit-then-throw keeps committed R2 references readable', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let committedBatches = 0;
  const ambiguousDb = {
    prepare: (...args) => db.prepare(...args),
    async batch(statements) {
      const result = await db.batch(statements);
      committedBatches += 1;
      if (committedBatches === 1) throw new Error('ambiguous transport failure after commit');
      return result;
    },
  };
  const store = createD1R2LibraryStore({ PROJECTS_DB: ambiguousDb, PROJECT_BLOBS: bucket });
  const actor = { email: 'worker@example.test', role: 'worker', subject: 'worker-1' };
  const created = await store.createProject({
    title: 'Committed despite transport failure',
    project: portableProject({ id: 'committed-after-throw' }),
    actor,
    idempotencyKey: 'commit-then-throw',
  });

  assert.equal(created.revision, 1);
  assert.equal((await store.readProject({ id: created.id, identity: actor })).document.id, 'committed-after-throw');
  assert.equal((await bucket.list({ prefix: `projects/${created.id}/` })).objects.length, 1);
  const mutation = await db.prepare(`
    SELECT attempt_id FROM library_mutations WHERE idempotency_key = ?
  `).bind('commit-then-throw').first();
  assert.match(mutation.attempt_id, /^[0-9a-f-]{36}$/);
});

test('large ambiguous and losing imports reconcile within D1 parameter limits', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const backup = {
    format: 'lightweaver.library-backup',
    version: 1,
    exportedAt: '2026-08-01T00:00:00.000Z',
    projects: Array.from({ length: 30 }, (_, index) => ({
      id: `large-import-${index}`,
      title: `Large import ${index}`,
      archived: false,
      currentRevision: 1,
      revisions: [{
        revision: 1,
        archived: false,
        document: portableProject({ id: `large-import-project-${index}` }),
      }],
    })),
    workspaceAssets: [],
  };
  let batchMode = 'commit-then-throw';
  const limitedDb = {
    prepare: sql => parameterLimitedStatement(db.prepare(sql)),
    async batch(statements) {
      if (batchMode === 'lose-to-competitor') {
        await db.prepare(`
          INSERT INTO library_mutations (
            idempotency_key, attempt_id, mutation_kind, actor, created_at
          ) VALUES (?, ?, ?, ?, ?)
        `).bind(
          'large-losing-import', crypto.randomUUID(), 'competing-import',
          'competitor@example.test', '2026-08-01T00:00:01.000Z',
        ).run();
        throw new Error('competing mutation committed first');
      }
      const result = await db.batch(statements.map(statement => statement.__statement || statement));
      if (batchMode === 'commit-then-throw') {
        batchMode = 'normal';
        throw new Error('ambiguous transport failure after large commit');
      }
      return result;
    },
  };
  const store = createD1R2LibraryStore({ PROJECTS_DB: limitedDb, PROJECT_BLOBS: bucket });

  assert.deepEqual(await store.importBackup({
    backup,
    actor,
    idempotencyKey: 'large-ambiguous-import',
  }), { projectsCreated: 30, assetsCreated: 0 });
  assert.equal((await bucket.list()).objects.length, 30);
  for (let index = 0; index < 30; index += 1) {
    const opened = await store.readProject({ id: `large-import-${index}`, identity: actor });
    assert.equal(opened.document.id, `large-import-project-${index}`);
  }

  batchMode = 'lose-to-competitor';
  await assert.rejects(
    store.importBackup({ backup, actor, idempotencyKey: 'large-losing-import' }),
    error => error.code === 'idempotency_conflict',
  );
  assert.equal((await bucket.list()).objects.length, 30);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM projects').first('count')), 30);
});

test('D1/R2 store implements assets, duplicate, restore, backup/import, deletion, and atomic idempotency', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const { env } = recordingBindings(db, bucket);
  const store = createD1R2LibraryStore(env, { maxBytes: 1024 * 1024 });
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };

  const sameKey = await Promise.allSettled([
    store.createProject({
      title: 'First', project: portableProject({ id: 'same-key-a' }), actor, idempotencyKey: 'same-key',
    }),
    store.createProject({
      title: 'Second', project: portableProject({ id: 'same-key-b' }), actor, idempotencyKey: 'same-key',
    }),
  ]);
  assert.deepEqual(sameKey.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(sameKey.find(result => result.status === 'rejected').reason.code, 'idempotency_conflict');

  const original = sameKey.find(result => result.status === 'fulfilled').value;
  const duplicate = await store.duplicateProject({
    id: original.id, title: 'Independent copy', actor, idempotencyKey: 'duplicate',
  });
  assert.notEqual(duplicate.embeddedProjectId, original.embeddedProjectId);

  const restored = await store.restoreRevision({
    id: original.id, revision: 1, baseRevision: 1, actor, idempotencyKey: 'restore-head',
  });
  assert.equal(restored.revision, 2);
  // A restore brings back that revision's name, and the library title follows.
  assert.equal(restored.title, 'Cloud Project');

  const firstAsset = await store.writeAsset({
    kind: 'custom-patterns', value: { patterns: [{ id: 'wave' }] }, baseRevision: 0,
    actor, idempotencyKey: 'asset-1',
  });
  assert.equal(firstAsset.revision, 1);
  assert.deepEqual((await store.readAsset({ kind: 'custom-patterns', identity: actor })).value, {
    patterns: [{ id: 'wave' }],
  });

  const backup = await store.exportBackup({ identity: actor });
  assert.equal(backup.projects.length, 2);
  assert.equal(backup.workspaceAssets.length, 1);
  assert.doesNotMatch(JSON.stringify(backup), /owner@example\.test|object_key|projects\//);

  const imported = await store.importBackup({ backup, actor, idempotencyKey: 'import-1' });
  assert.deepEqual(imported, { projectsCreated: 2, assetsCreated: 1 });
  assert.equal((await store.listProjects({ state: 'active', identity: actor })).length, 4);

  assert.deepEqual(await store.deleteProject({
    id: duplicate.id, baseRevision: 1, actor, idempotencyKey: 'delete-copy',
  }), { deleted: true });
  await assert.rejects(store.readProject({ id: duplicate.id, identity: actor }), error => error.code === 'not_found');
  assert.equal((await bucket.list()).objects.every(object => !object.key.includes('http')), true);
});

test('delete removes every row at once, and erasing removes every immutable R2 body', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const created = await store.createProject({
    title: 'Delete completely',
    project: portableProject({ id: 'delete-completely' }),
    actor,
    idempotencyKey: 'delete-create',
  });
  await store.updateProject({
    id: created.id,
    baseRevision: 1,
    project: portableProject({ id: 'delete-completely', brightness: 0.5 }),
    actor,
    idempotencyKey: 'delete-update',
  });
  await store.restoreRevision({
    id: created.id,
    revision: 1,
    baseRevision: 2,
    actor,
    idempotencyKey: 'delete-restore',
  });
  assert.equal((await bucket.list({ prefix: `projects/${created.id}/` })).objects.length, 3);

  assert.deepEqual(await store.deleteProject({
    id: created.id,
    baseRevision: 3,
    actor,
    idempotencyKey: 'delete-final',
  }), { deleted: true });
  assert.equal(await db.prepare('SELECT id FROM projects WHERE id = ?').bind(created.id).first(), null);
  assert.equal(
    await db.prepare('SELECT COUNT(*) AS count FROM project_revisions WHERE project_id = ?')
      .bind(created.id).first('count'),
    0,
  );
  assert.equal((await bucket.list({ prefix: `projects/${created.id}/` })).objects.length, 3);
  await store.recovery.eraseDeletedNow({ id: created.id, identity: actor });
  assert.equal((await bucket.list()).objects.length, 0);
  assert.ok(await db.prepare(
    'SELECT idempotency_key FROM library_mutations WHERE idempotency_key = ?',
  ).bind('delete-final').first());
});

test('a delete that cannot keep its way back returns a safe router failure and preserves project metadata', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const failingBucket = {
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    delete: (...args) => bucket.delete(...args),
    async put(key, ...args) {
      if (key.startsWith('deleted-projects/')) throw new Error('private storage failure with secret details');
      return bucket.put(key, ...args);
    },
  };
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: failingBucket });
  const identity = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const created = await store.createProject({
    title: 'Delete must fail closed',
    project: portableProject({ id: 'delete-fails-closed' }),
    actor: identity,
    idempotencyKey: 'failed-delete-create',
  });
  const response = await handleLibraryRequest({
    request: new Request(`https://led.mandalacodes.com/api/library/projects/${created.id}`, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        origin: 'https://led.mandalacodes.com',
        'x-lightweaver-request': 'failed-delete-request',
      },
      body: JSON.stringify({ baseRevision: 1, confirmation: 'DELETE' }),
    }),
    identity,
    store,
  });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(payload.error.code, 'internal_error');
  assert.equal('deleted' in payload, false);
  assert.doesNotMatch(JSON.stringify(payload), /secret details|delete-fails-closed/);
  const tombstone = await db.prepare(
    'SELECT id, deleted_at, deletion_idempotency_key FROM projects WHERE id = ?',
  ).bind(created.id).first();
  assert.ok(tombstone.deleted_at);
  assert.equal(tombstone.deletion_idempotency_key, 'failed-delete-request');
  assert.equal(
    await db.prepare('SELECT COUNT(*) AS count FROM project_revisions WHERE project_id = ?')
      .bind(created.id).first('count'),
    1,
  );
  await assert.rejects(store.readProject({ id: created.id }), error => error.code === 'not_found');

  const retryStore = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  assert.deepEqual(await retryStore.deleteProject({
    id: created.id,
    baseRevision: 1,
    actor: identity,
    idempotencyKey: 'failed-delete-request',
  }), { deleted: true });
  assert.equal(await db.prepare('SELECT id FROM projects WHERE id = ?').bind(created.id).first(), null);
});

test('a competing same-base delete that loses the tombstone CAS never touches R2', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let deleteCalls = 0;
  let notes = 0;
  const trackingBucket = {
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    async put(key, ...args) {
      if (key.startsWith('deleted-projects/')) notes += 1;
      return bucket.put(key, ...args);
    },
    async delete(...args) {
      deleteCalls += 1;
      return bucket.delete(...args);
    },
  };
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: trackingBucket });
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const created = await store.createProject({
    title: 'Delete race',
    project: portableProject({ id: 'delete-race' }),
    actor,
    idempotencyKey: 'delete-race-create',
  });

  const settled = await Promise.allSettled([
    store.deleteProject({
      id: created.id, baseRevision: 1, actor, idempotencyKey: 'delete-race-a',
    }),
    store.deleteProject({
      id: created.id, baseRevision: 1, actor, idempotencyKey: 'delete-race-b',
    }),
  ]);
  assert.deepEqual(settled.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(settled.find(result => result.status === 'rejected').reason.code, 'revision_conflict');
  assert.equal(deleteCalls, 0);
  assert.equal(notes, 1);
});

test('failed D1 finalization leaves an unserved tombstone that the same delete can safely finish', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const setupStore = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  const created = await setupStore.createProject({
    title: 'Finalize retry',
    project: portableProject({ id: 'finalize-retry' }),
    actor,
    idempotencyKey: 'finalize-create',
  });
  let batches = 0;
  const failingDb = {
    prepare: (...args) => db.prepare(...args),
    async batch(statements) {
      batches += 1;
      if (batches === 2) throw new Error('injected final D1 failure');
      return db.batch(statements);
    },
  };
  const failingStore = createD1R2LibraryStore({ PROJECTS_DB: failingDb, PROJECT_BLOBS: bucket });
  await assert.rejects(failingStore.deleteProject({
    id: created.id,
    baseRevision: 1,
    actor,
    idempotencyKey: 'finalize-delete',
  }), /injected final D1 failure/);
  assert.equal((await bucket.list({ prefix: `projects/${created.id}/` })).objects.length, 1);
  const tombstone = await db.prepare(
    'SELECT deleted_at, deletion_idempotency_key FROM projects WHERE id = ?',
  ).bind(created.id).first();
  assert.ok(tombstone.deleted_at);
  assert.equal(tombstone.deletion_idempotency_key, 'finalize-delete');
  await assert.rejects(setupStore.readProject({ id: created.id }), error => error.code === 'not_found');

  assert.deepEqual(await setupStore.deleteProject({
    id: created.id,
    baseRevision: 1,
    actor,
    idempotencyKey: 'finalize-delete',
  }), { deleted: true });
  assert.equal(await db.prepare('SELECT id FROM projects WHERE id = ?').bind(created.id).first(), null);
});

test('a failed multi-object import best-effort removes every object written before metadata', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let puts = 0;
  const failingBucket = {
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    delete: (...args) => bucket.delete(...args),
    async put(...args) {
      puts += 1;
      if (puts === 2) throw new Error('injected R2 failure');
      return bucket.put(...args);
    },
  };
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: failingBucket });
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'owner-1' };
  const backup = {
    format: 'lightweaver.library-backup',
    version: 1,
    exportedAt: '2026-08-01T00:00:00.000Z',
    projects: [{
      id: 'import-cleanup',
      title: 'Import cleanup',
      archived: false,
      currentRevision: 2,
      revisions: [
        { revision: 1, archived: false, document: portableProject({ id: 'import-cleanup' }) },
        { revision: 2, archived: false, document: portableProject({ id: 'import-cleanup', brightness: 0.5 }) },
      ],
    }],
    workspaceAssets: [],
  };

  await assert.rejects(
    store.importBackup({ backup, actor, idempotencyKey: 'failed-import' }),
    /injected R2 failure/,
  );
  assert.equal((await bucket.list()).objects.length, 0);
});

test('oversized full-library export rejects before reading any R2 body', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const actor = { email: 'worker@example.test', role: 'worker', subject: 'worker-1' };
  const setupStore = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  await setupStore.createProject({
    title: 'Too large to export',
    project: portableProject({ id: 'too-large-to-export' }),
    actor,
    idempotencyKey: 'oversized-export-create',
  });
  let r2Reads = 0;
  const trackingBucket = {
    async get(...args) {
      r2Reads += 1;
      return bucket.get(...args);
    },
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    put: (...args) => bucket.put(...args),
    delete: (...args) => bucket.delete(...args),
  };
  const boundedStore = createD1R2LibraryStore(
    { PROJECTS_DB: db, PROJECT_BLOBS: trackingBucket },
    { maxBackupBytes: 128 },
  );
  const response = await handleLibraryRequest({
    request: new Request('https://led.mandalacodes.com/api/library/backup'),
    identity: actor,
    store: boundedStore,
  });
  const payload = await response.json();
  assert.equal(response.status, 413);
  assert.equal(payload.error.code, 'backup_too_large');
  assert.equal(r2Reads, 0);
});

test('Pages adapter applies configured full-library export bounds', async t => {
  const fixture = await accessFixture();
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const actor = { email: 'worker@example.test', role: 'worker', subject: 'worker-1' };
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  await store.createProject({
    title: 'Adapter backup bound',
    project: portableProject({ id: 'adapter-backup-bound' }),
    actor,
    idempotencyKey: 'adapter-backup-bound-create',
  });

  const response = await handleLibraryPagesRequest({
    request: new Request('https://led.mandalacodes.com/api/library/backup', {
      headers: { 'Cf-Access-Jwt-Assertion': await fixture.token() },
    }),
    env: {
      ...ACCESS_ENV,
      PROJECTS_DB: db,
      PROJECT_BLOBS: bucket,
      MAX_LIBRARY_BACKUP_BYTES: '128',
      MAX_LIBRARY_BACKUP_REVISIONS: '10000',
    },
    params: {},
  }, { jwks: fixture.jwks });

  assert.equal(response.status, 413);
  assert.equal((await response.json()).error.code, 'backup_too_large');
});

test('Wrangler applies local migrations and serves the deployed Pages catch-all without remote access', {
  timeout: 30_000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'lightweaver-cloud-bindings-'));
  const state = join(root, 'state');
  const site = join(root, 'site');
  await mkdir(site, { recursive: true });
  const fixture = await accessFixture();
  const jwt = await fixture.token();
  let child;
  try {
    const migration = await runWrangler([
      'd1', 'migrations', 'apply', 'PROJECTS_DB', '--config', 'wrangler.local.toml',
      '--local', '--persist-to', state,
    ]);
    assert.equal(migration.code, 0, `${migration.stdout}\n${migration.stderr}`);
    assert.match(`${migration.stdout}\n${migration.stderr}`, /0001_cloud_project_library\.sql/);
    assert.match(`${migration.stdout}\n${migration.stderr}`, /0004_studio_passwordless\.sql/);

    const schema = await runWrangler([
      'd1', 'execute', 'PROJECTS_DB', '--config', 'wrangler.local.toml',
      '--local', '--persist-to', state,
      '--command', "SELECT COUNT(*) AS project_tables FROM sqlite_master WHERE type='table' AND name='projects'",
      '--json',
    ]);
    assert.equal(schema.code, 0, `${schema.stdout}\n${schema.stderr}`);
    assert.equal(JSON.parse(schema.stdout)[0].results[0].project_tables, 1);

    const port = await availablePort();
    let stdout = '';
    let stderr = '';
    child = spawn(WRANGLER_BIN, [
      'pages', 'dev', site,
      '--persist-to', state,
      '--ip', '127.0.0.1',
      '--port', String(port),
      '--log-level', 'error',
      '--show-interactive-dev-session=false',
      '--d1', 'PROJECTS_DB',
      '--r2', 'PROJECT_BLOBS',
      '--binding', 'LIGHTWEAVER_LOCAL_AUTH=wrangler-pages-dev',
      '--binding', `LOCAL_ACCESS_JWKS=${JSON.stringify(fixture.jwksDocument)}`,
      '--binding', `ACCESS_TEAM_DOMAIN=${ACCESS_ENV.ACCESS_TEAM_DOMAIN}`,
      '--binding', `ACCESS_AUD=${ACCESS_ENV.ACCESS_AUD}`,
      '--binding', `OWNER_EMAILS=${ACCESS_ENV.OWNER_EMAILS}`,
    ], {
      cwd: PROJECT_DIR,
      env: { ...process.env, CI: '1', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });

    const response = await waitForResponse(
      `http://127.0.0.1:${port}/api/library/session`,
      child,
      () => `${stdout}\n${stderr}`,
    );
    const payload = await response.json();
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(payload.error.code, 'unauthenticated');
    assert.equal(child.exitCode, null);

    const authHeaders = { 'Cf-Access-Jwt-Assertion': jwt };
    const createdResponse = await fetch(`http://127.0.0.1:${port}/api/library/projects`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'content-type': 'application/json',
        origin: `http://127.0.0.1:${port}`,
        'x-lightweaver-request': 'served-create',
      },
      body: JSON.stringify({
        title: 'Served Pages project',
        project: portableProject({ id: 'served-pages-project' }),
      }),
    });
    const created = await createdResponse.json();
    assert.equal(createdResponse.status, 201);
    const projectId = created.project.id;

    const readResponse = await fetch(
      `http://127.0.0.1:${port}/api/library/projects/${projectId}`,
      { headers: authHeaders },
    );
    const opened = await readResponse.json();
    assert.equal(readResponse.status, 200);
    assert.equal(opened.project.document.id, 'served-pages-project');

    const deleteResponse = await fetch(
      `http://127.0.0.1:${port}/api/library/projects/${projectId}`,
      {
        method: 'DELETE',
        headers: {
          ...authHeaders,
          'content-type': 'application/json',
          origin: `http://127.0.0.1:${port}`,
          'x-lightweaver-request': 'served-worker-delete',
        },
        body: JSON.stringify({ baseRevision: 1, confirmation: 'DELETE' }),
      },
    );
    assert.equal(deleteResponse.status, 403);
    assert.equal((await deleteResponse.json()).error.code, 'forbidden');
  } finally {
    if (child) await stopChild(child);
    await rm(root, { recursive: true, force: true });
  }
});

test('binding config, migration, route manifest, and package scripts are local-safe and complete', async () => {
  const [routesText, migration, wrangler, localWrangler, packageText, gitignore, productionGuard] = await Promise.all([
    readFile(new URL('../public/_routes.json', import.meta.url), 'utf8'),
    readFile(new URL('../migrations/0001_cloud_project_library.sql', import.meta.url), 'utf8'),
    readFile(new URL('../wrangler.toml', import.meta.url), 'utf8'),
    readFile(new URL('../wrangler.local.toml', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readFile(new URL('../../.gitignore', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/require-cloud-library-production.mjs', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(JSON.parse(routesText), {
    version: 1,
    include: ['/api/account', '/api/account/*', '/api/library', '/api/library/*', '/api/handoff', '/api/handoff/*', '/api/piece', '/api/piece/*', '/api/help', '/api/help/*', '/api/firmware/update-grant', '/api/owner/studio'],
    exclude: [],
  });

  for (const table of ['projects', 'project_revisions', 'asset_heads', 'asset_revisions', 'library_imports']) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`, 'i'));
  }
  assert.match(migration, /UNIQUE\s*\(project_id,\s*revision\)/i);
  assert.match(migration, /UNIQUE\s*\(asset_kind,\s*revision\)/i);
  assert.match(migration, /archived[^,\n]*NOT NULL/i);
  assert.match(migration, /deleted_at/i);
  assert.match(migration, /deletion_idempotency_key\s+TEXT\s+UNIQUE/i);
  assert.match(migration, /attempt_id\s+TEXT\s+NOT NULL\s+UNIQUE/i);
  assert.doesNotMatch(wrangler, /PROJECTS_DB|PROJECT_BLOBS|ACCESS_TEAM_DOMAIN|ACCESS_AUD|OWNER_EMAILS/);
  assert.match(localWrangler, /binding\s*=\s*"PROJECTS_DB"/);
  assert.match(localWrangler, /binding\s*=\s*"PROJECT_BLOBS"/);
  assert.doesNotMatch(localWrangler, /ACCESS_TEAM_DOMAIN\s*=\s*""|ACCESS_AUD\s*=\s*""|OWNER_EMAILS\s*=\s*""/);
  assert.doesNotMatch(wrangler, /LOCAL_ACCESS_JWKS|LIGHTWEAVER_LOCAL_AUTH/);
  assert.doesNotMatch(wrangler, /database_id\s*=|preview_database_id\s*=/);

  const pkg = JSON.parse(packageText);
  assert.match(pkg.scripts['test:projects'], /library-api\.test\.js/);
  assert.match(pkg.scripts['test:projects'], /cloud-bindings\.mjs/);
  assert.equal(pkg.scripts['test:cloud-bindings'], 'node tests/cloud-bindings.mjs');
  assert.match(pkg.scripts['build:functions'] || '', /^mkdir -p \.pages\/functions-build && wrangler pages functions build /);
  assert.match(pkg.scripts['build:functions'] || '', /--output-routes-path \.pages\/functions-build\/_routes\.json/);
  assert.equal(pkg.scripts['deploy:pages'], 'node scripts/deploy-pages-production.mjs');
  for (const required of [
    'LIGHTWEAVER_NATIVE_AUTH_READY',
    'LIGHTWEAVER_PRODUCTION_LIBRARY_READY',
    'PROJECTS_DB_DATABASE_ID',
    'PROJECTS_DB_DATABASE_NAME',
    'PROJECT_BLOBS_BUCKET_NAME',
    'ACCESS_TEAM_DOMAIN',
    'ACCESS_AUD',
    'OWNER_EMAILS',
    'MAX_LIBRARY_BODY_BYTES',
    'MAX_LIBRARY_BACKUP_BYTES',
    'MAX_LIBRARY_BACKUP_REVISIONS',
  ]) assert.match(productionGuard, new RegExp(required));
  assert.match(gitignore, /\.wrangler/);
  assert.match(gitignore, /\.dev\.vars/);
  assert.match(gitignore, /\.env/);
});

test('production deploy guard fails closed without real library configuration', async () => {
  const guard = join(PROJECT_DIR, 'scripts', 'require-cloud-library-production.mjs');
  const child = spawn(process.execPath, [guard], {
    cwd: PROJECT_DIR,
    env: {
      PATH: process.env.PATH,
      PROJECTS_DB_DATABASE_ID: '',
      PROJECT_BLOBS_BUCKET_NAME: '',
      ACCESS_TEAM_DOMAIN: '',
      ACCESS_AUD: '',
      OWNER_EMAILS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const [code] = await once(child, 'close');

  assert.equal(code, 1);
  assert.match(stderr, /production deployment is blocked/i);
  assert.match(stderr, /PROJECTS_DB_DATABASE_ID/);
  assert.match(stderr, /LIGHTWEAVER_PRODUCTION_LIBRARY_READY=confirmed/);
});

test('production deploy gives Wrangler a complete generated config and cleans it afterward', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lightweaver-production-deploy-'));
  const bin = join(root, 'bin');
  const wranglerRecord = join(root, 'wrangler-record.json');
  const npmRecord = join(root, 'npm-record.jsonl');
  await mkdir(bin, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const wranglerStub = join(bin, 'wrangler');
  await writeFile(wranglerStub, `#!/usr/bin/env node
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
const redirectPath = join(process.cwd(), '.wrangler', 'deploy', 'config.json');
const record = { args: process.argv.slice(2), redirectPath };
try {
  const redirect = JSON.parse(await readFile(redirectPath, 'utf8'));
  const configPath = isAbsolute(redirect.configPath)
    ? redirect.configPath
    : resolve(dirname(redirectPath), redirect.configPath);
  record.configPath = configPath;
  record.config = await readFile(configPath, 'utf8');
  record.configMode = (await stat(configPath)).mode & 0o777;
} catch (error) {
  record.redirectError = error.code || error.message;
}
await writeFile(process.env.LIGHTWEAVER_WRANGLER_RECORD, JSON.stringify(record));
`);
  const npmStub = join(bin, 'npm');
  await writeFile(npmStub, `#!/usr/bin/env node
import { appendFile } from 'node:fs/promises';
await appendFile(process.env.LIGHTWEAVER_NPM_RECORD, JSON.stringify(process.argv.slice(2)) + '\\n');
`);
  await Promise.all([chmod(wranglerStub, 0o755), chmod(npmStub, 0o755)]);

  const packageText = await readFile(new URL('../package.json', import.meta.url), 'utf8');
  const command = JSON.parse(packageText).scripts['deploy:pages'];
  const child = spawn('/bin/sh', ['-c', command], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      LIGHTWEAVER_WRANGLER_RECORD: wranglerRecord,
      LIGHTWEAVER_NPM_RECORD: npmRecord,
      LIGHTWEAVER_PRODUCTION_LIBRARY_READY: 'confirmed',
      PROJECTS_DB_DATABASE_ID: '123e4567-e89b-42d3-a456-426614174000',
      PROJECTS_DB_DATABASE_NAME: 'lightweaver-projects-production',
      PROJECT_BLOBS_BUCKET_NAME: 'lightweaver-projects-production',
      ACCESS_TEAM_DOMAIN: 'https://lightweaver.cloudflareaccess.com',
      ACCESS_AUD: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      OWNER_EMAILS: 'owner@example.com,second-owner@example.com',
      MAX_LIBRARY_BODY_BYTES: '2097152',
      MAX_LIBRARY_BACKUP_BYTES: '8388608',
      MAX_LIBRARY_BACKUP_REVISIONS: '10000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, output);

  const record = JSON.parse(await readFile(wranglerRecord, 'utf8'));
  assert.deepEqual(record.args, [
    'pages', 'deploy', '.pages/lightweaver', '--project-name', 'lightweaver', '--branch', 'main',
  ]);
  assert.equal(record.redirectError, undefined);
  assert.equal(record.configMode, 0o600);
  assert.match(record.config, /binding\s*=\s*"PROJECTS_DB"/);
  assert.match(record.config, /database_name\s*=\s*"lightweaver-projects-production"/);
  assert.match(record.config, /database_id\s*=\s*"123e4567-e89b-42d3-a456-426614174000"/);
  assert.match(record.config, /binding\s*=\s*"PROJECT_BLOBS"/);
  assert.match(record.config, /bucket_name\s*=\s*"lightweaver-projects-production"/);
  assert.match(record.config, /ACCESS_TEAM_DOMAIN\s*=\s*"https:\/\/lightweaver\.cloudflareaccess\.com"/);
  assert.match(record.config, /ACCESS_AUD\s*=\s*"[0-9a-f]{64}"/);
  assert.match(record.config, /OWNER_EMAILS\s*=\s*"owner@example\.com,second-owner@example\.com"/);
  assert.match(record.config, /MAX_LIBRARY_BODY_BYTES\s*=\s*"2097152"/);
  assert.match(record.config, /MAX_LIBRARY_BACKUP_BYTES\s*=\s*"8388608"/);
  assert.match(record.config, /MAX_LIBRARY_BACKUP_REVISIONS\s*=\s*"10000"/);
  assert.doesNotMatch(record.config, /LIGHTWEAVER_LOCAL_AUTH|LOCAL_ACCESS_JWKS/);

  const npmCalls = (await readFile(npmRecord, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(npmCalls, [['run', 'build'], ['run', 'stage:pages'], ['run', 'verify:pages']]);
  await assert.rejects(access(record.redirectPath), error => error.code === 'ENOENT');
  await assert.rejects(access(record.configPath), error => error.code === 'ENOENT');
});

test('D1 stores the bound card id on create, update and restore, and never copies it on duplicate', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const store = createD1R2LibraryStore(recordingBindings(db, bucket).env);
  const actor = { role: 'worker', email: 'worker@example.test', subject: 'worker' };
  const doc = (cardId) => ({
    version: 3, id: 'lwproj-bound', name: 'Bound',
    layout: { strips: [], starterPending: false, viewBox: '0 0 640 400' },
    pattern: { activePatternId: 'aurora', masterBrightness: 1 }, show: {}, live: {}, devices: {},
    ...(cardId ? { cardBinding: { cardId, projectRevision: 1, at: 1 } } : {}),
  });
  const created = await store.createProject({
    title: 'Bound', project: doc('lw-b0fe81f61b44'), actor, idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(created.boundCardId, 'lw-b0fe81f61b44');
  assert.equal(created.boundCardRevision, 1);
  const row = await db.prepare('SELECT bound_card_id FROM projects WHERE id = ?').bind(created.id).first();
  assert.equal(row.bound_card_id, 'lw-b0fe81f61b44');
  const copy = await store.duplicateProject({ id: created.id, actor, idempotencyKey: crypto.randomUUID() });
  assert.equal(copy.boundCardId, null);
  const updated = await store.updateProject({
    id: created.id, project: doc('lw-aaaaaaaaaaaa'), baseRevision: 1, actor, idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(updated.boundCardId, 'lw-aaaaaaaaaaaa');
  const restored = await store.restoreRevision({
    id: created.id, revision: 1, baseRevision: 2, actor, idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(restored.boundCardId, 'lw-b0fe81f61b44');
  const listed = await store.listProjects({ identity: actor });
  assert.equal(listed.find(p => p.id === created.id).boundCardId, 'lw-b0fe81f61b44');
});

test('D1 account cards upsert in place, stay per account, forget, and keep the 64 newest', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let tick = 0;
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket }, {
    now: () => new Date(Date.UTC(2026, 11, 1, 0, 0, tick++)).toISOString(),
  });
  const mine = { accountId: 'acct-a', role: 'customer', subject: 'account:acct-a' };
  const other = { accountId: 'acct-b', role: 'customer', subject: 'account:acct-b' };
  const card = {
    name: 'Hall', hostname: 'lightweaver.local', address: '192.168.18.70', firmwareVersion: '1.2.20',
    buildNumber: 1900, projectId: 'lwproj-hall', projectTitle: 'Hallway',
  };
  const first = await store.saveAccountCard({ identity: mine, cardId: 'lw-b0fe81f61b44', card });
  assert.equal(first.address, '192.168.18.70');
  const again = await store.saveAccountCard({
    identity: mine, cardId: 'lw-b0fe81f61b44', card: { ...card, address: '192.168.18.71', name: null },
  });
  assert.equal(again.createdAt, first.createdAt);
  assert.equal(again.address, '192.168.18.71');
  assert.equal(again.name, null);
  assert.equal((await store.listAccountCards({ identity: mine })).length, 1);
  assert.deepEqual(await store.listAccountCards({ identity: other }), []);
  await store.forgetAccountCard({ identity: other, cardId: 'lw-b0fe81f61b44' });
  assert.equal((await store.listAccountCards({ identity: mine })).length, 1);
  await store.forgetAccountCard({ identity: mine, cardId: 'lw-b0fe81f61b44' });
  assert.deepEqual(await store.listAccountCards({ identity: mine }), []);

  const blank = { name: null, hostname: null, address: null, firmwareVersion: null, buildNumber: null, projectId: null, projectTitle: null };
  const id = n => `lw-${n.toString(16).padStart(12, '0')}`;
  for (let n = 0; n < 66; n += 1) {
    await store.saveAccountCard({ identity: mine, cardId: id(n), card: blank });
  }
  const kept = await store.listAccountCards({ identity: mine });
  assert.equal(kept.length, 64);
  assert.equal(kept[0].cardId, id(65));
  assert.equal(kept.some(row => row.cardId === id(0) || row.cardId === id(1)), false);
  const count = await db.prepare('SELECT COUNT(*) AS n FROM account_cards WHERE account_id = ?').bind('acct-a').first();
  assert.equal(count.n, 64);
});

test('D1 artworks: places, cards, grants, publish, read-published, report and cleanup run on real SQL', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let tick = 0;
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket }, {
    now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, tick++)).toISOString(),
  });
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const ownerAccount = await accountStore.createAccount({
    username: 'art-owner', displayName: 'Art Owner', role: 'owner', temporaryPassword: 'temporary-passphrase',
  });
  const keeperAccount = await accountStore.createAccount({
    username: 'art-keeper', displayName: 'Art Keeper', role: 'customer', temporaryPassword: 'temporary-passphrase',
  });
  const strangerAccount = await accountStore.createAccount({
    username: 'art-stranger', displayName: 'Art Stranger', role: 'customer', temporaryPassword: 'temporary-passphrase',
  });
  const owner = { accountId: ownerAccount.id, role: 'owner', email: 'Art Owner', subject: 'owner' };
  const worker = { role: 'worker', email: 'worker@example.test', subject: 'worker' };
  const keeper = { accountId: keeperAccount.id, role: 'customer', email: 'Art Keeper', subject: 'keeper' };
  const stranger = { accountId: strangerAccount.id, role: 'customer', email: 'Art Stranger', subject: 'stranger' };
  const key = () => crypto.randomUUID();
  const project = await store.createProject({
    title: 'Austin piece', project: portableProject({ id: 'lwproj-art' }), actor: owner, idempotencyKey: key(),
  });

  const place = await store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  // A worker may add a place; a customer may not, and a worker may not change one.
  await assert.rejects(store.createPlace({ place: { name: 'No' }, actor: keeper, idempotencyKey: key() }), e => e.code === 'forbidden');
  await assert.rejects(store.updatePlace({ id: place.id, place: { name: 'No' }, actor: worker, idempotencyKey: key() }), e => e.code === 'forbidden');
  const helperPlace = await store.createPlace({ place: { name: 'Helper made' }, actor: worker, idempotencyKey: key() });
  const helperPiece = await store.createArtwork({
    artwork: { name: 'Found', placeId: helperPlace.id, projectId: project.id, cardId: 'lw-0123456789ab', cardAddress: '192.168.1.40' },
    actor: worker, idempotencyKey: key(),
  });
  assert.equal(helperPiece.cardAddress, '192.168.1.40');
  await assert.rejects(store.deleteArtwork({ id: helperPiece.id, actor: worker, idempotencyKey: key() }), e => e.code === 'forbidden');
  await store.deleteArtwork({ id: helperPiece.id, actor: owner, idempotencyKey: key() });
  await store.deletePlace({ id: helperPlace.id, actor: owner, idempotencyKey: key() });
  const artwork = await store.createArtwork({
    artwork: { name: 'Hall', placeId: place.id, projectId: project.id, cardId: 'lw-b0fe81f61b44' },
    actor: owner, idempotencyKey: key(),
  });
  assert.equal(artwork.projectTitle, 'Austin piece');
  assert.equal(artwork.latestRevision, 1);
  await assert.rejects(store.createArtwork({
    artwork: { name: 'Twin', placeId: place.id, projectId: project.id, cardId: 'lw-b0fe81f61b44' },
    actor: owner, idempotencyKey: key(),
  }), e => e.code === 'card_in_use');
  // The partial unique index also guards a direct insert, and allows many empty cards.
  await assert.rejects(db.prepare(`
    INSERT INTO artworks (id, name, place_id, project_id, card_id, created_at, updated_at)
    VALUES ('x', 'x', ?, ?, 'lw-b0fe81f61b44', 't', 't')
  `).bind(place.id, project.id).run());
  await assert.rejects(db.prepare(`
    INSERT INTO artworks (id, name, place_id, project_id, card_id, created_at, updated_at)
    VALUES ('y', 'y', ?, ?, 'not-a-card-id!', 't', 't')
  `).bind(place.id, project.id).run());
  const blank = await store.createArtwork({
    artwork: { name: 'Blank', placeId: place.id, projectId: project.id, cardId: null }, actor: owner, idempotencyKey: key(),
  });
  await store.createArtwork({
    artwork: { name: 'Blank two', placeId: place.id, projectId: project.id, cardId: null }, actor: owner, idempotencyKey: key(),
  });
  // Position is stored, changeable, bounded by the table, and orders the list.
  assert.equal(artwork.position, 0);
  const late = await store.createArtwork({
    artwork: { name: 'Early name', placeId: place.id, projectId: project.id, cardId: null, position: 7 }, actor: owner, idempotencyKey: key(),
  });
  assert.equal(late.position, 7);
  assert.equal((await store.updateArtwork({ id: late.id, changes: { position: 3 }, actor: owner, idempotencyKey: key() })).position, 3);
  await assert.rejects(db.prepare("UPDATE artworks SET position = 1000 WHERE id = ?").bind(late.id).run());
  await assert.rejects(db.prepare("UPDATE artworks SET position = -1 WHERE id = ?").bind(late.id).run());
  const ordered = (await store.listArtworks({ identity: owner })).artworks.map(item => item.name);
  assert.equal(ordered.at(-1), 'Early name');

  await assert.rejects(store.deletePlace({ id: place.id, actor: owner, idempotencyKey: key() }), e => e.code === 'place_not_empty');
  await assert.rejects(store.publishArtwork({ id: artwork.id, revision: 7, actor: owner, idempotencyKey: key() }), e => e.code === 'revision_unavailable');
  await assert.rejects(store.publishArtwork({ id: artwork.id, revision: 1, actor: keeper, idempotencyKey: key() }), e => e.code === 'not_found');
  await assert.rejects(store.readPublishedArtwork({ id: artwork.id, identity: worker }), e => e.code === 'nothing_published');
  const published = await store.publishArtwork({ id: artwork.id, revision: 1, actor: worker, idempotencyKey: key() });
  assert.equal(published.publishedRevision, 1);
  assert.equal(published.publishedBy, 'worker@example.test');
  await store.updateProject({
    id: project.id, baseRevision: 1, project: portableProject({ id: 'lwproj-art', brightness: 0.4 }),
    actor: owner, idempotencyKey: key(),
  });

  // No grant: nothing visible. A direct grant shows one artwork. A place grant covers later ones.
  assert.deepEqual(await store.listArtworks({ identity: keeper }), { places: [], artworks: [] });
  await assert.rejects(store.readPublishedArtwork({ id: artwork.id, identity: keeper }), e => e.code === 'not_found');
  await assert.rejects(store.grantArtworkAccess({
    targetAccount: ownerAccount, placeId: place.id, actor: owner, idempotencyKey: key(),
  }), e => e.code === 'invalid_assignment');
  const direct = await store.grantArtworkAccess({
    targetAccount: keeperAccount, artworkId: artwork.id, actor: owner, idempotencyKey: key(),
  });
  assert.equal(direct.created, true);
  assert.equal((await store.grantArtworkAccess({
    targetAccount: keeperAccount, artworkId: artwork.id, actor: owner, idempotencyKey: key(),
  })).created, false);
  const seen = await store.listArtworks({ identity: keeper });
  assert.deepEqual(seen.artworks.map(item => item.name), ['Hall']);
  assert.equal('publishedBy' in seen.artworks[0], false);
  assert.deepEqual(seen.places, [{ id: place.id, name: 'Austin' }]);
  const read = await store.readPublishedArtwork({ id: artwork.id, identity: keeper });
  assert.equal(read.project.pattern.masterBrightness, 1, 'the published revision, not the newest');
  await assert.rejects(store.readProject({ id: project.id, identity: keeper }), e => e.code === 'not_found');
  await assert.rejects(store.readPublishedArtwork({ id: artwork.id, identity: stranger }), e => e.code === 'not_found');
  const placeGrant = await store.grantArtworkAccess({
    targetAccount: strangerAccount, placeId: place.id, actor: owner, idempotencyKey: key(),
  });
  const later = await store.createArtwork({
    artwork: { name: 'Added later', placeId: place.id, projectId: project.id, cardId: null }, actor: owner, idempotencyKey: key(),
  });
  assert.equal((await store.listArtworks({ identity: stranger })).artworks.length, 5);
  assert.ok((await store.listArtworks({ identity: stranger })).artworks.some(item => item.id === later.id));
  assert.equal((await store.listArtworkGrants({ targetAccount: strangerAccount, identity: owner })).length, 1);

  // Reports: only what was sent changes, and seenAt always moves.
  const reported = await store.reportArtwork({
    id: artwork.id, report: { installedRevision: 1, firmwareVersion: '1.2.21', buildNumber: 1906 }, identity: keeper,
  });
  assert.equal(reported.installedRevision, 1);
  assert.ok(reported.installedAt && reported.seenAt);
  const partial = await store.reportArtwork({ id: artwork.id, report: { buildNumber: 1907 }, identity: worker });
  assert.equal(partial.installedRevision, 1);
  assert.equal(partial.firmwareVersion, '1.2.21');
  assert.equal(partial.buildNumber, 1907);

  // Build, test and hand over checks: an upsert per piece, a limit, and one wording once.
  const oil = await store.addOwnCheck({ label: 'Oil the wood', identity: worker });
  assert.deepEqual(await store.addOwnCheck({ label: 'OIL THE WOOD', identity: owner }), oil);
  await store.recordCheck({ id: artwork.id, checkId: oil.id, result: { done: true, detail: {} }, identity: worker });
  await store.recordCheck({ id: artwork.id, checkId: 'overnight', result: { done: false, detail: { phase: 'waiting' } }, identity: owner });
  await store.recordCheck({ id: artwork.id, checkId: 'overnight', result: { done: true, detail: { phase: 'passed' } }, identity: owner });
  const checks = await store.listPieceChecks({ identity: worker });
  assert.deepEqual(checks.own, [oil]);
  assert.equal(checks.results[artwork.id][oil.id].done, true);
  assert.deepEqual(checks.results[artwork.id].overnight.detail, { phase: 'passed' });
  await assert.rejects(store.listPieceChecks({ identity: keeper }), e => e.code === 'forbidden');
  await assert.rejects(store.removeOwnCheck({ id: oil.id, identity: worker }), e => e.code === 'forbidden');
  await store.removeOwnCheck({ id: oil.id, identity: owner });
  assert.deepEqual(Object.keys((await store.listPieceChecks({ identity: owner })).results[artwork.id]), ['overnight']);
  for (let i = 0; i < 24; i += 1) await store.addOwnCheck({ label: `Check ${i}`, identity: owner });
  await assert.rejects(store.addOwnCheck({ label: 'One more', identity: owner }), e => e.code === 'too_many_checks');

  // Where the card was seen on its own network: kept when omitted, shown to a
  // customer with a grant, cleared when the card changes, and shape-checked in SQL.
  const hosted = await store.reportArtwork({
    id: artwork.id, report: { hostname: 'lw-b0fe81f61b44.local', address: '192.168.1.20' }, identity: worker,
  });
  assert.equal(hosted.cardHostname, 'lw-b0fe81f61b44.local');
  assert.equal(hosted.cardAddress, '192.168.1.20');
  const kept = await store.reportArtwork({ id: artwork.id, report: { buildNumber: 1908 }, identity: worker });
  assert.equal(kept.cardHostname, 'lw-b0fe81f61b44.local');
  assert.equal(kept.cardAddress, '192.168.1.20');
  const customerView = (await store.listArtworks({ identity: keeper })).artworks.find(item => item.id === artwork.id);
  assert.equal(customerView.cardHostname, 'lw-b0fe81f61b44.local');
  assert.equal(customerView.cardAddress, '192.168.1.20');
  await assert.rejects(db.prepare("UPDATE artworks SET card_address = '1.1' WHERE id = ?").bind(artwork.id).run());
  await assert.rejects(db.prepare("UPDATE artworks SET card_hostname = '' WHERE id = ?").bind(artwork.id).run());
  await store.reportArtwork({ id: blank.id, report: { address: '10.0.0.7' }, identity: worker });
  const movedCard = await store.updateArtwork({ id: blank.id, changes: { cardId: 'lw-bbbbbbbbbbbb' }, actor: owner, idempotencyKey: key() });
  assert.equal(movedCard.cardAddress, null);
  assert.equal(movedCard.cardHostname, null);
  await store.reportArtwork({ id: blank.id, report: { address: '10.0.0.8' }, identity: worker });
  const unlinked = await store.updateArtwork({ id: blank.id, changes: { cardId: null }, actor: owner, idempotencyKey: key() });
  assert.equal(unlinked.cardAddress, null);

  // A different project clears published and installed fields. The card report stays.
  const otherProject = await store.createProject({
    title: 'Other', project: portableProject({ id: 'lwproj-art-other' }), actor: owner, idempotencyKey: key(),
  });
  await assert.rejects(store.updateArtwork({
    id: artwork.id, changes: { projectId: 'nope' }, actor: owner, idempotencyKey: key(),
  }), e => e.code === 'not_found');
  const moved = await store.updateArtwork({
    id: artwork.id, changes: { projectId: otherProject.id }, actor: owner, idempotencyKey: key(),
  });
  assert.equal(moved.publishedRevision, null);
  assert.equal(moved.publishedAt, null);
  assert.equal(moved.installedRevision, null);
  assert.equal(moved.installedAt, null);
  assert.equal(moved.firmwareVersion, '1.2.21');
  assert.equal(moved.projectTitle, 'Other');
  const cleared = await store.updateArtwork({ id: artwork.id, changes: { cardId: null }, actor: owner, idempotencyKey: key() });
  assert.equal(cleared.cardId, null);
  await store.updateArtwork({ id: blank.id, changes: { cardId: 'lw-b0fe81f61b44' }, actor: owner, idempotencyKey: key() });

  // The project is held by artworks, so it cannot be deleted.
  await assert.rejects(store.deleteProject({
    id: otherProject.id, baseRevision: 1, actor: owner, idempotencyKey: key(),
  }), e => e.code === 'project_in_use');

  // Cleanup: an artwork takes its grants and its check results with it, and a place takes its own.
  await store.deleteArtwork({ id: artwork.id, actor: owner, idempotencyKey: key() });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM artwork_access WHERE artwork_id = ?').bind(artwork.id).first()).n, 0);
  await assert.rejects(store.revokeArtworkAccess({
    targetAccount: keeperAccount, grantId: placeGrant.grant.id, actor: owner, idempotencyKey: key(),
  }), e => e.code === 'not_found');
  await store.revokeArtworkAccess({
    targetAccount: strangerAccount, grantId: placeGrant.grant.id, actor: owner, idempotencyKey: key(),
  });
  const emptyPlace = await store.createPlace({ place: { name: 'Empty' }, actor: owner, idempotencyKey: key() });
  await store.grantArtworkAccess({
    targetAccount: keeperAccount, placeId: emptyPlace.id, actor: owner, idempotencyKey: key(),
  });
  assert.deepEqual(await store.deletePlace({ id: emptyPlace.id, actor: owner, idempotencyKey: key() }), { deleted: true });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM artwork_access WHERE place_id = ?').bind(emptyPlace.id).first()).n, 0);
  const renamed = await store.updatePlace({ id: place.id, place: { name: 'Boston' }, actor: owner, idempotencyKey: key() });
  assert.equal(renamed.name, 'Boston');
  // An idempotency key that was already accepted is refused, as everywhere else.
  const reused = key();
  await store.createPlace({ place: { name: 'Once' }, actor: owner, idempotencyKey: reused });
  await assert.rejects(store.createPlace({ place: { name: 'Twice' }, actor: owner, idempotencyKey: reused }), e => e.code === 'idempotency_conflict');
});

test('D1 scenes: save, list, rename, limits, customer filtering and cleanup run on real SQL', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let tick = 0;
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket }, {
    now: () => new Date(Date.UTC(2026, 11, 14, 0, 0, tick++)).toISOString(),
  });
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const ownerAccount = await accountStore.createAccount({
    username: 'scene-owner', displayName: 'Scene Owner', role: 'owner', temporaryPassword: 'temporary-passphrase',
  });
  const keeperAccount = await accountStore.createAccount({
    username: 'scene-keeper', displayName: 'Scene Keeper', role: 'customer', temporaryPassword: 'temporary-passphrase',
  });
  const strangerAccount = await accountStore.createAccount({
    username: 'scene-stranger', displayName: 'Scene Stranger', role: 'customer', temporaryPassword: 'temporary-passphrase',
  });
  const owner = { accountId: ownerAccount.id, role: 'owner', email: 'Scene Owner', subject: 'owner' };
  const worker = { role: 'worker', email: 'worker@example.test', subject: 'worker' };
  const keeper = { accountId: keeperAccount.id, role: 'customer', email: 'Scene Keeper', subject: 'keeper' };
  const stranger = { accountId: strangerAccount.id, role: 'customer', email: 'Scene Stranger', subject: 'stranger' };
  const key = () => crypto.randomUUID();
  const project = await store.createProject({
    title: 'Scene piece', project: portableProject({ id: 'lwproj-scene' }), actor: owner, idempotencyKey: key(),
  });
  const place = await store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  const other = await store.createPlace({ place: { name: 'Berlin' }, actor: owner, idempotencyKey: key() });
  const hall = await store.createArtwork({
    artwork: { name: 'Hall', placeId: place.id, projectId: project.id, cardId: 'lw-b0fe81f61b44' }, actor: owner, idempotencyKey: key(),
  });
  const tree = await store.createArtwork({
    artwork: { name: 'Tree', placeId: place.id, projectId: project.id, cardId: null }, actor: owner, idempotencyKey: key(),
  });
  const stray = await store.createArtwork({
    artwork: { name: 'Stray', placeId: other.id, projectId: project.id, cardId: null }, actor: owner, idempotencyKey: key(),
  });
  const piece = (artwork, extra = {}) => ({ artworkId: artwork.id, lookId: 'aurora', lookName: 'Aurora', brightness: 0.5, ...extra });
  const payload = { version: 1, pieces: [piece(hall), piece(tree, { brightness: null })], playing: true };

  const made = await store.createPlaceScene({ placeId: place.id, scene: { name: 'Evening', payload }, actor: worker, idempotencyKey: key() });
  assert.deepEqual(made.payload, payload);
  assert.deepEqual(Object.keys(made).sort(), ['id', 'name', 'payload', 'placeId', 'updatedAt']);
  // Names are unique per place without regard to case, by the store and by the index.
  await assert.rejects(store.createPlaceScene({ placeId: place.id, scene: { name: 'EVENING', payload }, actor: owner, idempotencyKey: key() }), e => e.code === 'scene_name_in_use');
  await assert.rejects(db.prepare(
    "INSERT INTO place_scenes (id, place_id, name, payload, created_by, created_at, updated_at) VALUES ('x', ?, 'evening', '{}', 'a', 'b', 'c')",
  ).bind(place.id).run());
  await assert.rejects(store.createPlaceScene({
    placeId: place.id, scene: { name: 'Stray', payload: { ...payload, pieces: [piece(stray)] } }, actor: owner, idempotencyKey: key(),
  }), e => e.code === 'scene_piece_unknown');
  assert.equal((await store.createPlaceScene({ placeId: other.id, scene: { name: 'Evening', payload: { ...payload, pieces: [piece(stray)] } }, actor: owner, idempotencyKey: key() })).name, 'Evening');
  // Customers: no access is a 404, access reads, nobody but owner and worker writes.
  await assert.rejects(store.listPlaceScenes({ placeId: place.id, identity: stranger }), e => e.code === 'not_found');
  await assert.rejects(store.createPlaceScene({ placeId: place.id, scene: { name: 'No', payload }, actor: stranger, idempotencyKey: key() }), e => e.code === 'not_found');
  await store.grantArtworkAccess({ targetAccount: keeperAccount, artworkId: tree.id, actor: owner, idempotencyKey: key() });
  const seen = (await store.listPlaceScenes({ placeId: place.id, identity: keeper })).scenes;
  assert.deepEqual(seen.map(scene => scene.payload.pieces.map(item => item.artworkId)), [[tree.id]]);
  await assert.rejects(store.createPlaceScene({ placeId: place.id, scene: { name: 'No', payload }, actor: keeper, idempotencyKey: key() }), e => e.code === 'forbidden');
  await assert.rejects(store.updatePlaceScene({ placeId: place.id, sceneId: made.id, changes: { name: 'No' }, actor: keeper, idempotencyKey: key() }), e => e.code === 'forbidden');
  await assert.rejects(store.deletePlaceScene({ placeId: place.id, sceneId: made.id, actor: keeper, idempotencyKey: key() }), e => e.code === 'forbidden');
  // Update and the limit of 24.
  const changed = await store.updatePlaceScene({
    placeId: place.id, sceneId: made.id, changes: { name: 'Morning', payload: { ...payload, playing: false } }, actor: owner, idempotencyKey: key(),
  });
  assert.equal(changed.name, 'Morning');
  assert.equal(changed.payload.playing, false);
  for (let index = 1; index < 24; index += 1) {
    await store.createPlaceScene({ placeId: place.id, scene: { name: `Scene ${index}`, payload }, actor: owner, idempotencyKey: key() });
  }
  await assert.rejects(store.createPlaceScene({ placeId: place.id, scene: { name: 'Over', payload }, actor: owner, idempotencyKey: key() }), e => e.code === 'too_many_scenes');
  assert.deepEqual(await store.deletePlaceScene({ placeId: place.id, sceneId: made.id, actor: owner, idempotencyKey: key() }), { deleted: true });
  await assert.rejects(store.deletePlaceScene({ placeId: place.id, sceneId: made.id, actor: owner, idempotencyKey: key() }), e => e.code === 'not_found');
  // Removing a place removes its scenes explicitly.
  await store.deleteArtwork({ id: stray.id, actor: owner, idempotencyKey: key() });
  await store.deletePlace({ id: other.id, actor: owner, idempotencyKey: key() });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM place_scenes WHERE place_id = ?').bind(other.id).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM place_scenes WHERE place_id = ?').bind(place.id).first()).n, 23);
});

test('D1 linked pieces: who may save which list, a race, and cleanup run on real SQL', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const people = {};
  for (const [name, role] of [['link-owner', 'owner'], ['link-keeper', 'customer'], ['link-stranger', 'customer']]) {
    people[name] = await accountStore.createAccount({ username: name, displayName: name, role, temporaryPassword: 'temporary-passphrase' });
  }
  const who = name => ({ accountId: people[name].id, role: people[name].role, email: name, subject: name });
  const owner = who('link-owner'); const keeper = who('link-keeper'); const stranger = who('link-stranger');
  const worker = { role: 'worker', email: 'worker@example.test', subject: 'worker' };
  const key = () => crypto.randomUUID();
  const project = await store.createProject({ title: 'Linked', project: portableProject({ id: 'lwproj-linked' }), actor: owner, idempotencyKey: key() });
  const place = await store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  const other = await store.createPlace({ place: { name: 'Berlin' }, actor: owner, idempotencyKey: key() });
  const add = (name, home, registryCode = null) => store.createArtwork({ artwork: { name, placeId: home.id, projectId: project.id, cardId: null, registryCode }, actor: owner, idempotencyKey: key() });
  const tree = await add('Tree', place); const moon = await add('Moon', place, 'AR-7K2M9QXP'); const rings = await add('Rings', place); const stray = await add('Stray', other);
  const save = (actor, linked) => store.savePlaceLink({ placeId: place.id, change: { linked }, actor, idempotencyKey: key() });
  const read = identity => store.readPlaceLink({ placeId: place.id, identity });
  const code = expected => error => error.code === expected;

  assert.deepEqual(await read(owner), { linked: null, canChange: true });
  assert.deepEqual(await save(worker, [moon.id, tree.id]), { linked: [moon.id, tree.id], canChange: true });
  assert.deepEqual(await save(owner, [tree.id, moon.id]), { linked: [tree.id, moon.id], canChange: true });
  await assert.rejects(save(owner, [tree.id, stray.id]), code('link_piece_unknown'));
  // What they play sits in the same row and leaves the list alone, and the other way round.
  const playing = { all: { look: 'Moss', brightness: 0.4 }, own: { [moon.id]: { look: 'Tide', brightness: 0.3 } } };
  assert.deepEqual(await store.savePlaceLink({ placeId: place.id, change: { playing }, actor: owner, idempotencyKey: key() }), { linked: [tree.id, moon.id], playing, canChange: true });
  await save(owner, [tree.id, moon.id]);
  assert.deepEqual(await read(owner), { linked: [tree.id, moon.id], playing, canChange: true });
  await assert.rejects(store.savePlaceLink({ placeId: place.id, change: { playing }, actor: stranger, idempotencyKey: key() }), code('not_found'));
  await store.savePlaceLink({ placeId: place.id, change: { playing: null }, actor: owner, idempotencyKey: key() });
  await assert.rejects(read(stranger), code('not_found'));
  await assert.rejects(save(stranger, []), code('not_found'));

  // By a hand-made grant alone the keeper sees one of the two; with the plate, both.
  await store.grantArtworkAccess({ targetAccount: people['link-keeper'], artworkId: tree.id, actor: owner, idempotencyKey: key() });
  assert.deepEqual(await read(keeper), { linked: [tree.id], canChange: false });
  for (const linked of [[], [tree.id], [moon.id, tree.id]]) await assert.rejects(save(keeper, linked), code('not_found'));
  const plated = { ...keeper, keptPlateCodes: ['AR-7K2M9QXP'] };
  assert.deepEqual(await save(plated, [moon.id, tree.id]), { linked: [moon.id, tree.id], canChange: true });
  await assert.rejects(save(plated, [moon.id, rings.id]), code('not_found'));

  // Two saves at once: one row is left, holding a list somebody saved.
  const race = await Promise.allSettled([save(owner, [tree.id, moon.id]), save(owner, [rings.id, tree.id])]);
  assert.ok(race.some(result => result.status === 'fulfilled'));
  for (const result of race) if (result.status === 'rejected') assert.equal(result.reason.code, 'link_changed');
  const rows = (await db.prepare('SELECT * FROM place_links').all()).results;
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].place_id, rows[0].updated_by], [place.id, 'link-owner']);
  // The list was changed between this person's read and their save: refused, not overwritten.
  const swapped = { ...env(db, async () => db.prepare('UPDATE place_links SET payload = ?').bind(JSON.stringify({ linked: [rings.id] })).run()), PROJECT_BLOBS: bucket };
  await assert.rejects(createD1R2LibraryStore(swapped).savePlaceLink({ placeId: place.id, change: { linked: [tree.id] }, actor: plated, idempotencyKey: key() }), code('link_changed'));
  assert.deepEqual((await read(owner)).linked, [rings.id]);

  // Removing a place removes its list explicitly, and only its own.
  await store.savePlaceLink({ placeId: other.id, change: { linked: [stray.id] }, actor: owner, idempotencyKey: key() });
  await store.deleteArtwork({ id: stray.id, actor: owner, idempotencyKey: key() });
  await store.deletePlace({ id: other.id, actor: owner, idempotencyKey: key() });
  assert.deepEqual((await db.prepare('SELECT place_id FROM place_links').all()).results, [{ place_id: place.id }]);

  // A database that runs `before` once, just ahead of the first batch.
  function env(real, before) {
    let done = false;
    return { PROJECTS_DB: {
      prepare: sql => real.prepare(sql),
      batch: async statements => { if (!done) { done = true; await before(); } return real.batch(statements); },
    } };
  }
});

test('D1 private links: one live link per artwork, lookup by hash, public reads and report, and cleanup run on real SQL', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  const { hashLinkToken, makeLinkToken } = await import('../functions/api/library/_shared/artworkLinks.js');
  const { handlePiecePagesRequest } = await import('../functions/api/piece/[[path]].js');
  const store = createD1R2LibraryStore({ PROJECTS_DB: db, PROJECT_BLOBS: bucket });
  const accountStore = createD1AccountStore({ PROJECTS_DB: db }, { passwordIterations: 1 });
  const keeperAccount = await accountStore.createAccount({
    username: 'link-keeper', displayName: 'Link Keeper', role: 'customer', temporaryPassword: 'temporary-passphrase',
  });
  const owner = { role: 'owner', email: 'owner@example.test', subject: 'owner' };
  const keeper = { accountId: keeperAccount.id, role: 'customer', email: 'Link Keeper', subject: 'keeper' };
  const key = () => crypto.randomUUID();
  const projectA = await store.createProject({ title: 'Hall piece', project: portableProject({ id: 'lwproj-link-a' }), actor: owner, idempotencyKey: key() });
  const projectB = await store.createProject({ title: 'Tree piece', project: portableProject({ id: 'lwproj-link-b' }), actor: owner, idempotencyKey: key() });
  const place = await store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  const hall = await store.createArtwork({ artwork: { name: 'Hall', placeId: place.id, projectId: projectA.id, cardId: 'lw-b0fe81f61b44' }, actor: owner, idempotencyKey: key() });
  const tree = await store.createArtwork({ artwork: { name: 'Tree', placeId: place.id, projectId: projectB.id, cardId: null }, actor: owner, idempotencyKey: key() });
  const make = async artwork => {
    const token = makeLinkToken();
    await store.createArtworkLink({ id: artwork.id, tokenHash: await hashLinkToken(token), actor: owner, idempotencyKey: key() });
    return token;
  };
  const piece = async (method, path, token, body) => handlePiecePagesRequest({
    request: new Request(`https://led.mandalacodes.com/api/piece${path}`, {
      method,
      headers: { origin: 'https://light.mandalacodes.com', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env: { PROJECTS_DB: db, PROJECT_BLOBS: bucket },
  });

  assert.deepEqual(await store.readArtworkLink({ id: hall.id, identity: owner }), { link: null });
  const first = await make(hall);
  const second = await make(hall);
  const treeToken = await make(tree);
  // Only the hash is stored, and only one link per artwork is live.
  const rows = (await db.prepare('SELECT * FROM artwork_links WHERE artwork_id = ? ORDER BY created_at, id').bind(hall.id).all()).results;
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(row => row.revoked_at === null).length, 1);
  for (const row of rows) assert.match(row.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(rows).includes(first), false);
  assert.equal(JSON.stringify(rows).includes(second), false);
  await assert.rejects(db.prepare(
    "INSERT INTO artwork_links (id, artwork_id, token_hash, created_by, created_at) VALUES ('x', ?, ?, 'a', 'b')",
  ).bind(hall.id, 'f'.repeat(64)).run(), 'a second live link is refused by the index');
  await assert.rejects(db.prepare(
    "INSERT INTO artwork_links (id, artwork_id, token_hash, created_by, created_at, revoked_at) VALUES ('y', ?, ?, 'a', 'b', 'c')",
  ).bind(hall.id, rows[0].token_hash).run(), 'a hash is unique');
  await assert.rejects(db.prepare(
    "INSERT INTO artwork_links (id, artwork_id, token_hash, created_by, created_at, revoked_at) VALUES ('z', ?, 'NOT-HEX', 'a', 'b', 'c')",
  ).bind(hall.id).run(), 'a token_hash must be 64 hex characters');
  assert.deepEqual(Object.keys((await store.readArtworkLink({ id: hall.id, identity: owner })).link), ['createdAt']);
  // A customer with no access sees nothing. The refusal for one who can see the artwork is covered by the router tests.
  await assert.rejects(store.readArtworkLink({ id: hall.id, identity: keeper }), e => e.code === 'not_found');
  // Public reads: unpublished, then published.
  assert.equal((await piece('GET', '/version', second)).status, 409);
  await store.publishArtwork({ id: hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  await store.publishArtwork({ id: tree.id, revision: 1, actor: owner, idempotencyKey: key() });
  assert.equal((await (await piece('GET', '/version', second)).json()).artwork.name, 'Hall');
  assert.equal((await (await piece('GET', '/project', second)).json()).project.id, 'lwproj-link-a');
  assert.equal((await (await piece('GET', '/project', treeToken)).json()).project.id, 'lwproj-link-b');
  // The turned-off earlier token and a made-up one are the same 404.
  assert.equal((await piece('GET', '/version', first)).status, 404);
  assert.equal((await piece('GET', '/version', makeLinkToken())).status, 404);
  // A report touches its own artwork only.
  const reported = await piece('POST', '/report', second, { revision: 1, firmwareVersion: '1.2.21', buildNumber: 1906 });
  assert.equal(reported.status, 200);
  assert.equal((await reported.json()).artwork.installedRevision, 1);
  const listed = (await store.listArtworks({ identity: owner })).artworks;
  assert.equal(listed.find(item => item.id === hall.id).installedRevision, 1);
  assert.equal(listed.find(item => item.id === tree.id).installedRevision, null);
  // Turn it off.
  assert.deepEqual(await store.revokeArtworkLink({ id: hall.id, actor: owner, idempotencyKey: key() }), { link: null });
  assert.equal((await piece('GET', '/version', second)).status, 404);
  assert.equal((await piece('POST', '/report', second, { revision: 1 })).status, 404);
  // Removing an artwork removes its links, live or not.
  await store.deleteArtwork({ id: hall.id, actor: owner, idempotencyKey: key() });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM artwork_links WHERE artwork_id = ?').bind(hall.id).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM artwork_links WHERE artwork_id = ?').bind(tree.id).first()).n, 1);
});

test('the daily check on D1: two linked pieces fetch, change together and are cleaned up', async t => {
  const { mf, db, bucket } = await localBindings();
  t.after(() => mf.dispose());
  let now = Date.parse('2026-12-27T09:30:00Z'); // half past three in the morning in Austin
  const env = {
    PROJECTS_DB: db, PROJECT_BLOBS: bucket,
    ASSETS: { fetch: async () => Response.json({ buildNumber: 3600, firmwareVersion: '1.10.0', buildId: 'd'.repeat(40) }) },
  };
  const store = createD1R2LibraryStore(env, { now: () => now });
  const actor = { email: 'owner@example.test', role: 'owner', subject: 'access-owner' };
  let keys = 0;
  const key = () => `daily-${keys += 1}`;
  const place = await store.createPlace({ place: { name: 'Austin' }, actor, idempotencyKey: key() });
  const outputs = [{ id: 'out1', pin: 18, pixels: 400, segments: [{ id: 'a', count: 400, direction: 'forward' }] }];
  const pieces = [];
  for (const [index, name] of ['left', 'right'].entries()) {
    const saved = await store.createProject({ title: name, project: portableProject({ id: `doc-${name}` }), actor, idempotencyKey: key() });
    const cardId = `lw-00000000000${index}`;
    const artwork = await store.createArtwork({ artwork: { name, placeId: place.id, projectId: saved.id, cardId, position: index }, actor, idempotencyKey: key() });
    await store.publishArtwork({ id: artwork.id, revision: 1, actor, idempotencyKey: key() });
    const token = makeLinkToken();
    const turned = await store.turnOnDailyCheck({ id: artwork.id, tokenHash: await hashLinkToken(token), actor, idempotencyKey: key() });
    assert.equal(turned.dailyCheck.on, true);
    pieces.push({ id: artwork.id, cardId, token, document: `doc-${name}`, held: '', revision: 3 });
  }
  const call = async (piece, method, path, body) => handlePiecePagesRequest({
    env,
    request: new Request(`https://led.mandalacodes.com${path}`, {
      method, headers: { authorization: `Bearer ${piece.token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    }),
  }, { store });
  const ask = async (piece, staged = '', last = null) => {
    now += 1000;
    const response = await call(piece, 'POST', '/api/piece/check', {
      v: 1, cardId: piece.cardId, staged, last, status: { resume: { look: 'ocean', brightness: 0.5, state: 'playing' } },
      info: {
        buildNumber: 3500, firmwareVersion: '1.9.1', buildId: 'a'.repeat(40), capabilities: { dailyCheck: 1 }, limits: {}, outputs, ledType: 'WS2812B',
        maxMilliamps: 2000, piece: { id: piece.document }, projectRevision: piece.revision, projectFingerprint: piece.held,
      },
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  for (const piece of pieces) {
    assert.equal((await ask(piece)).offer, null);
    const check = await store.readDailyCheck({ id: piece.id, identity: actor });
    piece.wanted = createHash('sha256').update(piece.id).digest('hex');
    const build = await readBuildBody({
      revision: check.revision, ownerSetVersion: check.ownerSetVersion, evidenceKey: check.evidenceKey, files: [],
      config: { led: { type: 'WS2812B', maxMilliamps: 2000, outputs }, piece: { id: piece.document }, looks: [], projectFingerprint: piece.wanted },
    });
    await store.saveDailyBuild({ id: piece.id, build, identity: actor });
  }
  now += 5 * 60_000;
  for (const piece of pieces) {
    piece.offer = (await ask(piece)).offer;
    const response = await call(piece, 'GET', piece.offer.config.url);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), piece.offer.config.sha256);
    assert.equal(JSON.parse(bytes).projectRevision, 4);
  }
  assert.equal((await ask(pieces[0], pieces[0].offer.id)).switchInS, null);
  assert.equal((await ask(pieces[1], pieces[1].offer.id)).switchInS, 900);
  now += 60_000;
  const first = await ask(pieces[0], pieces[0].offer.id);
  assert.equal(first.switchInS, 839);
  now += 1_000_000;
  for (const piece of pieces) {
    Object.assign(piece, { held: piece.wanted, revision: 4 });
    assert.equal((await ask(piece, '', { offer: piece.offer.id, result: 'installed', reason: '' })).offer, null);
  }
  const list = (await store.listArtworks({ identity: actor })).artworks;
  assert.deepEqual(list.map(item => [item.dailyCheck.looks, item.installedRevision, item.resume.look]), [['holds', 1, 'ocean'], ['holds', 1, 'ocean']]);

  const chosen = await store.chooseDailySoftware({ id: pieces[0].id, build: null, readPublished: async () => null, actor, idempotencyKey: key() });
  assert.equal(chosen.dailyCheck.software, null);
  const off = await store.turnOffDailyCheck({ id: pieces[0].id, actor, idempotencyKey: key() });
  assert.deepEqual(off.dailyCheck, { on: false });
  assert.equal((await call(pieces[0], 'GET', pieces[0].offer.config.url)).status, 404);
  const moved = await store.updateArtwork({ id: pieces[1].id, changes: { cardId: 'lw-00000000000f' }, actor, idempotencyKey: key() });
  assert.deepEqual(moved.dailyCheck, { on: false });
  assert.equal(moved.resume.look, 'ocean');
  for (const piece of pieces) await store.deleteArtwork({ id: piece.id, actor, idempotencyKey: key() });
  await store.deletePlace({ id: place.id, actor, idempotencyKey: key() });
  for (const table of ['artwork_daily_checks', 'artwork_builds', 'place_rounds']) {
    assert.equal(await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n'), 0, table);
  }
});
