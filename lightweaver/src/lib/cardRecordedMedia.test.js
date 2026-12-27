import assert from 'node:assert/strict';
import test from 'node:test';
import { reduceCardLink } from './cardLink.js';
import { syncRuntimePackageToCard } from './cardSectionSync.js';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';

const host = 'lightweaver.local';
const old = {
  cardId: 'lw-283e4e8fee68', bootId: 'restarted', buildId: 'build', projectId: 'wings',
  projectRevision: 0, projectFingerprint: 'b'.repeat(64), projectHead: 'b'.repeat(64),
};
const copied = { ...old, projectHead: '9'.repeat(64) };
const sha = 'a'.repeat(64);
const file = '/positions/' + sha + '.lwpos';
const runtimePackage = {
  config: { led: { outputs: [{}] }, shapeMap: { sha } },
  mediaAssets: [{ kind: 'positions', bytes: Uint8Array.of(42), byteLength: 1, sha256: sha, file }],
};

function fixture() {
  const selection = { host, operationGeneration: 2, disconnectGeneration: 0 };
  const before = {
    ...selection, state: 'connected-direct', card: { id: old.cardId }, validatedBootId: old.bootId, readiness: old,
  };
  const link = reduceCardLink(before, {
    type: 'layout-backup-verified', copy: { ...selection, ...old, verifiedHead: copied.projectHead },
  });
  const calls = [];
  const f = { calls, before, link, status: { ...copied }, final: { ...copied } };
  const authority = {
    connected: true, ...selection, cardId: old.cardId, bootId: old.bootId, ownerSessionId: 'session',
    readiness: old, revalidate: async () => f.status,
    issueOwnerCapability: async ({ expectedProjectHead }) => {
      calls.push(['owner', expectedProjectHead]);
      return 'permission';
    },
    request: async (path, { body, headers }) => {
      calls.push([path, body.expectedHead]);
      assert.equal(headers['X-Lightweaver-Expected-Head'], body.expectedHead);
      if (path === '/api/media/begin') return { batchId: 'batch', chunkBytes: 2048, uploadId: 'file' };
      if (path === '/api/media/chunk') return { received: 1 };
      if (path === '/api/media/abort') return { ok: true };
      return { file, sha256: sha, bytes: 1 };
    },
  };
  f.authority = authority;
  f.run = () => syncRuntimePackageToCard({
    host, transport: 'direct', runtimePackage, requiredZoneIds: [],
    mediaInstall: {
      activeAuthority: () => authority, linkState: () => f.link,
      readEvidence: async () => ({ ...copied, capabilities: {
        ownerNoTouch: 1, sequenceMedia: { version: 2, maxBytes: 4096, chunkBytes: 2048 },
      } }),
    },
    readMediaStatus: async () => { f.beforeFinal?.(); return f.final; },
    pushConfig: async () => { calls.push(['config']); return { ok: true }; },
  });
  return f;
}

test('a verified layout copy advances media permission, every upload request and the final check', async () => {
  const f = fixture();
  assert.equal((await f.run()).ok, true);
  assert.equal(f.calls[0][0], 'owner');
  for (const [, head] of f.calls.slice(0, -1)) assert.equal(head, copied.projectHead);
  assert.deepEqual(f.calls.slice(-3).map(([path]) => path), ['/api/media/read', '/api/media/abort', 'config']);
});

test('an unproven or superseded layout cannot acquire media permission or touch files', async () => {
  for (const change of [
    f => { f.link = f.before; }, f => { f.authority.revoked = true; },
    f => { f.link.operationGeneration++; }, f => { f.status.wifi = { transitionPending: true }; },
    ...['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
      .map(key => f => { f.status[key] = 'other'; }),
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.run(), /card|project/i);
    assert.deepEqual(f.calls, [], String(change));
  }
});

test('a changed target after media readback still stops configuration', async () => {
  for (const key of ['cardId', 'bootId', 'projectHead', 'projectId', 'projectRevision', 'projectFingerprint']) {
    const f = fixture();
    f.authority.readiness = copied;
    f.final[key] = 'other';
    await assert.rejects(f.run(), /changed after media upload/);
    assert.equal(f.calls.at(-1)[0], '/api/media/abort');
    assert.equal(f.calls.some(([path]) => path === 'config' || path.includes('delete')), false);
  }
});

test('a later selection or revoked permission blocks configuration even when the last status still matches', async () => {
  for (const change of [
    f => { f.authority.revoked = true; },
    f => { f.link = { ...f.link, operationGeneration: 3 }; },
    f => { f.link = { ...f.link, host: 'another.local' }; },
    f => { f.link = { ...f.link, card: { id: 'other' } }; },
    f => { f.final.wifi = { transitionPending: true }; },
  ]) {
    const f = fixture();
    f.beforeFinal = () => change(f);
    await assert.rejects(f.run(), /changed after media upload/);
    assert.equal(f.calls.at(-1)[0], '/api/media/abort');
    assert.equal(f.calls.some(([path]) => path === 'config' || path.includes('delete')), false);
  }
});

test('a media save waits for an in-flight layout commit to be verified on the same installation', async () => {
  const f = fixture();
  f.link = f.before;
  const card = { ...old, knownGoodProject: true, commandReady: true, ownerNoTouch: 1 };
  let finish, start;
  const writing = new Promise(resolve => { start = resolve; });
  const copy = saveInstalledLayoutBackup({
    host, project: { id: old.projectId }, prepared: { cardId: old.cardId, config: { ...old, piece: { id: old.projectId } } },
    previousStatus: card, linkState: () => f.link,
    getAuthority: () => ({ ...f.authority, request: async () => card }),
    read: async ({ emptyResult }) => emptyResult,
    write: () => new Promise(resolve => { finish = resolve; start(); }),
    publish: event => { f.link = reduceCardLink(f.link, event); },
  });
  await writing;
  const sent = f.run().catch(error => ({ error }));
  await new Promise(resolve => setImmediate(resolve));
  const early = [...f.calls];
  finish({ ok: true, verifiedHead: copied.projectHead });
  await copy;
  assert.deepEqual(early, []);
  assert.equal((await sent).ok, true);
  assert.equal(f.calls[0][1], copied.projectHead);
});
