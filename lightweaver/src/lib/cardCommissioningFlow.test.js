import test from 'node:test';
import assert from 'node:assert/strict';
import { getCardWiringStatus, normalizeCardWiringStatus } from './cardWiringSafety.js';

import {
  CARD_COMMISSIONING_STAGES,
  CARD_COMMISSIONING_STORAGE_KEY,
  adaptCardRestorationReadback,
  acknowledgeCommissionedCard,
  acknowledgeCommissionedCardFromStatus,
  commissioningReconnectHost,
  commissioningReconnectHosts,
  commissioningAutoReconnectHost,
  commissioningShouldSuppressConnectOverlay,
  selectCommissioningCardAcknowledgement,
  selectCurrentCommissioningBridgeStatus,
  selectCardCommissioningStage,
  commissioningInitialConfigAuthority,
  beginCardCommissioning,
  beginCardRestorationMutation,
  bindCardWiringActivationEvidence,
  beginCardLightCheckMutation,
  cardIdFromEspMac,
  commissioningFlowMatchesProject,
  completeCardInstall,
  markCardProjectRestored,
  confirmCardSetupNetworkJoined,
  stageCardProjectForPhysicalCheck,
  readCardCommissioning,
  recordCardUsbWifiAttempt,
  readCardRestorationAttempt,
  returnCardProjectToSetupAfterLightCheck,
  returnCardToSetupNetworkPath,
  resumeInstalledCardAfterInterruption,
  writeCardCommissioning,
  claimCardRestoration,
  claimCardLightCheckMutation,
  inspectCardCommissioning,
  interruptedNewCardInspection,
  leaveVerifiedNewCardInspection,
  preflightCardCommissioningMutation,
  preflightCardCommissioningWiringVerdict,
  verifyCardRestorationMutation,
  verifyCardLightCheckMutation,
} from './cardCommissioningFlow.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

const projectRecord = {
  id: 'project-record-7',
  updatedAt: 1770000000000,
  project: {
    version: 3,
    id: 'lotus-gate',
    name: 'Lotus Gate',
    layout: {
      strips: [{ id: 'outer', pixelCount: 88 }],
      wiring: { outputs: [{ id: 'out-a', gpio: 16 }] },
      patchBoard: { chains: [{ id: 'outer' }] },
    },
    devices: {
      standaloneController: {
        outputs: [{ id: 'out-a', pin: 16, pixels: 88 }],
        playlist: [{ id: 'aurora', type: 'pattern', patternId: 'aurora' }],
        controls: { encoder: { pinA: 4, pinB: 5 } },
      },
    },
  },
};

const installed = {
  operation: 'install-current-release',
  cardId: 'lw-aabbccddeeff',
  firmwareVersion: '1.2.3',
  buildId: 'a'.repeat(40),
};
const productionJobId = 'lotus-gate-batch-42';

function readyStatus(overrides = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: installed.cardId, firmwareVersion: installed.firmwareVersion,
    buildId: installed.buildId, bootId: 'boot-fresh', runtimePhase: 'ready',
    knownGoodProject: true, commandReady: true, outputReady: true,
    ...overrides,
  };
}

function acceptedBridgeResult(flow, overrides = {}) {
  return {
    ...installed,
    flowId: flow.flowId,
    projectFingerprint: flow.project.fingerprint,
    expectedCardId: installed.cardId,
    acceptedResultId: `receipt-${flow.flowId}`.slice(0, 96),
    ...overrides,
  };
}

function stagedPhysicalIdentity(overrides = {}) {
  return {
    candidateOutputs: [{
      id: 'out-a',
      pin: 16,
      pixels: 88,
      segments: [{ id: 'outer', count: 88, direction: 'forward' }],
    }],
    wiringRevision: 9,
    wiringDigest: 'd'.repeat(64),
    ledType: 'WS2815',
    colorOrder: 'RGB',
    maxMilliamps: 2400,
    ...overrides,
  };
}

test('uses one exact four-stage commissioning vocabulary', () => {
  assert.deepEqual(CARD_COMMISSIONING_STAGES, [
    'connect-card',
    'install-safely',
    'set-up-card',
    'check-lights',
  ]);
  assert.equal(Object.isFrozen(CARD_COMMISSIONING_STAGES), true);
});

// The stepper is a map, not a lock. An already-installed card must be able to
// open setup or lights without flashing, and to walk back to install.
test('any commissioning stage can be opened from any other', () => {
  const flow = beginCardCommissioning({
    source: 'web-serial',
    operation: 'install-current-release',
    projectRecord,
    projectRevision: 7,
    projectGeneration: 4,
  });
  assert.equal(flow.stage, 'install-safely');
  const setup = selectCardCommissioningStage(flow, 'set-up-card', {
    card: { id: 'lw-aabbccddeeff', firmwareVersion: '1.1.30', buildId: 'a'.repeat(40) },
  });
  assert.equal(setup.stage, 'set-up-card');
  assert.equal(setup.expectedCard.id, 'lw-aabbccddeeff');
  const lights = selectCardCommissioningStage(setup, 'check-lights');
  assert.equal(lights.stage, 'set-up-card');
  const back = selectCardCommissioningStage(setup, 'connect-card');
  assert.equal(back.stage, 'connect-card');
  assert.equal(selectCardCommissioningStage(back, 'install-safely').stage, 'install-safely');
});

test('derives the firmware card identity from the ESP USB MAC byte order', () => {
  assert.equal(cardIdFromEspMac('44:1B:F6:81:FE:B0'), 'lw-b0fe81f61b44');
  assert.equal(cardIdFromEspMac('AA:BB:CC:DD:EE:FF'), 'lw-ffeeddccbbaa');
  assert.equal(cardIdFromEspMac('not-a-mac'), '');
});

test('captures an immutable acknowledged project revision before installation', () => {
  const mutableRecord = JSON.parse(JSON.stringify(projectRecord));
  const flow = beginCardCommissioning({
    source: 'web-serial',
    operation: 'install-current-release',
    strategy: 'clean-recovery',
    projectRecord: mutableRecord,
    projectRevision: 7,
    projectGeneration: 4,
    flowId: 'flow-1234567890abcdef',
    now: 1770000000100,
  });

  mutableRecord.project.layout.strips[0].pixelCount = 999;
  assert.equal(flow.stage, 'install-safely');
  assert.equal(flow.project.revision, 7);
  assert.equal(flow.project.generation, 4);
  assert.equal(flow.project.recordId, 'project-record-7');
  assert.equal(flow.project.snapshot.layout.strips[0].pixelCount, 88);
  assert.match(flow.project.fingerprint, /^[a-f0-9]{16}$/);
  assert.equal(flow.project.restoredAt, null);
});

test('a commissioning flow only authorizes the exact project generation and snapshot that started it', () => {
  const flow = beginCardCommissioning({
    source: 'web-serial',
    operation: 'install-current-release',
    projectRecord,
    projectRevision: 7,
    projectGeneration: 3,
    flowId: 'flow-project-authority-123',
    now: 1770000000100,
  });

  assert.equal(commissioningFlowMatchesProject(flow, {
    project: projectRecord.project,
    revision: 7,
    generation: 3,
  }), true);
  assert.equal(commissioningFlowMatchesProject(flow, {
    project: projectRecord.project,
    revision: 7,
    generation: 4,
  }), false);
  assert.equal(commissioningFlowMatchesProject(flow, {
    project: {
      ...projectRecord.project,
      name: 'A replacement with the same revision',
    },
    revision: 7,
    generation: 3,
  }), false);
  assert.equal(commissioningFlowMatchesProject(flow, {
    project: projectRecord.project,
    revision: 8,
    generation: 3,
  }), false);
  assert.equal(commissioningFlowMatchesProject(flow, {
    project: projectRecord.project,
    revision: 0,
    generation: 0,
    restored: true,
  }), true);
  assert.equal(commissioningFlowMatchesProject(flow, {
    project: {
      ...projectRecord.project,
      name: 'A different restored project',
    },
    revision: 0,
    generation: 0,
    restored: true,
  }), false);
});

test('does not call browser persistence card restoration', () => {
  const flow = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation,
    strategy: 'clean-recovery', projectRecord, projectRevision: 7,
    flowId: 'flow-1234567890abcdef', now: 1,
  });
  assert.equal(flow.project.savedInBrowser, true);
  assert.equal(flow.project.restoredAt, null);
  assert.equal(flow.stage, 'install-safely');
});

