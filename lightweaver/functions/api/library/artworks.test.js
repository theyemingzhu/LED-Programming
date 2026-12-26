import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  createAccountStore,
  createMemoryAccountRepository,
} from './_shared/accountStore.js';
import { nextPlaceLinkPayload } from './_shared/artworks.js';
import { createMemoryLibraryStore } from './_shared/memoryStore.js';
import { handleLibraryRequest } from './_shared/router.js';
import { createRegistryKeeperReader } from './_shared/registryKeepers.js';
import { createPieceLightWriter } from './_shared/registryLight.js';
import { createRegistryPlateReader } from './_shared/registryPlates.js';

const ORIGIN = 'https://led.mandalacodes.com';
const CARD_A = 'lw-b0fe81f61b44';
const CARD_B = 'lw-aaaaaaaaaaaa';

function portableProject({ id = 'lwproj-art', name = 'Artwork Project', brightness = 1 } = {}) {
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

const accessOwner = { email: 'owner@example.test', role: 'owner', subject: 'access-owner' };
const accessWorker = { email: 'worker@example.test', role: 'worker', subject: 'access-worker' };

function nativeIdentity(account) {
  return {
    accountId: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    mustChangePassword: false,
    subject: `account:${account.id}`,
  };
}

async function setup() {
  const store = createMemoryLibraryStore();
  const repository = createMemoryAccountRepository();
  const accountStore = createAccountStore(repository, {
    passwordIterations: 1,
    now: () => '2026-12-01T00:00:00.000Z',
  });
  const accounts = {};
  for (const [username, role] of [['boss', 'owner'], ['crew', 'worker'], ['keeper', 'customer'], ['visitor', 'customer'], ['neighbor', 'customer']]) {
    accounts[username] = await accountStore.createAccount({
      username, displayName: username, role, temporaryPassword: 'temporary-passphrase',
    });
  }
  const who = {
    accessOwner,
    accessWorker,
    owner: nativeIdentity(accounts.boss),
    worker: nativeIdentity(accounts.crew),
    keeper: nativeIdentity(accounts.keeper),
    visitor: nativeIdentity(accounts.visitor),
    neighbor: nativeIdentity(accounts.neighbor),
  };

  const registry = { reader: undefined, light: undefined, plates: undefined, held: undefined };

  async function call(identity, method, path, body, { origin = ORIGIN } = {}) {
    const hasBody = body !== undefined;
    const headers = new Headers({ 'x-lightweaver-request': crypto.randomUUID() });
    if (hasBody) headers.set('content-type', 'application/json');
    if (origin !== null) headers.set('origin', origin);
    const response = await handleLibraryRequest({
      request: new Request(`${ORIGIN}/api/library${path}`, {
        method, headers, body: hasBody ? JSON.stringify(body) : undefined,
      }),
      identity,
      store,
      accountStore,
      registryHeld: registry.held,
      registryKeepers: registry.reader,
      registryLight: registry.light,
      registryPlates: registry.plates,
      maxBytes: 1024 * 1024,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  }

  const project = await store.createProject({
    title: 'Austin piece', project: portableProject(), actor: accessOwner, idempotencyKey: crypto.randomUUID(),
  });
  const other = await store.createProject({
    title: 'Other piece', project: portableProject({ id: 'lwproj-other', name: 'Other' }), actor: accessOwner, idempotencyKey: crypto.randomUUID(),
  });
  return { store, accountStore, repository, registry, accounts, who, call, project, other };
}

async function withArtwork(ctx, { cardId = CARD_A, name = 'Hall' } = {}) {
  const place = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Austin' })).body.place;
  const artwork = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name, placeId: place.id, projectId: ctx.project.id, ...(cardId ? { cardId } : {}),
  })).body.artwork;
  return { place, artwork };
}

test('Studio Admin manages unshared work and cannot change plate ownership or remove a grant indirectly', async () => {
  const ctx = await setup();
  const { owner, worker } = ctx.who;
  const { artwork, place } = await withArtwork(ctx);
  const admin = { ...worker, studioAdmin: true };
  const path = '/artworks/' + artwork.id;
  const { place: second } = (await ctx.call(owner, 'POST', '/places', { name: 'Private' })).body;
  assert.equal((await ctx.call(admin, 'PUT', path, { name: 'Renamed' })).status, 200);
  assert.equal((await ctx.call(admin, 'PUT', path, { registryCode: 'AR-ABCDEFGH' })).status, 403);
  assert.equal((await ctx.call(owner, 'PUT', path, { registryCode: 'AR-ABCDEFGH' })).status, 200);
  assert.equal((await ctx.call(admin, 'PUT', path, { registryCode: null })).status, 403);
  assert.equal((await ctx.call(admin, 'DELETE', path)).status, 403);
  assert.equal((await ctx.call(owner, 'PUT', path, { registryCode: null })).status, 200);
  const grants = '/accounts/' + ctx.accounts.keeper.id + '/artwork-access';
  const grant = (await ctx.call(owner, 'POST', grants, { placeId: second.id })).body.grant;
  assert.equal((await ctx.call(admin, 'PUT', path, { placeId: second.id })).status, 403);
  assert.equal((await ctx.call(admin, 'DELETE', '/places/' + second.id)).status, 403);
  assert.equal((await ctx.call(owner, 'DELETE', grants + '/' + grant.id)).status, 200);
  assert.equal((await ctx.call(admin, 'PUT', path, { placeId: second.id })).status, 200);
  assert.equal((await ctx.call(admin, 'DELETE', '/places/' + place.id)).status, 200);
  assert.equal((await ctx.call(admin, 'DELETE', path)).status, 200);
});

test('places: owners and workers add, ordinary workers cannot rename or delete, customers get 403 and the list is sorted', async () => {
  const ctx = await setup();
  for (const identity of [ctx.who.owner, ctx.who.accessOwner]) {
    const made = await ctx.call(identity, 'POST', '/places', { name: 'Zurich' });
    assert.equal(made.status, 201);
    assert.deepEqual(Object.keys(made.body.place).sort(), ['id', 'name']);
  }
  const austin = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'austin' })).body.place;
  for (const identity of [ctx.who.worker, ctx.who.accessWorker]) {
    const added = await ctx.call(identity, 'POST', '/places', { name: 'Zurich' });
    assert.equal(added.status, 201);
    assert.equal((await ctx.call(identity, 'PUT', `/places/${added.body.place.id}`, { name: 'No' })).status, 403);
    assert.equal((await ctx.call(identity, 'DELETE', `/places/${added.body.place.id}`)).status, 403);
  }
  const customerPlace = await ctx.call(ctx.who.keeper, 'POST', '/places', { name: 'No' });
  assert.equal(customerPlace.status, 403);
  assert.equal(customerPlace.body.error.message, 'Only an owner or a worker may add places and artworks.');
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/places/${austin.id}`, { name: 'No' })).status, 403);
  assert.equal((await ctx.call(ctx.who.worker, 'DELETE', `/places/${austin.id}`)).status, 403);
  const renamed = await ctx.call(ctx.who.owner, 'PUT', `/places/${austin.id}`, { name: 'Boston' });
  assert.equal(renamed.status, 200);
  assert.deepEqual(renamed.body.place, { id: austin.id, name: 'Boston' });
  const listed = await ctx.call(ctx.who.worker, 'GET', '/artworks');
  assert.deepEqual(listed.body.places.map(place => place.name), ['Boston', 'Zurich', 'Zurich', 'Zurich', 'Zurich']);
  assert.deepEqual(await ctx.call(ctx.who.owner, 'DELETE', `/places/${austin.id}`), { status: 200, body: { deleted: true } });
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${austin.id}`)).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', '/places/missing', { name: 'x' })).status, 404);
});

test('places refuse bad names and unknown fields', async () => {
  const ctx = await setup();
  for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(81) }, { name: 5 }, { name: 'ok', extra: 1 }, { name: 'a\u0000b' }]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', '/places', body)).status, 400, JSON.stringify(body));
  }
});

test('a place with artworks cannot be deleted until they are gone', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  const refused = await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'place_not_empty');
  await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}`)).status, 200);
});

test('artworks: create returns the full shape and refuses a card another artwork holds', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  assert.deepEqual(artwork, {
    id: artwork.id,
    name: 'Hall',
    placeId: place.id,
    position: 0,
    projectId: ctx.project.id,
    projectTitle: 'Austin piece',
    cardId: CARD_A,
    registryCode: null,
    publishedRevision: null,
    publishedAt: null,
    publishedBy: null,
    installedRevision: null,
    installedAt: null,
    firmwareVersion: null,
    buildNumber: null,
    cardHostname: null,
    cardAddress: null,
    plugNote: null,
    resume: null,
    dailyCheck: { on: false },
    seenAt: null,
    latestRevision: 1,
  });
  const twin = await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Twin', placeId: place.id, projectId: ctx.project.id, cardId: CARD_A,
  });
  assert.equal(twin.status, 409);
  assert.equal(twin.body.error.code, 'card_in_use');
  const noCard = await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'No card yet', placeId: place.id, projectId: ctx.project.id,
  });
  assert.equal(noCard.status, 201);
  assert.equal(noCard.body.artwork.cardId, null);
  const second = await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'No card either', placeId: place.id, projectId: ctx.project.id, cardId: null,
  });
  assert.equal(second.status, 201);
  const denied = await ctx.call(ctx.who.keeper, 'POST', '/artworks', { name: 'No', placeId: place.id, projectId: ctx.project.id });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.message, 'Only an owner or a worker may add places and artworks.');
  // A plate decides who sees a piece, so only an owner sets one.
  for (const identity of [ctx.who.worker, ctx.who.accessWorker]) {
    const plated = await ctx.call(identity, 'POST', '/artworks', {
      name: 'Plated', placeId: place.id, projectId: ctx.project.id, registryCode: 'AR-ABCDEFGH',
    });
    assert.equal(plated.status, 403);
  }
  const cards = [CARD_B, 'lw-bbbbbbbbbbbb'];
  for (const [index, identity] of [ctx.who.worker, ctx.who.accessWorker].entries()) {
    const added = await ctx.call(identity, 'POST', '/artworks', {
      name: `Found ${index}`, placeId: place.id, projectId: ctx.project.id, cardId: cards[index],
      cardHostname: `lw-found${index}.local`, cardAddress: `192.168.1.${30 + index}`,
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.artwork.cardId, cards[index]);
    assert.equal(added.body.artwork.cardAddress, `192.168.1.${30 + index}`);
    assert.equal((await ctx.call(identity, 'PUT', `/artworks/${added.body.artwork.id}`, { name: 'No' })).status, 403);
    assert.equal((await ctx.call(identity, 'DELETE', `/artworks/${added.body.artwork.id}`)).status, 403);
  }
});

test('artworks refuse bad bodies, unknown fields, missing places and projects, and customer drafts', async () => {
  const ctx = await setup();
  const place = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Austin' })).body.place;
  const good = { name: 'Hall', placeId: place.id, projectId: ctx.project.id };
  for (const body of [
    { ...good, extra: 'no' }, { ...good, name: '' }, { ...good, name: 'x'.repeat(81) },
    { ...good, cardId: 'lw-ABC' }, { ...good, cardId: 'lw-b0fe81f61b4' }, { ...good, cardId: 7 },
    { name: 'Hall', projectId: ctx.project.id }, { name: 'Hall', placeId: place.id },
    { ...good, publishedRevision: 3 },
  ]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...good, placeId: 'nope' })).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...good, projectId: 'nope' })).status, 404);
  // A customer's private draft is never an artwork's project.
  const assigned = await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/assignments`, { projectId: ctx.project.id });
  assert.equal(assigned.status, 201);
  const draft = await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...good, projectId: assigned.body.assignment.draftProjectId });
  assert.equal(draft.status, 404);
});

