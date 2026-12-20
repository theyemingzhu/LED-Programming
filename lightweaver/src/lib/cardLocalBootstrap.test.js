import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

import { authorizeCardLocalProject, bootstrapCardLocalAuthority } from './cardLocalBootstrap.js';

test('card-local Studio establishes same-origin authority before rendering routine controls', async () => {
  const calls = [];
  const authority = { connected: true, transport: 'local-origin' };
  const result = await bootstrapCardLocalAuthority({
    host: 'lightweaver.local',
    connectImpl: async options => { calls.push(options); return authority; },
  });
  assert.equal(result, authority);
  assert.deepEqual(calls, [{ host: 'lightweaver.local', expectedCardId: '', transport: 'local-origin' }]);
});

test('card-local Studio fails closed when exact same-origin identity cannot be established', async () => {
  await assert.rejects(() => bootstrapCardLocalAuthority({
    host: '192.168.4.1',
    connectImpl: async () => ({ connected: false, reason: 'identity-missing' }),
  }), /identity-missing/);
});

test('card-local project opens only after physical confirmation and comes from card storage', async () => {
  const events = [];
  const envelope = { contentHash: 'a'.repeat(64), project: { id: 'project-a' } };
  const authority = {
    projectHead: envelope.contentHash,
    async issueOwnerCapability(input) { events.push(['issue', input]); },
  };
  const repository = {
    source: { kind: 'card' },
    async list() { events.push(['list']); return [{ projectId: 'project-a', head: envelope.contentHash }]; },
    async read(id) { events.push(['read', id]); return envelope; },
  };
  const opened = await authorizeCardLocalProject({ authority, repositoryFactory: () => repository });
  assert.equal(opened.repository, repository);
  assert.equal(opened.envelope, envelope);
  assert.deepEqual(events, [
    ['issue', { commissioningProof: 'card-local-physical-confirmation', expectedProjectHead: envelope.contentHash }],
    ['list'],
    ['read', 'project-a'],
  ]);
});

test('card entry uses the card repository instead of browser IndexedDB for its open copy', async () => {
  const source = await readFile(new URL('../card-main.jsx', import.meta.url), 'utf8');
  assert.match(source, /authorizeCardLocalProject/);
  assert.doesNotMatch(source, /createIndexedDbProjectRepository/);
  assert.match(source, /Open card project/);
});

const fallbackLocation = search => ({
  hostname: 'lantern-demo.local',
  pathname: '/api/status',
  search,
});
const selectedId = 'lw-a1b2c3d4e5f6';

test('the same-tab entry asks for exact local writes for the selected card', async () => {
  const calls = [];
  const authority = { connected: true, transport: 'local-origin', cardId: selectedId, exactWritesRequired: true };
  const result = await bootstrapCardLocalAuthority({
    locationRef: fallbackLocation(`?studioHandoff=1&expectedCardId=${selectedId}`),
    connectImpl: async options => { calls.push(options); return authority; },
  });
  assert.equal(result, authority);
  assert.deepEqual(calls, [{
    host: 'lantern-demo.local', expectedCardId: selectedId, transport: 'local-origin', pinLocalHandoff: true,
  }]);
});

test('the same-tab entry refuses malformed navigation before making a request', async () => {
  for (const search of [
    '?studioHandoff=2&expectedCardId=lw-a1b2c3d4e5f6',
    '?studioHandoff=1&expectedCardId=lw-a1b2c3d4e5f6&expectedCardId=lw-000000000001',
    '?studioHandoff=1',
    '',
  ]) {
    let attempted = false;
    await assert.rejects(() => bootstrapCardLocalAuthority({
      locationRef: fallbackLocation(search),
      connectImpl: async () => { attempted = true; },
    }), /handoff/);
    assert.equal(attempted, false);
  }
});

test('a handoff cannot grant a project through an unpinned authority', async () => {
  await assert.rejects(() => bootstrapCardLocalAuthority({
    locationRef: fallbackLocation(`?studioHandoff=1&expectedCardId=${selectedId}`),
    connectImpl: async () => ({ connected: true, transport: 'local-origin', cardId: selectedId }),
  }), /handoff/);
});

function handoffAuthority({ projectHead = 'a'.repeat(64) } = {}) {
  let nextStatus = {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: selectedId, bootId: 'boot-2', firmwareVersion: '1.8.0', buildId: 'b'.repeat(40),
    runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true,
    capabilities: { exactWrites: { version: 1 } }, projectHead,
  };
  const events = [];
  const authority = {
    cardId: selectedId, bootId: nextStatus.bootId, projectHead, ownerCapability: '',
    async revalidate() { events.push('status'); return nextStatus; },
    async issueOwnerCapability(input) {
      events.push(['issue', input]);
      authority.ownerCapability = 'editing';
    },
  };
  return {
    authority, events,
    updateStatus(next) { nextStatus = { ...nextStatus, ...next }; },
    repository: {
      async list() { events.push('list'); return [{ projectId: 'project-a', head: projectHead }]; },
      async read() { events.push('read'); return { projectId: 'project-a', contentHash: projectHead }; },
    },
  };
}

test('handoff revalidates the exact card and head before requesting editing permission', async () => {
  for (const status of [
    { cardId: 'lw-000000000001' }, { bootId: 'new-boot' }, { capabilities: {} }, { projectHead: 'c'.repeat(64) },
  ]) {
    const fixture = handoffAuthority();
    fixture.updateStatus(status);
    await assert.rejects(() => authorizeCardLocalProject({
      authority: fixture.authority, handoff: true, repositoryFactory: () => fixture.repository,
    }), /verify|head changed/i);
    assert.deepEqual(fixture.events, ['status']);
  }
});

test('handoff refuses a held project read when the card changes before the read resolves', async () => {
  const fixture = handoffAuthority();
  let finish;
  let entered;
  const enteredRead = new Promise(resolve => { entered = resolve; });
  fixture.repository.read = () => new Promise(resolve => { finish = resolve; entered(); });
  const open = authorizeCardLocalProject({
    authority: fixture.authority, handoff: true, repositoryFactory: () => fixture.repository,
  });
  await enteredRead;
  fixture.updateStatus({ projectHead: 'c'.repeat(64) });
  finish({ projectId: 'project-a', contentHash: 'a'.repeat(64) });
  await assert.rejects(open, /head changed/i);
  assert.deepEqual(fixture.events, ['status', ['issue', {
    commissioningProof: 'card-local-physical-confirmation', expectedProjectHead: 'a'.repeat(64),
  }], 'list', 'status']);
});

test('handoff refuses to open a project if editing permission expired during the read', async () => {
  const fixture = handoffAuthority();
  const read = fixture.repository.read;
  fixture.repository.read = async () => {
    fixture.authority.ownerCapability = '';
    return read();
  };
  await assert.rejects(() => authorizeCardLocalProject({
    authority: fixture.authority, handoff: true, repositoryFactory: () => fixture.repository,
  }), /permission expired/);
});