test('a production digest always requires an explicit matching production flow type', () => {
  assert.throws(() => beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-digest-123456789', now: 1, productionJobId, productionJobDigest: 'b'.repeat(64), flowType: 'studio-project' }), /production.*type|digest/i);
  assert.throws(() => beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-digest-223456789', now: 1, productionJobId, flowType: 'production-job' }), /production.*digest/i);
  assert.throws(() => beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-id-223456789', now: 1, productionJobDigest: 'b'.repeat(64), flowType: 'production-job' }), /production.*id/i);
});

test('direct Web Serial and Bridge results converge on setup with the same exact expectations', () => {
  for (const source of ['web-serial', 'native-bridge']) {
    const initial = beginCardCommissioning({
      source, operation: installed.operation, strategy: 'clean-recovery',
      projectRecord, projectRevision: 7, flowId: `flow-${source}-1234567890`, now: 10,
    });
    const result = source === 'native-bridge' ? acceptedBridgeResult(initial) : installed;
    const next = completeCardInstall(initial, result, { now: 20 });
    assert.equal(next.stage, 'set-up-card');
    assert.deepEqual(next.expectedCard, {
      id: installed.cardId,
      firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId,
    });
    assert.equal(next.networkState, 'setup-required');
  }
});

test('the WiFi handoff confirmation advances the persisted commissioning flow without skipping card verification', () => {
  const initial = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-wifi-gate-1234567', now: 10,
  });
  const setup = completeCardInstall(initial, installed, { now: 20 });

  const joined = confirmCardSetupNetworkJoined(setup, { now: 30 });

  assert.equal(joined.stage, 'set-up-card');
  assert.equal(joined.networkState, 'setup-joined');
  assert.equal(joined.cardAcknowledgedAt, null);
  assert.equal(joined.updatedAt, 30);
  assert.throws(() => confirmCardSetupNetworkJoined(initial), /setup network/i);
});

test('a result from another operation cannot replace the active commissioning flow', () => {
  const flow = beginCardCommissioning({
    source: 'native-bridge', operation: 'recover-current-release', strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
  });
  assert.throws(() => completeCardInstall(flow, installed), /does not match/i);
});

test('a same-operation result from another tab and job fingerprint cannot advance this flow', () => {
  const flowA = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-tab-a-1234567890', now: 10,
  });
  const otherJob = JSON.parse(JSON.stringify(projectRecord));
  otherJob.id = 'project-record-8';
  otherJob.project.id = 'other-job';
  otherJob.project.layout.strips[0].pixelCount = 89;
  const flowB = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord: otherJob, projectRevision: 8, flowId: 'flow-tab-b-1234567890', now: 11,
  });

  const resultFromTabA = {
    ...installed,
    flowId: flowA.flowId,
    projectFingerprint: flowA.project.fingerprint,
    expectedCardId: installed.cardId,
    acceptedResultId: 'receipt-tab-a-1234567890abcdef',
  };

  assert.throws(() => completeCardInstall(flowB, resultFromTabA), /flow|fingerprint/i);
  const advancedA = completeCardInstall(flowA, resultFromTabA);
  assert.equal(advancedA.stage, 'set-up-card');
  assert.equal(advancedA.acceptedResultId, resultFromTabA.acceptedResultId);
});

test('an interrupted direct install resumes from exact card evidence without flashing again', () => {
  const interrupted = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
    installTarget: { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId },
  });
  assert.equal(resumeInstalledCardAfterInterruption(interrupted, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: 'b'.repeat(40),
  }).ok, false);
  const resumed = resumeInstalledCardAfterInterruption(interrupted, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.flow.stage, 'set-up-card');
  assert.equal(resumed.flow.expectedCard.id, installed.cardId);
});

function reinstallFixture() {
  const now = Math.trunc(performance.timeOrigin) - 1000;
  const initial = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-reinstall-same-build', now,
    installTarget: { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
      buildNumber: 3500, previousBootId: 'before-reset' },
  });
  const host = '192.168.42.73';
  const status = readyStatus({ buildNumber: 3500, bootId: 'after-reset', mode: 'factory-flash', source: 'defaults',
    runtimePhase: 'factory', commandReady: false, outputReady: false, knownGoodProject: false, configValid: false,
    projectId: '', projectFingerprint: '', wifi: { ip: host, stationIp: host, transport: 'station', transition: 'station',
      transitionPending: false, apActive: false, networkBindingsPending: false, handoffGeneration: 2 } });
  const flow = completeCardInstall(initial, { ...installed,
    postFlashNetwork: { state: 'station', stationIp: host } }, { now });
  return { initial, status, host, flow, now };
}

test('same-build reinstall accepts a verified blank station on its new boot, never stale or incomplete evidence', async () => {
  const { initial, status, host, flow } = reinstallFixture();
  const { verifiedBlankReinstall } = await import('./cardCommissioningFlow.js');
  assert.equal(verifiedBlankReinstall(flow, status, host), true);
  assert.equal(verifiedBlankReinstall(flow, status, '192.168.18.22'), false);
  for (const change of [{ cardId: 'lw-000000000001' }, { firmwareVersion: 'other' }, { buildId: 'b'.repeat(40) },
    { buildNumber: 3499 }, { bootId: 'before-reset' }, { bootId: '' }, { knownGoodProject: true }, { projectId: 'live' },
    { projectFingerprint: 'a'.repeat(16) }, { provisionalSetup: true }, { configValid: true },
    { firmwareUpdate: { phase: 'probation' } },
    ...[{ transport: 'ap' }, { transitionPending: true }, { transition: 'handoff-ready' }, { apActive: true },
      { networkBindingsPending: true }, { ip: '192.168.18.22' }].map(delta => ({ wifi: { ...status.wifi, ...delta } }))]) {
    assert.equal(verifiedBlankReinstall(flow, { ...status, ...change }, host), false, JSON.stringify(change));
  }
  for (const change of [{ operation: 'inspect-card' }, { source: 'native-bridge' }, { strategy: 'preserve-in-place' },
    { installTarget: { ...flow.installTarget, previousBootId: '' } }, { project: { ...flow.project, restoredAt: Date.now() } },
    { expectedCard: { ...flow.expectedCard, id: 'lw-000000000001' } }]) {
    assert.equal(verifiedBlankReinstall({ ...flow, ...change }, status, host), false);
  }
  assert.equal(resumeInstalledCardAfterInterruption(initial, { ...status, bootId: '' }).ok, false);
  assert.equal(resumeInstalledCardAfterInterruption(initial, { ...status, buildNumber: 3499 }).ok, false);
});

test('a reloaded same-build reinstall never blocks an explicit Put on the verified blank or drops a pending restore', async t => {
  const { flow, status, now } = reinstallFixture();
  const storage = memoryStorage(), sessionStorage = memoryStorage();
  const previous = [globalThis.localStorage, globalThis.sessionStorage];
  t.after(() => {
    if (previous[0]) globalThis.localStorage = previous[0]; else delete globalThis.localStorage;
    if (previous[1]) globalThis.sessionStorage = previous[1]; else delete globalThis.sessionStorage;
  });
  globalThis.localStorage = storage;
  globalThis.sessionStorage = sessionStorage;
  await writeCardCommissioning(flow, { storage, sessionStorage });
  const waiting = interruptedNewCardInspection(status.cardId);
  assert.equal(waiting?.flowId, flow.flowId);
  assert.equal(leaveVerifiedNewCardInspection(waiting, { ...status, bootId: 'before-reset' }), false);
  assert.equal(leaveVerifiedNewCardInspection(waiting, { ...status, wifi: { ...status.wifi, transitionPending: true } }), false);
  assert.equal(leaveVerifiedNewCardInspection(waiting, status), true);
  assert.equal(readCardCommissioning(), null);
  assert.equal(readCardCommissioning({ flowId: flow.flowId }).project.fingerprint, flow.project.fingerprint);
  const advanced = acknowledgeCommissionedCard(waiting, status, { now }).flow;
  await writeCardCommissioning(advanced, { storage, sessionStorage });
  const current = interruptedNewCardInspection(status.cardId);
  assert.equal(current?.flowId, flow.flowId);
  assert.equal(leaveVerifiedNewCardInspection(waiting, status), false);
  const claim = await claimCardRestoration(advanced, { storage, sessionStorage });
  assert.equal(claim.ok, true);
  assert.equal(leaveVerifiedNewCardInspection(current, status), false);
  assert.equal((await beginCardRestorationMutation(advanced, claim.lease, { storage })).ok, true);
  assert.equal(leaveVerifiedNewCardInspection(current, status), false);
  assert.equal(readCardCommissioning().flowId, flow.flowId);
});

test('rejects a wrong card, firmware version, or build before project restoration', () => {
  const initial = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
  });
  const ready = completeCardInstall(initial, acceptedBridgeResult(initial), { now: 20 });

  const wrongCard = acknowledgeCommissionedCard(ready, {
    id: 'lw-ffffffffffff', firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  });
  assert.deepEqual(wrongCard, { ok: false, reason: 'wrong-card' });

  const wrongVersion = acknowledgeCommissionedCard(ready, {
    id: installed.cardId, firmwareVersion: '1.2.2', buildId: installed.buildId,
  });
  assert.deepEqual(wrongVersion, { ok: false, reason: 'wrong-firmware-version' });

  const wrongBuild = acknowledgeCommissionedCard(ready, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: 'b'.repeat(40),
  });
  assert.deepEqual(wrongBuild, { ok: false, reason: 'wrong-firmware-build' });
});

test('saved commissioning acknowledgement never authorizes restore without a fresh exact command-ready preflight', () => {
  const flow = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-live-preflight-123', now: 10,
  }), installed, { now: 20 }), {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 }).flow;

  assert.equal(flow.cardAcknowledgedAt, 30, 'the resumable acknowledgement remains saved');
  assert.deepEqual(preflightCardCommissioningMutation(flow, null), { ok: false, reason: 'checking-card' });
  assert.equal(preflightCardCommissioningMutation(flow, readyStatus({ commandReady: false })).reason, 'card-not-ready');
  assert.equal(preflightCardCommissioningMutation(flow, readyStatus({ cardId: 'lw-ffffffffffff' })).reason, 'wrong-card');
  assert.equal(preflightCardCommissioningMutation(flow, readyStatus({ buildId: 'b'.repeat(40) })).reason, 'wrong-firmware-build');
  assert.equal(preflightCardCommissioningMutation(flow, readyStatus()).ok, true);

  const lightCheck = {
    ...flow,
    stage: 'check-lights',
    project: { ...flow.project, restoredAt: 40, restoredFingerprint: flow.project.fingerprint },
  };
  assert.equal(
    preflightCardCommissioningMutation(lightCheck, readyStatus()).ok,
    true,
    'fresh exact readiness also authorizes one leased light-check mutation',
  );
});