test('artworks: update changes name, place and card, and null clears the card', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const otherPlace = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Berlin' })).body.place;
  const other = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Other', placeId: otherPlace.id, projectId: ctx.project.id, cardId: CARD_B,
  })).body.artwork;
  const changed = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { name: 'Renamed', placeId: otherPlace.id });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.artwork.name, 'Renamed');
  assert.equal(changed.body.artwork.placeId, otherPlace.id);
  assert.equal(changed.body.artwork.cardId, CARD_A);
  const stolen = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: CARD_B });
  assert.equal(stolen.status, 409);
  assert.equal(stolen.body.error.code, 'card_in_use');
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: CARD_A })).status, 200);

  // A broken card is replaced: the piece keeps what was sent, and nothing says
  // the new card already holds it.
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 })).status, 200);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, { installedRevision: 1, firmwareVersion: '1.8.1', buildNumber: 3424 })).status, 200);
  const same = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { name: 'Hall', cardId: CARD_A });
  assert.equal(same.body.artwork.installedRevision, 1);
  const replaced = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: 'lw-0123456789ab' });
  assert.equal(replaced.body.artwork.publishedRevision, 1);
  for (const field of ['installedRevision', 'installedAt', 'firmwareVersion', 'buildNumber', 'seenAt']) assert.equal(replaced.body.artwork[field], null, field);
  const cleared = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: null });
  assert.equal(cleared.body.artwork.cardId, null);
  // The freed card can now belong to someone else.
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${other.id}`, { cardId: CARD_A })).status, 200);
  for (const body of [{}, { extra: 1 }, { name: '' }, { placeId: 'nope' }, { projectId: 'nope' }]) {
    assert.notEqual((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, body)).status, 200, JSON.stringify(body));
  }
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { name: 'x', extra: 1 })).status, 400);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { placeId: 'nope' })).status, 404);
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/artworks/${artwork.id}`, { name: 'No' })).status, 403);
  assert.equal((await ctx.call(ctx.who.worker, 'DELETE', `/artworks/${artwork.id}`)).status, 403);
});

test('artworks: position defaults to 0, is validated, and orders the list by place, position, then name', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx, { cardId: null, name: 'Zed' });
  assert.equal(artwork.position, 0);
  const make = async (name, position) => (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name, placeId: place.id, projectId: ctx.project.id, ...(position === undefined ? {} : { position }),
  }));
  for (const bad of [-1, 1000, 1.5, '2', null]) {
    assert.equal((await make('Bad', bad)).status, 400, String(bad));
  }
  const rings = (await make('Rings', 2)).body.artwork;
  const lotus = (await make('Lotus', 0)).body.artwork;
  const tree = (await make('Tree', 1)).body.artwork;
  assert.equal(rings.position, 2);
  const before = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks.map(item => item.name);
  assert.deepEqual(before, ['Lotus', 'Zed', 'Tree', 'Rings']);
  const moved = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${rings.id}`, { position: 0 });
  assert.equal(moved.body.artwork.position, 0);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${tree.id}`, { position: 1000 })).status, 400);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${lotus.id}`, { position: 5 })).body.artwork.position, 5);
  const after = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks.map(item => item.name);
  assert.deepEqual(after, ['Rings', 'Zed', 'Tree', 'Lotus']);
  // Places come first: an artwork in an earlier-named place sorts before a later place.
  const first = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Aachen' })).body.place;
  await ctx.call(ctx.who.owner, 'POST', '/artworks', { name: 'Aaa', placeId: first.id, projectId: ctx.project.id, position: 9 });
  const grouped = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks.map(item => item.name);
  assert.equal(grouped[0], 'Aaa');
});

test('changing the project clears published and installed fields, and keeps the card report', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 });
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, { installedRevision: 1, firmwareVersion: '1.2.21', buildNumber: 1900 });
  const same = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { projectId: ctx.project.id });
  assert.equal(same.body.artwork.publishedRevision, 1, 'the same project changes nothing');
  const moved = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { projectId: ctx.other.id });
  assert.equal(moved.status, 200);
  const next = moved.body.artwork;
  assert.equal(next.projectId, ctx.other.id);
  assert.equal(next.projectTitle, 'Other piece');
  for (const field of ['publishedRevision', 'publishedAt', 'publishedBy', 'installedRevision', 'installedAt']) {
    assert.equal(next[field], null, field);
  }
  assert.equal(next.firmwareVersion, '1.2.21');
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `/artworks/${artwork.id}/published`)).body.error.code, 'nothing_published');
});

test('publish: owner and worker only, a real revision only, autosave never moves it', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const first = await ctx.call(ctx.who.worker, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 });
  assert.equal(first.status, 200);
  assert.equal(first.body.artwork.publishedRevision, 1);
  assert.equal(first.body.artwork.publishedBy, 'crew (crew)');
  assert.ok(first.body.artwork.publishedAt);
  assert.equal((await ctx.call(ctx.who.accessOwner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 })).status, 200);
  const missing = await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 9 });
  assert.equal(missing.status, 409);
  assert.equal(missing.body.error.code, 'revision_unavailable');
  for (const body of [{}, { revision: 0 }, { revision: 1.5 }, { revision: '1' }, { revision: 1, extra: true }]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, body)).status, 400, JSON.stringify(body));
  }
  const saved = await ctx.store.updateProject({
    id: ctx.project.id, baseRevision: 1, project: portableProject({ brightness: 0.5 }),
    actor: accessOwner, idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(saved.revision, 2);
  const listed = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks[0];
  assert.equal(listed.publishedRevision, 1);
  assert.equal(listed.latestRevision, 2);
  const republished = await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 2 });
  assert.equal(republished.body.artwork.publishedRevision, 2);
});

test('published: returns the portable project at the published revision', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const none = await ctx.call(ctx.who.owner, 'GET', `/artworks/${artwork.id}/published`);
  assert.equal(none.status, 409);
  assert.equal(none.body.error.code, 'nothing_published');
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 });
  await ctx.store.updateProject({
    id: ctx.project.id, baseRevision: 1, project: portableProject({ brightness: 0.5 }),
    actor: accessOwner, idempotencyKey: crypto.randomUUID(),
  });
  for (const identity of [ctx.who.owner, ctx.who.worker, ctx.who.accessWorker]) {
    const read = await ctx.call(identity, 'GET', `/artworks/${artwork.id}/published`);
    assert.equal(read.status, 200);
    assert.equal(read.body.project.pattern.masterBrightness, 1, 'the published revision, not the newest');
    assert.equal(read.body.artwork.id, artwork.id);
  }
});

test('report: sets seenAt always, keeps omitted fields, and installedRevision stamps installedAt', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const empty = await ctx.call(ctx.who.worker, 'POST', `/artworks/${artwork.id}/report`, {});
  assert.equal(empty.status, 200);
  assert.ok(empty.body.artwork.seenAt);
  assert.equal(empty.body.artwork.installedRevision, null);
  assert.equal(empty.body.artwork.installedAt, null);
  const full = await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, {
    installedRevision: 1, firmwareVersion: '1.2.21', buildNumber: 1906,
  });
  assert.equal(full.body.artwork.installedRevision, 1);
  assert.ok(full.body.artwork.installedAt);
  assert.equal(full.body.artwork.firmwareVersion, '1.2.21');
  assert.equal(full.body.artwork.buildNumber, 1906);
  const partial = await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, { buildNumber: 1907 });
  assert.equal(partial.body.artwork.installedRevision, 1);
  assert.equal(partial.body.artwork.firmwareVersion, '1.2.21');
  assert.equal(partial.body.artwork.buildNumber, 1907);
  for (const body of [{ installedRevision: 0 }, { installedRevision: '1' }, { buildNumber: -1 }, { firmwareVersion: '' }, { firmwareVersion: 'a b' }, { seenAt: 'now' }]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, body)).status, 400, JSON.stringify(body));
  }
});

test('report: remembers where the card was seen on its own network, only for a valid .local name or private address', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  assert.equal(artwork.cardHostname, null);
  assert.equal(artwork.cardAddress, null);
  const path = `/artworks/${artwork.id}/report`;
  const first = await ctx.call(ctx.who.worker, 'POST', path, { hostname: 'LW-ABC.local', address: '192.168.1.20' });
  assert.equal(first.status, 200);
  assert.equal(first.body.artwork.cardHostname, 'lw-abc.local');
  assert.equal(first.body.artwork.cardAddress, '192.168.1.20');
  // Omitted fields leave what is stored alone.
  const quiet = await ctx.call(ctx.who.owner, 'POST', path, { buildNumber: 5 });
  assert.equal(quiet.body.artwork.cardHostname, 'lw-abc.local');
  assert.equal(quiet.body.artwork.cardAddress, '192.168.1.20');
  for (const address of ['10.0.0.9', '172.16.0.5', '172.31.255.1', '169.254.3.4']) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', path, { address })).body.artwork.cardAddress, address);
  }
  for (const body of [
    { hostname: 'example.com' }, { hostname: 'lw-abc' }, { hostname: 'http://lw-abc.local' }, { hostname: 'lw-abc.local/x' },
    { hostname: 'lw abc.local' }, { hostname: 'lw\u0007abc.local' }, { hostname: '.local' }, { hostname: 5 },
    { address: '8.8.8.8' }, { address: 'http://192.168.1.20' }, { address: '192.168.1.20\n' }, { address: '172.32.0.1' },
    { address: '192.168.1.0' }, { address: '192.168.1.255' }, { address: '192.168.01.20' }, { address: 'lw-abc.local' }, { address: 7 },
  ]) {
    const refused = await ctx.call(ctx.who.owner, 'POST', path, body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.body.error.message, /^The card (hostname|address) /);
  }
  // A refused report stores nothing, not even a valid half.
  const mixed = await ctx.call(ctx.who.owner, 'POST', path, { hostname: 'lw-new.local', address: '8.8.8.8' });
  assert.equal(mixed.status, 400);
  const listed = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks[0];
  assert.equal(listed.cardHostname, 'lw-abc.local');
  assert.equal(listed.cardAddress, '169.254.3.4');
});

test('the remembered place is cleared when the artwork card changes or is cleared, and kept otherwise', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const report = () => ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, { hostname: 'lw-abc.local', address: '192.168.1.20' });
  await report();
  const renamed = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { name: 'Renamed', cardId: CARD_A });
  assert.equal(renamed.body.artwork.cardHostname, 'lw-abc.local');
  const moved = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: CARD_B });
  assert.equal(moved.body.artwork.cardHostname, null);
  assert.equal(moved.body.artwork.cardAddress, null);
  await report();
  const cleared = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { cardId: null });
  assert.equal(cleared.body.artwork.cardHostname, null);
  assert.equal(cleared.body.artwork.cardAddress, null);
});

test('the remembered place reaches everyone who may see the artwork: owner, customer with a grant, and a registry keeper', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/report`, { hostname: 'lw-abc.local', address: '192.168.1.20' });
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: artwork.id });
  for (const identity of [ctx.who.owner, ctx.who.worker, ctx.who.keeper]) {
    const seen = (await ctx.call(identity, 'GET', '/artworks')).body.artworks[0];
    assert.equal(seen.cardHostname, 'lw-abc.local');
    assert.equal(seen.cardAddress, '192.168.1.20');
  }
  assert.deepEqual((await ctx.call(ctx.who.visitor, 'GET', '/artworks')).body.artworks, []);
  // The same row through a customer's own report answer.
  const own = await ctx.call(ctx.who.keeper, 'POST', `/artworks/${artwork.id}/report`, { address: '192.168.1.21' });
  assert.equal(own.body.artwork.cardAddress, '192.168.1.21');
});

