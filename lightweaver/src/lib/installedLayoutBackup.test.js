import test from 'node:test';
import assert from 'node:assert/strict';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';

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
