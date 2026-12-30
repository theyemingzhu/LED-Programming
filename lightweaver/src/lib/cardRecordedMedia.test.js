import assert from 'node:assert/strict';
import test from 'node:test';
import { reduceCardLink } from './cardLink.js';
import { pushConfigToCard } from './cardPushClient.js';
import { mediaConfigGuard } from './cardRecordedMedia.js';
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
  const mediaResponse = (path, body) => {
    calls.push([path, body.expectedHead]);
    if (path === '/api/media/begin') return { batchId: 'batch', chunkBytes: 2048, uploadId: 'file' };
    if (path === '/api/media/chunk') return { received: 1 };
    if (path === '/api/media/abort') return { ok: true };
    return { file, sha256: sha, bytes: 1 };
  };
  const authority = {
    connected: true, ...selection, cardId: old.cardId, bootId: old.bootId, ownerSessionId: 'session',
    readiness: old, revalidate: async () => f.status,
    issueOwnerCapability: async ({ expectedProjectHead }) => {
      calls.push(['owner', expectedProjectHead]);
      return 'permission';
    },
    request: async (path, { body, headers }) => {
      assert.equal(headers['X-Lightweaver-Expected-Head'], body.expectedHead);
      return mediaResponse(path, body);
    },
  };
  f.authority = authority;
  f.run = (options = {}) => syncRuntimePackageToCard({
    host, transport: 'direct', runtimePackage, requiredZoneIds: [],
    mediaInstall: {
      activeAuthority: () => authority, linkState: () => f.link,
      readStatus: async () => f.status,
      sendBridge: async (type, body) => type === 'owner-capability' ? { capability: 'permission' }
        : mediaResponse(type.replace('media-', '/api/media/'), body),
      readEvidence: async () => ({ ...copied, capabilities: {
        ownerNoTouch: 1, sequenceMedia: { version: 2, maxBytes: 4096, chunkBytes: 2048 },
      } }),
    },
    readMediaStatus: async () => { f.beforeFinal?.(); return f.final; },
    pushConfig: async () => { calls.push(['config']); return { ok: true }; },
    ...options,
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

for (const phase of ['commit', 'read']) test(`a changed project observed during media ${phase} blocks configuration even if permission expires first`, async () => {
  for (const outcome of ['receipt', 'transport-revoked', 'controller-changed']) {
    const f = fixture();
    const request = f.authority.request;
    const failure = Object.assign(new Error('lost authority'), { reason: outcome, requestSent: true });
    f.authority.request = async (path, options) => {
      const response = await request(path, options);
      if (path === `/api/media/${phase}`) {
        f.link = { ...f.link, readiness: { ...copied, projectHead: 'f'.repeat(64) } };
        if (outcome !== 'receipt') throw failure;
      }
      return response;
    };
    await assert.rejects(f.run(), error => {
      assert.equal(error.reason, 'card-changed');
      assert.match(error.message, /changed after media upload.*configuration was not sent/i);
      if (outcome !== 'receipt') assert.equal(error.cause, failure);
      return true;
    });
    assert.equal(f.calls.filter(([path]) => path === 'owner').length, 1);
    assert.equal(f.calls.filter(([path]) => path === '/api/media/commit').length, 1);
    assert.equal(f.calls.filter(([path]) => path === '/api/media/read').length, phase === 'read' ? 1 : 0);
    assert.equal(f.calls.some(([path]) => path === 'config' || path.includes('delete')), false);
  }
});

for (const phase of ['commit', 'read']) test(`permission loss alone is not evidence that the project changed during media ${phase}`, async () => {
  for (const update of [{}, { projectHead: '' }, { projectHead: 'invalid' },
    { cardId: 'another', projectHead: 'f'.repeat(64) }, { bootId: 'other', projectHead: 'f'.repeat(64) }]) {
    const f = fixture();
    const request = f.authority.request;
    const failure = Object.assign(new Error('lost authority'), { reason: 'transport-revoked' });
    f.authority.request = async (path, options) => {
      if (path !== `/api/media/${phase}`) return request(path, options);
      f.link = { ...f.link, readiness: { ...copied, ...update } };
      throw failure;
    };
    await assert.rejects(f.run(), error => error === failure);
    assert.equal(f.calls.some(([path]) => path === 'config'), false);
  }
});

for (const [changeAt, expected] of [
  ['batch', ['batch', 'release']],
  ['file', ['batch', 'file', 'cancel', 'release']],
  ['chunk', ['batch', 'file', 'chunk', 'cancel', 'release']],
  ['release', ['batch', 'file', 'chunk', 'commit', 'read', 'release']],
]) test(`a conflicting project during ${changeAt} stops the upload and releases only the acquired resources`, async () => {
  const f = fixture();
  const request = f.authority.request;
  const steps = [];
  f.authority.request = async (path, options) => {
    const reply = await request(path, options);
    const { batchId, uploadId } = options.body;
    const verb = path.slice('/api/media/'.length);
    const step = verb === 'begin' ? (batchId ? 'file' : 'batch')
      : verb === 'abort' ? (uploadId ? 'cancel' : 'release') : verb;
    steps.push(step);
    if (step !== 'batch') assert.equal(batchId, 'batch');
    if (step === 'cancel') assert.equal(uploadId, 'file');
    if (step === changeAt) {
      // The ordinary status poll saw another project. A later read would
      // return the old head, and the transport has not revoked the grant.
      f.link = { ...f.link, readiness: { ...copied, projectHead: 'f'.repeat(64) } };
    }
    return reply;
  };
  await assert.rejects(f.run(), /changed after media upload/);
  assert.deepEqual(steps, expected);
  assert.equal(f.calls.some(([path]) => path === 'config'), false);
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

test('a lost upload release reply is not replayed or treated as a project change', async () => {
  const f = fixture();
  const request = f.authority.request;
  const failure = Object.assign(new Error('release reply missing'), { reason: 'transport-revoked' });
  f.authority.request = async (path, options) => {
    const reply = await request(path, options);
    if (path === '/api/media/abort') throw failure;
    return reply;
  };
  await assert.rejects(f.run(), error => error === failure);
  assert.equal(f.calls.filter(([path]) => path === '/api/media/abort').length, 1);
  assert.equal(f.calls.some(([path]) => path === 'config'), false);
});

// The last status after media can still be correct, with only the config
// sender's own firmware-info reads revealing a new installation.
test('manual media save checks the installed copy again during config preflight', async t => {
  const previous = globalThis.window;
  globalThis.window = { location: { protocol: 'http:' }, localStorage: {
    getItem: key => key === 'lw_card_identity_v1' ? JSON.stringify({ version: 1, id: copied.cardId }) : null,
  } };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  // Firmware 3500 uses piece.id here and only /api/status carries projectHead.
  const info = {
    app: 'Lightweaver', cardId: copied.cardId, buildId: copied.buildId, bootId: copied.bootId,
    firmwareVersion: '1.9.1', piece: { id: copied.projectId }, outputs: [{ pin: 16, pixels: 8 }],
    projectRevision: copied.projectRevision, projectFingerprint: copied.projectFingerprint,
  };
  for (const [name, change] of [
    ['matching', null], ['intentional replacement', null], ['bridge', null],
    ['changed revision', { projectRevision: 1 }], ['changed head', { projectHead: 'f'.repeat(64) }],
    ['different installation', { piece: { id: 'other' } }], ['earlier mismatch', { projectFingerprint: 'c'.repeat(64) }],
    ['bridge change', { projectRevision: 1 }], ['contradictory IDs', { projectId: 'other' }],
    ['boot', { bootId: 'other' }], ['build', { buildId: 'other' }], ['missing proof', { projectRevision: undefined }],
    ['lost authority during look check', {}], ['quiet permission lost', {}],
    ['matching before staging wiring', null], ['changed before staging wiring', {}],
    ['bridge changed before staging wiring', {}],
  ]) await t.test(name, async () => {
    const f = fixture();
    const calls = [];
    const bridge = name.startsWith('bridge');
    const wiring = name.endsWith('staging wiring');
    const answer = path => {
      calls.push(path);
      if (wiring && (path === '/api/status' || (path === '/api/firmware-info' && calls.length === 4))) {
        return { ...info, projectHead: copied.projectHead, projectRevision: change ? 1 : 0 };
      }
      if (path.includes('candidate')) return { ok: true, state: 'staged', activationId: 'candidate' };
      if (path === '/api/firmware-info') {
        const changed = calls.length === (bridge || name === 'earlier mismatch' ? 1 : 2);
        return changed ? { ...info, ...change } : info;
      }
      if (path === '/api/patterns' && name === 'lost authority during look check') f.authority.revoked = true;
      return { ok: true };
    };
    const writing = f.run({
      transport: bridge ? 'bridge' : 'direct',
      runtimePackage: { ...runtimePackage, config: {
        ...runtimePackage.config, piece: name === 'intentional replacement' ? { id: 'replacement' } : info.piece,
        led: { pixels: 8, outputs: wiring ? [{ pin: 17, pixels: 8 }] : info.outputs }, looks: [],
      } },
      allowProjectChange: true, allowLayoutChange: wiring,
      canApply: name === 'quiet permission lost' ? () => !calls.includes('/api/patterns') : undefined,
      pushConfig: (pkg, options) => pushConfigToCard(pkg, {
        ...options, autoDiscover: false,
        initialConfigAuthorityImpl: () => false,
        bridgeRequestImpl: async type => answer('/api/' + type),
        fetchImpl: async url => Response.json(answer(new URL(url).pathname)),
      }),
    });
    if (change) {
      const error = await writing.catch(error => error);
      assert.equal(calls.includes('/api/config'), false, calls.join(' → '));
      assert.equal(calls.some(path => path.includes('candidate')), false, calls.join(' → '));
      assert.equal(error.reason, 'project-changed');
      assert.equal(error.delivery, 'not-sent');
      if (name === 'earlier mismatch') assert.deepEqual(calls, ['/api/firmware-info']);
    } else if (wiring) {
      await assert.rejects(writing, { reason: 'wiring-test-required' });
      assert.deepEqual(calls.slice(-2), ['/api/status', '/api/wiring/candidate']);
      assert.equal(calls.includes('/api/config'), false);
    } else {
      assert.equal((await writing).ok, true);
      assert.equal(calls.filter(path => path === '/api/config').length, 1);
    }
    assert.equal(f.calls.at(-1)[0], '/api/media/abort');
  });
});

test('legacy and empty media targets must keep their own identity through first config', () => {
  for (const projectId of ['', 'legacy-piece']) {
    const status = { ...copied, projectId, projectFingerprint: '', projectRevision: 0, projectHead: '' };
    const guard = mediaConfigGuard(status, status);
    const info = {
      cardId: status.cardId, bootId: status.bootId, buildId: status.buildId,
      piece: { id: projectId }, projectFingerprint: '', projectRevision: 0,
    };
    assert.equal(guard(info), true);
    assert.equal(guard({ ...info, piece: { id: 'installed-since' } }), false);
    assert.equal(guard({ ...info, projectHead: copied.projectHead }), false);
    assert.equal(guard({ ...info, wifi: { transitionPending: true } }), false);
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