function commissioningProbation() {
  const acknowledged = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-probation-verdict', now: 10,
  }), installed, { now: 20 }), {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 }).flow;
  const outputs = [{ id: 'out-a', pin: 16, pixels: 88,
    segments: [{ id: 'outer', count: 88, direction: 'forward' }] }];
  const flow = {
    ...acknowledged,
    stage: 'check-lights',
    project: { ...acknowledged.project, pendingActivationId: 'activation-7',
      pendingWiring: { wiringRevision: 2, wiringDigest: 'd'.repeat(64),
        ledType: 'WS2812B', colorOrder: 'GRB', maxMilliamps: 2000, outputs } },
  };
  const status = readyStatus({ runtimePhase: 'recovering', knownGoodProject: false,
    commandReady: false, configValid: true, safeMode: false,
    projectId: flow.project.snapshot.id, projectRevision: 7,
    projectFingerprint: flow.project.fingerprint, wiringRevision: 2,
    wiringDigest: 'd'.repeat(64) });
  const wiring = { app: 'Lightweaver', ok: true, state: 'testing',
    candidateState: 'awaiting-confirmation', hasCandidate: true, bootedCandidate: true,
    activationId: 'activation-7', cardId: installed.cardId,
    firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
    projectRevision: 7, projectFingerprint: flow.project.fingerprint,
    wiringRevision: 2, wiringDigest: 'd'.repeat(64), ledType: 'WS2812B',
    colorOrder: 'GRB', maxMilliamps: 2000, candidateOutputs: outputs, remainingMs: 90000 };
  return { flow, status, wiring, outputs };
}

test('a deliberate commissioning verdict can control the exact restarted legacy candidate once', async t => {
  const { getSharedCardLink } = await import('./cardLink.js');
  const { controllerForCommand, createCardController, observeCardController } = await import('./cardController.js');
  const { authorizeCommissioningTrial, captureCommissioningTrial } = await import('./wiringTrial.js');
  const { confirmCardWiringCandidate, rollbackCardWiringCandidate } = await import('./cardWiringSafety.js');
  const { getCardWriteLeaseRegistry } = await import('./cardWriteLease.js');
  const storage = memoryStorage();
  const host = 'lightweaver.local';
  storage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: installed.cardId, address: host }));
  globalThis.window = { localStorage: storage };
  t.after(() => { getCardWriteLeaseRegistry().close(); delete globalThis.window; });
  const link = readiness => ({ state: 'connected-direct', transport: 'direct', host, card: { id: installed.cardId },
    readiness, validatedBootId: readiness.bootId });
  let active;
  t.mock.method(getSharedCardLink(), 'getState', () => active);
  for (const mutation of ['wiring-confirm', 'wiring-rollback']) {
    const { flow, wiring, status } = commissioningProbation();
    active = link(readyStatus({ bootId: 'before-' + mutation }));
    observeCardController(active);
    await controllerForCommand(active, '/api/wiring/activate');
    const trial = captureCommissioningTrial(flow, active);
    status.bootId = 'tested-' + mutation;
    status.wiringProbation = { active: true, remainingMs: 90000 };
    active = link(status);
    observeCardController(active);
    const restore = mutation === 'wiring-rollback';
    const send = restore ? rollbackCardWiringCandidate : confirmCardWiringCandidate;
    const path = restore ? '/api/wiring/rollback' : '/api/wiring/confirm';
    const writes = [];
    const fetchImpl = async (url, init) => {
      if (init.method !== 'POST') return Response.json(status);
      writes.push([new URL(url).pathname, JSON.parse(init.body).activationId]);
      return Response.json({ ok: true, activationId: wiring.activationId, state: restore ? 'rolled-back' : 'known-good' });
    };
    assert.equal(preflightCardCommissioningWiringVerdict(flow, status, wiring, active.validatedBootId, { mutation }).ok, true);
    const proof = { trial, flow, observed: active, status, wiring, mutation, assertAuthority: () => {} };
    const grant = changes => authorizeCommissioningTrial({ ...proof, ...changes });
    await assert.rejects(send(wiring.activationId, { host, transport: 'direct', fetchImpl }), { reason: 'controller-required' });
    for (const change of [{ bootId: status.bootId }, { cardId: 'lw-ff1122334455' }, { selection: 'other' },
      { activationId: 'other' }, { disconnect: 1 }, { lease: 1 }]) {
      await assert.rejects(grant({ trial: { ...trial, ...change } }), { reason: 'candidate-mismatch' });
    }
    for (const change of [{ projectHead: 'foreign' }, { bootId: 'other' }, { wiringProbation: { active: false } },
      { capabilities: { controllerLease: 1 } }, { safeMode: true }]) {
      await assert.rejects(grant({ status: { ...status, ...change } }), { reason: 'candidate-mismatch' });
    }
    await assert.rejects(grant({ wiring: { ...wiring, activationId: 'changed' } }), { reason: 'candidate-mismatch' });
    await assert.rejects(grant({ assertAuthority: () => { throw new Error('Lease lost'); } }), /Lease lost/);
    const other = createCardController({ storage, schedule: false });
    other.observe(active);
    assert.ok((await other.request(active)).ok);
    await assert.rejects(grant(), /Another window/);
    assert.ok((await other.release(active)).ok);
    other.close();
    const checkWiringTarget = await grant();
    const options = { host, transport: 'direct', fetchImpl, checkWiringTarget };
    await assert.rejects(send(wiring.activationId, { ...options,
      fetchImpl: async () => Response.json({ ...status, bootId: 'rebooted-again' }),
    }), { reason: 'candidate-mismatch' });
    await send(wiring.activationId, options);
    assert.deepEqual(writes, [[path, wiring.activationId]]);
  }
});

test('probation authorizes only the fresh exact candidate verdict and denies drift or expiry', () => {
  const { flow, status, wiring, outputs } = commissioningProbation();
  const verdict = (candidateFlow = flow, candidateStatus = status, candidateWiring = wiring, bootId = 'boot-fresh') =>
    preflightCardCommissioningWiringVerdict(candidateFlow, candidateStatus, candidateWiring, bootId).ok;
  assert.equal(verdict(), true);
  const legacy = { ...flow, project: { ...flow.project,
    pendingWiring: null, wiringEvidenceState: 'legacy-inconclusive' } };
  const rollback = (candidateStatus = status, candidateWiring = wiring) =>
    preflightCardCommissioningWiringVerdict(legacy, candidateStatus, candidateWiring,
      'boot-fresh', { mutation: 'wiring-rollback' }).ok;
  assert.equal(verdict(legacy), false, 'missing saved wiring can never authorize confirmation');
  assert.equal(rollback(), true, 'fresh exact candidate may be discarded without missing saved wiring proof');
  for (const drift of [
    { cardId: 'lw-other' }, { buildId: 'other-build' }, { firmwareVersion: 'other-version' },
    { bootId: 'other-boot' }, { projectId: 'other-project' }, { projectRevision: 8 },
    { projectFingerprint: 'f'.repeat(16) }, { wiringDigest: 'e'.repeat(64) },
  ]) assert.equal(rollback({ ...status, ...drift }), false);
  for (const drift of [
    { activationId: 'other-activation' }, { cardId: 'lw-other' }, { hasCandidate: false },
    { remainingMs: 0 }, { wiringRevision: 0 }, { wiringDigest: '' },
  ]) assert.equal(rollback(status, { ...wiring, ...drift }), false);

  assert.equal(preflightCardCommissioningMutation(flow, status).ok, false,
    'probation does not grant normal command authority');
  assert.equal(verdict(flow, { ...status, cardId: 'lw-other-card' }), false);
  assert.equal(verdict(flow, { ...status, projectId: 'other-project' }), false);
  assert.equal(verdict(flow, { ...status, bootId: 'new-boot' }), false);
  assert.equal(verdict(flow, status, { ...wiring, wiringDigest: 'e'.repeat(64) }), false);
  assert.equal(verdict(flow, status, { ...wiring, candidateOutputs: [{ ...outputs[0], pin: 17 }] }), false);
  assert.equal(verdict(flow, status, { ...wiring, remainingMs: 0 }), false);
  assert.equal(verdict(flow, status, { ...wiring, remainingMs: undefined }), false);
  assert.equal(verdict(flow, status, { ...wiring, activationId: 'unknown-activation' }), false);
  assert.equal(verdict({ ...flow, project: { ...flow.project, pendingActivationId: 'unknown-activation' } }), false);
});

