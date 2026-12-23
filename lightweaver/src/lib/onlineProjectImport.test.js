import assert from 'node:assert/strict';
import test from 'node:test';
import { importOnlineProjects } from './onlineProjectImport.js';

function entry(id, name = 'Bloom') {
  return { title: name, project: { id, name, cardBinding: { cardId: 'lw-test' }, boundCardId: 'lw-test' } };
}

function fixture(extra = {}) {
  const writes = [];
  const prompts = [];
  const claimed = [];
  return {
    writes, prompts, claimed,
    options: {
      readLists: async () => [[{ embeddedProjectId: 'live' }], [{ embeddedProjectId: 'archived' }]],
      isCurrent: () => true,
      confirmCopies: message => { prompts.push(message); return false; },
      create: async item => { writes.push(item); return { id: 'created', title: item.title }; },
      onCreated: item => claimed.push(item.recordId),
      ...extra,
    },
  };
}

test('declining a duplicate file keeps the original and never creates or links a copy', async () => {
  for (const id of ['live', 'archived']) {
    const { options, writes, prompts } = fixture();
    const result = await importOnlineProjects([entry(id)], options);
    assert.equal(result.skipped, 1);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Import a separate copy\?/);
    assert.match(prompts[0], id === 'archived' ? /archive/i : /online/i);
    assert.deepEqual(writes, []);
  }
});

test('an explicit separate copy gets its own identity and no inherited card binding', async () => {
  const original = entry('live');
  const before = structuredClone(original);
  const { options, writes } = fixture({ confirmCopies: () => true });
  await importOnlineProjects([original], options);
  assert.deepEqual(original, before);
  assert.equal(writes.length, 1);
  assert.ok(writes[0].project.id);
  assert.notEqual(writes[0].project.id, original.project.id);
  assert.equal(writes[0].project.cardBinding, undefined);
  assert.equal(writes[0].project.boundCardId, undefined);
});

test('a same-title file with a different embedded ID imports normally with its original identity', async () => {
  const { options, writes, prompts } = fixture();
  const original = entry('different');
  await importOnlineProjects([original], options);
  assert.deepEqual(writes, [original]);
  assert.deepEqual(prompts, []);
});

test('one mixed-batch prompt covers active, archived and repeated IDs, Cancel keeps unique imports', async () => {
  const { options, writes, prompts, claimed } = fixture({ batch: true });
  const items = ['live', 'fresh', 'archived', 'fresh'].map((id, i) => ({ ...entry(id), recordId: String(i) }));
  const result = await importOnlineProjects(items, options);
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 3);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Cancel.*import.*1.*project/i);
  assert.deepEqual(writes.map(item => item.project.id), ['fresh']);
  assert.deepEqual(claimed, ['1']);
});

test('a new batch ID is kept once and every explicitly approved repeat gets an independent ID', async () => {
  const { options, writes } = fixture({ batch: true, confirmCopies: () => true });
  await importOnlineProjects([entry('new'), entry('new'), entry('new')], options);
  assert.equal(writes.length, 3);
  assert.equal(writes[0].project.id, 'new');
  assert.equal(new Set(writes.map(item => item.project.id)).size, 3);
  assert.equal(writes[0].project.cardBinding.cardId, 'lw-test');
  assert.ok(writes.slice(1).every(item => !item.project.cardBinding));
});

test('a failed check, switched account, or delayed reply cannot claim or upload more records', async () => {
  const failed = fixture({ readLists: async () => { throw new Error('offline'); } });
  await assert.rejects(importOnlineProjects([entry('new')], failed.options), /offline/);
  assert.deepEqual(failed.writes, []);
  for (const during of ['lists', 'confirmation', 'write']) {
    let current = true;
    const { options, writes, prompts, claimed } = fixture({ batch: true, isCurrent: () => current });
    for (const [phase, method] of [['lists', 'readLists'], ['confirmation', 'confirmCopies'], ['write', 'create']]) {
      const run = options[method];
      if (during === phase) options[method] = (...args) => { current = false; return run(...args); };
    }
    const result = await importOnlineProjects([entry('live'), entry('second'), entry('third')], options);
    assert.equal(result.reason, 'stale-session');
    assert.equal(prompts.length, during === 'lists' ? 0 : 1);
    assert.equal(writes.length, during === 'write' ? 1 : 0);
    assert.deepEqual(claimed, []);
  }
});
