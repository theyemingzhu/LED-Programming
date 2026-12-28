import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultProject } from './projectModel.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { CARD_PROJECT_MAX_BYTES, layoutBackupFromProject, readCardLayoutBackup, writeCardLayoutBackup } from './cardLayoutBackup.js';

function artworkProject() {
  const project = createDefaultProject();
  project.id = 'lwproj-gallery-lotus';
  project.name = 'Gallery Lotus';
  project.layout.svgText = `<svg>${'<path d="M0 0L10 10"/>'.repeat(200)}</svg>`;
  project.layout.layers = [{ layerId: 'art', name: 'Lotus', pathData: 'M0 0L5 5' }];
  project.layout.layerOrder = [{ type: 'layer', id: 'art' }];
  project.layout.logo = 'data:image/png;base64,AAAA';
  return project;
}

test('the backup drops artwork and keeps the layout, with an owner marker', () => {
  const project = artworkProject();
  const backup = layoutBackupFromProject(project, { owner: { accountId: 'adrian', name: 'Adrian' }, at: 1234 });
  assert.equal(backup.layout.svgText, null);
  assert.deepEqual(backup.layout.layers, []);
  assert.equal(backup.layout.logo, '');
  assert.equal(backup.id, project.id);
  assert.equal(backup.name, 'Gallery Lotus');
  assert.deepEqual(backup.layout.strips, project.layout.strips);
  assert.deepEqual(backup.layout.wiring, project.layout.wiring);
  assert.deepEqual(backup.backup, { kind: 'layout-only', owner: { accountId: 'adrian', name: 'Adrian' }, at: 1234 });
  assert.ok(JSON.stringify(backup).length < JSON.stringify(project).length);
  assert.equal(project.layout.svgText.startsWith('<svg>'), true, 'the input is never changed');
});

test('an unsigned backup has no owner', () => {
  assert.equal(layoutBackupFromProject(artworkProject()).backup.owner, null);
  assert.equal(layoutBackupFromProject(artworkProject(), { owner: { accountId: '' } }).backup.owner, null);
});

test('stripping artwork keeps the card fingerprint identical', () => {
  const project = artworkProject();
  const original = cardProjectFingerprint(project);
  assert.ok(original);
  assert.equal(cardProjectFingerprint(layoutBackupFromProject(project)), original);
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

test('a no-touch card is written once and the result reports the bytes', async () => {
  let seen;
  const result = await writeCardLayoutBackup({
    authority: fakeAuthority(), project: artworkProject(), card: { capabilities: { ownerNoTouch: 1 } },
    owner: { accountId: 'adrian', name: 'Adrian' }, expectedHead: 'abc',
    saveSource: async args => { seen = args; return { ok: true }; },
  });
  assert.equal(result.ok, true);
  assert.ok(result.bytes > 0 && result.bytes < CARD_PROJECT_MAX_BYTES);
  assert.equal(seen.expectedHead, 'abc');
  assert.equal(seen.envelope.project.backup.kind, 'layout-only');
  assert.equal(seen.envelope.project.layout.svgText, null);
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
  const { createProjectEnvelope } = await import('./projectRepository.js');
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
  const { createProjectEnvelope } = await import('./projectRepository.js');
  const envelope = createProjectEnvelope(layoutBackupFromProject(artworkProject()));
  for (const entry of [{ projectId: 'different', head: envelope.contentHash }, { projectId: envelope.projectId, head: 'old' }]) {
    const repositoryFactory = () => ({ list: async () => [entry], read: async () => envelope });
    assert.equal(Boolean(await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory })), false);
  }
});

test('reading returns the stored backup, or null on any failure', async () => {
  const stripped = layoutBackupFromProject(artworkProject(), { owner: { accountId: 'adrian', name: 'Adrian' } });
  const { createProjectEnvelope } = await import('./projectRepository.js');
  const envelope = createProjectEnvelope(stripped);
  const repositoryFactory = () => ({ list: async () => [{ projectId: envelope.projectId, head: envelope.contentHash }], read: async () => envelope });
  const found = await readCardLayoutBackup({ authority: fakeAuthority(), card: { ownerNoTouch: 1 }, repositoryFactory });
  assert.equal(found.projectId, 'lwproj-gallery-lotus');
  assert.equal(found.head, envelope.contentHash);
  assert.deepEqual(found.owner, { accountId: 'adrian', name: 'Adrian' });
  assert.equal(found.project.name, 'Gallery Lotus');
  const empty = await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory: () => ({ list: async () => [], read: async () => null }) });
  assert.equal(empty, null);
  const broken = await readCardLayoutBackup({ authority: fakeAuthority(), repositoryFactory: () => ({ list: async () => { throw new Error('x'); } }) });
  assert.equal(broken, null);
  assert.equal(await readCardLayoutBackup({}), null);
  const needsTouch = await readCardLayoutBackup({ authority: fakeAuthority({ ownerCapability: '' }), repositoryFactory });
  assert.equal(needsTouch, null);
});
