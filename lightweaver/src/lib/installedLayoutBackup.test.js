import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingLayoutBackup, saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { projectAfterLayoutBackup, reduceCardLink } from './cardLink.js';
import { matchesPickerProject } from './cardPicker.js';

function fixture() {
  const cardId = 'lw-tree';
  const project = { id: 'piece' };
  const config = { piece: project, projectRevision: 8, projectFingerprint: 'new' };
  const status = {
    capabilities: { ownerNoTouch: 1 }, cardId, bootId: 'after', projectHead: 'layout-a',
    commandReady: true, knownGoodProject: true, projectId: project.id, projectRevision: 8, projectFingerprint: 'new',
  };
  const link = { card: { id: cardId }, disconnectGeneration: 3, readiness: status };
  const authority = { cardId, bootId: status.bootId, request: async () => ({ ...status }) };
  const previous = { projectId: project.id, head: 'layout-a', owner: { name: 'Owner' }, project: { backup: { kind: 'layout-only' } } };
  const writes = [];
  const opts = {
    host: 'card.local', prepared: { config, cardId }, project,
    previousStatus: { ...status, bootId: 'before', projectRevision: 14, projectFingerprint: 'old' },
    linkState: () => ({ ...link }), getAuthority: () => authority, read: async () => previous,
    write: async args => { writes.push(args); return { ok: true }; }, wait: async () => {},
    reacquire: async () => null,
  };
  return { status, link, authority, previous, writes, opts };
}

test('only the verified post-restart project is backed up with its existing owner and exact head', async () => {
  const { opts, previous, writes, authority } = fixture();
  opts.getAuthority = () => ({ ...authority, bootId: 'before' });
  let reacquired = 0;
  opts.reacquire = async ({ expectedCardId }) => {
    assert.equal(expectedCardId, authority.cardId);
    reacquired++;
    return { ...authority, connected: true };
  };
  assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: true });
  assert.equal(reacquired, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].project, opts.project);
  assert.deepEqual(writes[0].owner, previous.owner);
  assert.equal(writes[0].expectedHead, 'layout-a');
  assert.ok(writes[0].signal instanceof AbortSignal);
});

test('a new project on an empty no-touch card needs no additional choice', async () => {
  const { opts, status, writes } = fixture();
  status.projectHead = '';
  opts.previousStatus.projectHead = '';
  opts.read = async () => assert.fail('empty project store');
  opts.session = { status: 'authenticated', username: 'artist', displayName: 'Artist' };
  assert.equal((await saveInstalledLayoutBackup(opts)).ok, true);
  assert.deepEqual(writes[0].owner, { accountId: 'artist', name: 'Artist' });
  assert.equal(writes[0].expectedHead, null);
});

test('a competing project, changed head, full project, disconnect or missing permission leaves the copy intact', async () => {
  for (const change of [
    ({ status }) => { status.cardId = 'other'; },
    ({ status }) => { status.projectFingerprint = 'different'; },
    ({ status }) => { status.projectRevision++; },
    ({ status }) => { status.wiringProbation = { active: true }; },
    ({ previous }) => { previous.projectId = 'other-project'; },
    ({ previous }) => { delete previous.project.backup; },
    ({ previous }) => { previous.head = 'changed'; },
    ({ opts }) => { opts.previousStatus.projectHead = 'changed'; },
    ({ opts }) => { opts.previousStatus.capabilities = {}; },
    ({ opts }) => { opts.read = async () => null; },
    ({ opts, previous, link }) => { opts.read = async () => { link.disconnectGeneration++; return previous; }; },
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await saveInstalledLayoutBackup(f.opts)).ok, false, String(change));
    assert.equal(f.writes.length, 0);
  }
});

test('a dropped backup acknowledgement cannot replay the save', async () => {
  const { opts } = fixture();
  let count = 0;
  opts.write = async () => { count++; throw new Error('lost reply'); };
  assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: false, reason: 'failed' });
  assert.equal(count, 1);
});

function connectedCopy() {
  const { link, opts, authority, status } = fixture();
  Object.assign(link, {
    state: 'connected-direct', host: opts.host, operationGeneration: 7, validatedBootId: status.bootId,
  });
  const verifiedHead = 'b'.repeat(64);
  opts.write = async () => ({ ok: true, verifiedHead });
  opts.publish = event => Object.assign(link, reduceCardLink(link, event));
  return { link, opts, authority, verifiedHead, prompt: { ...status } };
}

