import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultProject } from './projectModel.js';

import {
  CloudLibraryError,
  createCloudLibraryClient,
} from './cloudLibraryClient.js';

function projectMetadata(overrides = {}) {
  return {
    id: 'remote-one',
    title: 'Cloud piece',
    archived: false,
    revision: 1,
    ...overrides,
  };
}

test('a too-large artwork save offers a portable backup and a superseded save never sends', async () => {
  let sends = 0;
  const client = createCloudLibraryClient({
    async fetchImpl() {
      sends += 1;
      return Response.json({ error: { code: 'payload_too_large', message: 'The JSON payload is too large.' } }, { status: 413 });
    },
  });
  const document = { id: 'artwork', name: 'Artwork', version: 3 };
  await assert.rejects(() => client.createProject({ title: document.name, project: document }), error => (
    error.code === 'payload_too_large' && /Download a backup from Projects/.test(error.message)
  ));
  await assert.rejects(
    () => client.updateProject('remote-artwork', { baseRevision: 1, project: document }, { isCurrent: () => false }),
    error => error.code === 'project_write_superseded',
  );
  assert.equal(sends, 1);
});

function nativeSession(overrides = {}) {
  return {
    username: 'studio-owner',
    displayName: 'Studio Owner',
    role: 'owner',
    mustChangePassword: false,
    ...overrides,
  };
}

test('Studio Admin link management and acceptance send only the expected fields with the current identity', async () => {
  const link = { id: crypto.randomUUID(), createdAt: '2026-11-23T01:10:00Z', expiresAt: '2026-11-24T01:10:00Z' };
  const recipient = { offerId: crypto.randomUUID(), email: 'worker@example.test' };
  const session = nativeSession({ username: 'helper', role: 'worker', studioAdmin: true });
  const token = 'Y'.repeat(43);
  let user = 'studio-owner';
  const steps = [
    ['access-links', 'GET', undefined, { links: [] }],
    ['access-links', 'POST', {}, { link, token }],
    ['access-links/' + link.id + '/cancel', 'POST', {}, { cancelled: true }],
    ['access-link', 'POST', { token }, { available: true, recipient }],
    ['access-link/accept', 'POST', { token, offerId: recipient.offerId }, { accepted: true, session }],
    ['access-link/accept', 'POST', { token, offerId: recipient.offerId }, { accepted: true, session: null }],
  ];
  const client = createCloudLibraryClient({
    currentUsername: () => user,
    async fetchImpl(url, init) {
      const [path, method, body, result] = steps.shift();
      assert.equal(url, (path.startsWith('access-links') ? '/api/library/' : '/api/account/') + path);
      assert.equal(init.method, method);
      assert.equal(init.body, JSON.stringify(body));
      assert.equal(init.headers['x-lightweaver-account'], user || '-');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.credentials, 'same-origin');
      assert.ok(init.signal);
      return Response.json(result);
    },
  });
  assert.deepEqual(await client.listAccessLinks(), []);
  assert.deepEqual(await client.createAccessLink(), { link, token });
  assert.equal(await client.cancelAccessLink(link.id), true);
  user = '';
  assert.deepEqual(await client.inspectAccessLink(token), recipient);
  assert.deepEqual(await client.acceptAccessLink(token, recipient.offerId), session);
  user = 'helper';
  assert.equal(await client.acceptAccessLink(token, recipient.offerId), null);
  assert.equal(steps.length, 0);
});

test('Studio Admin link never treats a different role or a malformed server reply as a grant and never replays a failed write', async () => {
  const token = 'Z'.repeat(43);
  const id = crypto.randomUUID();
  const bad = { accepted: true, session: nativeSession() };
  let calls = 0;
  const client = createCloudLibraryClient({ fetchImpl: async () => { calls += 1; return Response.json(bad); } });
  await assert.rejects(client.cancelAccessLink('bad'), TypeError);
  await assert.rejects(client.inspectAccessLink('bad'), TypeError);
  await assert.rejects(client.acceptAccessLink(token, 'bad'), TypeError);
  assert.equal(calls, 0);
  for (const action of [() => client.createAccessLink(), () => client.inspectAccessLink(token),
    () => client.listAccessLinks(), () => client.acceptAccessLink(token, id)]) {
    await assert.rejects(action(), error => error.code === 'invalid_response');
  }
  assert.equal(calls, 4);
  const gateway = createCloudLibraryClient({ fetchImpl: async () => {
    calls += 1;
    return new Response(null, { status: 503 });
  } });
  await assert.rejects(gateway.acceptAccessLink(token, id), error => error.status === 503);
  assert.equal(calls, 5);
});

test('only a startup session GET can repeat once on a temporary gateway failure with the original deadline', async () => {
  for (const status of [502, 503, 504]) {
    const reads = [];
    const client = createCloudLibraryClient({
      async fetchImpl(url, init) {
        reads.push([url, init.method, init.signal]);
        if (reads.length === 1) return new Response(null, { status });
        return Response.json({ session: nativeSession() });
      },
    });
    assert.deepEqual(await client.getAccountSession({ startup: true }), nativeSession());
    assert.deepEqual(reads.map(([url, method]) => [url, method]), Array(2).fill(['/api/account/session', 'GET']));
    assert.ok(reads[0][2] instanceof AbortSignal);
    assert.equal(reads[0][2], reads[1][2]);
  }
});

