import test from 'node:test';
import assert from 'node:assert/strict';
import { clearTemporaryDiscovery, countingRoute, mayStartCounting, sameCountingRoute } from './stripDiscoveryRecovery.js';

const cardId = 'lw-d15c0ae00001';
const identity = { ok: true, app: 'Lightweaver', cardId, provisioningContractVersion: 1,
  firmwareVersion: '1.4.0', buildId: 'd'.repeat(40), capabilities: { controllerLease: 1 } };
const original = { ...identity, bootId: 'first', runtimePhase: 'ready', mode: 'website-flash', source: 'nvs',
  projectId: 'lightweaver-bench-discovery-v1', projectRevision: 1, projectFingerprint: '1234abcd',
  knownGoodProject: true, provisionalSetup: true, commandReady: true, playbackReady: true, outputReady: true };
const restored = { ...original, bootId: 'second' };
const blank = { ...identity, bootId: 'third', runtimePhase: 'factory', mode: 'factory-flash',
  source: 'defaults', knownGoodProject: false, commandReady: false, playbackReady: false, outputReady: false };
const staged = { ok: true, app: 'Lightweaver', cardId, state: 'staged', activationId: 'stage-1' };
const ack = { ok: true, accepted: true, wifiPreserved: true, requiresReboot: true };

test('a restart can replace a local name only with the same verified station address', () => {
  const wifi = { transport: 'station', phase: 'connected', transition: 'none', transitionPending: false,
    hostname: 'lightweaver', stationIp: '192.168.18.70', ip: '192.168.18.70' };
  const local = { host: 'lightweaver.local', transport: 'direct', readiness: { ...original, wifi } };
  const selected = { host: wifi.stationIp, transport: 'direct', readiness: { ...blank, wifi } };
  const route = countingRoute(local);
  assert.equal(sameCountingRoute(selected, route), true);
  for (const change of [{ host: '192.168.18.71' }, { transport: 'bridge' },
    ...[{ cardId: 'lw-d15c0ae00002' }, { buildId: 'new' }, { firmwareVersion: 'different' },
      ...[{ transport: 'ap' }, { transitionPending: true }, { ip: '192.168.18.71' },
        { phase: 'recovery-ap' }, { hostname: 'different' }, { stationIp: '' }]
        .map(change => ({ wifi: { ...wifi, ...change } }))]
      .map(change => ({ readiness: { ...selected.readiness, ...change } }))]) {
    assert.equal(sameCountingRoute({ ...selected, ...change }, route), false);
  }
});

test('two independent reads of the new boot must be at the same address', async () => {
  let host = 'lightweaver.local';
  const trial = fixture({ route: () => host, report: status => {
    trial.calls.push(status.bootId);
    if (status.bootId === 'second') host = '192.168.18.70';
  } });
  await trial.run();
  assert.deepEqual(trial.calls, ['rollback stage-1', 'second', 'second', 'second', 'clear', 'third', 'third']);
});

function fixture(overrides = {}) {
  const calls = [];
  let status = original;
  let wiring = staged;
  const ops = {
    original, activationId: staged.activationId, candidate: { projectRevision: 1, projectFingerprint: '5678def0' },
    readStatus: async () => status,
    readWiring: async () => wiring,
    rollback: async id => {
      calls.push('rollback ' + id);
      status = restored;
      wiring = { state: 'known-good' };
      return { ok: true, state: 'rolled-back', activationId: id };
    },
    clearOnce: async () => { calls.push('clear'); status = blank; return ack; },
    selected: () => true, report: read => calls.push(read.bootId), wait: async () => {},
    ...overrides,
  };
  return { run: () => clearTemporaryDiscovery(ops), calls };
}

test('a saved design and a permanent setup cannot be replaced by counting', () => {
  assert.equal(mayStartCounting(blank), true);
  assert.equal(mayStartCounting(original), true);
  assert.equal(mayStartCounting({ ...original, projectId: 'artwork' }), false);
  assert.equal(mayStartCounting({ ...original, provisionalSetup: false }), false);
  assert.equal(mayStartCounting({ ...blank, runtimePhase: 'safe-mode', safeMode: true }), false);
});

test('controller firmware retires only its own stage, then verifies both new boots', async () => {
  const trial = fixture();
  assert.equal((await trial.run()).bootId, 'third');
  assert.deepEqual(trial.calls, ['rollback stage-1', 'second', 'second', 'clear', 'third', 'third']);
});

test('an unrelated candidate, testing job, overruled project or no ownership blocks cleanup', async () => {
  for (const overrides of [
    { activationId: '' }, { activationId: 'foreign' }, { selected: () => false },
    { original: { ...original, provisionalSetup: false } },
    { readStatus: async () => ({ ...original, projectId: 'lotus' }) },
    ...[{ state: 'testing' }, { activationId: 'other' }, { projectFingerprint: 'different' },
      { cardId: 'lw-d15c0ae00002' }].map(change => ({ readWiring: async () => ({ ...staged, ...change }) })),
  ]) {
    const trial = fixture(overrides);
    await assert.rejects(trial.run());
    assert.deepEqual(trial.calls, []);
  }
});

test('lost or mismatched rollback and changed provisional setup after rollback never trigger a clear', async () => {
  for (const change of [{ projectFingerprint: 'changed' }, { projectRevision: 2 }, { provisionalSetup: false },
    { cardId: 'lw-d15c0ae00002' }, { bootId: 'first' }, { projectId: 'new-project' }]) {
    let reads = 0;
    const trial = fixture({ readStatus: async () => reads++ ? { ...restored, ...change } : original });
    await assert.rejects(trial.run());
    assert.equal(trial.calls.includes('clear'), false);
  }
  for (const result of [null, { ok: false }, { ok: true, state: 'rolled-back', activationId: 'unrelated' }]) {
    let attempts = 0;
    const trial = fixture({ rollback: async () => {
      attempts++;
      if (!result) throw new Error('reply lost');
      return result;
    } });
    await assert.rejects(trial.run());
    assert.equal(attempts, 1);
    assert.deepEqual(trial.calls, []);
  }
});

test('legacy firmware never replays an ambiguous or refused clear and requires fresh blank evidence', async () => {
  const legacy = { ...original, capabilities: {} };
  for (const reply of [null, { ok: false }, { ok: true }, ack]) {
    let attempts = 0;
    const trial = fixture({ original: legacy, readStatus: async () => legacy, clearOnce: async () => {
      attempts++;
      if (!reply) throw new Error('reply lost');
      return reply;
    } });
    await assert.rejects(trial.run());
    assert.equal(attempts, 1);
    assert.deepEqual(trial.calls, []);
  }
});
