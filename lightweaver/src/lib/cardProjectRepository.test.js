import test from 'node:test';
import assert from 'node:assert/strict';

import { createCardProjectRepository, layoutBackupSignal } from './cardProjectRepository.js';
import { createProjectEnvelope } from './projectRepository.js';
import { createDefaultProject } from './projectModel.js';

function envelope() { return createProjectEnvelope({ ...createDefaultProject(), id: 'p1' }); }

test('card save requires owner capability, preflights, uploads sequential chunks, commits, and verifies readback', async () => {
  const calls = [];
  const advancedHeads = [];
  const authority = {
    ownerCapability: 'cap-1',
    ownerCapabilityExpectedHead: null,
    cardId: 'lw-a', bootId: 'boot-1', ownerSessionId: 'owner-1', operationGeneration: 4,
    async request(path, init = {}) {
      const body = init.body || {};
      calls.push({ path, body, headers: init.headers || {} });
      if (path.endsWith('/preflight')) return { ok: true, chunkSize: 64 };
      if (path.endsWith('/begin')) return { uploadId: 'up-1', chunkSize: 64 };
      if (path.endsWith('/commit')) return { ok: true, head: body.contentHash };
      if (path === '/api/projects/read?id=p1') return envelope();
      return { ok: true };
    },
    watch() { return () => {}; },
    advanceOwnerCapabilityHead(head) { advancedHeads.push(head); },
  };
  const repo = createCardProjectRepository({ authority, maxChunkBytes: 64 });
  const saved = await repo.save(envelope(), null);
  assert.equal(saved.projectId, 'p1');
  assert.deepEqual(calls.slice(0, 2).map(call => call.path), ['/api/projects/preflight', '/api/projects/begin']);
  assert.match(calls[0].body.transferHash, /^[a-f0-9]{64}$/);
  assert.notEqual(calls[0].body.transferHash, calls[0].body.contentHash, 'serialized envelope hash is distinct from editable project head');
  assert.equal(calls[1].body.transferHash, calls[0].body.transferHash);
  assert.ok(calls.filter(call => call.path !== '/api/projects/read?id=p1').every(call => call.headers['X-Lightweaver-Capability'] === 'cap-1'));
  const chunkCalls = calls.filter(call => call.path.includes('/chunk'));
  assert.ok(chunkCalls.length > 1);
  assert.deepEqual(chunkCalls.map(call => call.body.chunkIndex), chunkCalls.map((_, index) => index));
  assert.ok(chunkCalls.every(call => typeof call.body.data === 'string' && !Object.hasOwn(call.body, 'bytes')));
  assert.match(calls.at(-2).path, /commit$/);
  assert.equal(calls.at(-1).path, '/api/projects/read?id=p1');
  assert.deepEqual(advancedHeads, [saved.contentHash]);
});

test('card mutations reject absent owner capability and preserve head on cancellation', async () => {
  const repo = createCardProjectRepository({ authority: { request() {}, watch() {} } });
  await assert.rejects(() => repo.save(envelope(), null), /owner capability/i);

  const controller = new AbortController();
  controller.abort();
  const capable = createCardProjectRepository({
    authority: { ownerCapability: 'cap', request: async () => ({ ok: true, chunkSize: 64 }), watch: () => () => {} },
  });
  await assert.rejects(() => capable.save(envelope(), null, { signal: controller.signal }), error => error.name === 'AbortError');
});

function committedCopy(read, { transport = 'direct-lna', commit = {} } = {}) {
  const document = envelope();
  const controller = new AbortController();
  const calls = [];
  const authority = {
    host: 'practice.invalid', transport, cardId: 'lw-one', bootId: 'boot-a', operationGeneration: 3,
    ownerSessionId: 'session', ownerCapability: 'permission', ownerCapabilityRemainingMs: 50000,
    ownerCapabilityExpectedHead: null,
    advanceOwnerCapabilityHead(head) { this.ownerCapabilityExpectedHead = head; },
    async request(path, init) {
      calls.push({ path, headers: init.headers, method: init.method || 'GET', signal: init.signal, index: init.body?.chunkIndex });
      if (path === '/api/projects/commit') return { ok: true, head: document.contentHash, capabilityHeadAdvanced: true, ...commit };
      if (path === '/api/projects/read?id=p1') return read(calls.filter(c => c.method === 'GET').length, authority, document, controller);
      return { ok: true };
    },
  };
  const save = (signal = controller.signal) => createCardProjectRepository({ authority }).save(document, null, { signal });
  return { document, calls, save };
}

test('a dropped final layout read verifies the committed copy with one more GET and no more writes', async () => {
  for (const transport of ['direct-lna', 'legacy-bridge']) {
    const { document, calls, save } = committedCopy((attempt, _, copy) => {
      if (attempt === 1) throw transport === 'direct-lna' ? new TypeError('Failed to fetch')
        : Object.assign(new Error('Bridge response lost'), { reason: 'bridge-timeout' });
      return copy;
    }, { transport });
    assert.equal((await save()).contentHash, document.contentHash);
    const paths = calls.map(c => c.path);
    for (const operation of ['preflight', 'begin', 'commit']) {
      assert.equal(paths.filter(p => p.endsWith('/' + operation)).length, 1);
    }
    const chunks = calls.filter(c => c.path.endsWith('/chunk'));
    assert.ok(chunks.length);
    assert.deepEqual(chunks.map(c => c.index), chunks.map((_, index) => index));
    assert.deepEqual(paths.slice(paths.indexOf('/api/projects/commit') + 1),
      ['/api/projects/read?id=p1', '/api/projects/read?id=p1']);
    const [first, second] = calls.slice(-2);
    assert.equal(first.method, 'GET');
    assert.equal(first.headers['X-Lightweaver-Expected-Head'], document.contentHash);
    assert.equal(second.signal, first.signal);
    assert.deepEqual(second, first);
  }
});