test('light-check hardware mutations require one fenced cross-tab lease', async () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  const setup = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-light-lease-123456', now: 10,
  }), installed, { now: 20 }), {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 }).flow;
  const lightCheck = {
    ...setup,
    stage: 'check-lights',
    updatedAt: 40,
    project: { ...setup.project, restoredAt: 40, restoredFingerprint: setup.project.fingerprint },
  };
  await writeCardCommissioning(lightCheck, { storage, sessionStorage, locks: null });

  const first = await claimCardLightCheckMutation(lightCheck, {
    storage, sessionStorage, ownerId: 'light-check-tab-a-1234', locks: null,
  });
  assert.equal(first.ok, true);
  assert.deepEqual(await claimCardLightCheckMutation(lightCheck, {
    storage, sessionStorage, ownerId: 'light-check-tab-b-1234', locks: null,
  }), { ok: false, reason: 'light-check-in-progress' });
  const mutation = await beginCardLightCheckMutation(lightCheck, first.lease, { storage, locks: null });
  assert.equal(mutation.ok, true);
  assert.equal(verifyCardLightCheckMutation(lightCheck, first.lease.id, mutation.fencingToken, { storage }), true);
  assert.equal(verifyCardLightCheckMutation(lightCheck, first.lease.id, 'wrong-fence-token-1', { storage }), false);
});

test('a final station transition auto-advances with the same verification as the manual acknowledge', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-detect-1234567890', now: 10,
  }), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });

  const auto = acknowledgeCommissionedCardFromStatus(joined, {
    ...readyStatus(),
    wifi: {
      transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70', handoffGeneration: 7,
    },
  }, { now: 30 });
  const manual = acknowledgeCommissionedCard(joined, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 });

  assert.equal(auto.ok, true);
  assert.equal(auto.flow.networkState, 'connected');
  assert.equal(auto.flow.cardAcknowledgedAt, 30);
  assert.deepEqual(auto.flow, manual.flow);
});

test('handoff-ready transport and incomplete station truth never acknowledge commissioning', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-final-station-1234', now: 10,
  }), installed, { now: 20 });
  const base = {
    ...readyStatus(),
    wifi: {
      transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70', handoffGeneration: 7,
    },
  };

  for (const status of [
    { ...base, wifi: { ...base.wifi, transition: 'handoff-ready', transitionPending: true } },
    { ...base, wifi: { ...base.wifi, transitionPending: true } },
    { ...base, wifi: { ...base.wifi, transport: 'ap' } },
  ]) {
    assert.deepEqual(
      acknowledgeCommissionedCardFromStatus(ready, status),
      { ok: false, reason: 'not-on-home-network' },
    );
  }

  const blankStation = acknowledgeCommissionedCardFromStatus(ready, {
    ...base,
    runtimePhase: 'factory', knownGoodProject: false,
    commandReady: false, outputReady: true,
    mode: 'factory-flash', source: 'defaults',
  });
  assert.equal(blankStation.ok, true,
    'exact complete blank station truth acknowledges station/config authority');
  assert.equal(preflightCardCommissioningMutation(blankStation.flow, {
    ...base,
    runtimePhase: 'factory', knownGoodProject: false,
    commandReady: false, outputReady: true,
    mode: 'factory-flash', source: 'defaults',
  }, { allowInitialConfig: true }).ok, true,
    'blank station commissioning can preflight only the initial project config');
});

test('a card still on its setup AP (no station transport) is never mistaken for on-home-network', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-detect-ap-12345678', now: 10,
  }), installed, { now: 20 });

  for (const transport of ['ap', 'softap', 'softAP', '', undefined]) {
    const result = acknowledgeCommissionedCardFromStatus(ready, {
      cardId: installed.cardId,
      firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId,
      wifi: transport === undefined ? undefined : { transport },
    });
    assert.deepEqual(result, { ok: false, reason: 'not-on-home-network' });
  }
});

test('commissioning reconnect rotates known LAN addresses and ends after a bounded attempt count', async () => {
  const { planCommissioningReconnectAttempt } = await import('./cardCommissioningFlow.js');
  const flow = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-retry-hosts-123456', now: 10,
  }), { ...installed, postFlashNetwork: { state: 'station', stationIp: '192.168.18.70' } }, { now: 20 });
  const context = {
    setupReach: 'unreachable', storedHost: '192.168.18.71',
    history: ['192.168.18.72'], startedAt: 1_000, now: 2_000,
    maxAttempts: 4, deadlineMs: 30_000,
  };
  assert.equal(planCommissioningReconnectAttempt(flow, {}, { ...context, attempt: 0 }).host, '192.168.18.70');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, { ...context, attempt: 1 }).host, '192.168.18.71');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, { ...context, attempt: 2 }).host, '192.168.18.72');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, { ...context, attempt: 3 }).host, 'lightweaver.local');
  assert.deepEqual(planCommissioningReconnectAttempt(flow, {}, { ...context, attempt: 4 }), {
    state: 'exhausted', reason: 'attempt-limit', attempts: 4,
  });
  assert.deepEqual(planCommissioningReconnectAttempt(flow, {}, {
    ...context, attempt: 1, now: 31_001,
  }), { state: 'exhausted', reason: 'deadline', attempts: 1 });
});

test('commissioning reconnect stops once fresh exact blank station status is available', async () => {
  const { planCommissioningReconnectAttempt } = await import('./cardCommissioningFlow.js');
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-retry-blank-123456', now: 10,
  }), installed, { now: 20 });
  const link = {
    state: 'connected-direct', host: '192.168.18.70', cardBlank: true,
    readiness: {
      ...readyStatus(), runtimePhase: 'factory', knownGoodProject: false,
      commandReady: false, outputReady: true, mode: 'factory-flash', source: 'defaults',
      wifi: { transport: 'station', transition: 'station', transitionPending: false },
    },
  };
  assert.deepEqual(planCommissioningReconnectAttempt(ready, link, {
    setupReach: 'unreachable', attempt: 1, startedAt: 1_000, now: 2_000,
  }), { state: 'connected', reason: 'exact-card-status', attempts: 1 });
});

test('a fresh exact factory AP read keeps old station addresses from reclaiming the card page', async () => {
  const { planCommissioningReconnectAttempt } = await import('./cardCommissioningFlow.js');
  const flow = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-stale-station-123456', now: 10,
  }), { ...installed, postFlashNetwork: { state: 'station', stationIp: '192.168.137.244' } }, { now: 20 });
  const freshSetupApStatus = {
    cardId: flow.expectedCard.id,
    firmwareVersion: flow.expectedCard.firmwareVersion,
    buildId: flow.expectedCard.buildId,
    bootId: 'boot-after-wifi-reset',
    wifi: { transport: 'ap', transition: 'setup-ap', apActive: true,
      configured: false, stationIp: '' },
  };
  assert.deepEqual(planCommissioningReconnectAttempt(flow, {}, {
    setupApPageOpen: true, freshSetupApStatus,
    storedHost: '192.168.137.244', attempt: 0,
  }), { state: 'inactive', reason: 'setup-ap-current', attempts: 0 });
  assert.equal(planCommissioningReconnectAttempt(flow, {}, {
    setupApPageOpen: true, storedHost: '192.168.137.244', attempt: 0,
  }).state, 'inactive', 'wait for the current AP page before using saved station metadata');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, {
    usbInspectionReleasedForSetup: true,
    setupApPageOpen: false, storedHost: '192.168.137.244', attempt: 0,
  }).state, 'inactive', 'USB chip identity alone cannot authorize a saved station route');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, {
    setupApPageOpen: false, stationPageOpen: false,
    storedHost: '192.168.137.244', attempt: 0,
  }).state, 'retry', 'a closed or unavailable tracked page retains bounded station recovery');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, {
    stationPageOpen: true, storedHost: '192.168.137.244', attempt: 0,
  }).state, 'inactive', 'an already tracked station page gets time to verify without repeated navigation');
});

test('a prior bridge lifecycle cannot hand off or acknowledge after USB restart', () => {
  const flow = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-usb-lifecycle-123456', now: 10,
  }), installed, { now: 20 });
  const stationStatus = {
    ...readyStatus(),
    wifi: { transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70' },
  };
  const oldLink = { state: 'connected-bridge', host: '192.168.18.70', readiness: stationStatus };
  const bridgeState = { open: true, verified: true, host: '192.168.18.70', lifecycle: 12 };
  const stale = { flowId: flow.flowId, host: bridgeState.host, lifecycle: 11, status: stationStatus };
  assert.equal(selectCurrentCommissioningBridgeStatus(flow, stale, bridgeState), null);
  assert.equal(selectCommissioningCardAcknowledgement(flow, oldLink, {
    requireFreshBridgeStatus: true, bridgeStatus: stale, bridgeState,
  }).ok, false, 'a pre-reset connected link cannot auto-acknowledge');
  const fresh = { ...stale, lifecycle: 12 };
  assert.equal(selectCurrentCommissioningBridgeStatus(flow, fresh, bridgeState), stationStatus);
  assert.equal(selectCommissioningCardAcknowledgement(flow, oldLink, {
    requireFreshBridgeStatus: true, bridgeStatus: fresh, bridgeState,
  }).ok, true, 'a current exact status retains automatic acknowledgement');
});