test('no repeat after a denial, backoff request, different account generation or user action', async () => {
  for (const [status, reason] of [[401], [403], [429], [503, 'backoff'], [503, 'changed'], [503, 'manual'], [503, 'switch']]) {
    let reads = 0, epoch = 0;
    const client = createCloudLibraryClient({
      currentAuthEpoch: () => epoch,
      async fetchImpl() {
        reads++;
        if (reason === 'changed') epoch++;
        const headers = reason === 'backoff' ? { 'Retry-After': '2' } : {};
        return new Response(null, { status, headers });
      },
    });
    const result = reason === 'switch' ? client.switchAccount('person') : client.getAccountSession({ startup: reason !== 'manual' });
    await assert.rejects(result, error => error.status === status);
    assert.equal(reads, 1, reason || String(status));
  }
});

test('saved accounts use the current login for the request and only a public username as the target', async () => {
  let current = 'studio-owner';
  const next = nativeSession({ username: 'studio-worker', displayName: 'Studio Worker', role: 'worker' });
  const requests = [];
  const client = createCloudLibraryClient({
    currentUsername: () => current,
    async fetchImpl(url, { headers, method, body, credentials, cache, redirect, signal }) {
      assert.equal(credentials, 'same-origin');
      assert.equal(cache, 'no-store');
      assert.equal(redirect, 'manual');
      const path = url.split('/').at(-1);
      assert.ok(signal instanceof AbortSignal, `${path} must let a stalled account operation end`);
      requests.push([path, method, headers['x-lightweaver-account'], body && JSON.parse(body)]);
      if (path === 'saved') return Response.json({ accounts: [next], limit: 3 });
      if (path === 'remember') return Response.json({ remembered: true });
      if (path === 'switch') return Response.json({ session: next });
      if (path === 'forget') return Response.json({ removed: true });
      if (path === 'logout') return Response.json({ loggedOut: true });
      if (path === 'session') return Response.json({ session: next });
      return Response.json({ accounts: [] });
    },
  });
  assert.deepEqual(await client.listSavedAccounts(), { accounts: [next], limit: 3 });
  await client.rememberAccount();
  assert.deepEqual(await client.switchAccount(next.username), next);
  current = next.username;
  await client.getAccountSession();
  await client.listAccounts();
  await client.forgetSavedAccount('studio-owner');
  await client.logout();
  current = '';
  await client.switchAccount(next.username);
  await client.logout({ all: true });
  assert.deepEqual(requests, [
    ['saved', 'GET', 'studio-owner', undefined],
    ['remember', 'POST', 'studio-owner', { trusted: true }],
    ['switch', 'POST', 'studio-owner', { username: next.username }],
    ['session', 'GET', undefined, undefined],
    ['accounts', 'GET', next.username, undefined],
    ['forget', 'POST', next.username, { username: 'studio-owner' }],
    ['logout', 'POST', next.username, {}],
    ['switch', 'POST', '-', { username: next.username }],
    ['logout', 'POST', '-', { all: true }],
  ]);
});

test('project lists and workspace reads have deadlines without cutting off project transfers or writes', async () => {
  const calls = [];
  const client = createCloudLibraryClient({
    async fetchImpl(url, { method, signal }) {
      calls.push([method, url.split('/api/library/').at(-1), signal instanceof AbortSignal]);
      return Response.json({ error: { code: 'unavailable' } }, { status: 503 });
    },
  });
  const unavailable = error => error.code === 'unavailable';
  await assert.rejects(client.listProjects(), unavailable);
  await assert.rejects(client.listProjects({ state: 'archived' }), unavailable);
  await assert.rejects(client.readAsset('custom-patterns'), unavailable);
  await assert.rejects(client.readProject('remote-one'), unavailable);
  await assert.rejects(client.writeAsset('custom-patterns', { baseRevision: 1, value: [] }), unavailable);
  await assert.rejects(client.createProject({ title: 'Sky', project: { id: 'artwork', name: 'Sky', version: 3 } }), unavailable);
  assert.deepEqual(calls, [
    ['GET', 'projects?state=active', true],
    ['GET', 'projects?state=archived', true],
    ['GET', 'assets/custom-patterns', true],
    ['GET', 'projects/remote-one', false],
    ['PUT', 'assets/custom-patterns', false],
    ['POST', 'projects', false],
  ]);
});

test('only a card switch bounds a stalled project GET and its response body, with no retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stage of ['headers', 'body']) {
    let release;
    const stalled = new Promise(resolve => { release = resolve; });
    const requests = [];
    const project = projectMetadata({ document: createDefaultProject() });
    let lateAccountChanges = 0;
    const client = createCloudLibraryClient({
      onAccountChanged: () => { lateAccountChanges += 1; },
      fetchImpl: async (_url, init) => {
        requests.push(init);
        const response = Response.json({ project });
        if (requests.length === 1) {
          if (stage === 'headers') return stalled;
          response.text = () => stalled;
        }
        return response;
      },
    });
    const read = client.readProject(project.id, { cardSwitch: true });
    await Promise.resolve();
    assert.ok(requests[0].signal instanceof AbortSignal);
    t.mock.timers.tick(19_999);
    assert.equal(requests[0].signal.aborted, false);
    const timedOut = assert.rejects(read, { code: 'card_project_read_timeout' });
    t.mock.timers.tick(1);
    await timedOut;
    assert.equal(requests[0].signal.aborted, true);
    release(stage === 'headers'
      ? Response.json({ error: { code: 'account_changed' } }, { status: 409 })
      : JSON.stringify({ project }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(lateAccountChanges, 0);
    assert.equal(requests.length, 1);
    assert.equal((await client.readProject(project.id, { cardSwitch: true })).id, project.id);
    t.mock.timers.tick(20_000);
    assert.equal(requests[1].signal.aborted, false);
  }
});

