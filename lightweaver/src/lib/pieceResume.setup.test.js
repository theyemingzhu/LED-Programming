import assert from 'node:assert/strict';
import test from 'node:test';
import { resumePiece } from '../state/pieceResume.js';
import { getSharedCardLink, reduceCardLink } from './cardLink.js';
import { controllerForCommand, observeCardController, releaseCardControl, selectCardController } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { pendingLayoutBackup, saveInstalledLayoutBackup } from './installedLayoutBackup.js';

const host = '192.168.42.71';
const verifiedHead = '5'.repeat(64);
let next = 0;

// Use real setup, controller and exact control checks. Only the library, local
// storage and the card's reads / acknowledgements are in memory.
function fixture(t) {
  const cardId = 'lw-01234567' + String(++next).padStart(4, '0');
  const setup = { cardId, bootId: 'boot-A', projectId: 'tree', projectRevision: 1,
    projectFingerprint: '4'.repeat(16), initialLookId: 'fire' };
  const status = {
    ...setup, projectHead: setup.projectFingerprint, app: 'Lightweaver', provisioningContractVersion: 1,
    firmwareVersion: '1.2.15', buildId: 'b'.repeat(40), runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, outputReady: true, currentLookId: 'fire',
    capabilities: { exactWrites: { version: 1 }, ownerNoTouch: 1 },
  };
  let link = { state: 'connected-direct', transport: 'direct', host, card: { id: cardId },
    validatedBootId: setup.bootId, operationGeneration: 2, disconnectGeneration: 0, readiness: status };
  const shared = getSharedCardLink();
  t.mock.method(shared, 'getState', () => link);
  const before = globalThis.window;
  const store = new Map();
  globalThis.window = { localStorage: { getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) } };
  t.after(() => {
    resetCardWriteLeaseRegistryForTests();
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  });
  selectCardController(link);
  const controls = [];
  let live = status;
  let current = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/api/status') return Response.json(live);
    if (path === '/api/patterns') return Response.json({ patterns: [{ id: 'fire' }, { id: 'aurora', label: 'Aurora' }] });
    if (path === '/api/zones') return Response.json({ zones: [{ brightness: 0.6 }] });
    assert.equal(path, '/api/exact/v1/control');
    const body = JSON.parse(options.body);
    controls.push(body.patternId ?? body.brightness);
    return Response.json({ ok: true, cardId, bootId: setup.bootId, appliedPatternId: body.patternId });
  });
  const record = { look: 'aurora', brightness: 0.25, mode: 'look', on: false, updatedAt: '2026-12-26T10:00:00.000Z' };
  const library = { session: { status: 'authenticated' },
    readOwnerSet: async () => ({ ok: true, value: { set: { resume: record }, version: 1 } }),
    saveOwnerSet: async () => ({ ok: true }) };
  const resume = () => resumePiece({ setup, library, keepOn: true, current: () => current,
    artwork: { cardId, id: 'art', name: 'Tree by the door', cardAddress: host } });
  async function copy() {
    const project = { id: setup.projectId };
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const saved = saveInstalledLayoutBackup({
      host, project, prepared: { cardId, config: { ...setup, piece: project } }, firstInstall: status,
      getAuthority: () => ({ cardId, bootId: setup.bootId, request: async () => status }),
      read: async ({ emptyResult }) => emptyResult,
      write: async () => {
        const proof = await controllerForCommand(link, '/api/projects/commit', { screen: 'Save to card' });
        proof.accepted({ ...setup, contentHash: verifiedHead, expectedHead: status.projectHead, operationGeneration: 2 },
          { ok: true, cardId, bootId: setup.bootId, head: verifiedHead, capabilityHeadAdvanced: true });
        live = { ...status, projectHead: verifiedHead };
        started.resolve();
        return finish.promise;
      },
      publish: event => { link = reduceCardLink(link, event); observeCardController(link); },
    });
    await Promise.race([started.promise, saved]);
    assert.ok(pendingLayoutBackup(link));
    return async (ok = true) => { finish.resolve(ok ? { ok, verifiedHead } : { ok }); await saved; };
  }
  return { resume, controls, copy, release: () => releaseCardControl(link), change: patch => { link = { ...link, ...patch }; },
    reply: patch => { live = { ...live, ...patch }; }, cancel: () => { current = false; } };
}

test('Start fresh uses the verified offline copy made after a confirmed setup resume', async t => {
  const { resume, controls, copy } = fixture(t);
  const done = await resume();
  assert.deepEqual(controls, ['aurora', 0.25]);
  const complete = await copy();
  await complete();
  assert.equal(await done.startFresh(), true);
  assert.deepEqual(controls, ['aurora', 0.25, 'fire', 0.6]);
});

test('setup waits for independent layout verification before using the new head', async t => {
  const { resume, controls, copy } = fixture(t);
  const done = await resume();
  const complete = await copy();
  const fresh = done.startFresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(controls, ['aurora', 0.25]);
  await complete();
  assert.equal(await fresh, true);
  assert.deepEqual(controls, ['aurora', 0.25, 'fire', 0.6]);
});

test('an early status with the new head alone never releases setup controls', async t => {
  for (const ok of [false, true]) {
    const { resume, controls, copy } = fixture(t);
    const complete = await copy();
    const restoring = resume();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(controls, []);
    await complete(ok);
    const done = await restoring;
    assert.equal(Boolean(done?.startFresh), ok);
    assert.deepEqual(controls, ok ? ['aurora', 0.25] : []);
  }
});

test('unverified copies, other heads and stale selections cannot carry Start fresh forward', async t => {
  for (const change of ['failed', 'foreign', 'restart', 'card', 'revision', 'operation', 'disconnect', 'host', 'cancel', 'release']) {
    await t.test(change, async t => {
      const { resume, controls, copy, change: relink, reply, cancel, release } = fixture(t);
      const done = await resume();
      const complete = await copy();
      const fresh = done.startFresh();
      await new Promise(resolve => setImmediate(resolve));
      if (change === 'foreign') reply({ projectHead: 'e'.repeat(64) });
      if (change === 'restart') reply({ bootId: 'boot-B' });
      if (change === 'card') reply({ cardId: 'lw-0123456789ab' });
      if (change === 'revision') reply({ projectRevision: 2 });
      if (change === 'operation') relink({ operationGeneration: 3 });
      if (change === 'disconnect') relink({ disconnectGeneration: 1 });
      if (change === 'host') relink({ host: 'card.local' });
      if (change === 'cancel') cancel();
      if (change === 'release') assert.equal((await release()).ok, true);
      await complete(change !== 'failed');
      assert.equal(await fresh, false);
      assert.deepEqual(controls, ['aurora', 0.25]);
    });
  }
});