test('detection auto-advance rejects a wrong card, firmware version, or build like the manual gate', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-detect-wrong-1234', now: 10,
  }), installed, { now: 20 });
  const base = {
    ...readyStatus(),
    wifi: {
      transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70', handoffGeneration: 7,
    },
  };

  assert.deepEqual(acknowledgeCommissionedCardFromStatus(ready, { ...base, cardId: 'lw-ffffffffffff' }), { ok: false, reason: 'wrong-card' });
  assert.deepEqual(acknowledgeCommissionedCardFromStatus(ready, { ...base, cardId: installed.cardId, firmwareVersion: '1.2.2' }), { ok: false, reason: 'wrong-firmware-version' });
  assert.deepEqual(acknowledgeCommissionedCardFromStatus(ready, { ...base, cardId: installed.cardId, buildId: 'b'.repeat(40) }), { ok: false, reason: 'wrong-firmware-build' });
});

test('detection auto-advance is a no-op outside the set-up-card stage', () => {
  const install = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-detect-stage-1234', now: 10,
  });
  assert.equal(install.stage, 'install-safely');
  assert.deepEqual(acknowledgeCommissionedCardFromStatus(install, {
    cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
    wifi: { transport: 'station' },
  }), { ok: false, reason: 'not-awaiting-card' });
});

test('a POST success or echoed expected values cannot mark a project restored', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
    productionJobDigest: 'b'.repeat(64),
    productionJobId,
  }), installed, { now: 20 });
  const acknowledgement = acknowledgeCommissionedCard(ready, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 });

  assert.throws(() => markCardProjectRestored(acknowledgement.flow, { ok: true }), /independent|read-back/i);
  assert.throws(() => markCardProjectRestored(acknowledgement.flow, {
    source: 'post-response',
    cardId: installed.cardId,
    firmwareVersion: installed.firmwareVersion,
    buildId: installed.buildId,
    projectRevision: acknowledgement.flow.project.revision,
    projectFingerprint: acknowledgement.flow.project.fingerprint,
    productionJobDigest: acknowledgement.flow.project.productionJobDigest,
    productionJobId: acknowledgement.flow.project.productionJobId,
  }), /independent|read-back/i);
});

test('only exact independent card read-back unlocks canonical project restoration', () => {
  const ready = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
    productionJobDigest: 'b'.repeat(64),
    productionJobId,
  }), installed, { now: 20 });
  const acknowledged = acknowledgeCommissionedCard(ready, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 }).flow;

  const evidence = adaptCardRestorationReadback({
    method: 'GET',
    endpoint: '/api/firmware-info',
    response: {
      cardId: installed.cardId,
      firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId,
      projectRevision: acknowledged.project.revision,
      projectFingerprint: acknowledged.project.fingerprint,
      productionJobDigest: acknowledged.project.productionJobDigest,
      productionJobId: acknowledged.project.productionJobId,
    },
  });
  const restored = markCardProjectRestored(acknowledged, evidence, { now: 40 });
  assert.equal(restored.stage, 'check-lights');
  assert.equal(restored.project.restoredAt, 40);
  assert.equal(restored.project.restoredFingerprint, restored.project.fingerprint);
});

test('canonical and staged production restoration reject the wrong exact job identity', async () => {
  const initial = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-prod-digest-12345', now: 10, productionJobId, productionJobDigest: 'b'.repeat(64), flowType: 'production-job' });
  const ready = completeCardInstall(initial, installed, { now: 20 });
  const acknowledged = acknowledgeCommissionedCard(ready, { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 30 }).flow;
  const wrongFirmwareEvidence = adaptCardRestorationReadback({ method: 'GET', endpoint: '/api/firmware-info', response: { cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: acknowledged.project.fingerprint, productionJobId, productionJobDigest: 'c'.repeat(64) } });
  assert.throws(() => markCardProjectRestored(acknowledged, wrongFirmwareEvidence), /job identity/i);
  const status = normalizeCardWiringStatus({ ok: true, state: 'staged', activationId: 'candidate-prod-7', outputs: [] });
  const candidate = await getCardWiringStatus({ transport: 'bridge', bridgeRequestImpl: async () => ({ ok: true, state: 'staged', activationId: 'candidate-prod-7', outputs: [], ...stagedPhysicalIdentity(), cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: acknowledged.project.fingerprint, productionJobId, productionJobDigest: 'c'.repeat(64) }) });
  const stagedEvidence = bindCardWiringActivationEvidence(status, candidate);
  assert.throws(() => stageCardProjectForPhysicalCheck(acknowledged, stagedEvidence), /job identity/i);
});

test('a production flow cannot be relabeled in memory to bypass canonical or staged digest checks', async () => {
  const initial = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-prod-tamper-12345', now: 10, productionJobId, productionJobDigest: 'b'.repeat(64), flowType: 'production-job' });
  const acknowledged = acknowledgeCommissionedCard(completeCardInstall(initial, installed, { now: 20 }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 30 }).flow;
  const relabeled = { ...acknowledged, flowType: 'studio-project' };
  const wrongReadback = adaptCardRestorationReadback({ method: 'GET', endpoint: '/api/firmware-info', response: { cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: relabeled.project.fingerprint, productionJobId, productionJobDigest: 'c'.repeat(64) } });
  assert.throws(() => markCardProjectRestored(relabeled, wrongReadback), /production|invalid/i);
  const status = normalizeCardWiringStatus({ ok: true, state: 'staged', activationId: 'candidate-tamper-7', outputs: [] });
  const candidate = await getCardWiringStatus({ transport: 'bridge', bridgeRequestImpl: async () => ({ ok: true, state: 'staged', activationId: 'candidate-tamper-7', outputs: [], ...stagedPhysicalIdentity(), cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: relabeled.project.fingerprint, productionJobId, productionJobDigest: 'c'.repeat(64) }) });
  assert.throws(() => stageCardProjectForPhysicalCheck(relabeled, bindCardWiringActivationEvidence(status, candidate)), /production|invalid/i);
});

test('a safety-staged GPIO restore stays in the same flow and is not falsely called restored', async () => {
  const initial = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
  });
  const ready = completeCardInstall(initial, acceptedBridgeResult(initial), { now: 20 });
  const acknowledged = acknowledgeCommissionedCard(ready, {
    id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId,
  }, { now: 30 }).flow;
  const status = normalizeCardWiringStatus({
    ok: true,
    state: 'staged',
    activationId: 'wiring-activation-7',
    outputs: [{ pin: 18, pixels: 88 }],
  });
  const candidateResponse = {
      ok: true, state: 'staged', activationId: status.activationId, outputs: status.outputs,
      candidateOutputs: [{ id: 'out1', pin: 18, pixels: 88, segments: [{ id: 'gallery', count: 88, direction: 'forward' }] }],
      cardId: installed.cardId,
      firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId,
      projectRevision: acknowledged.project.revision,
      projectFingerprint: acknowledged.project.fingerprint,
      productionJobDigest: '',
      wiringRevision: 9,
      wiringDigest: 'd'.repeat(64),
      ledType: 'WS2815',
      colorOrder: 'GRB',
      maxMilliamps: 2400,
  };
  const readback = await getCardWiringStatus({ transport: 'bridge', bridgeRequestImpl: async () => candidateResponse });
  const staleReadback = await getCardWiringStatus({ transport: 'bridge', bridgeRequestImpl: async () => ({ ...candidateResponse, buildId: 'b'.repeat(40), projectRevision: acknowledged.project.revision - 1 }) });
  const staleEvidence = bindCardWiringActivationEvidence(status, staleReadback);
  assert.throws(() => stageCardProjectForPhysicalCheck(acknowledged, staleEvidence), /firmware build|project revision/i);
  const evidence = bindCardWiringActivationEvidence(status, readback);
  const staged = stageCardProjectForPhysicalCheck(acknowledged, evidence, { now: 40 });
  assert.equal(staged.stage, 'check-lights');
  assert.equal(staged.project.restoredAt, null);
  assert.equal(staged.project.pendingActivationId, 'wiring-activation-7');
  assert.deepEqual(staged.project.pendingWiring, {
    wiringRevision: 9,
    wiringDigest: 'd'.repeat(64),
    ledType: 'WS2815',
    colorOrder: 'GRB',
    maxMilliamps: 2400,
    outputs: candidateResponse.candidateOutputs,
  });

  const rolledBack = returnCardProjectToSetupAfterLightCheck(staged, { now: 50 });
  assert.equal(rolledBack.stage, 'set-up-card');
  assert.equal(rolledBack.cardAcknowledgedAt, acknowledged.cardAcknowledgedAt);
  assert.equal(rolledBack.project.pendingActivationId, '');
  assert.equal(rolledBack.project.pendingWiring, null);
  assert.equal(rolledBack.project.restoredAt, null);
});

test('preserve-in-place is allowed only for a verified compatible routine update', () => {
  const rejected = beginCardCommissioning({
    source: 'web-serial', operation: 'recover-current-release', strategy: 'preserve-in-place',
    compatibilityVerified: true, projectRecord, projectRevision: 7,
    flowId: 'flow-1234567890abcdef', now: 1,
  });
  assert.equal(rejected.strategy, 'clean-recovery');

  const accepted = beginCardCommissioning({
    source: 'web-serial', operation: 'install-current-release', strategy: 'preserve-in-place',
    compatibilityVerified: true, routineUpdate: true, projectRecord, projectRevision: 7,
    flowId: 'flow-fedcba0987654321', now: 1,
  });
  assert.equal(accepted.strategy, 'preserve-in-place');
  assert.equal(accepted.networkState, 'preserved');
});

