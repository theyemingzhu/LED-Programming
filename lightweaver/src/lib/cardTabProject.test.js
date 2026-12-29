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

function sharedTab() {
  const { options, calls } = tab();
  const remote = options.remote;
  Object.assign(remote, { revision: 9, createdBy: 'maker', archived: false });
  remote.document.layout.groupings = {
    activeId: 'g1', groupings: [{ id: 'g1', name: 'Tree', columns: [{ id: 'c1', name: 'Original' }, { id: 'c2', name: 'Winter' }] }],
  };
  const { document, ...metadata } = remote;
  const snapshot = { remoteId: remote.id, project: structuredClone(document), marker: { generation: 4, revision: 3 } };
  options.saved = { ok: true, destination: 'cloud', snapshot };
  options.online = { active: { ...metadata }, projects: [{ ...metadata }] };
  return { options, calls };
}

test('an active shared online composition survives both an exact install and an older installed browser copy', async () => {
  for (const matches of [false, true]) {
    const { options, calls } = sharedTab();
    const document = options.saved.snapshot.project;
    const fingerprint = cardProjectFingerprint(document);
    assert.ok(fingerprint);
    assert.notEqual(fingerprint, options.link.readiness.projectFingerprint);
    if (matches) options.link.readiness.projectFingerprint = fingerprint;
    const before = structuredClone(document);
    const result = await openVerifiedTabCopy(options);
    assert.equal(result?.source, 'current');
    assert.equal(result.ok, true);
    assert.equal(result.project.document, document);
    assert.deepEqual(document, before);
    assert.deepEqual(calls, [], 'neither open an offline copy nor certify an installation from an ID');
  }
});

test('a competing project, changed owner, unresolved save or superseded switch cannot detach the open design', async () => {
  for (const change of [
    o => { o.online = null; },
    o => { o.online.active.createdBy = 'other'; },
    o => { o.online.active.id = 'other-cloud-copy'; },
    o => { o.online.projects.push({ ...o.online.active, id: 'other-cloud-copy' }); },
    o => { o.saved.snapshot.remoteId = 'other-cloud-copy'; },
    o => { o.remote.id = 'other-cloud-copy'; },
    o => { o.remote.revision++; },
    o => { o.remote.draftOfProjectId = 'official'; },
    o => { o.remote.archived = true; },
    o => { o.saved.ok = false; },
    o => { o.saved.snapshot.project.origin = { kind: 'card-partial', cardId: 'lw-123456789abc' }; },
    o => { o.link.validatedBootId = 'another-boot'; },
    o => { o.canApply = () => false; },
    o => { o.stillCurrent = () => false; },
  ]) {
    const { options, calls } = sharedTab();
    change(options);
    assert.equal((await openVerifiedTabCopy(options))?.ok, false, String(change));
    assert.deepEqual(calls, [], String(change));
  }
});