test('visibility: owner and worker see all, a customer sees only granted artworks, never 403', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  const second = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Second', placeId: place.id, projectId: ctx.project.id, cardId: CARD_B,
  })).body.artwork;
  const elsewhere = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Berlin' })).body.place;
  const third = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Third', placeId: elsewhere.id, projectId: ctx.project.id,
  })).body.artwork;
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 });

  for (const identity of [ctx.who.owner, ctx.who.worker, ctx.who.accessOwner, ctx.who.accessWorker]) {
    const listed = (await ctx.call(identity, 'GET', '/artworks')).body;
    assert.equal(listed.artworks.length, 3);
    assert.equal(listed.places.length, 2);
  }
  // No grant: empty list and 404 on every artwork route, same answer as a missing id.
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body, { places: [], artworks: [] });
  const missing = await ctx.call(ctx.who.keeper, 'GET', '/artworks/missing/published');
  assert.equal(missing.status, 404);
  for (const [method, path, body] of [
    ['GET', `/artworks/${artwork.id}/published`],
    ['POST', `/artworks/${artwork.id}/report`, {}],
    ['POST', `/artworks/${artwork.id}/publish`, { revision: 1 }],
    ['PUT', `/artworks/${artwork.id}`, { name: 'x' }],
    ['DELETE', `/artworks/${artwork.id}`],
  ]) {
    const denied = await ctx.call(ctx.who.keeper, method, path, body);
    assert.equal(denied.status, 404, `${method} ${path}`);
    const probe = await ctx.call(ctx.who.keeper, method, path.replace(artwork.id, 'missing'), body);
    assert.deepEqual(denied.body.error.code, probe.body.error.code);
    assert.equal(denied.body.error.message, probe.body.error.message);
  }
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `/places/${place.id}`, { name: 'x' })).status, 404);
  assert.equal((await ctx.call(ctx.who.keeper, 'DELETE', `/places/${place.id}`)).status, 404);

  // A direct artwork grant shows that artwork and its place, nothing else.
  const direct = await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: artwork.id });
  assert.equal(direct.status, 201);
  const seen = (await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body;
  assert.deepEqual(seen.artworks.map(item => item.id), [artwork.id]);
  assert.deepEqual(seen.places, [{ id: place.id, name: 'Austin' }]);
  assert.equal('publishedBy' in seen.artworks[0], false, 'a customer never receives publishedBy');
  assert.equal(seen.artworks[0].publishedRevision, 1);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${second.id}/published`)).status, 404);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${third.id}/published`)).status, 404);

  // What a customer with a grant may do: read and report. Not publish, not manage.
  const read = await ctx.call(ctx.who.keeper, 'GET', `/artworks/${artwork.id}/published`);
  assert.equal(read.status, 200);
  assert.equal(read.body.project.id, 'lwproj-art');
  assert.equal('publishedBy' in read.body.artwork, false);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${artwork.id}/report`, { installedRevision: 1 })).status, 200);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `/artworks/${artwork.id}`, { name: 'x' })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'DELETE', `/artworks/${artwork.id}`)).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `/places/${place.id}`, { name: 'x' })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/accounts/${ctx.accounts.keeper.id}/artwork-access`)).status, 403);
  // The official project stays closed to a customer: the read goes through the artwork only.
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/projects/${ctx.project.id}`)).status, 404);
  // A different customer with no grant is still shut out.
  assert.equal((await ctx.call(ctx.who.visitor, 'GET', `/artworks/${artwork.id}/published`)).status, 404);
});

test('a place grant covers artworks added later, and revoking it removes them', async () => {
  const ctx = await setup();
  const { place } = await withArtwork(ctx);
  const granted = await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { placeId: place.id });
  assert.equal(granted.status, 201);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.length, 1);
  const later = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Added later', placeId: place.id, projectId: ctx.project.id,
  })).body.artwork;
  const seen = (await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body;
  assert.equal(seen.artworks.length, 2);
  assert.ok(seen.artworks.some(item => item.id === later.id));
  // A place granted but empty still lists, so the keeper can see where things will appear.
  const empty = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Empty' })).body.place;
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { placeId: empty.id });
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.places.length, 2);
  // A move out of the granted place removes sight of it.
  await ctx.call(ctx.who.owner, 'PUT', `/artworks/${later.id}`, { placeId: (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Closed' })).body.place.id });
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.length, 1);
  await ctx.call(ctx.who.owner, 'DELETE', `/accounts/${ctx.accounts.keeper.id}/artwork-access/${granted.body.grant.id}`);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.length, 0);
});

test('grants: native owner only, customers only, one per target, 200 when it already exists', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  const path = `/accounts/${ctx.accounts.keeper.id}/artwork-access`;
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body, { grants: [] });
  const made = await ctx.call(ctx.who.owner, 'POST', path, { placeId: place.id });
  assert.equal(made.status, 201);
  assert.deepEqual(Object.keys(made.body.grant).sort(), ['artworkId', 'createdAt', 'id', 'placeId']);
  assert.equal(made.body.grant.placeId, place.id);
  assert.equal(made.body.grant.artworkId, null);
  const again = await ctx.call(ctx.who.owner, 'POST', path, { placeId: place.id });
  assert.equal(again.status, 200);
  assert.equal(again.body.grant.id, made.body.grant.id);
  const direct = await ctx.call(ctx.who.owner, 'POST', path, { artworkId: artwork.id });
  assert.equal(direct.status, 201);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, { artworkId: artwork.id })).status, 200);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', path)).body.grants.length, 2);
  for (const body of [{}, { placeId: place.id, artworkId: artwork.id }, { placeId: place.id, extra: 1 }, { placeId: 7 }]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', path, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, { placeId: 'nope' })).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, { artworkId: 'nope' })).status, 404);
  // Only customers can hold a grant.
  for (const target of [ctx.accounts.crew, ctx.accounts.boss]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', `/accounts/${target.id}/artwork-access`, { placeId: place.id })).status, 400);
  }
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/accounts/missing/artwork-access', { placeId: place.id })).status, 404);
  for (const identity of [ctx.who.worker, ctx.who.accessWorker, ctx.who.accessOwner, ctx.who.keeper]) {
    assert.equal((await ctx.call(identity, 'POST', path, { placeId: place.id })).status, 403);
    assert.equal((await ctx.call(identity, 'GET', path)).status, 403);
  }
  // A grant belongs to its account: another account cannot revoke it by id.
  const foreign = `/accounts/${ctx.accounts.visitor.id}/artwork-access/${made.body.grant.id}`;
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', foreign)).status, 404);
  const revoke = await ctx.call(ctx.who.owner, 'DELETE', `${path}/${made.body.grant.id}`);
  assert.deepEqual(revoke, { status: 200, body: { deleted: true } });
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `${path}/${made.body.grant.id}`)).status, 404);
  assert.equal((await ctx.call(ctx.who.worker, 'DELETE', `${path}/${direct.body.grant.id}`)).status, 403);
});

test('deleting an artwork removes its grants; deleting a place removes its grants', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  const path = `/accounts/${ctx.accounts.keeper.id}/artwork-access`;
  await ctx.call(ctx.who.owner, 'POST', path, { artworkId: artwork.id });
  const emptyPlace = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Empty' })).body.place;
  await ctx.call(ctx.who.owner, 'POST', path, { placeId: emptyPlace.id });
  assert.equal((await ctx.call(ctx.who.owner, 'GET', path)).body.grants.length, 2);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`)).status, 200);
  const left = (await ctx.call(ctx.who.owner, 'GET', path)).body.grants;
  assert.equal(left.length, 1);
  assert.equal(left[0].placeId, emptyPlace.id);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${emptyPlace.id}`)).status, 200);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.grants, []);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}`)).status, 200);
});

