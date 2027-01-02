import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultProject } from './projectModel.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { CARD_PROJECT_MAX_BYTES, layoutBackupFromProject, readCardLayoutBackup, writeCardLayoutBackup } from './cardLayoutBackup.js';
import { canonicalProjectJson, createProjectEnvelope } from './projectRepository.js';

function artworkProject() {
  const project = createDefaultProject();
  project.id = 'lwproj-gallery-lotus';
  project.name = 'Gallery Lotus';
  project.layout.svgText = '<svg viewBox="0 0 20 20"><title>Lotus 花</title><path d="M0 0L3 4"/><path d="M0 0L6 8"/></svg>';
  project.layout.layers = [
    { layerId: 'art', name: 'Lotus', pathData: 'M0 0L3 4', subPaths: [{ pathId: 'petal', pathData: 'M0 0L3 4', svgLength: 5 }] },
    { layerId: 'stem', name: 'Stem', pathData: 'M0 0L6 8', svgLength: 10 },
  ];
  project.layout.layerOrder = [{ type: 'layer', id: 'stem' }, { type: 'layer', id: 'art' }];
  project.layout.logo = 'data:image/png;base64,AAAA';
  return project;
}

test('the layout backup keeps the SVG, measured paths and order alongside the wiring and owner', () => {
  const project = artworkProject();
  project.live = { ...project.live, recording: true };
  project.embeddedCustomPatterns = [{ id: 'private', source: 'custom pattern' }];
  const original = structuredClone(project);
  const backup = layoutBackupFromProject(project, { owner: { accountId: 'adrian', name: 'Adrian' }, at: 1234 });
  assert.equal(backup.layout.svgText, project.layout.svgText);
  assert.deepEqual(backup.layout.layers, project.layout.layers);
  assert.deepEqual(backup.layout.layerOrder, project.layout.layerOrder);
  assert.equal(backup.layout.logo, '');
  assert.equal(backup.live.recording, false);
  assert.equal(backup.embeddedCustomPatterns, undefined);
  assert.equal(backup.id, project.id);
  assert.equal(backup.name, 'Gallery Lotus');
  assert.deepEqual(backup.layout.strips, project.layout.strips);
  assert.deepEqual(backup.layout.wiring, project.layout.wiring);
  assert.deepEqual(backup.backup, { kind: 'layout-only', owner: { accountId: 'adrian', name: 'Adrian' }, at: 1234 });
  assert.deepEqual(project, original, 'the input is never changed');
});

test('an unsigned backup has no owner', () => {
  assert.equal(layoutBackupFromProject(artworkProject()).backup.owner, null);
  assert.equal(layoutBackupFromProject(artworkProject(), { owner: { accountId: '' } }).backup.owner, null);
});

test('adding the drawing to the layout backup keeps the playback fingerprint identical', () => {
  const project = artworkProject();
  const original = cardProjectFingerprint(project);
  assert.ok(original);
  assert.equal(cardProjectFingerprint(layoutBackupFromProject(project)), original);
  const legacy = layoutBackupFromProject(project);
  Object.assign(legacy.layout, { svgText: null, layers: [], layerOrder: [] });
  assert.equal(cardProjectFingerprint(legacy), original);
});

function fakeAuthority({ ownerCapability = 'cap' } = {}) {
  return { cardId: 'c', ownerCapability, request: async () => ({}), issueOwnerCapability: async () => 'cap' };
}

test('only a confirmed empty project list can stop the initial backup reads', async () => {
  const empty = Symbol('empty');
  const authority = fakeAuthority();
  for (const [reply, expected] of [
    [{ ok: true, projects: [] }, empty], [[], empty], [null, null], [{}, null],
    [{ ok: false, projects: [] }, null], [{ projects: [{}] }, null],
  ]) {
    let bounded = false;
    authority.request = async (_path, { signal }) => {
      bounded = signal instanceof AbortSignal;
      return reply;
    };
    assert.equal(await readCardLayoutBackup({ authority, emptyResult: empty }), expected);
    assert.equal(bounded, true);
  }
});

test('a card that needs a touch is skipped, never written', async () => {
  let called = false;
  const result = await writeCardLayoutBackup({
    authority: fakeAuthority(), project: artworkProject(), card: { capabilities: {} },
    saveSource: async () => { called = true; return { ok: true }; },
  });
  assert.deepEqual({ ok: result.ok, reason: result.reason }, { ok: false, reason: 'touch-required' });
  assert.equal(called, false);
});

