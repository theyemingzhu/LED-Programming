import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conflictsWithHeldRoute, discoverCardStatus, holdCountRestartRoute, isCountRestartCandidate, recordStatusRead, VERIFIED_CARD_HEAD_START_MS } from './cardConnection.js';
import { createCardLink, captureCardStatusRecheck, initialCardLinkState, reduceCardLink } from './cardLink.js';
import { beginStudioHardwareOperation, hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { captureCountSetupRecheck, countSetupMatches, discoveryTarget, readCountInstallStatus, sameCountSetup } from './stripDiscoverySweep.js';
import { clearTemporaryDiscovery, countingRoute, mayStartCounting, sameCountingRoute } from './stripDiscoveryRecovery.js';
import { advance, createStripDiscoverySession } from './stripDiscovery.js';
import { clearDiscoveryRun, discoveryCardId, readDiscoveryRun, writeDiscoveryRun } from './stripDiscoveryStore.js';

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

test('the first visible probe survives a reload while the shared link still needs its second boot read', t => {
  const previous = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const panel = readFileSync(new URL('../components/card/StripDiscoveryPanel.jsx', import.meta.url), 'utf8');
  const persist = panel.slice(panel.indexOf('// ui-repair B2: a reload'), panel.indexOf('const resumeId ='));
  const host = 'lightweaver.local';
  const card = { id: cardId, pickerSelectionId: 'selected' };
  const observe = (state, readiness) => reduceCardLink(state,
    { type: 'direct-status', connected: true, host, card, expectedCard: card, readiness });
  const source = observe(initialCardLinkState(host), blank);
  const ready = { ...restored, outputs: [{ pin: 16, pixels: 256 }] };
  const candidate = observe(source, ready);
  const confirmed = observe(candidate, ready);
  const countSetup = { ...countingRoute(source), before: source.validatedBootId, bootId: ready.bootId,
    projectRevision: ready.projectRevision, projectFingerprint: ready.projectFingerprint };
  const pending = { source, setup: countSetup, until: 12000, selectionCurrent: () => true };
  const session = advance(createStripDiscoverySession({
    portRoles: [{ pin: 16, role: 'strip' }], benchLayout: [{ pin: 16, count: 256 }],
  }), { type: 'bench-installed', focusPin: 16 });
  const paint = (link, overrides = {}) => {
    // A reload may happen before any passive effect gets to run.
    const deps = { useLayoutEffect: effect => effect(), useEffect: () => {}, getCardLinkState: () => link,
      currentCardSwitch: () => false, performance: { now: () => 1 }, host, session, countSetup, channelProof: { stage: 'first' },
      pendingCountRestart: { current: pending }, measuredCardId: discoveryCardId(link), bootId: link.readiness?.bootId || '',
      countMatches: countSetupMatches(link, countSetup, session.benchLayout),
      discoveryCardId, discoveryTarget, isCountRestartCandidate, writeDiscoveryRun, clearDiscoveryRun, ...overrides };
    new Function(...Object.keys(deps), persist)(...Object.values(deps));
  };
  assert.equal(discoveryCardId(candidate), '');
  assert.equal(discoveryTarget(candidate), '');
  paint(candidate);
  const run = readDiscoveryRun(cardId);
  assert.equal(run?.session.phase, 'probe');
  assert.equal(run.session.activePin, 16);
  assert.equal(run.session.countSetup.bootId, ready.bootId);
  assert.equal(countSetupMatches(candidate, countSetup, session.benchLayout), false);
  assert.equal(countSetupMatches(confirmed, countSetup, session.benchLayout), true);
  const saved = new Map(values);
  for (const change of [{ candidateBootId: 'different' }, { rivalBootId: 'other' }, { card: { id: 'lw-d15c0ae00002' } },
    { expectedCard: { ...card, pickerSelectionId: 'new' } }, { disconnectGeneration: 9 }]) {
    paint({ ...candidate, ...change }, { channelProof: { stage: 'skipped' } });
  }
  paint(candidate, { pendingCountRestart: { current: null }, channelProof: { stage: 'skipped' } });
  paint(candidate, { pendingCountRestart: { current: { ...pending, selectionCurrent: () => false } },
    channelProof: { stage: 'changed selection before paint' } });
  paint(candidate, { performance: { now: () => pending.until }, channelProof: { stage: 'skipped' } });
  paint(candidate, { currentCardSwitch: () => true, channelProof: { stage: 'skipped' } });
  paint(candidate, { countSetup: { ...countSetup, bootId: 'stale' } });
  paint(candidate, { session: { ...session, phase: 'done' } });
  paint(confirmed, { countSetup: { ...countSetup, bootId: 'stale' }, session: { ...session, phase: 'done' } });
  assert.deepEqual(values, saved);
  paint(confirmed, { session: { ...session, phase: 'done' } });
  assert.equal(readDiscoveryRun(cardId), null);
  paint(source);
  assert.equal(readDiscoveryRun(cardId)?.session.countSetup.bootId, ready.bootId);
});

test('an installer proof waiting for the shared boot pair keeps the slower station ahead of the setup hotspot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const panel = readFileSync(new URL('../components/card/StripDiscoveryPanel.jsx', import.meta.url), 'utf8');
  const install = panel.slice(panel.indexOf('const noteSetupPlayback ='), panel.indexOf('const countMatches ='));
  const host = 'lightweaver.local';
  const card = { id: cardId, hostname: host, address: '192.168.18.70', pickerSelectionId: 'selection' };
  const observe = (state, address, readiness) => reduceCardLink(state,
    { type: 'direct-status', connected: true, host: address, card, expectedCard: card, readiness });
  const source = observe(initialCardLinkState(host), host, blank);
  const status = { ...restored, outputs: [{ pin: 18, pixels: 256 }] };
  const candidate = observe(source, host, { ...status, playbackReady: false, commandReady: false });
  assert.equal(candidate.state, 'revalidating');
  const hotspot = { connected: true, host: '192.168.4.1', status };
  const protect = (cardLink, overrides = {}) => {
    let mount;
    const deps = {
      cardId, cardLink, source, status, countingRoute, discoveryTarget, BENCH_PROJECT_ID: status.projectId,
      resumeCheck: {}, countRequested: {}, pendingCountRestart: {}, setQuestionPause: () => {},
      currentCardSwitch: () => false, subscribeCardSwitch: () => () => {}, getCardLinkState: () => cardLink,
      lighting: true, beginStudioHardwareOperation, holdCountRestartRoute, testTarget: discoveryTarget(cardLink),
      useLayoutEffect: effect => { mount = effect; }, ...overrides,
    };
    const code = 'let countSetup; const setCountSetup = value => { countSetup = value; };\n'
      + install + '\nnoteSetupPlayback(status, source);';
    new Function(...Object.keys(deps), code)(...Object.values(deps));
    return mount?.();
  };
  const release = protect(candidate);
  t.after(() => release?.());
  const hosts = [];
  const poll = discoverCardStatus({
    preferredHost: host, expectedCard: card, activeLink: candidate, persist: false,
    pinLiveRoute: hasStudioHardwareOperation(), timeoutMs: 12000,
    fetchImpl: async url => {
      const address = new URL(url).hostname;
      hosts.push(address);
      if (address !== hotspot.host) await new Promise(resolve => setTimeout(resolve, 8200));
      return { ok: true, json: async () => ({ ...status }) };
    },
  });
  t.mock.timers.tick(VERIFIED_CARD_HEAD_START_MS);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8200);
  const found = await poll;
  assert.equal(found.host, host, 'a setup hotspot won the second read');
  assert.deepEqual(hosts, [host]);
  assert.equal(conflictsWithHeldRoute(hotspot, candidate, card, host), true);
  const verified = observe(candidate, found.host, found.status);
  assert.equal(verified.validatedBootId, status.bootId);
  assert.equal(verified.operationGeneration, candidate.operationGeneration);
  release();
  assert.equal(hasStudioHardwareOperation(), false);
  assert.equal(conflictsWithHeldRoute(hotspot, candidate, card, host), false);
  for (const changed of [
    verified, { ...source, operationGeneration: source.operationGeneration + 1 },
    { ...source, readiness: { ...blank, projectId: 'drawing' } },
    ...[{ candidateBootId: 'different' }, { rivalBootId: 'other' }, { validatedBootId: 'prior' },
      { expectedCard: { ...card, pickerSelectionId: 'new' } }, { transport: 'bridge' },
      { operationGeneration: candidate.operationGeneration + 1 }, { card: { id: 'lw-d15c0ae00002' } },
      { host: hotspot.host }, { handoffCorrelation: 'transfer' }].map(change => ({ ...candidate, ...change })),
  ]) {
    assert.equal(protect(changed), undefined);
    assert.equal(hasStudioHardwareOperation(), false);
  }
  let switchCard;
  const leave = protect(source, { subscribeCardSwitch: listener => { switchCard = listener; return () => {}; } });
  assert.equal(hasStudioHardwareOperation(), true);
  switchCard();
  assert.equal(hasStudioHardwareOperation(), false);
  leave();
  const timeout = protect(candidate);
  t.mock.timers.tick(12000);
  assert.equal(hasStudioHardwareOperation(), false);
  assert.equal(conflictsWithHeldRoute(hotspot, candidate, card, host), false);
  timeout();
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

function countInstallFixture(t) {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const panel = readFileSync(new URL('../components/card/StripDiscoveryPanel.jsx', import.meta.url), 'utf8');
  const start = panel.slice(panel.indexOf('const installingCount ='), panel.indexOf('const extendBench = async'));
  const roles = [{ pin: 18, role: 'strip', pixelCount: 26 }, { pin: 21, role: 'strip' }];
  const paired = { id: cardId };
  const host = 'lightweaver.local';
  const linkFor = readiness => ({ host, state: 'connected-direct', transport: 'direct', card: paired, expectedCard: paired,
    validatedBootId: readiness.bootId, readiness, operationGeneration: 2 });
  const mount = (link, overrides) => {
    const noop = () => {};
    let leave, switchCard, changeLink;
    const deps = {
      cardId, measuredCardId: cardId, mountedRef: { current: true }, flowIdRef: {}, beginStudioHardwareOperation,
      useRef: current => ({ current }), useLayoutEffect: effect => { leave = effect(); },
      subscribeCardSwitch: callback => { switchCard = callback; return () => { switchCard = null; }; },
      subscribeCardLink: callback => { changeLink = callback; return () => { changeLink = null; }; },
      holdCountRestartRoute, countingRoute, sameCountSetup, readCountInstallStatus,
      portRoles: roles, selectablePortRoles: roles, PORT_ROLE_STRIP: 'strip', cardMaxOutputs: 4,
      DISCOVERY_BENCH_HEADROOM: 100, benchOutputOptions: {}, normalizePortRoles: list => list,
      newPinNeedsReplacement: () => false, countBridgeBlocker: noop, getCardBridgeState: () => ({}),
      buildBenchConfig: () => ({ config: {} }), createStripDiscoverySession: noop, advance: noop,
      setPortRoles: noop, setBusy: noop, setFailure: noop, setFailureDetail: noop, setBenchNotice: noop,
      setStreamHealth: noop, setSession: noop, clearDiscoveryRun: noop, setInterruptedRun: noop,
      getCardLinkState: () => link, testTarget: discoveryTarget(link), discoveryTarget, currentCardSwitch: noop,
      mayStartCounting, readPersistedCardIdentity: () => paired, readCardStatusEnvelope: async () => link.readiness,
      ...overrides,
    };
    const run = new Function(...Object.keys(deps), start + '\nreturn startDiscovery;')(...Object.values(deps));
    return { run, leave, switchCard: () => switchCard?.(), changeLink: () => changeLink?.() };
  };
  return { host, paired, linkFor, mount };
}

test('the installer and the shared link use the same two independent reads of the new counting boot', async t => {
  const { host, paired, mount } = countInstallFixture(t);
  const observe = (link, readiness) => reduceCardLink(link, {
    type: 'direct-ping-ok', host, card: paired, expectedCard: paired, readiness,
  });
  const source = observe(initialCardLinkState(host), blank);
  const layout = [{ pin: 18, count: 256 }];
  const config = { projectRevision: restored.projectRevision, projectFingerprint: restored.projectFingerprint };
  const ready = { ...restored, outputs: [{ pin: 18, pixels: 256 }] };
  const starting = { ...ready, commandReady: false, playbackReady: false };
  let live = source, next = blank, read;
  const reports = [];
  const view = mount(source, {
    getCardLinkState: () => live,
    buildBenchConfig: () => ({ config, layout }),
    readCardStatusEnvelope: async () => next,
    reportCardStatusEnvelope: ({ status }) => { reports.push(status); live = observe(live, status); },
    installBenchConfig: async options => { read = options.statusImpl ?? (async () => next); },
  });
  await view.run({ focusPin: 18 });
  assert.equal(typeof read, 'function');
  const request = { host, transport: 'direct' };
  next = starting;
  for (const change of [{ disconnectGeneration: 5 }, { handoffCorrelation: 'other' },
    { expectedCard: { ...paired, pickerSelectionId: 'new' } }]) {
    live = { ...source, ...change };
    await read(request);
    assert.equal(reports.length, 0, JSON.stringify(change));
  }
  live = source;
  assert.equal(await read(request), starting);
  assert.equal(live.state, 'revalidating');
  assert.equal(live.candidateBootId, ready.bootId);
  assert.equal(discoveryTarget(live), '');
  const candidate = live;
  for (const change of [{ cardId: 'lw-d15c0ae00002' }, { buildId: 'different' }, { buildNumber: 902 },
    { firmwareVersion: 'new' }, { bootId: blank.bootId }, { bootId: 'rival' }, { ok: false },
    { projectId: 'art' }, { provisionalSetup: false }, { projectFingerprint: 'different' }, { projectRevision: 5 },
    { outputs: [{ pin: 15, pixels: 256 }] }, { outputs: [] }, { playbackReady: false }, { commandReady: false },
    { outputReady: false }, { capabilities: {} }, { firmwareUpdate: { phase: 'sending' } }, { wifi: { transitionPending: true } }]) {
    next = { ...ready, ...change };
    assert.equal(await read(request), next);
    assert.equal(live, candidate, JSON.stringify(change));
  }
  next = ready;
  const late = read(request);
  live = { ...candidate };
  await late;
  assert.equal(reports.length, 1);
  for (const change of [{ rivalBootId: 'other' }, { disconnectGeneration: 5 }, { operationGeneration: 8 },
    { expectedCard: { ...paired, pickerSelectionId: 'new' } }, { host: '192.168.4.1' }, { transport: 'bridge' }]) {
    live = { ...candidate, ...change };
    await read(request);
    assert.equal(reports.length, 1, JSON.stringify(change));
  }
  live = candidate;
  await read(request);
  assert.equal(live.state, 'connected-direct');
  assert.equal(live.validatedBootId, ready.bootId);
  assert.equal(countSetupMatches(live, { ...countingRoute(source), ...config }, layout), true);
  await read(request);
  assert.deepEqual(reports, [starting, ready]);
  view.leave();
});

// Exercise Setup's existing read, including its cleanup and the ordinary
// project/status/wiring results. No extra read may be made to help the count.
const setupSource = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
const setupStart = setupSource.indexOf('const readHost = cardLink?.host');
const setupReads = setupSource.slice(setupStart, setupSource.indexOf('if (cancelled) return;', setupStart));

function readyCountFixture({ host, paired: card, mount }) {
  const observe = (link, readiness) => reduceCardLink(link, {
    type: 'direct-status', connected: true, host, card, expectedCard: card, readiness,
  });
  const source = observe(initialCardLinkState(host), blank);
  const ready = { ...restored, uptimeMs: 1613, outputs: [{ pin: 18, pixels: 256 }] };
  const bench = { layout: [{ pin: 18, count: 256 }],
    config: { projectRevision: ready.projectRevision, projectFingerprint: ready.projectFingerprint } };
  const state = { live: source, selected: true, reports: [], reads: [], pending: {}, requested: {}, mounted: { current: true } };
  const install = async (first = ready) => {
    let installing = false;
    const view = mount(source, {
      getCardLinkState: () => state.live, currentCardSwitch: () => !state.selected, mountedRef: state.mounted,
      countRequested: state.requested, pendingCountRestart: state.pending,
      buildBenchConfig: () => bench, readCardStatusEnvelope: async () => installing ? first : blank,
      reportCardStatusEnvelope: ({ status }) => { state.reports.push(status); state.live = observe(state.live, status); },
      installBenchConfig: async options => {
        installing = true;
        options.onPlaybackReady(await options.statusImpl({ host, transport: 'direct' }));
      },
      noteSetupPlayback: (status, link, selectionCurrent) => {
        state.requested.current = true;
        state.pending.current = { selectionCurrent, until: performance.now() + 12000 };
      },
    });
    await view.run({ focusPin: 18 });
    assert.equal(state.live.state, 'revalidating');
  };
  function setup(cardLink = state.live) {
    let resolve, reject;
    const deps = {
      cardLink, requestedLink: null, captureCountSetupRecheck,
      readCardProjectEvidence: async () => 'project', getCardWiringStatus: async () => 'wiring',
      readCardStatusEnvelope: options => new Promise((yes, no) => {
        state.reads.push(options); resolve = yes; reject = no;
      }),
    };
    const { done, cancel } = new Function(...Object.keys(deps), `
      let cancelled = false;
      return { cancel: () => { cancelled = true; }, done: (async () => {
      ${setupReads}
      return [projectResult.value, statusResult, wiringResult.value];
    })() };`)(...Object.values(deps));
    return { cancel, reply(status = { ...ready }) { resolve(status); return done; },
      fail() { reject(new Error('lost')); return done; } };
  }
  return { host, state, ready, install, setup };
}

test('a ready first counting reply uses the next live Setup read before a slow background ping', async t => {
  const { host, state, ready, install, setup } = readyCountFixture(countInstallFixture(t));
  const early = setup();
  await install();
  const candidate = state.live;
  await early.reply();
  const abandoned = setup();
  abandoned.cancel();
  const fast = setup();
  await abandoned.reply();
  assert.equal(state.live, candidate);
  const slow = setup();
  const next = { ...ready, uptimeMs: 1730 };
  assert.deepEqual(await fast.reply(next), ['project', { status: 'fulfilled', value: next }, 'wiring']);
  assert.equal(state.live.state, 'connected-direct');
  assert.equal(state.live.validatedBootId, ready.bootId);
  await slow.reply();
  assert.deepEqual(state.reports, [ready, next]);
  assert.deepEqual(state.reads, Array(4).fill({ host, transport: 'direct' }));
});

test('Setup never confirms a stale, interrupted or different counting boot', async t => {
  const fixture = countInstallFixture(t);
  for (const scenario of ['lost', 'replaced', 'changed selection', 'left', 'closed', 'expired', 'superseded', 'duplicate', 'stale', 'not ready',
    'wrong route', 'bridge', { bootId: 'another' }, { cardId: 'lw-d15c0ae00002' }, { buildId: 'another' },
    { projectId: 'artwork' }, { projectRevision: 2 }, { projectFingerprint: 'different' }, { projectHead: 'changed' },
    { uptimeMs: 10 }, { uptimeMs: '3000' }, { wifi: { transitionPending: true } }, { outputs: [{ pin: 15, pixels: 256 }] },
    { commandReady: false }, { outputReady: false }, { playbackReady: false }, { capabilities: {} }]) {
    const { state, ready, install, setup } = readyCountFixture(fixture);
    await install(scenario === 'not ready' ? { ...ready, commandReady: false } : ready);
    const candidate = state.live;
    const read = setup(scenario === 'wrong route' ? { ...candidate, host: '192.168.4.1' }
      : scenario === 'bridge' ? { ...candidate, transport: 'bridge' } : candidate);
    if (scenario === 'replaced') state.live = { ...candidate };
    if (scenario === 'changed selection') state.selected = false;
    if (scenario === 'left') state.mounted.current = false;
    if (scenario === 'closed') state.requested.current = false;
    if (scenario === 'expired') state.pending.current.until = 0;
    if (scenario === 'superseded') state.pending.current.selectionCurrent = () => true;
    if (scenario === 'lost') assert.equal((await read.fail())[1].status, 'rejected');
    else await read.reply(scenario === 'duplicate' ? ready : scenario === 'stale' ? recordStatusRead({ ...ready }, 0)
      : { ...ready, ...(typeof scenario === 'object' ? scenario : {}) });
    assert.equal(state.live.state, 'revalidating', JSON.stringify(scenario));
    assert.equal(state.reports.length, 1);
    assert.equal(state.reads.length, 1);
  }
});

test('a poll started during the reboot cannot take the setup hotspot before the installer confirms the new boot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, paired, linkFor, mount } = countInstallFixture(t);
  const link = linkFor(blank);
  let finish;
  const view = mount(link, { installBenchConfig: () => new Promise(resolve => { finish = resolve; }) });
  const install = view.run({ focusPin: 18 });
  await new Promise(resolve => setImmediate(resolve));
  const hosts = [];
  const poll = discoverCardStatus({
    preferredHost: host, expectedCard: paired, activeLink: link, timeoutMs: 12000, persist: false,
    pinLiveRoute: hasStudioHardwareOperation(),
    fetchImpl: async (url, { signal }) => {
      const address = new URL(url).hostname;
      hosts.push(address);
      if (address === host) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('silent'))));
      // A fallback has its own deadline, so can still win just after the first request times out.
      await new Promise(resolve => setTimeout(resolve, 11700));
      return { ok: true, json: async () => restored };
    },
  });
  t.mock.timers.tick(VERIFIED_CARD_HEAD_START_MS);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(11700);
  const found = await poll;
  finish();
  await install;
  assert.deepEqual(hosts, [host]);
  assert.equal(found.connected, false);
  assert.equal(hasStudioHardwareOperation(), false);
});