test('a stale tab cannot send a write as a different account or accept a different switch target', async () => {
  const changes = [];
  const client = createCloudLibraryClient({
    currentUsername: () => 'studio-owner',
    onAccountChanged: name => changes.push(name),
    async fetchImpl(url, { headers }) {
      assert.equal(headers['x-lightweaver-account'], 'studio-owner');
      if (url.endsWith('/switch')) return Response.json({ session: nativeSession() });
      return Response.json({ error: { code: 'account_changed', message: 'Please review Account.' } }, { status: 409 });
    },
  });
  await assert.rejects(client.setAccountRole('account-two', 'worker'), error => error.code === 'account_changed');
  assert.deepEqual(changes, ['studio-owner']);
  await assert.rejects(client.switchAccount('studio-worker'), CloudLibraryError);
});

test('a late account rejection fails its caller without pausing a newer sign-out', async () => {
  let epoch = 1;
  const changes = [];
  const client = createCloudLibraryClient({
    currentUsername: () => 'studio-owner',
    currentAuthEpoch: () => epoch,
    onAccountChanged: name => changes.push(name),
    fetchImpl: async () => Response.json({ error: { code: 'account_changed' } }, { status: 409 }),
  });
  const loading = client.listSavedAccounts();
  epoch++;
  await assert.rejects(loading, error => error.code === 'account_changed');
  assert.deepEqual(changes, []);
  await assert.rejects(client.listSavedAccounts(), error => error.code === 'account_changed');
  assert.deepEqual(changes, ['studio-owner']);
});

function account(overrides = {}) {
  return {
    id: 'account-one',
    username: 'customer-one',
    displayName: 'Customer One',
    role: 'customer',
    status: 'active',
    mustChangePassword: true,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

function emptyBackup() {
  return {
    format: 'lightweaver.library-backup',
    version: 1,
    exportedAt: '2026-08-01T00:00:00.000Z',
    projects: [],
    workspaceAssets: [],
  };
}

function jsonResponse(value, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

test('account cards list, save and forget through the cards route', async () => {
  const calls = [];
  const row = {
    cardId: 'lw-b0fe81f61b44', name: 'Hall', hostname: null, address: '192.168.18.70',
    firmwareVersion: '1.2.20', buildNumber: 1900, projectId: null, projectTitle: 'Hallway',
    lastSeenAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z',
  };
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === 'DELETE') return Response.json({ forgotten: true });
      if (init.method === 'PUT') return Response.json({ card: row });
      return Response.json({ cards: [row] });
    },
  });
  assert.deepEqual(await client.listCards(), [row]);
  assert.deepEqual(await client.saveCard(row.cardId, { name: 'Hall', address: '192.168.18.70' }), row);
  assert.deepEqual(await client.forgetCard(row.cardId), { forgotten: true });
  assert.deepEqual(calls.map(entry => [entry.method, entry.url]), [
    ['GET', '/api/library/cards'],
    ['PUT', '/api/library/cards/lw-b0fe81f61b44'],
    ['DELETE', '/api/library/cards/lw-b0fe81f61b44'],
  ]);
  assert.deepEqual(JSON.parse(calls[1].body), { name: 'Hall', address: '192.168.18.70' });
  await assert.rejects(() => client.saveCard('nope', {}), TypeError);
  await assert.rejects(() => client.forgetCard('../x'), TypeError);
});

const ARTWORK = {
  id: 'art-1', name: 'Lotus', placeId: 'place-1', position: 0, projectId: 'remote-one', projectTitle: 'Cloud piece',
  cardId: 'lw-b0fe81f61b44', publishedRevision: 2, publishedAt: '2026-12-11T00:00:00.000Z',
  installedRevision: 1, installedAt: '2026-12-10T00:00:00.000Z', firmwareVersion: '1.2.21', buildNumber: 1900,
  seenAt: '2026-12-11T01:00:00.000Z', latestRevision: 3,
};

test('plate search asks the registry route with the typed text and keeps only well formed rows', async () => {
  const urls = [];
  const client = createCloudLibraryClient({
    async fetchImpl(url) {
      urls.push(url);
      return Response.json({ plates: [{ code: 'AR-7K2M9QXP', title: 'Lotus Rising', edition: 'Unique' }, { title: 'no code' }] });
    },
  });
  assert.deepEqual(await client.searchPlates('lot us'), [{ code: 'AR-7K2M9QXP', title: 'Lotus Rising', edition: 'Unique' }]);
  assert.deepEqual(urls, ['/api/library/registry/plates?q=lot+us']);
});