test('verified layout readback advances the live head and the earlier prompt, never a fresh foreign head', async () => {
  const { link, opts, verifiedHead, prompt } = connectedCopy();
  await saveInstalledLayoutBackup(opts);
  assert.equal(link.readiness.projectHead, verifiedHead);
  const expected = projectAfterLayoutBackup(link, prompt);
  assert.equal(projectAfterLayoutBackup({ ...link, operationGeneration: 8 }, prompt), prompt);
  assert.equal(expected.projectHead, verifiedHead);
  assert.equal(prompt.projectHead, 'layout-a');
  assert.equal(matchesPickerProject(link.readiness, expected), true);
  assert.equal(matchesPickerProject({ ...link.readiness, projectHead: 'c'.repeat(64) }, expected), false);
  assert.equal(matchesPickerProject(prompt, expected), false);
  for (const key of ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']) {
    const different = { ...prompt, [key]: 'different' };
    assert.equal(projectAfterLayoutBackup(link, different), different, key);
  }
});

test('a late or unverified layout copy cannot move a different selection or installation', async () => {
  for (const change of [
    (link, auth, reply) => { delete reply.verifiedHead; },
    (link, auth, reply) => { reply.ok = false; },
    (link, auth) => { auth.revoked = true; },
    link => { link.card.id = 'different'; }, link => { link.host = 'other.local'; },
    link => { link.operationGeneration++; }, link => { link.disconnectGeneration++; },
    link => { link.validatedBootId = 'reboot'; },
    ...['bootId', 'cardId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
      .map(key => link => { link.readiness = { ...link.readiness, [key]: 'changed' }; }),
  ]) {
    const { link, opts, authority, verifiedHead } = connectedCopy();
    opts.write = async () => {
      const reply = { ok: true, verifiedHead };
      change(link, authority, reply);
      return reply;
    };
    await saveInstalledLayoutBackup(opts);
    assert.notEqual(link.readiness.projectHead, verifiedHead, String(change));
  }
});

test('only the pending write for this card can delay a switch until its readback finishes', async () => {
  const { link, opts, verifiedHead } = connectedCopy();
  let started, finish;
  const writing = new Promise(resolve => { started = resolve; });
  opts.write = () => new Promise(resolve => { finish = resolve; started(); });
  const saved = saveInstalledLayoutBackup(opts);
  await writing;
  const waiting = pendingLayoutBackup(link);
  assert.ok(waiting);
  assert.equal(pendingLayoutBackup({ ...link, card: { id: 'other' } }), null);
  assert.equal(pendingLayoutBackup({ ...link, operationGeneration: 8 }), null);
  assert.equal(link.readiness.projectHead, 'layout-a');
  finish({ ok: true, verifiedHead });
  await waiting;
  assert.equal(link.readiness.projectHead, verifiedHead);
  assert.equal(pendingLayoutBackup(link), null);
  await saved;
});

test('a first copy requires the exact verified boot and an independently empty card store', async () => {
  for (const mode of ['occupied', 'unreadable', 'restart', 'foreign-head', 'different-selection',
    'different-build', 'wifi-pending', 'empty', 'no-head']) {
    const { opts, status, link, writes } = fixture();
    if (mode === 'no-head') status.projectHead = '';
    opts.firstInstall = { ...status };
    if (mode === 'restart') opts.firstInstall.bootId = 'another';
    if (mode === 'different-build') opts.firstInstall.buildId = 'another';
    if (mode === 'wifi-pending') status.wifi = { transitionPending: true };
    if (mode === 'foreign-head') opts.firstInstall.projectHead = 'another';
    if (mode === 'unreadable') opts.read = async () => null;
    let reads = 0;
    if (!['occupied', 'unreadable'].includes(mode)) opts.read = async ({ emptyResult }) => {
      reads++;
      if (mode === 'different-selection') link.card.id = 'other';
      return emptyResult;
    };
    const result = await saveInstalledLayoutBackup(opts);
    const allowed = ['empty', 'no-head'].includes(mode);
    assert.equal(writes.length, allowed ? 1 : 0, mode);
    assert.equal(result.ok, allowed, mode);
    if (allowed) assert.equal(reads, 1, mode);
  }
});
