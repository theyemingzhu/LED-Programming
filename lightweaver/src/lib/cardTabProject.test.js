import assert from 'node:assert/strict';
import test from 'node:test';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { openVerifiedTabCopy } from './cardTabProject.js';
import { createDefaultProject } from './projectModel.js';

function tab() {
  const project = createDefaultProject();
  project.id = 'lwproj-tree';
  project.name = 'Tree';
  project.layout.starterPending = false;
  const remote = { id: 'online-tree', embeddedProjectId: project.id, document: structuredClone(project) };
  const cardId = 'lw-aabbccddeeff';
  project.devices.standaloneController.defaultLook.patternId = 'ocean';
  project.origin = { kind: 'card-partial', cardId };
  project.cardBinding = { cardId, projectRevision: 7 };
  const readiness = {
    app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.0.0', buildId: 'a'.repeat(40),
    cardId, bootId: 'sky', runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true,
    projectId: project.id, projectHead: 'b'.repeat(40), projectRevision: 7, projectFingerprint: cardProjectFingerprint(project),
  };
  const link = { state: 'connected-direct', card: { id: cardId }, validatedBootId: readiness.bootId, readiness };
  const records = [{ id: 'local-tree', project }];
  const calls = [];
  const marker = { generation: 3, revision: 0 };
  const options = {
    remote, link, readBrowserProjects: () => structuredClone(records),
    canApply: () => true, stillCurrent: () => true, verifyTarget: async () => true,
    openPieceItem: async (item, checks) => {
      if (!checks.canApply()) return { ok: false, reason: 'cancelled' };
      calls.push(item);
      return { ok: true, project: item.raw.project, marker };
    },
    onMatchedProjectVerified: ({ evidence, expectedMarker }) => {
      assert.equal(expectedMarker, marker);
      assert.equal(evidence.projectFingerprint, readiness.projectFingerprint);
      calls.push('verified');
      return { ok: true };
    },
  };
  return { options, records, calls };
}

test('a tab opens the exact local Ocean copy instead of a different same-ID online Tree', async () => {
  const { options, records, calls } = tab();
  const before = structuredClone(options.remote);
  const result = await openVerifiedTabCopy(options);
  assert.equal(result.source, 'browser');
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ source: 'device', raw: records[0] }, 'verified']);
  assert.deepEqual(options.remote, before);
});

test('a tab leaves the library path intact for identical, unproved, ambiguous or unrelated copies', async () => {
  for (const change of [
    ({ remote }, [local]) => { remote.document = local.project; },
    ({ remote }) => { remote.document.id = 'other'; },
    ({ link }) => { link.validatedBootId = 'prior'; },
    ({ link }) => { link.readiness.projectRevision = null; },
    ({ link }) => { link.readiness.projectHead = ''; },
    ({ link }) => { link.readiness.projectFingerprint = 'c'.repeat(64); },
    ({ link }) => { link.readiness.outputReady = false; },
    (_, records) => records.push({ ...records[0], id: 'second' }),
    (_, records) => records.splice(0),
    (_, [local]) => { local.project.cardBinding.cardId = 'lw-112233445566'; },
    (_, [local]) => { local.project.origin.cardId = 'lw-112233445566'; },
    (_, [local]) => { local.project.origin = { kind: 'artwork-readonly' }; },
  ]) {
    const { options, records, calls } = tab();
    change(options, records);
    assert.equal(await openVerifiedTabCopy(options), null, String(change));
    assert.deepEqual(calls, []);
  }
});

test('edits to the browser record or the workspace during a tab open cancel before replacement', async () => {
  for (const mutate of [
    (_, [local]) => { local.project.layout.backgroundImage = 'new drawing'; },
    (_, records) => records.push({ ...records[0], id: 'another-copy' }),
    (guard) => { guard.current = false; },
  ]) {
    const { options, records, calls } = tab();
    const guard = { current: true };
    options.canApply = () => guard.current;
    const open = options.openPieceItem;
    options.openPieceItem = (...args) => {
      mutate(guard, records);
      return open(...args);
    };
    const result = await openVerifiedTabCopy(options);
    assert.equal(result.ok, false);
    assert.deepEqual(calls, []);
  }
});

test('a late card or session change cannot certify the replacement or restore the old target', async () => {
  for (const failure of [{ verifyTarget: async () => false }, { stillCurrent: () => false }]) {
    const { options, calls } = tab();
    const result = await openVerifiedTabCopy({ ...options, ...failure });
    assert.equal(result.ok, false);
    assert.equal(result.replacementCommitted, true);
    assert.equal(calls.length, 1);
  }
});