test('artworks and places use the section 4 routes with request ids on writes', async () => {
  const calls = [];
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push({ url, method: init.method, body: init.body, request: init.headers['x-lightweaver-request'] });
      if (init.method === 'DELETE') return Response.json({ deleted: true });
      if (url.endsWith('/artworks') && init.method === 'GET') {
        return Response.json({ places: [{ id: 'place-1', name: 'Austin' }], artworks: [ARTWORK] });
      }
      if (url.includes('/places')) return Response.json({ place: { id: 'place-1', name: 'Austin' } }, { status: 201 });
      if (url.endsWith('/published')) return Response.json({ artwork: ARTWORK, project: { id: 'lwproj-a', name: 'A', version: 3 } });
      return Response.json({ artwork: ARTWORK }, { status: 201 });
    },
  });
  assert.deepEqual(await client.listArtworks(), { places: [{ id: 'place-1', name: 'Austin' }], artworks: [ARTWORK] });
  assert.equal((await client.createPlace({ name: 'Austin' }, { requestId: 'req-1' })).name, 'Austin');
  await client.renamePlace('place-1', { name: 'Austin TX' });
  await client.deletePlace('place-1');
  await client.createArtwork({ name: 'Lotus', placeId: 'place-1', projectId: 'remote-one', cardId: null, position: 0 });
  await client.updateArtwork('art-1', { position: 2, cardId: null });
  await client.publishArtwork('art-1', { revision: 3 });
  await client.reportArtwork('art-1', { installedRevision: 3 });
  await client.publishArtwork('art-1', { revision: 4, light: { name: 'Aurora', colors: ['#003311'] } });
  await client.deleteArtwork('art-1');
  assert.equal((await client.readPublishedArtwork('art-1')).artwork.id, 'art-1');
  assert.deepEqual(calls.map(entry => [entry.method, entry.url]), [
    ['GET', '/api/library/artworks'],
    ['POST', '/api/library/places'],
    ['PUT', '/api/library/places/place-1'],
    ['DELETE', '/api/library/places/place-1'],
    ['POST', '/api/library/artworks'],
    ['PUT', '/api/library/artworks/art-1'],
    ['POST', '/api/library/artworks/art-1/publish'],
    ['POST', '/api/library/artworks/art-1/report'],
    ['POST', '/api/library/artworks/art-1/publish'],
    ['DELETE', '/api/library/artworks/art-1'],
    ['GET', '/api/library/artworks/art-1/published'],
  ]);
  assert.equal(calls[1].request, 'req-1');
  assert.ok(calls[2].request && calls[3].request, 'writes always carry a request id');
  assert.equal(calls[0].request, undefined);
  assert.deepEqual(JSON.parse(calls[5].body), { position: 2, cardId: null });
  assert.deepEqual(JSON.parse(calls[6].body), { revision: 3 });
  assert.deepEqual(JSON.parse(calls[7].body), { installedRevision: 3 });
  assert.deepEqual(JSON.parse(calls[8].body), { revision: 4, light: { name: 'Aurora', colors: ['#003311'] } });
  await assert.rejects(() => client.updateArtwork('../x', {}), TypeError);
  await assert.rejects(() => client.deletePlace(''), TypeError);
});

test('artwork access lists, adds and removes by place or artwork', async () => {
  const calls = [];
  const grant = { id: 'grant-1', placeId: 'place-1', artworkId: null, createdAt: '2026-12-11T00:00:00.000Z' };
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === 'DELETE') return Response.json({ deleted: true });
      if (init.method === 'POST') return Response.json({ grant }, { status: 201 });
      return Response.json({ grants: [grant] });
    },
  });
  assert.deepEqual(await client.listArtworkAccess('account-one'), [grant]);
  assert.deepEqual(await client.addArtworkAccess('account-one', { placeId: 'place-1' }), grant);
  await client.addArtworkAccess('account-one', { artworkId: 'art-1' });
  await client.removeArtworkAccess('account-one', 'grant-1');
  assert.deepEqual(calls.map(entry => [entry.method, entry.url]), [
    ['GET', '/api/library/accounts/account-one/artwork-access'],
    ['POST', '/api/library/accounts/account-one/artwork-access'],
    ['POST', '/api/library/accounts/account-one/artwork-access'],
    ['DELETE', '/api/library/accounts/account-one/artwork-access/grant-1'],
  ]);
  assert.deepEqual(JSON.parse(calls[1].body), { placeId: 'place-1' });
  assert.deepEqual(JSON.parse(calls[2].body), { artworkId: 'art-1' });
});

test('artwork answers that are malformed are refused, and errors keep their codes', async () => {
  const bad = createCloudLibraryClient({ fetchImpl: async () => Response.json({ places: [], artworks: [{ id: 'x' }] }) });
  await assert.rejects(() => bad.listArtworks(), error => error.code === 'invalid_response');
  const full = createCloudLibraryClient({
    fetchImpl: async () => Response.json({ error: { code: 'place_not_empty', message: 'This place still holds artworks.' } }, { status: 409 }),
  });
  await assert.rejects(() => full.deletePlace('place-1'), error => error.code === 'place_not_empty' && error.status === 409);
  const taken = createCloudLibraryClient({
    fetchImpl: async () => Response.json({ error: { code: 'card_in_use', message: 'That card already belongs to another artwork.' } }, { status: 409 }),
  });
  await assert.rejects(() => taken.createArtwork({ name: 'A' }), error => error.code === 'card_in_use');
});