test('a project an artwork uses cannot be deleted, and the library project is untouched', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const refused = await ctx.call(ctx.who.owner, 'DELETE', `/projects/${ctx.project.id}`, { baseRevision: 1, confirmation: 'DELETE' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'project_in_use');
  await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/projects/${ctx.project.id}`, { baseRevision: 1, confirmation: 'DELETE' })).status, 200);
});

test('artwork routes need a signed-in identity, same origin for writes, and refuse other methods', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  assert.equal((await ctx.call(null, 'GET', '/artworks')).status, 401);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'x' }, { origin: null })).status, 403);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', '/artworks')).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/places')).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `/artworks/${artwork.id}/publish`)).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/published`, {})).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `/artworks/${artwork.id}/report`)).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `/artworks/${artwork.id}/nope`)).status, 404);
});

// ---- Registry keepers ------------------------------------------------------

const PLATE_A = 'AR-7K2M9QXP';
const PLATE_B = 'AR-ABCDEFGH';

async function keeperSetup() {
  const ctx = await setup();
  ctx.repository.linkMandalaSubject(ctx.accounts.keeper.id, 'person-keeper');
  const place = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Austin' })).body.place;
  async function add(name, registryCode) {
    const made = await ctx.call(ctx.who.owner, 'POST', '/artworks', {
      name, placeId: place.id, projectId: ctx.project.id, ...(registryCode ? { registryCode } : {}),
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.artwork;
  }
  const mine = await add('Mine', PLATE_A);
  const theirs = await add('Theirs', PLATE_B);
  const kept = new Set([PLATE_A]);
  ctx.registry.reader = async subjects => (subjects.includes('person-keeper') ? [...kept] : []);
  return { ctx, place, mine, theirs, kept };
}

test('registryCode: accepted on create and update, null clears, bad shapes are refused', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  assert.equal(artwork.registryCode, null);
  const set = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A });
  assert.equal(set.status, 200);
  assert.equal(set.body.artwork.registryCode, PLATE_A);
  const worker = await ctx.call(ctx.who.worker, 'GET', '/artworks');
  assert.equal(worker.body.artworks[0].registryCode, PLATE_A);
  const cleared = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: null });
  assert.equal(cleared.body.artwork.registryCode, null);
  for (const bad of ['ar-7K2M9QXP', 'AR-7K2M9QX', 'AR-7K2M9QXPP', 'AR-7K2M9QXO', 'AR-7K2M9QX1', 'XX-7K2M9QXP', 5, '']) {
    const refused = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: bad });
    assert.equal(refused.status, 400, String(bad));
    assert.equal(refused.body.error.code, 'invalid_request');
  }
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Bad', placeId: place.id, projectId: ctx.project.id, registryCode: 'nope',
  })).status, 400);
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A })).status, 404);
});

test('a plate already on another artwork answers plate_in_use, on create and update', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A });
  const twin = await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Twin', placeId: place.id, projectId: ctx.project.id, registryCode: PLATE_A,
  });
  assert.equal(twin.status, 409);
  assert.equal(twin.body.error.code, 'plate_in_use');
  assert.equal(twin.body.error.message, 'That plate already belongs to another artwork.');
  const other = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Other', placeId: place.id, projectId: ctx.project.id,
  })).body.artwork;
  const taken = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${other.id}`, { registryCode: PLATE_A });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error.code, 'plate_in_use');
  // Keeping its own plate while changing something else is fine.
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A, name: 'Renamed' })).status, 200);
});

test('a keeper sees the artwork whose plate they keep and nothing else', async () => {
  const { ctx, place, mine, theirs } = await keeperSetup();
  const listed = await ctx.call(ctx.who.keeper, 'GET', '/artworks');
  assert.deepEqual(listed.body.artworks.map(artwork => artwork.id), [mine.id]);
  assert.deepEqual(listed.body.places.map(item => item.id), [place.id]);
  assert.equal(listed.body.artworks[0].registryCode, PLATE_A);
  assert.equal('publishedBy' in listed.body.artworks[0], false);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${mine.id}/report`, { installedRevision: 1 })).status, 200);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${theirs.id}/report`, {})).status, 404);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${theirs.id}/published`)).status, 404);
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${mine.id}/published`)).status, 409);
  await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1 });
  const read = await ctx.call(ctx.who.keeper, 'GET', `/artworks/${mine.id}/published`);
  assert.equal(read.status, 200);
  // Nothing beyond a grant: no changes, no publishing, no deleting.
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `/artworks/${mine.id}`, { name: 'x' })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${mine.id}/publish`, { revision: 1 })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'DELETE', `/artworks/${mine.id}`)).status, 403);
  // A customer with no link to the registry sees nothing.
  assert.deepEqual((await ctx.call(ctx.who.visitor, 'GET', '/artworks')).body, { places: [], artworks: [] });
});

test('a keeper loses the artwork when the registry stops returning the plate, and a hand grant still works', async () => {
  const { ctx, mine, theirs, kept } = await keeperSetup();
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.length, 1);
  kept.clear();
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body, { places: [], artworks: [] });
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${mine.id}/published`)).status, 404);
  const grant = await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: theirs.id });
  assert.equal(grant.status, 201);
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.map(artwork => artwork.id), [theirs.id]);
});

test('without a reader only hand grants count, and a reader that throws gives no access and no error', async () => {
  const { ctx, mine } = await keeperSetup();
  ctx.registry.reader = undefined;
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body, { places: [], artworks: [] });
  ctx.registry.reader = async () => { throw new Error('registry down'); };
  const failed = await ctx.call(ctx.who.keeper, 'GET', '/artworks');
  assert.equal(failed.status, 200);
  assert.deepEqual(failed.body, { places: [], artworks: [] });
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', `/artworks/${mine.id}/published`)).status, 404);
  ctx.registry.reader = async () => 'not a list';
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks, []);
  ctx.registry.reader = async () => ['not-a-plate', PLATE_A.toLowerCase()];
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks, []);
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: mine.id });
  ctx.registry.reader = async () => { throw new Error('registry down'); };
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/artworks')).body.artworks.length, 1);
});

test('the registry reader is injectable, fails closed, and never writes', async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      calls.push(sql);
      return { bind: () => ({ all: async () => ({ results: [{ public_code: PLATE_A }, { public_code: 'bad' }, { public_code: null }] }) }) };
    },
  };
  const reader = createRegistryKeeperReader({ REGISTRY_DB: db });
  assert.deepEqual(await reader(['person']), [PLATE_A]);
  assert.match(calls[0], /FROM keeper_pieces/);
  assert.equal(createRegistryKeeperReader({}), null);
  assert.deepEqual(await reader([]), []);
  const broken = createRegistryKeeperReader({ REGISTRY_DB: { prepare() { throw new Error('boom'); } } });
  assert.deepEqual(await broken(['person']), []);
  const source = await readFile(new URL('./_shared/registryKeepers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i);
});

// ---- Scenes of a place ----

function scenePayload(pieces, playing = null) {
  return { version: 1, pieces, playing };
}

async function placeOfThree(ctx) {
  const { place, artwork } = await withArtwork(ctx);
  const second = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Second', placeId: place.id, projectId: ctx.project.id, cardId: CARD_B,
  })).body.artwork;
  const third = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Third', placeId: place.id, projectId: ctx.project.id,
  })).body.artwork;
  return { place, a: artwork, b: second, c: third };
}

test('scenes: owner and worker save, list, rename, replace and remove; the answer has no author', async () => {
  const ctx = await setup();
  const { place, a, b } = await placeOfThree(ctx);
  const payload = scenePayload([
    { artworkId: a.id, lookId: 'aurora', lookName: 'Aurora', brightness: 0.5 },
    { artworkId: b.id, lookId: null, lookName: null, brightness: null },
  ], true);
  for (const [index, identity] of [ctx.who.owner, ctx.who.worker, ctx.who.accessOwner, ctx.who.accessWorker].entries()) {
    const made = await ctx.call(identity, 'POST', `/places/${place.id}/scenes`, { name: `  Evening ${index}  `, payload });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(Object.keys(made.body.scene).sort(), ['id', 'name', 'payload', 'placeId', 'updatedAt']);
    assert.equal(made.body.scene.name, `Evening ${index}`);
    assert.deepEqual(made.body.scene.payload, payload);
  }
  const listed = (await ctx.call(ctx.who.worker, 'GET', `/places/${place.id}/scenes`)).body.scenes;
  assert.equal(listed.length, 4);
  assert.deepEqual(listed.map(scene => scene.name), [...listed.map(scene => scene.name)].sort((x, y) => x.toLowerCase() < y.toLowerCase() ? -1 : 1));
  const first = listed[0];
  const renamed = await ctx.call(ctx.who.worker, 'PUT', `/places/${place.id}/scenes/${first.id}`, { name: 'Morning' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.scene.name, 'Morning');
  assert.deepEqual(renamed.body.scene.payload, payload);
  const replaced = await ctx.call(ctx.who.owner, 'PUT', `/places/${place.id}/scenes/${first.id}`, {
    payload: scenePayload([{ artworkId: a.id, lookId: null, lookName: null, brightness: 1 }], false),
  });
  assert.equal(replaced.body.scene.payload.playing, false);
  assert.equal(replaced.body.scene.name, 'Morning');
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/places/${place.id}/scenes/${first.id}`, {})).status, 400);
  assert.deepEqual(await ctx.call(ctx.who.worker, 'DELETE', `/places/${place.id}/scenes/${first.id}`), { status: 200, body: { deleted: true } });
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}/scenes/${first.id}`)).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/places/${place.id}/scenes/missing`, { name: 'x' })).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/places/missing/scenes')).status, 404);
});