test('progress survives refresh, new tabs, Wi-Fi switching, and recoverable disconnects without secrets', async () => {
  const storage = memoryStorage();
  const recordWithUnrelatedPrivateFields = JSON.parse(JSON.stringify(projectRecord));
  recordWithUnrelatedPrivateFields.project.credentials = { password: 'never-copy-this' };
  const started = beginCardCommissioning({
    source: 'native-bridge', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord: recordWithUnrelatedPrivateFields, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
  });
  const initial = completeCardInstall(started, acceptedBridgeResult(started), { now: 20 });
  const resumable = { ...initial, lastConnectionIssue: 'card-page-closed' };
  assert.equal(await writeCardCommissioning(resumable, { storage, locks: null }), true);

  const raw = storage.getItem(CARD_COMMISSIONING_STORAGE_KEY);
  assert.doesNotMatch(raw, /password|credential|nonce|serialPath|firmwareUrl/i);
  assert.doesNotMatch(raw, /never-copy-this/i);
  assert.deepEqual(readCardCommissioning({ storage }), resumable);
});

test('older saved staged flows migrate to generation zero and remain recoverable but wiring-inconclusive', async () => {
  const storage = memoryStorage();
  const ready = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({
    source: 'web-serial',
    operation: installed.operation,
    projectRecord,
    projectRevision: 7,
    flowId: 'flow-legacy-staged-12345',
    now: 10,
  }), installed, { now: 20 }), {
    id: installed.cardId,
    firmwareVersion: installed.firmwareVersion,
    buildId: installed.buildId,
  }, { now: 30 }).flow;
  const status = normalizeCardWiringStatus({
    ok: true,
    state: 'staged',
    activationId: 'legacy-activation-7',
    outputs: [],
  });
  const readback = await getCardWiringStatus({
    transport: 'bridge',
    bridgeRequestImpl: async () => ({
      ok: true,
      state: 'staged',
      activationId: status.activationId,
      outputs: [],
      ...stagedPhysicalIdentity(),
      cardId: installed.cardId,
      firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId,
      projectRevision: 7,
      projectFingerprint: ready.project.fingerprint,
    }),
  });
  const staged = stageCardProjectForPhysicalCheck(
    ready,
    bindCardWiringActivationEvidence(status, readback),
    { now: 40 },
  );
  await writeCardCommissioning(staged, { storage, locks: null });

  const registry = JSON.parse(storage.getItem(CARD_COMMISSIONING_STORAGE_KEY));
  const legacyFlow = registry.flows[staged.flowId].flow;
  delete legacyFlow.project.generation;
  delete legacyFlow.project.pendingWiring;
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, JSON.stringify(registry));

  const restored = readCardCommissioning({ storage });
  assert.equal(restored.project.generation, 0);
  assert.equal(restored.project.pendingWiring, null);
  assert.equal(restored.project.wiringEvidenceState, 'legacy-inconclusive');
  assert.equal(inspectCardCommissioning({ storage }).error, '');

  const recoverable = returnCardProjectToSetupAfterLightCheck(restored, { now: 50 });
  assert.equal(recoverable.stage, 'set-up-card');
  assert.equal(recoverable.project.pendingActivationId, '');
  assert.equal(recoverable.project.pendingWiring, null);
});

test('corrupt or fingerprint-mismatched persisted state fails closed', () => {
  const storage = memoryStorage();
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, '{bad json');
  assert.equal(readCardCommissioning({ storage }), null);

  const flow = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-1234567890abcdef', now: 10,
  });
  flow.project.snapshot.name = 'Tampered';
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, JSON.stringify(flow));
  assert.equal(readCardCommissioning({ storage }), null);
});

test('two tabs keep exact active flows and share one durable restore lease', async () => {
  const storage = memoryStorage();
  const tabA = memoryStorage();
  const tabB = memoryStorage();
  const a = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-tab-a-1234567890', now: 10 }), installed, { now: 20 }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 25 }).flow;
  const b = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-tab-b-1234567890', now: 11 }), installed, { now: 21 }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 26 }).flow;
  const clockA = () => 30;
  const clockB = () => 31;
  await writeCardCommissioning(a, { storage, sessionStorage: tabA, tabId: 'tab-a', now: clockA, locks: null, delay: async () => {} });
  await writeCardCommissioning(b, { storage, sessionStorage: tabB, tabId: 'tab-b', now: clockB, locks: null, delay: async () => {} });
  assert.equal(readCardCommissioning({ storage, sessionStorage: tabA, now: 32 }).flowId, a.flowId);
  assert.equal(readCardCommissioning({ storage, sessionStorage: tabB, now: 32 }).flowId, b.flowId);
  assert.equal((await claimCardRestoration(a, { storage, sessionStorage: tabA, ownerId: 'restore-tab-a-1234', now: () => 40, locks: null, delay: async () => {} })).ok, true);
  assert.deepEqual(await claimCardRestoration(a, { storage, sessionStorage: tabB, ownerId: 'restore-tab-b-1234', now: () => 41, locks: null, delay: async () => {} }), { ok: false, reason: 'restore-in-progress' });
  assert.equal((await claimCardRestoration(a, { storage, sessionStorage: tabB, ownerId: 'restore-tab-b-1234', now: () => 200000, locks: null, delay: async () => {} })).ok, true);
});

test('restore claim makes one durable fenced transition before card mutation', async () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  const ready = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-fence-1234567890', now: 10 }), installed, { now: 20 }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 30 }).flow;
  await writeCardCommissioning(ready, { storage, sessionStorage, locks: null });
  const claim = await claimCardRestoration(ready, { storage, sessionStorage, ownerId: 'restore-fence-123456', locks: null });
  const mutation = await beginCardRestorationMutation(ready, claim.lease, { storage, locks: null });
  assert.equal(mutation.ok, true);
  assert.equal(verifyCardRestorationMutation(ready, claim.lease.id, mutation.fencingToken, { storage }), true);
  assert.deepEqual(await beginCardRestorationMutation(ready, claim.lease, { storage, locks: null }), { ok: false, reason: 'restore-claim-lost' });
  assert.equal(verifyCardRestorationMutation(ready, claim.lease.id, 'wrong-fence-123456', { storage }), false);
  assert.equal(readCardRestorationAttempt(ready, { storage, now: Date.now() + 10 * 60 * 1000 })?.phase, 'post-started');
});

test('authoritative canonical and staged completion invalidate stale claims and fences', async () => {
  for (const mode of ['canonical', 'staged']) {
    const storage = memoryStorage();
    const sessionStorage = memoryStorage();
    const flowId = `flow-stale-${mode}-123456`;
    const ready = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId, now: 10 }), installed, { now: 20 }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 30 }).flow;
    await writeCardCommissioning(ready, { storage, sessionStorage, locks: null });
    const stale = JSON.parse(JSON.stringify(ready));
    const staleClaim = await claimCardRestoration(stale, { storage, sessionStorage, ownerId: `restore-stale-${mode}`, locks: null });
    const authoritative = readCardCommissioning({ storage, sessionStorage });
    let completed;
    if (mode === 'canonical') {
      const evidence = adaptCardRestorationReadback({ method: 'GET', endpoint: '/api/firmware-info', response: { cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: authoritative.project.fingerprint, productionJobDigest: '' } });
      completed = markCardProjectRestored(authoritative, evidence);
    } else {
      const status = normalizeCardWiringStatus({ ok: true, state: 'staged', activationId: 'candidate-stale-7', outputs: [] });
      const candidate = await getCardWiringStatus({ transport: 'bridge', bridgeRequestImpl: async () => ({ ok: true, state: 'staged', activationId: 'candidate-stale-7', outputs: [], ...stagedPhysicalIdentity(), cardId: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId, projectRevision: 7, projectFingerprint: authoritative.project.fingerprint }) });
      completed = stageCardProjectForPhysicalCheck(authoritative, bindCardWiringActivationEvidence(status, candidate));
    }
    await writeCardCommissioning(completed, { storage, sessionStorage, locks: null });
    assert.deepEqual(await claimCardRestoration(stale, { storage, sessionStorage, ownerId: `restore-stale-again-${mode}`, locks: null }), { ok: false, reason: 'stale-flow' });
    assert.deepEqual(await beginCardRestorationMutation(stale, staleClaim.lease, { storage, locks: null }), { ok: false, reason: 'restore-claim-lost' });
  }
});

test('corrupt registry reports a stable recovery state', () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  sessionStorage.setItem('lw_card_commissioning_active_v2', 'flow-missing-123456789');
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, '{bad json');
  assert.deepEqual(inspectCardCommissioning({ storage, sessionStorage }), { flow: null, error: 'corrupt' });
});

test('persisted production flow relabeling is reported as corruption', async () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  const flow = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-persist-tamper-123', now: 10, productionJobId, productionJobDigest: 'b'.repeat(64), flowType: 'production-job' });
  await writeCardCommissioning(flow, { storage, sessionStorage, locks: null });
  const registry = JSON.parse(storage.getItem(CARD_COMMISSIONING_STORAGE_KEY));
  registry.flows[flow.flowId].flow.flowType = 'studio-project';
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, JSON.stringify(registry));
  assert.equal(readCardCommissioning({ storage, sessionStorage }), null);
  assert.equal(inspectCardCommissioning({ storage, sessionStorage }).error, 'corrupt');
});