test('account cards refuse a malformed list and surface network failures', async () => {
  const bad = createCloudLibraryClient({ fetchImpl: async () => Response.json({ cards: [{ cardId: 'x' }] }) });
  await assert.rejects(() => bad.listCards(), error => error.code === 'invalid_response');
  const offline = createCloudLibraryClient({ fetchImpl: async () => { throw new TypeError('offline'); } });
  await assert.rejects(() => offline.listCards(), error => error.code === 'network_error');
});

test('reads same-origin no-store JSON responses', async () => {
  const requests = [];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return jsonResponse({ projects: [projectMetadata({ revision: 3 })] });
    },
  });

  const projects = await client.listProjects({ state: 'archived' });

  assert.deepEqual(projects, [projectMetadata({ revision: 3 })]);
  assert.equal(requests[0].url, '/api/library/projects?state=archived');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.equal(requests[0].options.cache, 'no-store');
});

test('normalizes authentication, permission, and revision conflict responses', async t => {
  for (const [status, code, state] of [
    [401, 'unauthenticated', 'sign-in'],
    [403, 'forbidden', 'permission'],
    [409, 'revision_conflict', 'conflict'],
  ]) {
    await t.test(String(status), async () => {
      const client = createCloudLibraryClient({
        fetchImpl: async () => jsonResponse({
          error: { code, message: `Failure ${status}`, requestId: `request-${status}` },
        }, { status }),
      });

      await assert.rejects(client.getSession(), error => {
        assert.ok(error instanceof CloudLibraryError);
        assert.equal(error.code, code);
        assert.equal(error.state, state);
        assert.equal(error.status, status);
        assert.equal(error.requestId, `request-${status}`);
        return true;
      });
    });
  }
});

test('treats a no-content local session response as signed out without a failing resource', async () => {
  const client = createCloudLibraryClient({
    fetchImpl: async () => new Response(null, {
      status: 204,
      headers: { 'cache-control': 'no-store' },
    }),
  });

  await assert.rejects(client.getSession(), error => {
    assert.ok(error instanceof CloudLibraryError);
    assert.equal(error.code, 'unauthenticated');
    assert.equal(error.state, 'sign-in');
    assert.equal(error.status, 401);
    return true;
  });
});

test('mutations preserve caller idempotency keys and optimistic base revisions', async () => {
  const requests = [];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return jsonResponse({ project: projectMetadata({ revision: 8 }) });
    },
  });
  const project = { version: 3, id: 'portable-one' };

  await client.updateProject('remote-one', {
    baseRevision: 7,
    title: 'Revised piece',
    project,
  }, { requestId: 'retry-safe-request' });

  assert.equal(requests[0].url, '/api/library/projects/remote-one');
  assert.equal(requests[0].options.method, 'PUT');
  assert.equal(requests[0].options.headers['content-type'], 'application/json');
  assert.equal(requests[0].options.headers['x-lightweaver-request'], 'retry-safe-request');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    baseRevision: 7,
    title: 'Revised piece',
    project,
  });
});

test('each mutation receives an idempotency header and backup downloads stay opaque', async () => {
  const requests = [];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (url.endsWith('/backup')) {
        return new Response(JSON.stringify(emptyBackup()), {
          headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
        });
      }
      return jsonResponse({ project: projectMetadata({ id: 'created' }) }, { status: 201 });
    },
  });

  await client.createProject({ title: 'New work', project: { version: 3 } });
  const blob = await client.downloadBackup();

  assert.match(requests[0].options.headers['x-lightweaver-request'], /^[a-zA-Z0-9_-]{1,128}$/);
  assert.ok(blob instanceof Blob);
  assert.deepEqual(JSON.parse(await blob.text()), emptyBackup());
  assert.equal(Object.hasOwn(blob, 'objectKey'), false);
});