test('scenes refuse bad names, bad payloads and pieces from another place', async () => {
  const ctx = await setup();
  const { place, a, b } = await placeOfThree(ctx);
  const elsewhere = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Berlin' })).body.place;
  const stray = (await ctx.call(ctx.who.owner, 'POST', '/artworks', {
    name: 'Stray', placeId: elsewhere.id, projectId: ctx.project.id,
  })).body.artwork;
  const piece = { artworkId: a.id, lookId: 'aurora', lookName: 'Aurora', brightness: 0.4 };
  const good = scenePayload([piece]);
  const post = body => ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body);
  for (const body of [
    {}, { name: 'x' }, { payload: good },
    { name: '', payload: good }, { name: '   ', payload: good }, { name: 'x'.repeat(61), payload: good },
    { name: 5, payload: good }, { name: 'a\u0007b', payload: good }, { name: 'ok', payload: good, extra: 1 },
    { name: 'ok', payload: [] }, { name: 'ok', payload: { ...good, version: 2 } },
    { name: 'ok', payload: { ...good, extra: true } },
    { name: 'ok', payload: scenePayload([]) },
    { name: 'ok', payload: scenePayload([piece, piece]) },
    { name: 'ok', payload: scenePayload([{ ...piece, brightness: 1.2 }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, brightness: -0.1 }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, brightness: '1' }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, lookName: 'a\u0000' }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, lookName: 'x'.repeat(81) }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, extra: 1 }]) },
    { name: 'ok', payload: scenePayload([{ ...piece, artworkId: '' }]) },
    { name: 'ok', payload: { ...good, playing: 'yes' } },
    { name: 'ok', payload: scenePayload(Array.from({ length: 33 }, (_, index) => ({ ...piece, artworkId: `art-${index}` }))) },
  ]) {
    const result = await post(body);
    assert.equal(result.status, 400, JSON.stringify(body).slice(0, 120));
    assert.equal(result.body.error.code, 'invalid_request');
  }
  const foreign = await post({ name: 'ok', payload: scenePayload([{ ...piece, artworkId: stray.id }]) });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.body.error.code, 'scene_piece_unknown');
  const missing = await post({ name: 'ok', payload: scenePayload([{ ...piece, artworkId: 'not-an-artwork' }]) });
  assert.equal(missing.body.error.code, 'scene_piece_unknown');
  // Fields left out count as empty.
  const lean = await post({ name: 'Lean', payload: { version: 1, pieces: [{ artworkId: b.id }] } });
  assert.equal(lean.status, 201);
  assert.deepEqual(lean.body.scene.payload, scenePayload([{ artworkId: b.id, lookId: null, lookName: null, brightness: null }]));
  // 8 KB ceiling: 32 pieces with long names fit the shape rules but not the size.
  const big = Array.from({ length: 32 }, (_, index) => ({
    artworkId: `${'a'.repeat(50)}-${index}`, lookId: 'i'.repeat(64), lookName: 'n'.repeat(80), brightness: 0.123456789,
  }));
  const tooLarge = await post({ name: 'Big', payload: scenePayload(big) });
  assert.equal(tooLarge.status, 400);
  assert.equal(tooLarge.body.error.message, 'This mood is too large.');
  // Changing a scene to a stray piece is refused too.
  const scene = lean.body.scene;
  const bad = await ctx.call(ctx.who.owner, 'PUT', `/places/${place.id}/scenes/${scene.id}`, { payload: scenePayload([{ ...piece, artworkId: stray.id }]) });
  assert.equal(bad.body.error.code, 'scene_piece_unknown');
});

test('scene names are unique per place without regard to case, and a place holds 24', async () => {
  const ctx = await setup();
  const { place, a } = await placeOfThree(ctx);
  const other = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Berlin' })).body.place;
  const otherArt = (await ctx.call(ctx.who.owner, 'POST', '/artworks', { name: 'B', placeId: other.id, projectId: ctx.project.id })).body.artwork;
  const body = name => ({ name, payload: scenePayload([{ artworkId: a.id, lookId: null, lookName: null, brightness: null }]) });
  const one = await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body('Evening'));
  assert.equal(one.status, 201);
  const clash = await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body(' EVENING '));
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error.code, 'scene_name_in_use');
  // The same name in another place is fine.
  const elsewhere = await ctx.call(ctx.who.owner, 'POST', `/places/${other.id}/scenes`, {
    name: 'Evening', payload: scenePayload([{ artworkId: otherArt.id, lookId: null, lookName: null, brightness: null }]),
  });
  assert.equal(elsewhere.status, 201);
  const two = (await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body('Night'))).body.scene;
  const rename = await ctx.call(ctx.who.owner, 'PUT', `/places/${place.id}/scenes/${two.id}`, { name: 'evening' });
  assert.equal(rename.body.error.code, 'scene_name_in_use');
  // A scene may be saved again under its own name, or with its case changed.
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/places/${place.id}/scenes/${one.body.scene.id}`, { name: 'EVENING' })).status, 200);
  for (let index = 2; index < 24; index += 1) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body(`Scene ${index}`))).status, 201);
  }
  const full = await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body('One too many'));
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'too_many_scenes');
  // Removing one makes room, and removing the place removes its scenes.
  await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}/scenes/${two.id}`);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, body('One too many'))).status, 201);
});