test('the first matching boot before installer readiness keeps only its selected station through confirmation', async t => {
  const { host, paired, mount } = countInstallFixture(t);
  const observe = (state, readiness) => reduceCardLink(state,
    { type: 'direct-status', connected: true, host, card: paired, expectedCard: paired, readiness });
  const source = observe(initialCardLinkState(host), blank);
  const starting = { ...restored, commandReady: false, playbackReady: false };
  const candidate = observe(source, starting);
  const confirmed = observe(candidate, starting);
  assert.equal(candidate.state, 'revalidating');
  assert.equal(discoveryTarget(candidate), '');
  const hotspot = { connected: true, host: '192.168.4.1', status: restored };
  for (const next of [
    confirmed, { ...candidate, candidateBootId: 'third-restart' }, { ...candidate, rivalBootId: 'other' },
    { ...candidate, operationGeneration: candidate.operationGeneration + 1 },
    { ...candidate, expectedCard: { ...paired, pickerSelectionId: 'new' } },
    { ...candidate, host: hotspot.host }, { ...candidate, card: { id: 'lw-d15c0ae00002' } },
    { ...confirmed, readiness: { ...starting, projectFingerprint: 'different' } },
  ]) {
    let live = source, finish;
    const view = mount(source, { getCardLinkState: () => live,
      buildBenchConfig: () => ({ config: { projectRevision: 1, projectFingerprint: restored.projectFingerprint } }),
      installBenchConfig: () => new Promise(resolve => { finish = resolve; }) });
    const running = view.run({ focusPin: 18 });
    await new Promise(resolve => setImmediate(resolve));
    try {
      live = candidate;
      view.changeLink();
      assert.equal(hasStudioHardwareOperation(), true);
      assert.equal(conflictsWithHeldRoute(hotspot, live, paired, host), true, 'hotspot could interrupt a pending boot');
      live = next;
      view.changeLink();
      assert.equal(hasStudioHardwareOperation(), next === confirmed);
      assert.equal(conflictsWithHeldRoute(hotspot, candidate, paired, host), false);
    } finally {
      finish();
      await running;
    }
    assert.equal(hasStudioHardwareOperation(), false);
  }
});

test('leaving, switching cards or a failed install releases the counting route without a second install', async t => {
  const { linkFor, mount } = countInstallFixture(t);
  for (const exit of ['leave', 'switchCard', 'refuse']) {
    let finish, installs = 0;
    const view = mount(linkFor(blank), { installBenchConfig: () => new Promise((_, reject) => {
      installs++;
      finish = () => reject(Error('interrupted'));
    }) });
    const install = view.run({ focusPin: 18 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hasStudioHardwareOperation(), true);
    if (exit !== 'refuse') {
      view[exit]();
      assert.equal(hasStudioHardwareOperation(), false);
    }
    finish();
    await install;
    assert.equal(installs, 1);
    assert.equal(hasStudioHardwareOperation(), false);
  }
});

test('a pending address poll cannot replace the verified route between clearing and installing the second strip', async t => {
  const { host, paired, linkFor, mount } = countInstallFixture(t);
  const poll = { connected: true, host: '192.168.18.70', status: blank };
  for (const switchCard of [false, true]) {
    let link = linkFor(original);
    const writes = [];
    const { run } = mount(link, {
      getCardLinkState: () => link,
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
    });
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