test('rejects non-JSON API successes as typed invalid responses', async () => {
  const client = createCloudLibraryClient({
    fetchImpl: async () => new Response('<html>proxy error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  });

  await assert.rejects(
    client.getSession(),
    error => error instanceof CloudLibraryError && error.code === 'invalid_response',
  );
});

test('classifies a manual Cloudflare Access redirect without treating ordinary failures as sign-in', async () => {
  const requests = [];
  const responses = [
    new Response(null, {
      status: 302,
      headers: { location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/app' },
    }),
    jsonResponse({ error: { code: 'library_unavailable', message: 'Temporary failure.' } }, { status: 503 }),
  ];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return responses.shift();
    },
  });

  await assert.rejects(client.getSession(), error => {
    assert.ok(error instanceof CloudLibraryError);
    assert.equal(error.code, 'access_required');
    assert.equal(error.state, 'access');
    return true;
  });
  await assert.rejects(client.getSession(), error => {
    assert.ok(error instanceof CloudLibraryError);
    assert.equal(error.code, 'library_unavailable');
    assert.equal(error.state, 'error');
    return true;
  });
  assert.equal(requests[0].options.redirect, 'manual');
});

test('backup downloads reject HTML and malformed JSON envelopes as typed invalid responses', async t => {
  for (const response of [
    new Response('<html>proxy error</html>', { headers: { 'content-type': 'text/html' } }),
    jsonResponse({ format: 'lightweaver.library-backup', version: 1 }),
  ]) {
    await t.test(response.headers.get('content-type'), async () => {
      const client = createCloudLibraryClient({ fetchImpl: async () => response.clone() });
      await assert.rejects(
        client.downloadBackup(),
        error => error instanceof CloudLibraryError && error.code === 'invalid_response',
      );
    });
  }
});

test('successful JSON response families reject malformed payloads with typed errors', async t => {
  const cases = [
    ['session', {}, client => client.getSession()],
    ['project list', { projects: {} }, client => client.listProjects()],
    ['project', { project: { id: 'remote-one', revision: 1 } }, client => client.createProject({ title: 'A', project: {} })],
    ['opened project document', { project: { ...projectMetadata(), document: {} } }, client => client.readProject('remote-one')],
    ['revision list', { revisions: [{}] }, client => client.listRevisions('remote-one')],
    ['asset', { asset: { kind: 'custom-patterns', revision: '1', value: {} } }, client => client.readAsset('custom-patterns')],
    ['delete', { deleted: 'yes' }, client => client.deleteProject('remote-one', { baseRevision: 1, confirmation: 'DELETE' })],
    ['restore summary', { summary: { projectsCreated: '1', assetsCreated: 0 } }, client => client.restoreBackup(emptyBackup())],
  ];

  for (const [name, payload, invoke] of cases) {
    await t.test(name, async () => {
      const client = createCloudLibraryClient({ fetchImpl: async () => jsonResponse(payload) });
      await assert.rejects(
        invoke(client),
        error => error instanceof CloudLibraryError && error.code === 'invalid_response',
      );
    });
  }
});

test('uses native account endpoints with same-origin credentials and validates sessions', async () => {
  const requests = [];
  const responses = [
    { session: nativeSession({ mustChangePassword: true }) },
    { session: nativeSession() },
    { session: nativeSession() },
    { loggedOut: true },
  ];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return jsonResponse(responses.shift());
    },
  });

  assert.deepEqual(await client.login({ username: 'studio-owner', password: 'temporary-password' }), nativeSession({ mustChangePassword: true }));
  assert.deepEqual(await client.getAccountSession(), nativeSession());
  assert.deepEqual(await client.changePassword('a-personal-password'), nativeSession());
  assert.deepEqual(await client.logout(), { loggedOut: true });

  assert.deepEqual(requests.map(request => [request.url, request.options.method]), [
    ['/api/account/login', 'POST'],
    ['/api/account/session', 'GET'],
    ['/api/account/password', 'POST'],
    ['/api/account/logout', 'POST'],
  ]);
  assert.ok(requests.every(request => request.options.credentials === 'same-origin'));
  assert.equal(requests[0].options.signal, undefined);
  assert.ok(requests[1].options.signal instanceof AbortSignal);
  assert.equal(requests[2].options.signal, undefined);
  assert.ok(requests[3].options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(requests[0].options.body), { username: 'studio-owner', password: 'temporary-password' });
  assert.deepEqual(JSON.parse(requests[2].options.body), { password: 'a-personal-password' });
  assert.deepEqual(JSON.parse(requests[3].options.body), {});
});

test('validates every native account response family', async t => {
  const cases = [
    ['login session', { session: { ...nativeSession(), mustChangePassword: 'no' } }, client => client.login({ username: 'owner', password: 'password' })],
    ['account session', { session: { ...nativeSession(), role: 'admin' } }, client => client.getAccountSession()],
    ['password session', { session: { ...nativeSession(), displayName: '' } }, client => client.changePassword('twelve-characters')],
    ['logout', { loggedOut: 'yes' }, client => client.logout()],
    ['account list', { accounts: [{ ...account(), status: 'pending' }] }, client => client.listAccounts()],
    ['account create', { account: { ...account(), id: '' } }, client => client.createAccount({ username: 'a', displayName: 'A', role: 'worker', temporaryPassword: 'temporary-pass' })],
    ['assignment list', { assignments: [{ projectId: 'official', draftProjectId: 2 }] }, client => client.listAssignments('account-one')],
    ['assignment create', { assignment: { customerId: 'account-one', projectId: '', draftProjectId: 'draft-one', assignedAt: 'now', project: projectMetadata() } }, client => client.assignProject('account-one', 'official-one')],
    ['assignment delete', { unassigned: false }, client => client.unassignProject('account-one', 'official-one')],
    ['draft list', { drafts: [{ ...projectMetadata(), draftOfProjectId: 'official-one' }] }, client => client.listProjectDrafts('official-one')],
    ['promotion', { project: { ...projectMetadata(), revision: 0 } }, client => client.promoteDraft('draft-one', { officialBaseRevision: 2, draftBaseRevision: 3 })],
  ];

  for (const [name, payload, invoke] of cases) {
    await t.test(name, async () => {
      const client = createCloudLibraryClient({ fetchImpl: async () => jsonResponse(payload) });
      await assert.rejects(invoke(client), error => error instanceof CloudLibraryError && error.code === 'invalid_response');
    });
  }
});

