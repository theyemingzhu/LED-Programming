import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryLibraryStore } from '../library/_shared/memoryStore.js';
import { hashLinkToken, makeLinkToken, bearerLinkToken, LINK_TOKEN } from '../library/_shared/artworkLinks.js';
import { handlePiecePagesRequest } from './[[path]].js';

const SITE = 'https://led.mandalacodes.com';
const PLAYER = 'https://light.mandalacodes.com';
const owner = { email: 'owner@example.test', role: 'owner', subject: 'access-owner' };
const key = () => crypto.randomUUID();
const NO_LINK = 'This private link no longer works. Ask the maker for a new one.';

function portableProject(id, name) {
  return {
    version: 3, id, name,
    layout: { strips: [], starterPending: false, viewBox: '0 0 640 400' },
    pattern: { activePatternId: 'aurora', masterBrightness: 1 },
    show: {}, live: {}, devices: {},
  };
}

async function setup() {
  const store = createMemoryLibraryStore();
  const projectA = await store.createProject({ title: 'Hall piece', project: portableProject('lwproj-a', 'Hall'), actor: owner, idempotencyKey: key() });
  const projectB = await store.createProject({ title: 'Tree piece', project: portableProject('lwproj-b', 'Tree'), actor: owner, idempotencyKey: key() });
  const place = await store.createPlace({ place: { name: 'Austin' }, actor: owner, idempotencyKey: key() });
  const hall = await store.createArtwork({ artwork: { name: 'Hall', placeId: place.id, projectId: projectA.id, cardId: 'lw-b0fe81f61b44' }, actor: owner, idempotencyKey: key() });
  const tree = await store.createArtwork({ artwork: { name: 'Tree', placeId: place.id, projectId: projectB.id, cardId: null }, actor: owner, idempotencyKey: key() });
  const link = async artwork => {
    const token = makeLinkToken();
    await store.createArtworkLink({ id: artwork.id, tokenHash: await hashLinkToken(token), actor: owner, idempotencyKey: key() });
    return token;
  };
  const call = (method, path, { token, body, origin = PLAYER, headers = {} } = {}) => handlePiecePagesRequest({
    request: new Request(`${SITE}/api/piece${path}`, {
      method,
      headers: {
        ...(origin ? { origin } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env: {},
  }, { store });
  return { store, hall, tree, link, call, projectA, projectB };
}

test('token helpers: 32 random bytes, hex hash, and a bearer header read only when it is shaped like a token', async () => {
  const token = makeLinkToken();
  assert.match(token, LINK_TOKEN);
  assert.notEqual(token, makeLinkToken());
  assert.match(await hashLinkToken(token), /^[0-9a-f]{64}$/);
  assert.equal(await hashLinkToken(token), await hashLinkToken(token));
  const request = value => new Request(SITE, { headers: value ? { authorization: value } : {} });
  assert.equal(bearerLinkToken(request(`Bearer ${token}`)), token);
  for (const bad of [null, `Bearer ${token}x`, `Bearer ${token.slice(1)}`, 'Bearer ', `Basic ${token}`, `Bearer ${token} ${token}`, `bearer ${token}`]) {
    assert.equal(bearerLinkToken(request(bad)), null, String(bad));
  }
});

test('version: the name, the sent version and its date, and what was last heard; no project body', async () => {
  const ctx = await setup();
  const token = await ctx.link(ctx.hall);
  const before = await ctx.call('GET', '/version', { token });
  assert.equal(before.status, 409);
  assert.equal((await before.json()).error.code, 'nothing_published');
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  const answer = await ctx.call('GET', '/version', { token });
  assert.equal(answer.status, 200);
  const body = await answer.json();
  assert.deepEqual(Object.keys(body), ['artwork']);
  assert.deepEqual(Object.keys(body.artwork).sort(), ['artworkId', 'installedRevision', 'name', 'publishedAt', 'publishedRevision', 'registryCode']);
  assert.equal(body.artwork.name, 'Hall');
  assert.equal(body.artwork.artworkId, ctx.hall.id);
  assert.equal(body.artwork.registryCode, null);
  assert.equal(body.artwork.publishedRevision, 1);
  assert.match(body.artwork.publishedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(body.artwork.installedRevision, null);
  assert.equal(JSON.stringify(body).includes('lwproj-a'), false);
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.equal(answer.headers.get('access-control-allow-origin'), PLAYER);
  assert.equal(answer.headers.get('access-control-allow-credentials'), null);
});

test('version: a plated piece also answers its plate code, and only its own', async () => {
  const ctx = await setup();
  await ctx.store.updateArtwork({ id: ctx.hall.id, changes: { registryCode: 'AR-ABCD2345' }, actor: owner, idempotencyKey: key() });
  const token = await ctx.link(ctx.hall);
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  const body = await (await ctx.call('GET', '/version', { token })).json();
  assert.equal(body.artwork.artworkId, ctx.hall.id);
  assert.equal(body.artwork.registryCode, 'AR-ABCD2345');
  assert.equal(JSON.stringify(body).includes(ctx.tree.id), false);
});

test('project: exactly what the signed-in published read gives, with no author', async () => {
  const ctx = await setup();
  const token = await ctx.link(ctx.hall);
  assert.equal((await ctx.call('GET', '/project', { token })).status, 409);
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  const answer = await ctx.call('GET', '/project', { token });
  assert.equal(answer.status, 200);
  const body = await answer.json();
  const expected = await ctx.store.readPublishedArtwork({ id: ctx.hall.id, identity: owner });
  delete expected.artwork.publishedBy;
  assert.deepEqual(body, JSON.parse(JSON.stringify(expected)));
  assert.equal('publishedBy' in body.artwork, false);
  assert.equal(body.project.id, 'lwproj-a');
});

test('report: records the version the piece holds, for that artwork only', async () => {
  const ctx = await setup();
  const tokenA = await ctx.link(ctx.hall);
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  const done = await ctx.call('POST', '/report', { token: tokenA, body: { revision: 1, firmwareVersion: '1.2.21', buildNumber: 1906 } });
  assert.equal(done.status, 200);
  const body = await done.json();
  assert.equal(body.artwork.installedRevision, 1);
  assert.equal(body.artwork.firmwareVersion, '1.2.21');
  assert.equal(body.artwork.buildNumber, 1906);
  assert.equal((await ctx.call('GET', '/version', { token: tokenA })).status, 200);
  assert.equal((await (await ctx.call('GET', '/version', { token: tokenA })).json()).artwork.installedRevision, 1);
  const list = await ctx.store.listArtworks({ identity: owner });
  assert.equal(list.artworks.find(item => item.id === ctx.tree.id).installedRevision, null, 'the other artwork is untouched');
  for (const bad of [{}, { revision: 0 }, { revision: 1.5 }, { revision: '1' }, { revision: 1, extra: true }, { revision: 1, firmwareVersion: '!' }, { revision: 1, buildNumber: -1 }]) {
    assert.equal((await ctx.call('POST', '/report', { token: tokenA, body: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ctx.call('POST', '/report', { token: tokenA })).status, 415);
});

test('the token of one artwork can never read or report another', async () => {
  const ctx = await setup();
  const tokenA = await ctx.link(ctx.hall);
  const tokenB = await ctx.link(ctx.tree);
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  await ctx.store.publishArtwork({ id: ctx.tree.id, revision: 1, actor: owner, idempotencyKey: key() });
  assert.equal((await (await ctx.call('GET', '/version', { token: tokenA })).json()).artwork.name, 'Hall');
  assert.equal((await (await ctx.call('GET', '/version', { token: tokenB })).json()).artwork.name, 'Tree');
  assert.equal((await (await ctx.call('GET', '/project', { token: tokenA })).json()).project.id, 'lwproj-a');
  assert.equal((await (await ctx.call('GET', '/project', { token: tokenB })).json()).project.id, 'lwproj-b');
  await ctx.call('POST', '/report', { token: tokenA, body: { revision: 1 } });
  const list = (await ctx.store.listArtworks({ identity: owner })).artworks;
  assert.equal(list.find(item => item.id === ctx.hall.id).installedRevision, 1);
  assert.equal(list.find(item => item.id === ctx.tree.id).installedRevision, null);
  // A request cannot name another artwork: no id, query or body field is read.
  const sneaky = await ctx.call('GET', `/version?artworkId=${ctx.tree.id}&id=${ctx.tree.id}`, { token: tokenA });
  assert.equal((await sneaky.json()).artwork.name, 'Hall');
  const other = await ctx.call('POST', '/report', { token: tokenA, body: { revision: 1, artworkId: ctx.tree.id } });
  assert.equal(other.status, 400);
});

test('unknown, malformed, missing and turned-off tokens all get one 404 with one sentence', async () => {
  const ctx = await setup();
  const live = await ctx.link(ctx.hall);
  const off = await ctx.link(ctx.hall);
  await ctx.store.revokeArtworkLink({ id: ctx.hall.id, actor: owner, idempotencyKey: key() });
  await ctx.store.createArtworkLink({ id: ctx.hall.id, tokenHash: await hashLinkToken(live), actor: owner, idempotencyKey: key() });
  const bodies = [];
  for (const header of [`Bearer ${makeLinkToken()}`, 'Bearer short', 'Bearer ', 'nonsense', `Bearer ${off}`]) {
    for (const [method, path, body] of [['GET', '/version'], ['GET', '/project'], ['POST', '/report', { revision: 1 }]]) {
      const response = await ctx.call(method, path, { headers: { authorization: header }, body });
      assert.equal(response.status, 404, `${header} ${path}`);
      bodies.push(JSON.stringify(await response.json()));
    }
  }
  const none = await ctx.call('GET', '/version');
  assert.equal(none.status, 404);
  bodies.push(JSON.stringify(await none.json()));
  assert.equal(new Set(bodies).size, 1, 'one body for every case');
  assert.deepEqual(JSON.parse(bodies[0]), { error: { code: 'not_found', message: NO_LINK } });
  // The token that was made last (via the store) works again, and the earlier one stays off.
  assert.equal((await ctx.call('GET', '/version', { token: live })).status, 409);
});

test('CORS: only the player and local dev origins; no credentials; preflight answers', async () => {
  const ctx = await setup();
  const token = await ctx.link(ctx.hall);
  const preflight = await ctx.call('OPTIONS', '/version', { headers: { 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), PLAYER);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
  assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
  assert.equal(preflight.headers.get('cache-control'), 'no-store');
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:4173']) {
    assert.equal((await ctx.call('GET', '/version', { token, origin })).headers.get('access-control-allow-origin'), origin);
  }
  for (const origin of ['https://evil.example', 'https://light.mandalacodes.com.evil.example', 'http://light.mandalacodes.com', 'https://led.mandalacodes.com', 'http://localhost.evil.example']) {
    const response = await ctx.call('GET', '/version', { token, origin });
    assert.equal(response.status, 403, origin);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  // No Origin header (curl, a native client) is allowed to ask; it gets no CORS headers.
  const direct = await ctx.call('GET', '/version', { token, origin: null });
  assert.equal(direct.status, 409);
  assert.equal(direct.headers.get('access-control-allow-origin'), null);
});

test('routes and methods: the token is never read from a URL, other methods and paths are refused', async () => {
  const ctx = await setup();
  const token = await ctx.link(ctx.hall);
  assert.equal((await ctx.call('GET', `/version?token=${token}`)).status, 404, 'a query token does nothing');
  assert.equal((await ctx.call('GET', `/version?access_token=${token}`)).status, 404);
  assert.equal((await ctx.call('POST', '/version', { token, body: {} })).status, 405);
  assert.equal((await ctx.call('GET', '/report', { token })).status, 405);
  assert.equal((await ctx.call('DELETE', '/project', { token })).status, 405);
  assert.equal((await ctx.call('GET', '/other', { token })).status, 404);
  assert.equal((await ctx.call('GET', `/${token}`)).status, 404);
});

test('no store at all is a plain unavailable answer, not a crash', async () => {
  const response = await handlePiecePagesRequest({
    request: new Request(`${SITE}/api/piece/version`, { headers: { origin: PLAYER, authorization: `Bearer ${makeLinkToken()}` } }),
    env: {},
  });
  assert.equal(response.status, 503);
});

test('report: the player may send where the piece was reached; version never returns it', async () => {
  const ctx = await setup();
  const token = await ctx.link(ctx.hall);
  await ctx.store.publishArtwork({ id: ctx.hall.id, revision: 1, actor: owner, idempotencyKey: key() });
  const done = await ctx.call('POST', '/report', { token, body: { revision: 1, hostname: 'lw-b0fe81f61b44.local', address: '192.168.18.70' } });
  assert.equal(done.status, 200);
  const list = await ctx.store.listArtworks({ identity: owner });
  const hall = list.artworks.find(item => item.id === ctx.hall.id);
  assert.equal(hall.cardHostname, 'lw-b0fe81f61b44.local');
  assert.equal(hall.cardAddress, '192.168.18.70');
  const version = await (await ctx.call('GET', '/version', { token })).json();
  assert.deepEqual(Object.keys(version.artwork).sort(), ['artworkId', 'installedRevision', 'name', 'publishedAt', 'publishedRevision', 'registryCode']);
  assert.equal(JSON.stringify(version).includes('192.168'), false);
  assert.equal(JSON.stringify(version).includes('.local'), false);
  // An omitted host leaves the stored one alone.
  await ctx.call('POST', '/report', { token, body: { revision: 1 } });
  assert.equal((await ctx.store.listArtworks({ identity: owner })).artworks.find(item => item.id === ctx.hall.id).cardAddress, '192.168.18.70');
  for (const bad of [{ hostname: 'example.com' }, { address: '8.8.8.8' }, { hostname: 'http://x.local' }, { address: 'a\u0001b' }]) {
    const refused = await ctx.call('POST', '/report', { token, body: { revision: 1, ...bad } });
    assert.equal(refused.status, 400, JSON.stringify(bad));
  }
});