test('storage quota failure is explicit and does not silently advance the primary registry', async () => {
  const storage = memoryStorage();
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === CARD_COMMISSIONING_STORAGE_KEY) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  const flow = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-quota-1234567890', now: 10 });
  await assert.rejects(writeCardCommissioning(flow, { storage, sessionStorage: memoryStorage(), now: () => 20, locks: null, delay: async () => {} }), /QuotaExceededError/);
  assert.equal(storage.getItem(CARD_COMMISSIONING_STORAGE_KEY), null);
});

test('fallback claim settles concurrent writes without losing either flow', async () => {
  const storage = memoryStorage();
  const a = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-race-a-123456789', now: 10 });
  const b = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-race-b-123456789', now: 11 });
  const delay = ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5)));
  await Promise.all([
    writeCardCommissioning(a, { storage, sessionStorage: memoryStorage(), locks: null, delay }),
    writeCardCommissioning(b, { storage, sessionStorage: memoryStorage(), locks: null, delay }),
  ]);
  const registry = JSON.parse(storage.getItem(CARD_COMMISSIONING_STORAGE_KEY));
  assert.deepEqual(Object.keys(registry.flows).sort(), [a.flowId, b.flowId].sort());
  assert.equal(registry.revision, 2);
});

test('partial backup data is never authoritative and far-future leases are cleared', async () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  const a = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-commit-a-12345678', now: 10 });
  await writeCardCommissioning(a, { storage, sessionStorage, locks: null });
  const authoritative = storage.getItem(CARD_COMMISSIONING_STORAGE_KEY);
  storage.setItem('lw_card_commissioning_registry_v2_backup', JSON.stringify({ version: 2, revision: 99, flows: { hostile: {} } }));
  assert.equal(readCardCommissioning({ storage, sessionStorage }).flowId, a.flowId);
  const registry = JSON.parse(authoritative);
  const entry = registry.flows[a.flowId];
  entry.restoreLease = { id: 'restore-future-1234', state: 'claimed', flowId: a.flowId, cardId: '', projectFingerprint: a.project.fingerprint, expiresAt: Date.now() + 99_999_999 };
  storage.setItem(CARD_COMMISSIONING_STORAGE_KEY, JSON.stringify(registry));
  assert.equal(inspectCardCommissioning({ storage, sessionStorage }).error, 'invalid-lease');
  storage.setItem('lw_card_commissioning_registry_v2_lock', JSON.stringify({ owner: 'lock-future-123456', expiresAt: Date.now() + 99_999_999 }));
  await writeCardCommissioning(a, { storage, sessionStorage, locks: null, delay: async () => {} });
  assert.equal(inspectCardCommissioning({ storage, sessionStorage }).error, '');
});

test('active claimed and mutating restores cannot be evicted at registry capacity', async () => {
  const storage = memoryStorage();
  const sessions = [];
  const active = [];
  for (let index = 0; index < 12; index += 1) {
    const sessionStorage = memoryStorage();
    const flowId = `flow-capacity-${String(index).padStart(2, '0')}-123456`;
    const ready = acknowledgeCommissionedCard(completeCardInstall(beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId, now: 10 + index }), installed, { now: 30 + index }), { id: installed.cardId, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId }, { now: 50 + index }).flow;
    await writeCardCommissioning(ready, { storage, sessionStorage, locks: null });
    const claim = await claimCardRestoration(ready, { storage, sessionStorage, ownerId: `restore-capacity-${String(index).padStart(2, '0')}`, locks: null });
    sessions.push(sessionStorage);
    active.push({ ready, claim });
  }
  await beginCardRestorationMutation(active[0].ready, active[0].claim.lease, { storage, locks: null });
  const overflow = beginCardCommissioning({ source: 'web-serial', operation: installed.operation, projectRecord, projectRevision: 7, flowId: 'flow-capacity-overflow', now: 100 });
  await assert.rejects(writeCardCommissioning(overflow, { storage, sessionStorage: memoryStorage(), locks: null }), /full with active restores/i);
  const registry = JSON.parse(storage.getItem(CARD_COMMISSIONING_STORAGE_KEY));
  assert.equal(Object.keys(registry.flows).length, 12);
  for (const { ready } of active) assert.ok(registry.flows[ready.flowId]);
});

// --- post-flash network detection ------------------------------------------
// Flashing over USB does not necessarily clear NVS. A card whose saved Wi-Fi
// survives boots straight onto the LAN and never raises a setup hotspot, so
// Studio may not assert "join Lightweaver-XXXX / open 192.168.4.1" any more.

function freshInstall(flowId, now = 10) {
  return beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId, now,
  });
}

test('USB attempt recovery stores only exact nonsecret intent and clears it on install completion', async () => {
  const storage = memoryStorage();
  const sessionStorage = memoryStorage();
  const flow = beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-usb-wifi-recovery-1', now: 10,
    installTarget: { id: installed.cardId, firmwareVersion: installed.firmwareVersion,
      buildId: installed.buildId, buildNumber: 2052 },
  });
  await writeCardCommissioning(flow, { storage, sessionStorage, now: () => 20, locks: null });
  const attempt = recordCardUsbWifiAttempt(flow, { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', bootId: 'boot-after-flash' }, { now: 21 });
  await writeCardCommissioning(attempt, { storage, sessionStorage, now: () => 22, locks: null });
  const raw = storage.getItem(CARD_COMMISSIONING_STORAGE_KEY);
  assert.match(raw, /aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/);
  assert.doesNotMatch(raw, /ssid|password/i);
  const reloaded = readCardCommissioning({ storage, sessionStorage, now: 23 });
  assert.deepEqual(reloaded.usbWifiAttempt, { id: attempt.usbWifiAttempt.id, bootId: 'boot-after-flash', generation: null });
  const completed = completeCardInstall(reloaded, installed, { now: 24 });
  assert.equal(completed.usbWifiAttempt, null);
});

test('a card observed rejoining the LAN skips the setup-hotspot state entirely', () => {
  const next = completeCardInstall(freshInstall('flow-postflash-station-1'), {
    ...installed,
    postFlashNetwork: { state: 'station', stationIp: '192.168.18.70' },
  }, { now: 20 });
  assert.equal(next.stage, 'set-up-card');
  assert.equal(next.networkState, 'station-detected');
  assert.equal(next.postFlashDetection, 'station');
  assert.equal(next.stationHost, '192.168.18.70');
});

test('a card observed starting only its setup hotspot keeps the unchanged AP flow', () => {
  const next = completeCardInstall(freshInstall('flow-postflash-blank-1'), {
    ...installed,
    postFlashNetwork: { state: 'setup-ap', stationIp: '' },
  }, { now: 20 });
  assert.equal(next.networkState, 'setup-required');
  assert.equal(next.postFlashDetection, 'setup-ap');
  assert.equal(next.stationHost, '');
  assert.equal(confirmCardSetupNetworkJoined(next, { now: 30 }).networkState, 'setup-joined');
});

test('an inconclusive observation degrades to the AP flow and says so, instead of guessing', () => {
  const next = completeCardInstall(freshInstall('flow-postflash-unknown-1'), {
    ...installed,
    postFlashNetwork: { state: 'inconclusive', stationIp: '' },
  }, { now: 20 });
  assert.equal(next.networkState, 'setup-required');
  assert.equal(next.postFlashDetection, 'inconclusive');
  assert.equal(next.stationHost, '');
});

test('a station claim without a usable LAN address degrades to inconclusive', () => {
  const unusable = ['192.168.4.1', '0.0.0.0', '8.8.8.8', '', 'nonsense'];
  for (const [index, stationIp] of unusable.entries()) {
    const next = completeCardInstall(freshInstall(`flow-postflash-bad-${index}-1234567`), {
      ...installed, postFlashNetwork: { state: 'station', stationIp },
    }, { now: 20 });
    assert.equal(next.networkState, 'setup-required', stationIp);
    assert.equal(next.postFlashDetection, 'inconclusive', stationIp);
    assert.equal(next.stationHost, '');
  }
});

test('an install with no observation at all keeps the exact previous behaviour', () => {
  const next = completeCardInstall(freshInstall('flow-postflash-absent-1'), installed, { now: 20 });
  assert.equal(next.networkState, 'setup-required');
  assert.equal(next.postFlashDetection, '');
  assert.equal(next.stationHost, '');
});

test('the owner can overrule a station detection when they can see the setup hotspot', () => {
  const detected = completeCardInstall(freshInstall('flow-postflash-overrule-1'), {
    ...installed, postFlashNetwork: { state: 'station', stationIp: '10.0.0.42' },
  }, { now: 20 });
  const corrected = returnCardToSetupNetworkPath(detected, { now: 30 });
  assert.equal(corrected.networkState, 'setup-required');
  assert.equal(corrected.postFlashDetection, 'inconclusive');
  assert.equal(corrected.stationHost, '');
  assert.equal(confirmCardSetupNetworkJoined(corrected, { now: 40 }).networkState, 'setup-joined');
  assert.throws(() => returnCardToSetupNetworkPath(corrected), /home-network address/i);
});