test('sends account administration, assignments, and exact draft promotion payloads', async () => {
  const requests = [];
  const client = createCloudLibraryClient({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (url === '/api/library/accounts' && options.method === 'GET') return jsonResponse({ accounts: [] });
      if (url.endsWith('/assignments') && options.method === 'GET') return jsonResponse({ assignments: [] });
      if (url.endsWith('/assignments') && options.method === 'POST') return jsonResponse({ assignment: {
        customerId: 'account-one',
        projectId: 'official-one',
        draftProjectId: 'draft-one',
        assignedAt: '2026-08-01T00:00:00.000Z',
        project: projectMetadata({
          id: 'draft-one',
          draftOfProjectId: 'official-one',
          draftOwnerAccountId: 'account-one',
          officialTitle: 'Cloud piece',
        }),
      } });
      if (options.method === 'DELETE') return jsonResponse({ unassigned: true });
      if (url.endsWith('/drafts')) return jsonResponse({ drafts: [] });
      if (url.endsWith('/promote')) return jsonResponse({ project: projectMetadata({ revision: 4 }) });
      return jsonResponse({ account: account() }, { status: options.method === 'POST' ? 201 : 200 });
    },
  });

  await client.bootstrapOwner({ username: 'owner', displayName: 'Owner', temporaryPassword: 'temporary-pass' });
  await client.listAccounts();
  await client.createAccount({ username: 'customer', displayName: 'Customer', role: 'customer', temporaryPassword: 'temporary-pass' });
  await client.resetAccountPassword('account-one', 'replacement-pass');
  await client.setAccountStatus('account-one', 'disabled');
  await client.setAccountRole('account-one', 'worker');
  await client.listAssignments('account-one');
  await client.assignProject('account-one', 'official-one');
  await client.unassignProject('account-one', 'official-one');
  await client.listProjectDrafts('official-one');
  await client.promoteDraft('draft-one', { officialBaseRevision: 2, draftBaseRevision: 7 });

  assert.deepEqual(requests.map(request => [request.url, request.options.method]), [
    ['/api/library/accounts/bootstrap', 'POST'],
    ['/api/library/accounts', 'GET'],
    ['/api/library/accounts', 'POST'],
    ['/api/library/accounts/account-one/reset', 'POST'],
    ['/api/library/accounts/account-one/status', 'POST'],
    ['/api/library/accounts/account-one/role', 'POST'],
    ['/api/library/accounts/account-one/assignments', 'GET'],
    ['/api/library/accounts/account-one/assignments', 'POST'],
    ['/api/library/accounts/account-one/assignments/official-one', 'DELETE'],
    ['/api/library/projects/official-one/drafts', 'GET'],
    ['/api/library/projects/draft-one/promote', 'POST'],
  ]);
  for (const request of requests) {
    if (/\/accounts$|\/(?:role|status)$/.test(request.url) || (request.url.endsWith('/assignments') && request.options.method === 'GET')) {
      assert.ok(request.options.signal instanceof AbortSignal, request.url);
    }
    if (request.url.includes('/projects/')) assert.equal(request.options.signal, undefined);
  }
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    officialBaseRevision: 2,
    draftBaseRevision: 7,
  });
});

test('share client methods call the share routes and reject malformed answers', async () => {
  const calls = [];
  const share = {
    id: 'share-one', projectId: 'remote-one', revision: 1, expiresAt: '2027-01-01T00:00:00.000Z', status: 'active',
  };
  const answers = [
    Response.json({ share, url: 'https://led.mandalacodes.com/?share=abc' }, { status: 201 }),
    Response.json({ shares: [share] }),
    Response.json({ share: { ...share, status: 'revoked' } }),
    Response.json({ project: projectMetadata({ id: 'copy-one' }) }, { status: 201 }),
    Response.json({ project: projectMetadata({ id: 'copy-one' }) }),
    Response.json({ share, url: 'javascript:alert(1)' }, { status: 201 }),
  ];
  const client = createCloudLibraryClient({
    async fetchImpl(url, options) {
      calls.push([options.method, url]);
      return answers.shift();
    },
  });
  const created = await client.createProjectShare('remote-one');
  assert.equal(created.url, 'https://led.mandalacodes.com/?share=abc');
  assert.equal((await client.listProjectShares('remote-one')).length, 1);
  assert.equal((await client.revokeProjectShare('remote-one', 'share-one')).status, 'revoked');
  const first = await client.redeemShare('T'.repeat(43));
  assert.deepEqual([first.project.id, first.created], ['copy-one', true]);
  assert.equal((await client.redeemShare('T'.repeat(43))).created, false);
  await assert.rejects(() => client.createProjectShare('remote-one'), error => error.code === 'invalid_response');
  assert.deepEqual(calls.slice(0, 5), [
    ['POST', '/api/library/projects/remote-one/share'],
    ['GET', '/api/library/projects/remote-one/shares'],
    ['DELETE', '/api/library/projects/remote-one/shares/share-one'],
    ['POST', `/api/library/shares/${'T'.repeat(43)}/redeem`],
    ['POST', `/api/library/shares/${'T'.repeat(43)}/redeem`],
  ]);
});