test('scenes: who may see them, and a customer sees only pieces they can see', async () => {
  const ctx = await setup();
  const { place, a, b, c } = await placeOfThree(ctx);
  const payload = scenePayload([
    { artworkId: a.id, lookId: 'aurora', lookName: 'Aurora', brightness: 0.5 },
    { artworkId: b.id, lookId: 'ember', lookName: 'Ember', brightness: 0.3 },
    { artworkId: c.id, lookId: null, lookName: null, brightness: null },
  ], true);
  const made = (await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, { name: 'Evening', payload })).body.scene;
  const path = `/places/${place.id}/scenes`;

  // No access: 404, the same answer as a place that does not exist.
  const hidden = await ctx.call(ctx.who.keeper, 'GET', path);
  assert.equal(hidden.status, 404);
  const probe = await ctx.call(ctx.who.keeper, 'GET', '/places/missing/scenes');
  assert.deepEqual(hidden.body.error, { ...probe.body.error, requestId: hidden.body.error.requestId });
  for (const [method, target, body] of [
    ['POST', path, { name: 'x', payload }], ['PUT', `${path}/${made.id}`, { name: 'x' }], ['DELETE', `${path}/${made.id}`],
  ]) {
    assert.equal((await ctx.call(ctx.who.keeper, method, target, body)).status, 404, `${method} no access`);
  }

  // One artwork: that piece only.
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: b.id });
  const one = (await ctx.call(ctx.who.keeper, 'GET', path)).body.scenes;
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].payload.pieces.map(piece => piece.artworkId), [b.id]);
  assert.equal(one[0].payload.playing, true);

  // A customer who sees one piece does not see a scene that names only others.
  await ctx.call(ctx.who.owner, 'POST', path, { name: 'Hall only', payload: scenePayload([{ artworkId: a.id, lookId: null, lookName: null, brightness: 1 }]) });
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body.scenes.map(scene => scene.name), ['Evening']);

  // A customer may read but not change anything: the same 403 as other owner-only routes.
  for (const [method, target, body] of [
    ['POST', path, { name: 'x', payload }], ['PUT', `${path}/${made.id}`, { name: 'x' }], ['DELETE', `${path}/${made.id}`],
  ]) {
    assert.equal((await ctx.call(ctx.who.keeper, method, target, body)).status, 403, `${method} customer`);
  }
  assert.equal((await ctx.call(ctx.who.owner, 'GET', path)).body.scenes.find(scene => scene.id === made.id).name, 'Evening');

  // A place grant shows every piece. A neighbor with no grant still gets 404.
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.visitor.id}/artwork-access`, { placeId: place.id });
  const whole = (await ctx.call(ctx.who.visitor, 'GET', path)).body.scenes.find(scene => scene.name === 'Evening');
  assert.equal(whole.payload.pieces.length, 3);
  assert.equal((await ctx.call(ctx.who.neighbor, 'GET', path)).status, 404);
});

test('scenes: a keeper of a plate sees the scenes of that place, and removing a place removes its scenes', async () => {
  const ctx = await setup();
  const { place, artwork: a } = await withArtwork(ctx);
  ctx.registry.reader = createRegistryKeeperReader({ query: async () => [{ code: 'AR-7K2M9QXP' }] });
  await ctx.call(ctx.who.owner, 'PUT', `/artworks/${a.id}`, { registryCode: 'AR-7K2M9QXP' });
  const made = await ctx.call(ctx.who.owner, 'POST', `/places/${place.id}/scenes`, {
    name: 'Evening', payload: scenePayload([{ artworkId: a.id, lookId: null, lookName: null, brightness: 0.5 }]),
  });
  assert.equal(made.status, 201);
  assert.equal(await ctx.store.listPlaceScenes({ placeId: place.id, identity: ctx.who.owner }).then(result => result.scenes.length), 1);
  await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${a.id}`);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}`)).status, 200);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `/places/${place.id}/scenes`)).status, 404);
});

test('scene routes need a signed-in identity, same origin for writes, and refuse other methods', async () => {
  const ctx = await setup();
  const { place, artwork: a } = await withArtwork(ctx);
  const path = `/places/${place.id}/scenes`;
  const body = { name: 'Evening', payload: scenePayload([{ artworkId: a.id, lookId: null, lookName: null, brightness: null }]) };
  assert.equal((await ctx.call(null, 'GET', path)).status, 401);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ctx.call(ctx.who.owner, 'PATCH', path, body)).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', path)).status, 405);
  const made = (await ctx.call(ctx.who.owner, 'POST', path, body)).body.scene;
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `${path}/${made.id}`)).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `${path}/${made.id}`, body)).status, 405);
});

test('private link: owner and worker make, read and turn off; the token is shown once and only its hash is kept', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const path = `/artworks/${artwork.id}/link`;
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body, { link: null });
  const made = await ctx.call(ctx.who.worker, 'POST', path, {});
  assert.equal(made.status, 201);
  assert.match(made.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(Object.keys(made.body).sort(), ['link', 'token']);
  assert.deepEqual(Object.keys(made.body.link), ['createdAt']);
  const read = await ctx.call(ctx.who.owner, 'GET', path);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, { link: made.body.link });
  assert.equal(JSON.stringify(read.body).includes(made.body.token), false, 'a read never returns the token');
  // The artwork list never carries a link or a token.
  assert.equal(JSON.stringify((await ctx.call(ctx.who.owner, 'GET', '/artworks')).body).includes(made.body.token), false);
  const off = await ctx.call(ctx.who.accessOwner, 'DELETE', path);
  assert.deepEqual(off, { status: 200, body: { link: null } });
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body, { link: null });
  // Turning off twice is fine.
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', path)).status, 200);
});

test('private link: making a new one turns the old one off, and there is only one live link', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const path = `/artworks/${artwork.id}/link`;
  const first = (await ctx.call(ctx.who.owner, 'POST', path, {})).body;
  const second = (await ctx.call(ctx.who.owner, 'POST', path, {})).body;
  assert.notEqual(first.token, second.token);
  const { hashLinkToken } = await import('./_shared/artworkLinks.js');
  await ctx.store.publishArtwork({ id: artwork.id, revision: 1, actor: ctx.who.accessOwner, idempotencyKey: crypto.randomUUID() });
  await assert.rejects(ctx.store.readPieceVersion({ tokenHash: await hashLinkToken(first.token) }), error => error.code === 'not_found');
  assert.equal((await ctx.store.readPieceVersion({ tokenHash: await hashLinkToken(second.token) })).artwork.name, 'Hall');
});

test('private link: customers are refused, strangers see nothing, and the routes need the usual care', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const path = `/artworks/${artwork.id}/link`;
  // A customer with no access: the artwork is invisible, so 404.
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await ctx.call(ctx.who.visitor, method, path, method === 'GET' ? undefined : {})).status, 404, method);
  }
  // A customer who can see the artwork gets the usual refusal.
  await ctx.store.grantArtworkAccess({
    targetAccount: ctx.accounts.keeper, artworkId: artwork.id, actor: { ...ctx.who.owner, email: 'boss' }, idempotencyKey: crypto.randomUUID(),
  });
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await ctx.call(ctx.who.keeper, method, path, method === 'GET' ? undefined : {})).status, 403, method);
  }
  assert.equal((await ctx.call(null, 'GET', path)).status, 401);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', path, {})).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/artworks/missing/link')).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks/missing/link', {})).status, 404);
});

test('private link: removing the artwork removes its links', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const made = (await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/link`, {})).body;
  const { hashLinkToken } = await import('./_shared/artworkLinks.js');
  await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`);
  await assert.rejects(ctx.store.readPieceVersion({ tokenHash: await hashLinkToken(made.token) }), error => error.code === 'not_found');
});

// ---- The piece light --------------------------------------------------------

test('the piece light: written when a version is sent for an artwork with a plate', async () => {
  const { ctx, mine, theirs } = await keeperSetup();
  const written = [];
  ctx.registry.light = async (code, light) => { written.push({ code, light }); };
  const light = { name: ' Aurora ', colors: ['#003311', '#00CC66'] };
  const sent = await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.artwork.publishedRevision, 1);
  assert.deepEqual(written, [{ code: PLATE_A, light: { name: 'Aurora', colors: ['#003311', '#00cc66'] } }]);
  // Workers record versions too.
  assert.equal((await ctx.call(ctx.who.worker, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light })).status, 200);
  assert.equal(written.length, 2);
  // The answer is the same with or without the light.
  const plain = await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1 });
  assert.deepEqual(Object.keys(plain.body.artwork), Object.keys(sent.body.artwork));
  assert.equal(plain.body.artwork.publishedRevision, 1);
  assert.equal(written.length, 2, 'no light, nothing written');
  // A customer cannot record a version, so cannot write a light.
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light })).status, 403);
  assert.equal(written.length, 2);
  void theirs;
});

test('the piece light: nothing is written without a plate, a binding or a light', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const written = [];
  ctx.registry.light = async (code, light) => { written.push({ code, light }); };
  const light = { name: 'Aurora', colors: ['#003311'] };
  const noPlate = await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1, light });
  assert.equal(noPlate.status, 200);
  assert.deepEqual(written, []);
  await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: PLATE_A });
  // Changing the plate does not clear the published version; send again with a plate and no light.
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1 })).status, 200);
  assert.deepEqual(written, []);
  // No writer and no binding: the version is still recorded.
  ctx.registry.light = undefined;
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${artwork.id}/publish`, { revision: 1, light })).status, 200);
  assert.equal(createPieceLightWriter({}), null);
});

test('the piece light: a bad light is refused with a sentence and nothing is recorded or written', async () => {
  const { ctx, mine } = await keeperSetup();
  const written = [];
  ctx.registry.light = async (code, light) => { written.push({ code, light }); };
  const six = ['#000000', '#111111', '#222222', '#333333', '#444444', '#555555'];
  const bad = [
    'text', [], { colors: ['#000000'] }, { name: 'x' }, { name: '', colors: ['#000000'] },
    { name: '   ', colors: ['#000000'] }, { name: 'x'.repeat(81), colors: ['#000000'] },
    { name: 'a\u0000b', colors: ['#000000'] }, { name: 5, colors: ['#000000'] },
    { name: 'ok', colors: [...six, '#666666'] },
    { name: 'ok', colors: ['red'] }, { name: 'ok', colors: ['#fff'] }, { name: 'ok', colors: ['#00000g'] },
    { name: 'ok', colors: [5] }, { name: 'ok', colors: '#000000' }, { name: 'ok', colors: ['#000000'], extra: 1 },
  ];
  for (const light of bad) {
    const refused = await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light });
    assert.equal(refused.status, 400, JSON.stringify(light));
    assert.equal(refused.body.error.code, 'invalid_request');
    assert.match(refused.body.error.message, /\.$/);
  }
  assert.deepEqual(written, []);
  const listed = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks.find(item => item.id === mine.id);
  assert.equal(listed.publishedRevision, null, 'a refused request records nothing');
  const edge = await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, {
    revision: 1, light: { name: 'x'.repeat(80), colors: six },
  });
  assert.equal(edge.status, 200);
  assert.equal(written.length, 1);
});

test('the piece light: a failing writer never fails the version', async () => {
  const { ctx, mine } = await keeperSetup();
  const light = { name: 'Aurora', colors: ['#003311'] };
  ctx.registry.light = async () => { throw new Error('registry down'); };
  const sent = await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.artwork.publishedRevision, 1);
  ctx.registry.light = () => { throw new Error('sync throw'); };
  assert.equal((await ctx.call(ctx.who.owner, 'POST', `/artworks/${mine.id}/publish`, { revision: 1, light })).status, 200);
});

test('the piece light writer writes exactly the contract statement, never throws, and the reader stays read only', async () => {
  const seen = [];
  const db = { prepare(sql) { return { bind: (...args) => ({ run: async () => { seen.push({ sql, args }); } }) }; } };
  const write = createPieceLightWriter({ REGISTRY_DB: db }, () => 1234);
  assert.equal(await write(PLATE_A, { name: 'Aurora', colors: ['#003311'] }), true);
  assert.equal(seen[0].sql, 'INSERT INTO piece_lights (public_code, look_name, colors, updated_at) VALUES (?,?,?,?) ON CONFLICT(public_code) DO UPDATE SET look_name=excluded.look_name, colors=excluded.colors, updated_at=excluded.updated_at');
  assert.deepEqual(seen[0].args, [PLATE_A, 'Aurora', '["#003311"]', 1234]);
  assert.doesNotMatch(seen[0].sql, /hidden_at/);
  const broken = createPieceLightWriter({ REGISTRY_DB: { prepare() { throw new Error('no such table'); } } });
  assert.equal(await broken(PLATE_A, { name: 'a', colors: ['#000000'] }), false);
  const source = await readFile(new URL('./_shared/registryLight.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, '').replace(/'INSERT INTO piece_lights[^;]*;/s, ''), /hidden_at/);
});

// ---- The plate picker -------------------------------------------------------


test('plate search: owners and workers get matches, anyone else is refused, and the query reaches the reader trimmed', async () => {
  const ctx = await setup();
  const asked = [];
  ctx.registry.plates = async query => {
    asked.push(query);
    return [{ code: PLATE_A, title: 'Lotus Rising', edition: 'Edition 3' }, { code: 'bad', title: 'x', edition: 'Unique' }];
  };
  for (const identity of [ctx.who.owner, ctx.who.worker, ctx.who.accessOwner, ctx.who.accessWorker]) {
    const found = await ctx.call(identity, 'GET', '/registry/plates?q=%20lotus%20');
    assert.equal(found.status, 200);
    assert.deepEqual(found.body, { plates: [{ code: PLATE_A, title: 'Lotus Rising', edition: 'Edition 3' }] });
  }
  assert.equal(asked[0], 'lotus');
  for (const identity of [ctx.who.keeper, ctx.who.visitor]) {
    assert.equal((await ctx.call(identity, 'GET', '/registry/plates?q=lotus')).status, 403);
  }
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/registry/plates', {})).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/registry/other')).status, 404);
});