test('a no-touch card stores the exact drawing once and reports all bytes on readback', async () => {
  let seen;
  let writes = 0;
  const head = 'a'.repeat(64);
  const project = artworkProject();
  const result = await writeCardLayoutBackup({
    authority: fakeAuthority(), project, card: { capabilities: { ownerNoTouch: 1 } },
    owner: { accountId: 'adrian', name: 'Adrian' }, expectedHead: head,
    saveSource: async args => { writes++; seen = args; return { ok: true, envelope: args.envelope }; },
  });
  assert.equal(result.ok, true);
  assert.ok(result.bytes > 0 && result.bytes < CARD_PROJECT_MAX_BYTES);
  assert.equal(writes, 1);
  assert.equal(seen.expectedHead, head);
  assert.equal(seen.envelope.project.backup.kind, 'layout-only');
  const { envelope } = seen;
  assert.equal(result.bytes, new TextEncoder().encode(canonicalProjectJson(envelope)).byteLength);
  assert.equal(result.verifiedHead, envelope.contentHash);
  const found = await readCardLayoutBackup({
    authority: fakeAuthority(), repositoryFactory: () => ({
      list: async () => [{ projectId: project.id, head: result.verifiedHead }],
      read: async () => JSON.parse(canonicalProjectJson(envelope)),
    }),
  });
  assert.ok(found);
  assert.equal(found.project.layout.svgText, project.layout.svgText);
  assert.deepEqual(found.project.layout.layers, project.layout.layers);
  assert.deepEqual(found.project.layout.layerOrder, project.layout.layerOrder);
});

test('an oversized SVG fails the whole layout backup before any upload, even when its character count fits', async () => {
  const project = artworkProject();
  project.layout.svgText = `<svg><desc>${'花'.repeat(CARD_PROJECT_MAX_BYTES / 3)}</desc><path d="M0 0L3 4"/></svg>`;
  assert.ok(project.layout.svgText.length < CARD_PROJECT_MAX_BYTES);
  let writes = 0;
  const result = await writeCardLayoutBackup({
    authority: fakeAuthority(), project, card: { ownerNoTouch: 1 }, expectedHead: 'a'.repeat(64),
    saveSource: async () => { writes++; return { ok: true }; },
  });
  assert.equal(result.reason, 'too-big');
  assert.equal(result.ok, false);
  assert.ok(result.bytes > CARD_PROJECT_MAX_BYTES);
  assert.equal(writes, 0);
  assert.equal(result.verifiedHead, undefined);
});

test('only the matching readback supplies a new layout head for a later card switch', async () => {
  for (const mode of ['verified', 'missing', 'different', 'failed']) {
    let sent;
    const result = await writeCardLayoutBackup({
      authority: fakeAuthority(), project: artworkProject(), card: { capabilities: { ownerNoTouch: 1 } },
      expectedHead: 'previous', saveSource: async ({ envelope }) => {
        sent = envelope;
        const copy = mode === 'different' ? { ...envelope, contentHash: 'a'.repeat(64) } : envelope;
        return { ok: mode !== 'failed', envelope: mode === 'missing' ? undefined : copy };
      },
    });
    assert.equal(result.verifiedHead, mode === 'verified' ? sent.contentHash : undefined, mode);
  }
});

test('the first layout read uses the installed head even on a transport created when blank', async () => {
  const head = 'a'.repeat(64);
  for (const ownerCapability of ['', 'blank-permission', 'current']) {
    const asked = [];
    const authority = {
      cardId: 'c', bootId: 'boot', ownerCapability,
      ownerCapabilityExpectedHead: ownerCapability === 'current' ? head : '',
      issueOwnerCapability: async request => { asked.push(request.expectedProjectHead); },
    };
    const empty = Symbol();
    assert.equal(await readCardLayoutBackup({
      authority, emptyResult: empty, card: { cardId: 'c', bootId: 'boot', projectHead: head, ownerNoTouch: 1 },
      repositoryFactory: () => ({ list: async () => [] }),
    }), empty);
    assert.deepEqual(asked, ownerCapability === 'current' ? [] : [head]);
  }
});