test('scenes of a place use the place routes with request ids on writes and refuse a bad answer', async () => {
  const calls = [];
  const payload = { version: 1, pieces: [{ artworkId: 'art-1', lookId: 'aurora', lookName: 'Aurora', brightness: 0.5 }], playing: true };
  const SCENE = { id: 'scene-1', placeId: 'place-1', name: 'Evening', payload, updatedAt: '2026-12-14T00:00:00.000Z' };
  let answer = SCENE;
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push({ url, method: init.method, body: init.body, request: init.headers['x-lightweaver-request'] });
      if (init.method === 'DELETE') return Response.json({ deleted: true });
      if (init.method === 'GET') return Response.json({ scenes: [answer] });
      return Response.json({ scene: answer }, { status: init.method === 'POST' ? 201 : 200 });
    },
  });
  assert.deepEqual(await client.listPlaceScenes('place-1'), [SCENE]);
  assert.equal((await client.createPlaceScene('place-1', { name: 'Evening', payload }, { requestId: 'req-9' })).id, 'scene-1');
  await client.updatePlaceScene('place-1', 'scene-1', { name: 'Night' });
  await client.updatePlaceScene('place-1', 'scene-1', { payload });
  assert.deepEqual(await client.deletePlaceScene('place-1', 'scene-1'), { deleted: true });
  assert.deepEqual(calls.map(entry => [entry.method, entry.url]), [
    ['GET', '/api/library/places/place-1/scenes'],
    ['POST', '/api/library/places/place-1/scenes'],
    ['PUT', '/api/library/places/place-1/scenes/scene-1'],
    ['PUT', '/api/library/places/place-1/scenes/scene-1'],
    ['DELETE', '/api/library/places/place-1/scenes/scene-1'],
  ]);
  assert.equal(calls[0].request, undefined);
  assert.equal(calls[1].request, 'req-9');
  assert.ok(calls[2].request && calls[4].request, 'writes always carry a request id');
  assert.deepEqual(JSON.parse(calls[1].body), { name: 'Evening', payload });
  assert.deepEqual(JSON.parse(calls[2].body), { name: 'Night' });
  assert.deepEqual(JSON.parse(calls[3].body), { payload });
  await assert.rejects(() => client.listPlaceScenes('../x'), TypeError);
  await assert.rejects(() => client.deletePlaceScene('place-1', ''), TypeError);
  answer = { ...SCENE, payload: { ...payload, pieces: [{ artworkId: 'art-1', lookId: null, lookName: null, brightness: 4 }] } };
  await assert.rejects(() => client.listPlaceScenes('place-1'));
});

test('the linked pieces of a place are read and saved whole, and an odd answer is refused', async () => {
  const calls = [];
  let answer = { linked: null, canChange: true };
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push([init.method, url, init.body && JSON.parse(init.body), Boolean(init.headers['x-lightweaver-request'])]);
      return Response.json(answer);
    },
  });
  assert.deepEqual(await client.readPlaceLink('place-1'), answer);
  answer = { linked: ['b', 'a'], canChange: false };
  assert.deepEqual(await client.savePlaceLink('place-1', ['b', 'a']), answer);
  assert.deepEqual(calls, [
    ['GET', '/api/library/places/place-1/link', undefined, false],
    ['PUT', '/api/library/places/place-1/link', { linked: ['b', 'a'] }, true],
  ]);
  for (answer of [{ linked: 'a', canChange: true }, { linked: [1], canChange: true }, { linked: [] }]) {
    await assert.rejects(() => client.readPlaceLink('place-1'));
  }
  await assert.rejects(() => client.readPlaceLink('../x'), TypeError);
});

test('the private link routes read, make once, and turn off, and a token is only taken from the make answer', async () => {
  const calls = [];
  const token = 'A'.repeat(43);
  const client = createCloudLibraryClient({
    async fetchImpl(url, init) {
      calls.push({ url, method: init.method, request: init.headers['x-lightweaver-request'] });
      if (init.method === 'POST') return Response.json({ link: { createdAt: '2026-12-15T00:00:00.000Z' }, token }, { status: 201 });
      if (init.method === 'DELETE') return Response.json({ link: null });
      return Response.json({ link: null });
    },
  });
  assert.equal(await client.readArtworkLink('art-1'), null);
  assert.deepEqual(await client.makeArtworkLink('art-1'), { link: { createdAt: '2026-12-15T00:00:00.000Z' }, token });
  assert.equal(await client.turnOffArtworkLink('art-1'), null);
  assert.deepEqual(calls.map(call => [call.method, call.url]), [
    ['GET', '/api/library/artworks/art-1/link'],
    ['POST', '/api/library/artworks/art-1/link'],
    ['DELETE', '/api/library/artworks/art-1/link'],
  ]);
  assert.equal(calls[0].request, undefined);
  assert.ok(calls[1].request && calls[2].request, 'writes always carry a request id');
  await assert.rejects(() => client.makeArtworkLink('../x'), TypeError);
  const odd = createCloudLibraryClient({ fetchImpl: async () => Response.json({ link: { createdAt: 'x' }, token: 'short' }, { status: 201 }) });
  await assert.rejects(() => odd.makeArtworkLink('art-1'));
  const bare = createCloudLibraryClient({ fetchImpl: async () => Response.json({ link: null, token }, { status: 201 }) });
  await assert.rejects(() => bare.makeArtworkLink('art-1'));
});