test('plate search: no binding, a throwing reader or a bad answer is an empty list, and the list is capped at fifty', async () => {
  const ctx = await setup();
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/registry/plates?q=a')).body, { plates: [] });
  ctx.registry.plates = async () => { throw new Error('registry down'); };
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/registry/plates?q=a')).body, { plates: [] });
  ctx.registry.plates = async () => 'nope';
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/registry/plates')).body, { plates: [] });
  ctx.registry.plates = async () => Array.from({ length: 80 }, () => ({ code: PLATE_B, title: 't', edition: 'Unique' }));
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/registry/plates')).body.plates.length, 50);
});

test('the plate reader selects with bound parameters, escapes wildcards, labels editions, and never writes', async () => {
  const seen = [];
  const db = {
    prepare(sql) {
      return { bind: (...args) => ({ all: async () => { seen.push({ sql, args }); return { results: [
        { code: PLATE_A, title: 'Lotus Rising', edition: 3 },
        { code: PLATE_B, title: 'UL-012', edition: 0 },
        { code: 'bad', title: 'x', edition: 1 },
      ] }; } }) };
    },
  };
  const read = createRegistryPlateReader({ REGISTRY_DB: db });
  assert.deepEqual(await read('50%_off'), [
    { code: PLATE_A, title: 'Lotus Rising', edition: 'Edition 3' },
    { code: PLATE_B, title: 'UL-012', edition: 'Unique' },
  ]);
  assert.match(seen[0].sql, /FROM keeper_pieces kp\s+LEFT JOIN registry_artworks ra ON ra\.id = kp\.piece_id/);
  assert.match(seen[0].sql, /LIMIT 50/);
  assert.deepEqual(seen[0].args, ['%50\\%\\_off%']);
  assert.doesNotMatch(seen[0].sql, /50%_off/);
  assert.equal(createRegistryPlateReader({}), null);
  const broken = createRegistryPlateReader({ REGISTRY_DB: { prepare() { throw new Error('no such table'); } } });
  assert.deepEqual(await broken('x'), []);
  const source = await readFile(new URL('./_shared/registryPlates.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i);
});

test('create and update remember where the card was seen, only when added by an owner or worker, changed by an owner, and only valid local places', async () => {
  const ctx = await setup();
  const { place, artwork } = await withArtwork(ctx);
  const body = { name: 'Right', placeId: place.id, projectId: artwork.projectId, cardId: CARD_B, position: 1 };
  const made = await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...body, cardHostname: 'LW-ABC.local', cardAddress: '192.168.1.20' });
  assert.equal(made.status, 201);
  assert.equal(made.body.artwork.cardHostname, 'lw-abc.local');
  assert.equal(made.body.artwork.cardAddress, '192.168.1.20');
  const id = made.body.artwork.id;
  // Not a local place: refused whole, nothing made.
  for (const extra of [{ cardHostname: 'example.com' }, { cardAddress: '8.8.8.8' }, { cardHostname: 5 }]) {
    const refused = await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...body, name: 'Nope', cardId: 'lw-cccccccccccc', ...extra });
    assert.equal(refused.status, 400, JSON.stringify(extra));
  }
  // A place with no card has nothing to remember it for.
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...body, name: 'None', cardId: null, cardAddress: '10.0.0.5' })).status, 400);
  const listed = (await ctx.call(ctx.who.owner, 'GET', '/artworks')).body.artworks;
  assert.equal(listed.length, 2);
  // Attach a card to a piece that has none, with where it was seen.
  const bare = await ctx.call(ctx.who.owner, 'POST', '/artworks', { ...body, name: 'Bare', cardId: null, position: 2 });
  const attached = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${bare.body.artwork.id}`, {
    cardId: 'lw-dddddddddddd', cardHostname: 'lw-dddd.local', cardAddress: '10.0.0.7',
  });
  assert.equal(attached.status, 200);
  assert.equal(attached.body.artwork.cardHostname, 'lw-dddd.local');
  assert.equal(attached.body.artwork.cardAddress, '10.0.0.7');
  // Same card, a new place seen: replaced. Another card with none sent: cleared.
  const seen = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${id}`, { cardAddress: '192.168.1.30' });
  assert.equal(seen.body.artwork.cardAddress, '192.168.1.30');
  assert.equal(seen.body.artwork.cardHostname, 'lw-abc.local');
  const moved = await ctx.call(ctx.who.owner, 'PUT', `/artworks/${id}`, { cardId: 'lw-eeeeeeeeeeee' });
  assert.equal(moved.body.artwork.cardHostname, null);
  assert.equal(moved.body.artwork.cardAddress, null);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${id}`, { cardAddress: '8.8.8.8' })).status, 400);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${id}`, { cardId: null, cardAddress: '10.0.0.5' })).status, 400);
  // Only an owner may send them.
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/artworks/${id}`, { cardAddress: '10.0.0.9' })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', '/artworks', { ...body, name: 'W', cardId: null })).status, 403);
});

test('piece checks: owners and workers record what they found, a repeat overwrites, and an artwork takes its results with it', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const path = `/artworks/${artwork.id}/checks`;
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/piece-checks')).body, { own: [], results: {}, claimed: [] });

  const looked = await ctx.call(ctx.who.worker, 'PUT', `${path}/strips`, { done: true, detail: { leds: 41, strips: 1 } });
  assert.equal(looked.status, 200);
  assert.equal(looked.body.result.done, true);
  await ctx.call(ctx.who.owner, 'PUT', `${path}/overnight`, { done: false, detail: { phase: 'waiting', bootId: 'b1' } });
  await ctx.call(ctx.who.owner, 'PUT', `${path}/overnight`, { done: true, detail: { phase: 'passed', ranMs: 34800000 } });
  const read = (await ctx.call(ctx.who.accessWorker, 'GET', '/piece-checks')).body.results[artwork.id];
  assert.deepEqual(read.strips.detail, { leds: 41, strips: 1 });
  assert.deepEqual([read.overnight.done, read.overnight.detail], [true, { phase: 'passed', ranMs: 34800000 }]);
  assert.equal(JSON.stringify(read).includes('@'), false);

  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`)).status, 200);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/piece-checks')).body.results, {});
});

test('piece checks: your own checks are asked of every piece, keep one wording once, and only an owner removes one', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const added = await ctx.call(ctx.who.worker, 'POST', '/piece-checks', { label: '  Oil the wood ' });
  assert.equal(added.status, 201);
  assert.equal(added.body.check.label, 'Oil the wood');
  const again = await ctx.call(ctx.who.owner, 'POST', '/piece-checks', { label: 'oil the wood' });
  assert.equal(again.body.check.id, added.body.check.id);
  const { id } = added.body.check;
  assert.equal((await ctx.call(ctx.who.worker, 'PUT', `/artworks/${artwork.id}/checks/${id}`, { done: true })).status, 200);
  assert.equal((await ctx.call(ctx.who.worker, 'DELETE', `/piece-checks/${id}`)).status, 403);
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/piece-checks/${id}`)).status, 200);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', '/piece-checks')).body, { own: [], results: { [artwork.id]: {} }, claimed: [] });
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}/checks/${id}`, { done: true })).status, 404);
  for (let i = 0; i < 24; i += 1) await ctx.call(ctx.who.owner, 'POST', '/piece-checks', { label: `Check ${i}` });
  assert.equal((await ctx.call(ctx.who.owner, 'POST', '/piece-checks', { label: 'One more' })).status, 409);
});

test('piece checks: a customer sees and records nothing, and a bad body is refused', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  const checks = `/artworks/${artwork.id}/checks`;
  await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: artwork.id });
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', '/piece-checks')).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'POST', '/piece-checks', { label: 'x' })).status, 403);
  assert.equal((await ctx.call(ctx.who.keeper, 'PUT', `${checks}/strips`, { done: true })).status, 403);
  for (const [check, body] of [
    ['plate', { done: true }], ['own-1', { done: true }], ['strips', { done: 'yes' }], ['strips', {}],
    ['strips', { done: true, detail: { nested: {} } }], ['strips', { done: true, detail: { 'Bad key': 1 } }],
    ['strips', { done: true, detail: { text: 'x'.repeat(81) } }], ['strips', { done: true, extra: 1 }],
  ]) assert.equal((await ctx.call(ctx.who.owner, 'PUT', `${checks}/${check}`, body)).status, 400, `${check} ${JSON.stringify(body)}`);
  assert.equal((await ctx.call(ctx.who.owner, 'PUT', '/artworks/nope/checks/strips', { done: true })).status, 404);
  for (const label of ['', ' ', 'x'.repeat(81), 'a\u0000b', 3]) {
    assert.equal((await ctx.call(ctx.who.owner, 'POST', '/piece-checks', { label })).status, 400);
  }
});

test('piece checks: a piece counts as claimed only when the registry says so, and a failing registry reads as not yet', async () => {
  const ctx = await setup();
  const { artwork } = await withArtwork(ctx);
  await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: 'AR-7K2M9QXP' });
  const asked = [];
  const claimed = async () => (await ctx.call(ctx.who.owner, 'GET', '/piece-checks')).body.claimed;
  assert.deepEqual(await claimed(), []);
  ctx.registry.held = async codes => { asked.push(codes); return codes; };
  assert.deepEqual(await claimed(), [artwork.id]);
  assert.deepEqual(asked, [['AR-7K2M9QXP']]);
  ctx.registry.held = async () => { throw new Error('down'); };
  assert.deepEqual(await claimed(), []);
});

// ---- Which pieces of a place play together --------------------------------