test('the station-detected state cannot exist without both the proof and the address', async () => {
  const storage = memoryStorage();
  const detected = completeCardInstall(freshInstall('flow-postflash-invariant-1'), {
    ...installed, postFlashNetwork: { state: 'station', stationIp: '10.0.0.42' },
  }, { now: 20 });
  await assert.rejects(
    writeCardCommissioning({ ...detected, stationHost: '' }, { storage, locks: null }),
    /network detection/i,
  );
  await assert.rejects(
    writeCardCommissioning({ ...detected, postFlashDetection: 'setup-ap' }, { storage, locks: null }),
    /network detection/i,
  );
  await assert.rejects(
    writeCardCommissioning({ ...detected, stationHost: '8.8.8.8' }, { storage, locks: null }),
    /network address/i,
  );
  await assert.rejects(
    writeCardCommissioning({ ...detected, postFlashDetection: 'made-up' }, { storage, locks: null }),
    /network detection/i,
  );
});

test('a station-detected flow survives a persist/reload round trip', async () => {
  const storage = memoryStorage();
  const detected = completeCardInstall(freshInstall('flow-postflash-persist-1'), {
    ...installed, postFlashNetwork: { state: 'station', stationIp: '192.168.18.70' },
  }, { now: 20 });
  await writeCardCommissioning(detected, { storage, locks: null });
  const reloaded = readCardCommissioning({ storage, sessionStorage: null, flowId: detected.flowId });
  assert.equal(reloaded.networkState, 'station-detected');
  assert.equal(reloaded.stationHost, '192.168.18.70');
});

test('a blank card already on home Wi-Fi acknowledges after setup-joined without command-ready or AP freshness', () => {
  const ready = completeCardInstall(freshInstall('flow-https-blank-station-1'), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });
  const blankStation = {
    ...readyStatus({
      runtimePhase: 'factory', knownGoodProject: false,
      commandReady: false, outputReady: true,
      mode: 'factory-flash', source: 'defaults',
    }),
    wifi: {
      transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70', handoffGeneration: 7,
    },
  };
  const link = {
    state: 'connected-bridge',
    host: '192.168.18.70',
    readiness: blankStation,
    acknowledgedAt: '2026-01-01T00:00:00.000Z',
  };

  const selected = selectCommissioningCardAcknowledgement(joined, link, { now: 40 });
  assert.equal(selected.ok, true);
  assert.equal(selected.flow.networkState, 'connected');
  assert.equal(selected.flow.cardAcknowledgedAt, 40);
  assert.equal(commissioningInitialConfigAuthority(selected.flow, {
    ...link,
    cardBlank: true,
  }), true);
});

test('manual gallery reconnect cannot turn a pending or failed AP join or a different station card into completion', () => {
  const ready = completeCardInstall(freshInstall('flow-manual-gallery-reconnect-1'), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });
  const station = readyStatus({
    wifi: { transport: 'station', transition: 'station', transitionPending: false,
      stationIp: '192.168.18.70', ip: '192.168.18.70' },
  });
  const link = status => ({ state: 'connected-bridge', host: '192.168.18.70', readiness: status });
  for (const status of [
    { ...station, wifi: { transport: 'ap', transition: 'setup-ap', transitionPending: false,
      lastError: 'station association timed out' } },
    { ...station, wifi: { ...station.wifi, transitionPending: true } },
    { ...station, cardId: 'lw-different-card' },
    { ...station, firmwareVersion: '9.9.9' },
    { ...station, buildId: 'b'.repeat(40) },
  ]) {
    assert.equal(selectCommissioningCardAcknowledgement(joined, link(status)).ok, false);
  }
  assert.equal(selectCommissioningCardAcknowledgement(joined, link(station)).ok, true);
});

test('setup-joined never reconnects to the setup AP once the card should be on home Wi-Fi', () => {
  const ready = completeCardInstall(freshInstall('flow-reconnect-skip-ap-1'), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });
  assert.equal(commissioningReconnectHost(joined, {
    state: 'disconnected',
    host: '192.168.4.1',
  }, {
    storedHost: '192.168.4.1',
    history: ['192.168.4.1', '192.168.18.70'],
  }), '192.168.18.70');
  assert.equal(commissioningReconnectHost(joined, {
    state: 'disconnected',
    host: '192.168.4.1',
  }, { storedHost: '192.168.4.1', history: ['192.168.4.1'] }), 'lightweaver.local');
});

test('setup-joined auto-reconnects to the remembered station host once 192.168.4.1 is unreachable', () => {
  const ready = completeCardInstall(freshInstall('flow-auto-reconnect-1'), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });
  assert.equal(commissioningAutoReconnectHost(joined, {
    setupReach: 'unreachable',
    reconnectHost: '192.168.18.70',
    linkHost: '192.168.4.1',
    linkState: 'disconnected',
  }), '192.168.18.70');
  assert.equal(commissioningAutoReconnectHost(joined, {
    setupReach: 'checking',
    reconnectHost: '192.168.18.70',
    linkHost: '192.168.4.1',
    linkState: 'disconnected',
  }), '', 'must not steal the setup tab while Wi-Fi is still being saved');
  assert.equal(commissioningAutoReconnectHost(joined, {
    setupReach: 'unreachable',
    reconnectHost: '192.168.18.70',
    linkHost: '192.168.18.70',
    linkState: 'connected-bridge',
  }), '');
  assert.equal(commissioningShouldSuppressConnectOverlay(joined), true);
});

// Was 'a public-Studio acknowledged blank card restores the project without a
// click'. That behaviour was removed on 2026-08-31: writing the project spends
// the one-shot blank-card authority and is the owner's call, so it waits for
// the Restore button. What an acknowledged card still does automatically is
// stop suppressing the connect overlay, which is what this now pins.
test('an acknowledged blank card stops hiding the connect overlay and waits for the owner', () => {
  const ready = completeCardInstall(freshInstall('flow-auto-restore-1'), installed, { now: 20 });
  const joined = confirmCardSetupNetworkJoined(ready, { now: 25 });
  const acknowledged = acknowledgeCommissionedCard(joined, installed, { now: 40 }).flow;
  assert.equal(commissioningShouldSuppressConnectOverlay(joined), true);
  assert.equal(commissioningShouldSuppressConnectOverlay(acknowledged), false);
});

test('a preserve-in-place install still reports preserved and never a station address', () => {
  const next = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: 'install-current-release', strategy: 'preserve-in-place',
    compatibilityVerified: true, routineUpdate: true,
    projectRecord, projectRevision: 7, flowId: 'flow-postflash-preserve-1', now: 10,
  }), { ...installed, postFlashNetwork: { state: 'station', stationIp: '10.0.0.42' } }, { now: 20 });
  assert.equal(next.networkState, 'preserved');
  assert.equal(next.stationHost, '');
});


test('direct setup-joined discovery does not wait for the AP watchdog', async () => {
  const { planCommissioningReconnectAttempt } = await import('./cardCommissioningFlow.js');
  const flow = { stage: 'set-up-card', networkState: 'setup-joined' };
  assert.equal(planCommissioningReconnectAttempt(flow, {}, { direct: true }).state, 'retry');
  assert.equal(planCommissioningReconnectAttempt(flow, {}, {}).state, 'inactive');
});

test('a stalled reconnect callback has a bounded wait and supports cleanup', async () => {
  const { waitForCommissioningReconnect } = await import('./cardCommissioningFlow.js');
  const pending = () => new Promise(() => {});
  assert.equal(await waitForCommissioningReconnect(pending, { timeoutMs: 5 }), 'timeout');
  const controller = new AbortController();
  const cancelled = waitForCommissioningReconnect(pending, { timeoutMs: 60000, signal: controller.signal });
  controller.abort();
  assert.equal(await cancelled, 'cancelled');
});

test('ordinary reconnect does not replace the exact station handoff owner', async () => {
  const { planCommissioningReconnectAttempt } = await import('./cardCommissioningFlow.js');
  const flow = completeCardInstall(beginCardCommissioning({
    source: 'web-serial', operation: installed.operation, strategy: 'clean-recovery',
    projectRecord, projectRevision: 7, flowId: 'flow-usb-handoff-123456', now: 10,
  }), { ...installed, postFlashNetwork: { state: 'station', stationIp: '192.168.18.70' } }, { now: 20 });
  const link = {
    host: '192.168.18.70', handoffFlowId: flow.flowId,
    handoffCorrelation: { host: '192.168.18.70', expectedCardId: flow.expectedCard.id,
      expectedFirmwareVersion: flow.expectedCard.firmwareVersion, expectedBuildId: flow.expectedCard.buildId },
  };
  assert.deepEqual(planCommissioningReconnectAttempt(flow, link, { attempt: 1 }), {
    state: 'inactive', reason: 'station-handoff-active', attempts: 1,
  });

  test('reconnect prefers the paired station IP to an unresolved local name', () => {
    const hosts = commissioningReconnectHosts(null, { host: 'lightweaver.local' }, {
      storedHost: 'lightweaver.local', pairedAddress: '192.168.18.50',
    });
    assert.deepEqual(hosts.slice(0, 2), ['192.168.18.50', 'lightweaver.local']);
    assert.equal(commissioningReconnectHost(null, { host: '192.168.18.90' }, {
      storedHost: 'lightweaver.local',
    }), '192.168.18.90');
    assert.equal(commissioningReconnectHost(null, { host: 'lightweaver.local' }, {
      storedHost: '192.168.18.91',
    }), '192.168.18.91');
  });
  assert.equal(planCommissioningReconnectAttempt(flow, { ...link, handoffFlowId: 'another-flow' }, { attempt: 1 }).state, 'retry');
});