test('a backup over the card limit says too-big and sends nothing; failures never throw', async () => {
  const big = artworkProject();
  big.name = 'x'.repeat(CARD_PROJECT_MAX_BYTES);
  let called = false;
  const tooBig = await writeCardLayoutBackup({
    authority: fakeAuthority(), project: big, card: { ownerNoTouch: 1 }, saveSource: async () => { called = true; return { ok: true }; },
  });
  assert.equal(tooBig.reason, 'too-big');
  assert.equal(called, false);
  const full = await writeCardLayoutBackup({
    authority: fakeAuthority(), project: artworkProject(), card: { ownerNoTouch: 1 }, saveSource: async () => ({ ok: false, reason: 'quota-exceeded' }),
  });
  assert.equal(full.reason, 'too-big');
  const thrown = await writeCardLayoutBackup({
    authority: fakeAuthority(), project: artworkProject(), card: { ownerNoTouch: 1 }, saveSource: async () => { throw new Error('boom'); },
  });
  assert.deepEqual({ ok: thrown.ok, reason: thrown.reason }, { ok: false, reason: 'failed' });
  assert.equal((await writeCardLayoutBackup({ project: artworkProject() })).ok, false);
});

test('one lost read keeps the same permission and repeats only the interrupted GET', async () => {
  const envelope = createProjectEnvelope(layoutBackupFromProject(artworkProject()));
  for (const stage of ['list', 'read']) {
    const calls = [];
    const authority = fakeAuthority({ ownerCapability: '' });
    authority.issueOwnerCapability = async () => { calls.push('permission'); authority.ownerCapability = 'granted'; };
    let dropped = false;
    const reply = (step, value) => {
      calls.push(step);
      if (stage === step && !dropped) {
        dropped = true;
        throw new TypeError('Failed to fetch');
      }
      return value;
    };
    const repositoryFactory = () => ({
      list: () => reply('list', [{ projectId: envelope.projectId, head: envelope.contentHash }]),
      read: () => reply('read', envelope),
    });
    const found = await readCardLayoutBackup({ authority, card: { ownerNoTouch: 1 }, repositoryFactory });
    assert.equal(found?.projectId, envelope.projectId);
    assert.deepEqual(calls, stage === 'list' ? ['permission', 'list', 'list', 'read'] : ['permission', 'list', 'read', 'read']);
  }
});

test('a refused or revoked layout read stops and an interrupted read has one retry at most', async () => {
  for (const mode of ['forbidden', 'revoked', 'dropped']) {
    const authority = fakeAuthority();
    let reads = 0;
    const repositoryFactory = () => ({
      list: async () => [{ projectId: 'lwproj-gallery-lotus' }],
      read: async () => {
        reads++;
        if (mode === 'forbidden') throw Object.assign(new Error('Not allowed on this network'), { status: 403 });
        if (mode === 'revoked') authority.revoked = true;
        throw new TypeError('Failed to fetch');
      },
    });
    assert.equal(await readCardLayoutBackup({ authority, repositoryFactory }), null);
    assert.equal(reads, mode === 'dropped' ? 2 : 1);
  }
});

test('a different project or revision returned after the list cannot inherit its head', async () => {
  const envelope = createProjectEnvelope(layoutBackupFromProject(artworkProject()));
  for (const entry of [{ projectId: 'different', head: envelope.contentHash }, { projectId: envelope.projectId, head: 'old' }]) {
    const repositoryFactory = () => ({ list: async () => [entry], read: async () => envelope });
    assert.equal(Boolean(await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory })), false);
  }
});

test('a legacy layout-only copy without artwork remains readable, or null on any failure', async () => {
  const stripped = layoutBackupFromProject(artworkProject(), { owner: { accountId: 'adrian', name: 'Adrian' } });
  Object.assign(stripped.layout, { svgText: null, layers: [], layerOrder: [] });
  const envelope = createProjectEnvelope(stripped);
  const repositoryFactory = () => ({ list: async () => [{ projectId: envelope.projectId, head: envelope.contentHash }], read: async () => envelope });
  const found = await readCardLayoutBackup({ authority: fakeAuthority(), card: { ownerNoTouch: 1 }, repositoryFactory });
  assert.equal(found.projectId, 'lwproj-gallery-lotus');
  assert.equal(found.head, envelope.contentHash);
  assert.deepEqual(found.owner, { accountId: 'adrian', name: 'Adrian' });
  assert.equal(found.project.name, 'Gallery Lotus');
  assert.equal(found.project.layout.svgText, null);
  const empty = await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory: () => ({ list: async () => [], read: async () => null }) });
  assert.equal(empty, null);
  const broken = await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory: () => ({ list: async () => { throw new Error('x'); } }) });
  assert.equal(broken, null);
  assert.equal(await readCardLayoutBackup({}), null);
  const needsTouch = await readCardLayoutBackup({ authority: fakeAuthority({ ownerCapability: '' }), repositoryFactory });
  assert.equal(needsTouch, null);
});