test('linked pieces: no list yet, a save, a new order, nothing linked, and bad lists are refused', async () => {
  const ctx = await setup();
  const { place, a, b, c } = await placeOfThree(ctx);
  const path = `/places/${place.id}/link`;
  const put = (linked, who = ctx.who.owner) => ctx.call(who, 'PUT', path, { linked });
  assert.deepEqual(await ctx.call(ctx.who.owner, 'GET', path), { status: 200, body: { linked: null, canChange: true } });
  assert.deepEqual(await put([c.id, a.id]), { status: 200, body: { linked: [c.id, a.id], canChange: true } });
  assert.deepEqual((await ctx.call(ctx.who.worker, 'GET', path)).body, { linked: [c.id, a.id], canChange: true });
  assert.deepEqual((await put([a.id, c.id, b.id], ctx.who.worker)).body.linked, [a.id, c.id, b.id]);
  for (const few of [[b.id], []]) assert.deepEqual((await put(few)).body.linked, few);

  const other = (await ctx.call(ctx.who.owner, 'POST', '/places', { name: 'Berlin' })).body.place;
  const stray = (await ctx.call(ctx.who.owner, 'POST', '/artworks', { name: 'Stray', placeId: other.id, projectId: ctx.project.id })).body.artwork;
  for (const bad of [[a.id, stray.id], [a.id, 'nobody']]) {
    const refused = await put(bad);
    assert.deepEqual([refused.status, refused.body.error.code], [400, 'link_piece_unknown']);
  }
  for (const body of [{}, { linked: a.id }, { linked: [a.id, a.id] }, { linked: [a.id, 3] }, { linked: [], more: 1 },
    { linked: Array.from({ length: 13 }, (_, index) => `art-${index}`) }]) {
    assert.equal((await ctx.call(ctx.who.owner, 'PUT', path, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.linked, []);
  assert.equal((await ctx.call(ctx.who.owner, 'POST', path, { linked: [] })).status, 405);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', '/places/missing/link')).status, 404);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', `${path}/x`)).status, 404);
});

test('linked pieces: a customer links only what they can see, and never changes a list with a piece they cannot see', async () => {
  const ctx = await setup();
  const { place, a, b, c } = await placeOfThree(ctx);
  const path = `/places/${place.id}/link`;
  const put = linked => ctx.call(ctx.who.keeper, 'PUT', path, { linked });
  const grant = async artwork => (await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: artwork.id })).body.grant;
  // No access: the same answer as a place that does not exist.
  assert.equal((await ctx.call(ctx.who.keeper, 'GET', path)).status, 404);
  assert.equal((await put([])).status, 404);

  await grant(a);
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body, { linked: null, canChange: true });
  // A hidden piece and one that does not exist cannot be told apart.
  for (const linked of [[a.id, b.id], [b.id], [a.id, 'nobody']]) {
    const refused = await put(linked);
    assert.deepEqual([refused.status, refused.body.error.code], [404, 'not_found']);
  }
  await grant(b);
  assert.deepEqual((await put([b.id, a.id])).body, { linked: [b.id, a.id], canChange: true });

  // The maker links the third piece too: this person sees their two and changes nothing.
  await ctx.call(ctx.who.owner, 'PUT', path, { linked: [c.id, a.id, b.id] });
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body, { linked: [a.id, b.id], canChange: false });
  for (const linked of [[b.id, a.id], [a.id], []]) assert.equal((await put(linked)).status, 404);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.linked, [c.id, a.id, b.id]);

  // A piece that has left the place locks nobody out.
  await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${c.id}`);
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body, { linked: [a.id, b.id], canChange: true });
  assert.equal((await put([b.id, a.id])).status, 200);
});

test('linked pieces: the keeper of plates may link those pieces, and the list goes with its place', async () => {
  const { ctx, place, mine, theirs, kept } = await keeperSetup();
  const path = `/places/${place.id}/link`;
  const put = linked => ctx.call(ctx.who.keeper, 'PUT', path, { linked });
  assert.equal((await put([mine.id, theirs.id])).status, 404);
  kept.add(PLATE_B);
  assert.deepEqual((await put([theirs.id, mine.id])).body.linked, [theirs.id, mine.id]);
  kept.delete(PLATE_B);
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body, { linked: [mine.id], canChange: false });
  assert.equal((await put([])).status, 404);
  for (const artwork of [mine, theirs]) {
    await ctx.call(ctx.who.owner, 'PUT', `/artworks/${artwork.id}`, { registryCode: null });
    await ctx.call(ctx.who.owner, 'DELETE', `/artworks/${artwork.id}`);
  }
  assert.equal((await ctx.call(ctx.who.owner, 'DELETE', `/places/${place.id}`)).status, 200);
  assert.equal((await ctx.call(ctx.who.owner, 'GET', path)).status, 404);
});

// ---- What the linked pieces were playing ----------------------------------

test('what linked pieces play is kept beside the list and never changes it, and bad records are refused', async () => {
  const ctx = await setup();
  const { place, a, b, c } = await placeOfThree(ctx);
  const path = `/places/${place.id}/link`;
  const put = (body, who = ctx.who.owner) => ctx.call(who, 'PUT', path, body);
  const moss = { look: 'Moss', brightness: 0.4 };
  const playing = { all: moss, own: { [b.id]: { look: 'Ember', brightness: 0.25 } } };
  // Before anyone made a list: every piece still counts as linked.
  assert.deepEqual((await put({ playing })).body, { linked: null, playing, canChange: true });
  assert.deepEqual((await put({ playing: null })).body, { linked: null, canChange: true });
  await put({ playing });
  // A list drops what a piece outside it was playing, and keeps the rest.
  assert.deepEqual((await put({ linked: [b.id, a.id] })).body, { linked: [b.id, a.id], playing, canChange: true });
  assert.deepEqual((await put({ linked: [a.id, c.id] })).body, { linked: [a.id, c.id], playing: { all: moss, own: {} }, canChange: true });
  assert.deepEqual((await put({ playing: { all: null, own: { [a.id]: moss } } }, ctx.who.worker)).body, { linked: [a.id, c.id], playing: { all: null, own: { [a.id]: moss } }, canChange: true });
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.linked, [a.id, c.id]);
  // Never raised by rounding.
  assert.equal((await put({ playing: { all: { look: 'Moss', brightness: 0.40599 }, own: {} } })).body.playing.all.brightness, 0.405);

  for (const bad of [{ playing, linked: [a.id] }, { playing: [] }, { playing: {} }, { playing: { all: moss, own: [] } }, { playing: { all: moss, own: {}, linked: [] } },
    { playing: { all: { ...moss, brightness: 1.2 }, own: {} } }, { playing: { all: { ...moss, brightness: '0.4' }, own: {} } }, { playing: { all: { look: '', brightness: 0.4 }, own: {} } },
    { playing: { all: { look: 'x'.repeat(81), brightness: 0.4 }, own: {} } }, { playing: { all: { ...moss, pin: 4 }, own: {} } }, { playing: { all: moss, own: { nobody: moss } } },
    { playing: { all: moss, own: Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`art-${index}`, moss])) } }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.linked, [a.id, c.id]);
});

test('what linked pieces play: a customer may save it exactly when they may save the list, and what they cannot see stays', async () => {
  const ctx = await setup();
  const { place, a, b, c } = await placeOfThree(ctx);
  const path = `/places/${place.id}/link`;
  const moss = { look: 'Moss', brightness: 0.4 };
  const tide = { look: 'Tide', brightness: 0.3 };
  const put = (playing, who = ctx.who.keeper) => ctx.call(who, 'PUT', path, { playing });
  assert.equal((await put({ all: moss, own: {} })).status, 404);
  for (const artwork of [a, b]) await ctx.call(ctx.who.owner, 'POST', `/accounts/${ctx.accounts.keeper.id}/artwork-access`, { artworkId: artwork.id });
  // No list yet: they may, and the piece they cannot see is neither shown nor changed.
  await put({ all: moss, own: { [c.id]: tide } }, ctx.who.owner);
  assert.deepEqual((await ctx.call(ctx.who.keeper, 'GET', path)).body.playing, { all: moss, own: {} });
  assert.equal((await put({ all: tide, own: { [a.id]: moss } })).status, 200);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body.playing, { all: tide, own: { [c.id]: tide, [a.id]: moss } });
  assert.equal((await put({ all: moss, own: { [c.id]: moss } })).status, 404);
  // A list with a piece they cannot see: refused, as for the list itself.
  await ctx.call(ctx.who.owner, 'PUT', path, { linked: [a.id, b.id, c.id] });
  assert.equal((await put({ all: moss, own: {} })).status, 404);
  assert.deepEqual((await ctx.call(ctx.who.owner, 'GET', path)).body, { linked: [a.id, b.id, c.id], playing: { all: tide, own: { [c.id]: tide, [a.id]: moss } }, canChange: true });
});

test('twelve pieces fit the 2048 characters the table takes; looks with very long names give way from the end', () => {
  const ids = Array.from({ length: 12 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
  const everyone = { inPlace: new Set(ids), visible: new Set(ids) };
  const size = (letters, linked = ids) => {
    const entry = { look: 'x'.repeat(letters), brightness: 0.405 };
    return nextPlaceLinkPayload({ change: { playing: { all: entry, own: Object.fromEntries(ids.map(id => [id, entry])) } }, payload: JSON.stringify({ linked }), ...everyone });
  };
  assert.equal(size(40).length, 1897);
  assert.equal(Object.keys(JSON.parse(size(40)).playing.own).length, 12);
  const long = JSON.parse(size(80));
  assert.ok(size(80).length <= 2048);
  assert.deepEqual([long.linked.length, Object.keys(long.playing.own)], [12, ids.slice(0, Object.keys(long.playing.own).length)]);
  assert.ok(long.playing.all);
  // Pieces that are not linked go first.
  assert.deepEqual(Object.keys(JSON.parse(size(80, ids.slice(6))).playing.own), ids.slice(6));
  console.log(`# worst: 40 letters ${size(40).length}, 80 letters ${size(80).length} with ${Object.keys(long.playing.own).length} of 12 own looks`);
});