test('a dropped read cannot follow a changed connection, grant or incomplete commit receipt', async () => {
  for (const changed of [
    { host: 'other.invalid' }, { transport: 'legacy-bridge' }, { cardId: 'lw-two' }, { bootId: 'boot-b' },
    { ownerSessionId: 'new' }, { operationGeneration: 4 }, { revoked: true }, { ownerCapability: 'replacement' },
    { ownerCapabilityRemainingMs: 0 }, { ownerCapabilityRemainingMs: Infinity }, { ownerCapabilityExpectedHead: 'new' },
    { readOnlyPermission: true }, { connected: false }, null,
  ]) {
    const { calls, save } = committedCopy((_, authority, copy, controller) => {
      if (changed) Object.assign(authority, changed);
      else controller.abort();
      throw new TypeError('Failed to fetch');
    });
    await assert.rejects(save(), /Failed to fetch/);
    assert.equal(calls.filter(c => c.method === 'GET').length, 1, JSON.stringify(changed));
  }
  for (const commit of [{ ok: false }, { projectHead: 'changed' }, { projectId: 'other' }, { bootId: 'later' }, { cardId: 'lw-two' },
    { operationGeneration: 8 }, { head: null }, { capabilityHeadAdvanced: null }]) {
    const { calls, save } = committedCopy(() => { throw new TypeError('Failed to fetch'); }, { commit });
    await assert.rejects(save());
    assert.ok(calls.filter(c => c.method === 'GET').length <= 1);
  }
});

test('a card refusal or invalid layout is never retried as a network interruption', async () => {
  for (const problem of [
    { status: 403 }, { status: 409 }, { status: 423 }, { status: 503 }, { delivery: 'rejected' },
    { reason: 'card-restarted' }, { reason: 'network', code: 'wrong-card' }, { name: 'AbortError' }, null,
  ]) {
    const { calls, save } = committedCopy((_, authority, copy) => {
      if (problem) throw Object.assign(new TypeError('Failed to fetch'), problem);
      return { ...copy, contentHash: '0'.repeat(64) };
    });
    await assert.rejects(save());
    assert.equal(calls.filter(c => c.method === 'GET').length, 1, JSON.stringify(problem));
  }
});

test('the one verification retry checks permission across the delay and rejects a late or conflicting reply', async () => {
  for (const fault of ['expired', 'changed-while-reading', 'conflict', 'stale-revision', 'refused', 'interrupted-again']) {
    const { calls, save } = committedCopy((attempt, authority, copy) => {
      if (attempt === 1) {
        if (fault === 'expired') setImmediate(() => { authority.ownerCapabilityRemainingMs = 0; });
        throw new TypeError('Failed to fetch');
      }
      if (fault === 'changed-while-reading') authority.operationGeneration++;
      if (fault === 'conflict') return createProjectEnvelope({ ...createDefaultProject(), id: 'another-project' });
      if (fault === 'stale-revision') return { ...copy, localRevision: copy.localRevision + 1 };
      if (fault === 'refused') return { ok: false, envelope: copy };
      if (fault === 'interrupted-again') throw new TypeError('Failed to fetch');
      return copy;
    });
    await assert.rejects(save());
    assert.equal(calls.filter(c => c.method === 'GET').length, fault === 'expired' ? 1 : 2);
  }
});

test('a bounded layout read cannot spend the last of the original budget or a short grant on a retry', async t => {
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  for (const reason of ['upload', 'slow first read', 'short grant']) {
    const signal = layoutBackupSignal();
    const { calls, save } = committedCopy((attempt, authority) => {
      if (reason === 'short grant') authority.ownerCapabilityRemainingMs = 6000;
      if (reason === 'slow first read') elapsed += 39000;
      throw new TypeError('Failed to fetch');
    });
    if (reason === 'upload') elapsed += 39000;
    await assert.rejects(save(signal), /Failed to fetch/);
    const gets = calls.filter(c => c.method === 'GET');
    assert.equal(gets.length, 1, reason);
    assert.equal(gets[0].signal === signal, reason === 'upload');
  }
});

test('a final GET timeout cannot override cancellation, a refusal, a changed target or a late result', async t => {
  let outer, first;
  t.mock.method(AbortSignal, 'timeout', ms => {
    const controller = new AbortController();
    if (ms === 45000) outer = controller;
    else if (ms === 6000) first = controller;
    return controller.signal;
  });
  for (const fault of ['aborted', 'changed boot', 'expired', 'refusal', 'revoked', 'late', 'other revision', 'second stall']) {
    const { calls, save } = committedCopy((attempt, authority, copy) => {
      if (attempt === 2) {
        if (fault === 'second stall') outer.abort();
        return copy;
      }
      if (fault === 'other revision') return { ...copy, localRevision: copy.localRevision + 1 };
      first.abort(new DOMException('Timed out', 'TimeoutError'));
      if (fault === 'aborted') outer.abort();
      if (fault === 'changed boot') authority.bootId = 'other';
      if (fault === 'expired') authority.ownerCapabilityRemainingMs = 0;
      if (fault === 'refusal') throw Object.assign(new Error('Refused'), { status: 403 });
      if (fault === 'revoked') throw Object.assign(new Error('Revoked'), { name: 'AbortError', reason: 'transport-revoked' });
      if (fault === 'late') return copy;
      throw first.signal.reason;
    });
    await assert.rejects(save(layoutBackupSignal()));
    assert.equal(calls.filter(c => c.method === 'GET').length, fault === 'second stall' ? 2 : 1, fault);
    assert.equal(calls.filter(c => c.path.endsWith('/commit')).length, 1, fault);
  }
});
