import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conflictsWithHeldRoute } from './cardConnection.js';
import { createCardLink, captureCardStatusRecheck } from './cardLink.js';
import { beginStudioHardwareOperation, hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { countSetupMatches, discoveryTarget, sameCountSetup } from './stripDiscoverySweep.js';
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

test('a just-paired but still starting count checks its own station before a background hotspot race', async t => {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const panel = readFileSync(new URL('../components/card/StripDiscoveryPanel.jsx', import.meta.url), 'utf8');
  const startup = panel.slice(panel.indexOf('const countMatches ='), panel.indexOf('const stopCountStream ='));
  const wifi = { transport: 'station', phase: 'connected', transition: 'none', transitionPending: false,
    hostname: 'lightweaver', stationIp: '192.168.18.70', ip: '192.168.18.70' };
  const source = { host: 'lightweaver.local', transport: 'direct', readiness: { ...blank, wifi } };
  const status = { ...restored, wifi, projectHead: restored.projectFingerprint, outputs: [{ pin: 18, pixels: 256 }] };
  const starting = { ...status, commandReady: false, playbackReady: false };
  const countSetup = { ...countingRoute(source), before: blank.bootId, bootId: status.bootId,
    projectRevision: status.projectRevision, projectFingerprint: status.projectFingerprint };
  const session = { benchLayout: [{ pin: 18, count: 256 }] };
  const card = { id: cardId };
  for (const scenario of ['success', 'no request', 'other boot', 'different outputs', 'other project', 'superseded', 'switch', 'left', 'timeout']) {
    const link = createCardLink({ host: source.host, directPingIntervalMs: 60000 });
    t.after(() => link.destroy());
    const observe = (host, readiness) => link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness });
    observe(source.host, source.readiness);
    observe(source.host, starting);
    assert.equal(link.getState().state, 'revalidating');
    observe(wifi.stationIp, { ...starting });
    const cardLink = link.getState();
    assert.equal(cardLink.state, 'connected-direct');
    assert.equal(countSetupMatches(cardLink, countSetup, session.benchLayout), false);
    let cleanup, answer;
    const reads = [];
    const deps = { countSetupMatches, sameCountSetup, cardId, cardLink, countSetup, session, countRequested: { current: scenario !== 'no request' },
      bootId: status.bootId, testTarget: discoveryTarget(cardLink), lighting: true,
      useEffect: effect => { cleanup = effect(); }, setQuestionPause: () => {}, beginStudioHardwareOperation,
      currentCardSwitch: () => scenario === 'switch' && reads.length > 0,
      captureCardStatusRecheck: before => captureCardStatusRecheck(before, { link }),
      readCardStatusEnvelope: ({ host, transport }) => {
        reads.push([host, transport]);
        return new Promise((resolve, reject) => { answer = data => scenario === 'timeout' ? reject(new Error('timeout')) : resolve(data); });
      },
    };
    new Function(...Object.keys(deps), startup)(...Object.values(deps));
    if (scenario === 'no request') {
      assert.deepEqual(reads, []);
      assert.equal(hasStudioHardwareOperation(), false);
      continue;
    }
    const hotspot = { connected: true, host: '192.168.4.1', status };
    if (!hasStudioHardwareOperation() || !conflictsWithHeldRoute(hotspot, link.getState(), card, wifi.stationIp)) {
      observe(hotspot.host, status);
    }
    assert.equal(link.getState().host, wifi.stationIp);
    assert.deepEqual(reads, [[wifi.stationIp, 'direct']]);
    if (scenario === 'left') cleanup();
    if (scenario === 'superseded') observe(wifi.stationIp, { ...starting });
    const change = { 'other boot': { bootId: 'third-boot' }, 'different outputs': { outputs: [{ pin: 21, pixels: 256 }] },
      'other project': { projectFingerprint: 'unrelated' } }[scenario];
    answer({ ...status, ...change });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(countSetupMatches(link.getState(), countSetup, session.benchLayout), scenario === 'success', scenario);
    assert.equal(link.getState().readiness.commandReady, scenario === 'success', scenario);
    assert.equal(link.getState().validatedBootId, status.bootId);
    assert.equal(link.getState().operationGeneration, cardLink.operationGeneration);
    assert.equal(hasStudioHardwareOperation(), false);
    cleanup();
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

test('a pending address poll cannot replace the verified route between clearing and installing the second strip', async t => {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const panel = readFileSync(new URL('../components/card/StripDiscoveryPanel.jsx', import.meta.url), 'utf8');
  const start = panel.slice(panel.indexOf('const startDiscovery = async'), panel.indexOf('const extendBench = async'));
  const roles = [{ pin: 18, role: 'strip', pixelCount: 26 }, { pin: 21, role: 'strip' }];
  const paired = { id: cardId };
  const host = 'lightweaver.local';
  const linkFor = readiness => ({ host, state: 'connected-direct', transport: 'direct', card: paired, expectedCard: paired,
    validatedBootId: readiness.bootId, readiness, operationGeneration: 2 });
  const poll = { connected: true, host: '192.168.18.70', status: blank };
  for (const switchCard of [false, true]) {
    let link = linkFor(original);
    const writes = [];
    const noop = () => {};
    const deps = {
      cardId, measuredCardId: cardId, mountedRef: { current: true }, flowIdRef: {}, beginStudioHardwareOperation,
      portRoles: roles, selectablePortRoles: roles, PORT_ROLE_STRIP: 'strip', cardMaxOutputs: 4,
      DISCOVERY_BENCH_HEADROOM: 100, benchOutputOptions: {}, normalizePortRoles: list => list,
      newPinNeedsReplacement: () => false, countBridgeBlocker: noop, getCardBridgeState: () => ({}),
      buildBenchConfig: () => ({ config: {} }), createStripDiscoverySession: noop, advance: noop,
      setPortRoles: noop, setBusy: noop, setFailure: noop, setFailureDetail: noop, setBenchNotice: noop,
      setStreamHealth: noop, setSession: noop, clearDiscoveryRun: noop, setInterruptedRun: noop,
      getCardLinkState: () => link, testTarget: discoveryTarget(link), discoveryTarget, currentCardSwitch: noop,
      mayStartCounting, readPersistedCardIdentity: () => paired,
      readCardStatusEnvelope: async () => {
        const fresh = link.readiness;
        if (fresh === blank) {
          if (switchCard) link = { ...link, operationGeneration: 3 };
          else if (!hasStudioHardwareOperation() || !conflictsWithHeldRoute(poll, link, paired, host)) link = { ...link, host: poll.host };
        }
        return fresh;
      },
      installBenchConfig: async ({ host, beforeInstall }) => {
        writes.push([host, beforeInstall.bootId]);
        if (beforeInstall === original) throw Object.assign(new Error('staged'), { reason: 'staged-existing-project' });
      },
      clearCountingSetup: async () => { writes.push('clear'); link = linkFor(blank); },
    };
    const run = new Function(...Object.keys(deps), start + '\nreturn startDiscovery;')(...Object.values(deps));
    await run({ focusPin: 21 });
    assert.deepEqual(writes, [[host, 'first'], 'clear', ...(switchCard ? [] : [[host, 'third']])]);
    assert.equal(hasStudioHardwareOperation(), false);
  }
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
