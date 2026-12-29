import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adoptedProjectName, controlPinsFromCardReport, guardedResolutionRun, LOOKS_UNREADABLE_MESSAGE, projectSwitchSaveFailureMessage, reconstructInstalledCardState, resolvedMatchKey } from './cardProjectAdoption.js';
import { CARD_READ_RETRY, CardPushError } from './cardPushClient.js';
import { readCardPatternsFromCard, MAX_CARD_PATTERNS_RESPONSE_BYTES } from './cardLiveControl.js';

// The bench card's own /api/patterns answer (1.2.6, 2026-11-23): six looks,
// 9,066 bytes — over the 8 KiB control bound that made L1.
const BENCH_PATTERNS_TEXT = readFileSync(new URL('./fixtures/real-card-bench-2026-11-23-patterns.json', import.meta.url), 'utf8');
const SIX_LOOKS = JSON.parse(BENCH_PATTERNS_TEXT).patterns;
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { createDefaultProject, defaultStandaloneController } from './projectModel.js';
import { recoveredProjectFromCardParts } from './cardPickup.js';
import { automaticPickupCurrent, holdCardPickup } from './cardPicker.js';
import { compileWiring } from './wiringCompiler.js';
import { cardSectionDifference } from './cardSectionSync.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { sampleNativeColorJourneyPixel } from './colorJourneyNative.js';
import { renderPatternLabRecipeFrame } from './patternLabPatternAdapter.js';
import { applyPatternLabHandoff, createPatternLabHandoff } from './patternLabHandoff.js';
import { classifyPatternLabCompatibility } from './patternLabCompatibility.js';
import { recipeFromLook } from './patternLabFromLook.js';
import { projectSkeletonFromCardStatus } from './discoveryCommit.js';
import { applySavedLookToPatchBoard, deriveSectionTargets } from './sectionLookModel.js';

const CARD_ID = 'lw-adoption-test-card';
const FIRMWARE_VERSION = '1.0.0';
const BUILD_ID = 'b'.repeat(40);
const BOOT_ID = 'boot-adoption-1';
const INSTALLED_PROJECT_ID = 'proj-installed';

function project(id, name) {
  const created = createDefaultProject();
  created.id = id;
  created.name = name;
  created.layout.starterPending = false;
  return created;
}

const installedProject = project(INSTALLED_PROJECT_ID, 'Installed piece');
const installedFingerprint = cardProjectFingerprint(installedProject);

function statusEnvelope(overrides = {}) {
  return {
    app: 'Lightweaver',
    provisioningContractVersion: 1,
    cardId: CARD_ID,
    firmwareVersion: FIRMWARE_VERSION,
    buildId: BUILD_ID,
    bootId: BOOT_ID,
    runtimePhase: 'ready',
    knownGoodProject: true,
    commandReady: true,
    outputReady: true,
    projectId: INSTALLED_PROJECT_ID,
    ...overrides,
  };
}

function projectEvidence(overrides = {}) {
  return {
    cardId: CARD_ID,
    firmwareVersion: FIRMWARE_VERSION,
    buildId: BUILD_ID,
    projectId: INSTALLED_PROJECT_ID,
    projectRevision: 3,
    projectFingerprint: installedFingerprint,
    ...overrides,
  };
}

function cardLinkState(overrides = {}) {
  return {
    state: 'connected-direct',
    transport: 'direct',
    host: 'lightweaver.local',
    card: { id: CARD_ID, firmwareVersion: FIRMWARE_VERSION, buildId: BUILD_ID },
    readiness: statusEnvelope(),
    validatedBootId: BOOT_ID,
    operationGeneration: 0,
    revalidationGeneration: 0,
    ...overrides,
  };
}

// A deps bundle whose IO and actions record every call, mirroring the shape
// CardOverview and CardActionsProvider inject. Tests mutate the returned
// handles to model drift, in-flight runs, and failing sources.
function makeDeps({
  currentProject = project('current-open-project', 'Work in progress'),
  browserProjects = [{ id: 'rec-1', project: installedProject }],
  readiness = statusEnvelope(),
} = {}) {
  const reports = [];
  const calls = {
    save: 0, replace: 0, association: 0, verified: 0, openPatterns: 0,
    requestProbe: 0, cleared: 0, issued: [], appliedParts: [],
  };
  const flight = {
    inFlight: { current: false },
    pendingProbe: { current: null },
    probeSignature: { current: '' },
  };
  const context = {
    ready: true,
    cardLink: cardLinkState({ readiness }),
    cardHost: 'lightweaver.local',
    currentProject,
    projectGeneration: 7,
    activeCloudProjects: [],
    browserProjects,
  };
  const latest = {
    ready: true,
    cardLink: context.cardLink,
    currentProject: context.currentProject,
    projectGeneration: context.projectGeneration,
    browserProjects,
  };
  const deps = {
    context,
    getLatestContext: () => latest,
    getSharedCardLink: () => latest.cardLink,
    isCardLinkConnected: () => true,
    io: {
      readCardProjectEvidence: async () => projectEvidence(),
      readCardStatusEnvelope: async () => statusEnvelope(),
      loadProductionJobIndex: async () => ({ jobs: [] }),
      loadProductionJobFromIndexEntry: async () => null,
      readCloudProject: null,
      readBrowserProjects: () => browserProjects,
      readCardPatternsFromCard: async () => ({ currentId: 'fire', currentIndex: 0, patterns: [{ id: 'fire', label: 'Fire' }] }),
      patternReadRetry: { intervalMs: 0 },
      readCardZonesFromCard: async () => null,
    },
    actions: {
      replaceProject: async () => {
        calls.replace += 1;
        return { ok: true, marker: { generation: 8, revision: 0 } };
      },
      saveBeforeCardProjectSwitch: async () => {
        calls.save += 1;
        return {
          ok: true,
          destination: 'browser',
          snapshot: { project: currentProject, marker: { generation: 7, revision: 4 }, remoteId: '' },
        };
      },
      isProjectSwitchSnapshotCurrent: () => true,
      openMatchingCardProject: async () => ({ ok: true }),
      onMatchedProjectLoaded: async () => {
        calls.association += 1;
        return { ok: true };
      },
      onMatchedProjectVerified: () => {
        calls.verified += 1;
        return { ok: true };
      },
      applyCardParts: async (parts, status) => {
        calls.appliedParts.push({ parts, status });
        return { ok: true };
      },
    },
    authorization: {
      clearCardEditAuthorization: () => { calls.cleared += 1; },
      issueCardEditAuthorization: binding => {
        calls.issued.push(binding);
        return { binding };
      },
      issueSignedProductionCardEditAuthorization: binding => {
        calls.issued.push(binding);
        return { binding };
      },
      clearAbandonedCardEditIntent: () => {},
      getCardEditIntent: () => '',
    },
    ui: {
      report: state => reports.push(state),
      openPatterns: () => { calls.openPatterns += 1; },
    },
    flight,
    requestProbe: () => { calls.requestProbe += 1; },
  };
  return { deps, reports, calls, flight, context, latest };
}

test('a failed switch names the unsaved copy and tells the worker where to continue', () => {
  assert.match(projectSwitchSaveFailureMessage('library-full'), /browser library is full.*On this device.*make room/i);
  assert.equal(projectSwitchSaveFailureMessage('browser-recovery-failed'),
    'Studio couldn’t back up your open project in this browser. Free up browser storage and try again.');
  assert.equal(projectSwitchSaveFailureMessage('browser-library-failed'),
    'Studio couldn’t save the open project in this browser. Check browser storage and try again.');
  assert.equal(projectSwitchSaveFailureMessage('browser-library-mismatch'),
    'Studio couldn’t confirm which project was saved in this browser. Your project is still open. Check Projects before switching.');
  assert.equal(projectSwitchSaveFailureMessage('offline'),
    'You’re offline. Your project is still open in Studio. Reconnect to the internet and save it online before switching.');
  assert.equal(projectSwitchSaveFailureMessage('conflict'),
    'Your edits differ from the online version. In Projects, open Online library to choose which copy to keep.');
  assert.equal(projectSwitchSaveFailureMessage('association-handoff-failed'),
    'Saving is paused because Studio couldn’t confirm where to save this project. Check browser storage and try again, or open another project.');
  assert.equal(projectSwitchSaveFailureMessage('unknown'),
    'Studio couldn’t confirm the save. Your project is still open. Save it before switching.');
});

test('probe strategy publishes an exact-match offer and replaces nothing', async () => {
  const { deps, reports, calls } = makeDeps();
  await guardedResolutionRun(deps, { strategy: 'probe' });
  const last = reports.at(-1);
  assert.equal(last.status, 'offer');
  assert.equal(last.selectionKey, 'browser:rec-1');
  assert.equal(last.message, 'This copy matches the card. Studio saves your open project before opening this copy in Patterns.');
  assert.equal(last.matchLabel, 'Installed piece · saved in this browser · ID rec-1');
  assert.equal(calls.save, 0);
  assert.equal(calls.replace, 0);
  assert.equal(calls.openPatterns, 0);
  assert.equal(calls.issued.length, 0);
});

test('a match with the open project does not promise a save or a switch', async () => {
  const { deps, reports, calls } = makeDeps({ currentProject: installedProject });
  await guardedResolutionRun(deps, { strategy: 'probe' });
  const last = reports.at(-1);
  assert.equal(last.status, 'offer');
  assert.equal(last.matchLabel, 'Installed piece · open in Studio');
  assert.equal(last.message, 'The open project matches this card. Open Patterns to work on it.');
  assert.equal(calls.save, 0);
  assert.equal(calls.replace, 0);
  assert.equal(calls.openPatterns, 0);
});

test('resolved strategy runs save barrier, replacement, association, verification, and opens Patterns', async () => {
  const { deps, calls } = makeDeps();
  await guardedResolutionRun(deps, { strategy: 'resolved', selectionKey: 'browser:rec-1' });
  assert.deepEqual(
    { save: calls.save, replace: calls.replace, association: calls.association, verified: calls.verified, openPatterns: calls.openPatterns },
    { save: 1, replace: 1, association: 1, verified: 1, openPatterns: 1 },
  );
  assert.equal(calls.issued.length, 1);
});

test('loading the selected browser copy still works when cloud metadata resolves to another exact copy', async () => {
  const { deps, context, calls, reports } = makeDeps();
  context.activeCloudProjects = [{ id: 'remote', embeddedProjectId: installedProject.id }];
  deps.io.readCloudProject = async () => ({ document: installedProject, revision: 3 });
  await guardedResolutionRun(deps, { strategy: 'probe' });
  assert.equal(reports.at(-1).selectionKey, 'cloud:remote:3');
  assert.equal(reports.at(-1).matchLabel, 'Installed piece · saved online · version 3 · ID remote');
  await guardedResolutionRun(deps, { strategy: 'resolved', selectionKey: 'browser:rec-1' });
  assert.equal(calls.replace, 1, reports.at(-1).message);
  assert.equal(calls.save, 1);
  assert.equal(calls.verified, 1);
  assert.equal(calls.openPatterns, 1);
});

test('a missing selected browser copy cannot fall back to an exact online copy', async () => {
  const { deps, context, calls, reports } = makeDeps();
  context.activeCloudProjects = [{ id: 'remote', embeddedProjectId: installedProject.id }];
  deps.io.readCloudProject = async () => ({ document: installedProject, revision: 3 });
  deps.io.readBrowserProjects = () => [];
  await guardedResolutionRun(deps, { strategy: 'resolved', selectionKey: 'browser:rec-1' });
  assert.equal(reports.at(-1).status, 'error');
  assert.equal(calls.save, 0);
  assert.equal(calls.replace, 0);
  assert.equal(calls.openPatterns, 0);
});

test('authorization binds the installed project id from the STATUS envelope, not firmware-info', async () => {
  // The card-link readiness envelope carries `projectId`; the firmware-info
  // evidence carries the same id under `piece`. The issued binding must come
  // from the status envelope, because that is the payload Patterns can see.
  const { deps, calls } = makeDeps();
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  const binding = calls.issued[0];
  assert.equal(binding.installedProjectId, INSTALLED_PROJECT_ID);
  assert.equal(binding.cardId, CARD_ID);
  assert.equal(binding.bootId, BOOT_ID);
  assert.equal(binding.installedProjectFingerprint, installedFingerprint);
  assert.equal(binding.studioProjectId, INSTALLED_PROJECT_ID);
  // A replacement bumps the workspace generation; the grant binds the new one.
  assert.equal(binding.projectGeneration, 8);
});

test('a status envelope without an installed project id refuses authorization by name', async () => {
  const readiness = statusEnvelope({ projectId: '' });
  delete readiness.projectId;
  const { deps, reports, calls } = makeDeps({
    // Open project IS the installed project, so the machine reaches the
    // authorization step without any replacement masking the error copy.
    currentProject: installedProject,
    readiness,
  });
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  const last = reports.at(-1);
  assert.equal(last.status, 'error');
  assert.match(last.message, /does not identify the installed project/);
  assert.equal(calls.openPatterns, 0);
  assert.equal(calls.issued.length, 0);
});

test('a current-source match authorizes against the live generation and opens Patterns without saving', async () => {
  const { deps, calls } = makeDeps({ currentProject: installedProject });
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  assert.equal(calls.save, 0);
  assert.equal(calls.replace, 0);
  assert.equal(calls.openPatterns, 1);
  assert.equal(calls.issued[0].projectGeneration, 7);
});

for (const [name, mutate] of Object.entries({
  'card id': link => { link.card = { ...link.card, id: 'lw-different-card' }; },
  'firmware version': link => { link.card = { ...link.card, firmwareVersion: '9.9.9' }; },
  'boot id': link => { link.validatedBootId = 'boot-after-restart'; },
})) {
  test(`context drift mid-resolution (${name} changed) refuses and replaces nothing`, async () => {
    const { deps, reports, calls, latest } = makeDeps();
    const readEvidence = deps.io.readCardProjectEvidence;
    let reads = 0;
    deps.io.readCardProjectEvidence = async (...args) => {
      reads += 1;
      if (reads === 1) {
        // The card changes underneath the run after the first snapshot.
        const drifted = cardLinkState();
        mutate(drifted);
        latest.cardLink = drifted;
      }
      return readEvidence(...args);
    };
    await guardedResolutionRun(deps, { strategy: 'resolved' });
    const last = reports.at(-1);
    assert.equal(last.status, 'error');
    assert.equal(last.message, 'The card connection or the open project changed during the check. Studio kept your open project.');
    assert.equal(calls.replace, 0);
    assert.equal(calls.openPatterns, 0);
  });
}

test('installed-project evidence drift between snapshots refuses and replaces nothing', async () => {
  const { deps, reports, calls } = makeDeps();
  let reads = 0;
  deps.io.readCardProjectEvidence = async () => {
    reads += 1;
    return reads === 1
      ? projectEvidence()
      : projectEvidence({ projectRevision: 4 });
  };
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  const last = reports.at(-1);
  assert.equal(last.status, 'error');
  assert.equal(last.message, 'The project on the card changed during the check. Studio kept your open project.');
  assert.equal(calls.replace, 0);
});

test('a shared card link that lost its connection refuses the run', async () => {
  const { deps, reports, calls } = makeDeps();
  deps.getSharedCardLink = () => cardLinkState({ state: 'reconnecting' });
  deps.isCardLinkConnected = link => link.state === 'connected-direct';
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  assert.equal(reports.at(-1).status, 'error');
  assert.equal(reports.at(-1).message, 'The card connection or the open project changed during the check. Studio kept your open project.');
  assert.equal(calls.replace, 0);
});

test('single-flight: a run while one is in flight returns without touching the card', async () => {
  const { deps, reports, calls, flight } = makeDeps();
  flight.inFlight.current = true;
  let evidenceReads = 0;
  deps.io.readCardProjectEvidence = async () => { evidenceReads += 1; return projectEvidence(); };

  await guardedResolutionRun(deps, { strategy: 'resolved' });
  assert.equal(reports.length, 0);
  assert.equal(evidenceReads, 0);
  assert.equal(flight.pendingProbe.current, null);

  await guardedResolutionRun(deps, { strategy: 'probe', probeSignature: 'sig-queued' });
  assert.deepEqual(flight.pendingProbe.current, { probeOnly: true, autoIntent: '', probeSignature: 'sig-queued' });
  assert.equal(calls.save, 0);
});

test('a queued probe with a new signature re-arms exactly one background probe after the run', async () => {
  const { deps, calls, flight } = makeDeps();
  flight.pendingProbe.current = { probeOnly: true, autoIntent: '', probeSignature: 'sig-newer' };
  await guardedResolutionRun(deps, { strategy: 'probe', probeSignature: 'sig-current' });
  assert.equal(calls.requestProbe, 1);
  assert.equal(flight.pendingProbe.current, null);
  assert.equal(flight.inFlight.current, false);
});

test('a not-ready context is a no-op', async () => {
  const { deps, reports, calls, context } = makeDeps();
  context.ready = false;
  await guardedResolutionRun(deps, { strategy: 'resolved' });
  assert.equal(reports.length, 0);
  assert.equal(calls.save, 0);
});

test('reconstruct strategy rebuilds looks, playlist, and startup state from the card readback', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = async () => ({
    currentId: 'fire',
    patterns: [
      { id: 'aurora', label: 'Aurora', zones: [{ id: 'strip-1', patternId: 'aurora' }] },
      { id: 'fire', label: 'Fire', zones: [{ id: 'strip-1', patternId: 'fire' }] },
    ],
  });
  deps.io.readCardZonesFromCard = async () => ({
    startupPatternId: 'aurora',
    zones: [{ id: 'strip-1', patternId: 'aurora', brightness: 0.72 }],
  });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  assert.equal(calls.appliedParts.length, 1);
  const controller = calls.appliedParts[0].parts.devices.standaloneController;
  assert.equal(controller.activeLookId, 'card-fire');
  assert.deepEqual(controller.looks.map(look => look.id), ['card-aurora', 'card-fire']);
  assert.deepEqual(controller.playlist.map(item => item.lookId), ['card-aurora', 'card-fire']);
  assert.equal(controller.defaultLook.patternId, 'aurora');
  assert.equal(controller.defaultLook.brightness, 0.72);
  assert.equal(calls.appliedParts[0].status.cardId, CARD_ID);
  // Defect C1b: the reconstruction marks itself so ProjectsPanel never
  // describes it as a complete backup (projectCopyLabel.js's projectCopyKind
  // is the one place this marker is read back into a display label).
  const { origin } = calls.appliedParts[0].parts;
  assert.equal(origin.kind, 'card-partial');
  assert.equal(origin.cardId, CARD_ID);
  assert.equal(typeof origin.at, 'number');
});

function deferredReply() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('opening a saved artwork during automatic startup retires late card reconstruction or a matched copy', async () => {
  for (const strategy of ['reconstruct', 'resolved']) {
    const { deps, calls, context } = makeDeps();
    const reply = deferredReply();
    const reading = deferredReply();
    const isCurrent = automaticPickupCurrent(context.cardLink);
    if (strategy === 'reconstruct') {
      deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 16, pixels: 30 }] });
      deps.io.readCardPatternsFromCard = () => { reading.resolve(); return reply.promise; };
    } else {
      deps.io.readCardProjectEvidence = () => { reading.resolve(); return reply.promise; };
    }
    const pickup = guardedResolutionRun(deps, { strategy, isCurrent });
    await reading.promise;
    const release = holdCardPickup(CARD_ID);
    release();
    reply.resolve(strategy === 'resolved' ? projectEvidence() : { patterns: [{ id: 'fire', label: 'Fire' }] });
    await pickup;
    assert.equal(calls.appliedParts.length, 0, strategy);
    assert.equal(calls.replace + calls.association + calls.save + calls.openPatterns + calls.issued.length, 0, strategy);
  }
});

test('a saved browser match rechecks automatic pickup at the moment of replacement', async () => {
  const { deps, calls } = makeDeps();
  let current = true;
  deps.actions.replaceProject = async (_, options) => {
    current = false;
    if (options.canApply?.() === false) return { ok: false, reason: 'cancelled' };
    calls.replace++;
    return { ok: true };
  };
  await guardedResolutionRun(deps, { strategy: 'resolved', isCurrent: () => current });
  assert.equal(calls.save, 1);
  assert.equal(calls.replace + calls.association + calls.issued.length, 0);
});

test('reconstruct ignores a delayed status after card, boot, or new-project context changes', async () => {
  const changes = [
    ['card switch', latest => {
      latest.cardLink = cardLinkState({
        host: 'other-card.local',
        card: { id: 'other-card', firmwareVersion: FIRMWARE_VERSION, buildId: BUILD_ID },
        validatedBootId: 'other-boot',
        readiness: statusEnvelope({ cardId: 'other-card', bootId: 'other-boot' }),
      });
    }],
    ['card reboot', latest => {
      latest.cardLink = cardLinkState({
        validatedBootId: 'boot-after-restart',
        readiness: statusEnvelope({ bootId: 'boot-after-restart' }),
      });
    }],
    ['new project', latest => {
      latest.currentProject = project('new-work', 'New work');
      latest.projectGeneration += 1;
    }],
  ];
  for (const [label, changeContext] of changes) {
    const { deps, calls, latest } = makeDeps();
    const statusReply = deferredReply();
    let statusPublished = 0;
    deps.io.readCardStatusEnvelope = () => statusReply.promise;
    const run = guardedResolutionRun(deps, {
      strategy: 'reconstruct',
      isCurrent: () => true,
      projectMarker: { generation: 7, revision: 4 },
      isProjectLifecycleMarkerCurrent: () => true,
      onStatus: () => { statusPublished += 1; },
    });

    changeContext(latest);
    statusReply.resolve(statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] }));

    const result = await run;
    assert.equal(result.ok, false, label);
    assert.equal(result.reason, 'cancelled', label);
    assert.equal(statusPublished, 0, label);
    assert.equal(calls.appliedParts.length, 0, label);
  }
});

test('reconstruct does not apply delayed patterns and zones after an edit to the open project', async () => {
  const { deps, calls } = makeDeps();
  const patternsReply = deferredReply();
  const zonesReply = deferredReply();
  let lifecycleMarkerCurrent = true;
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = () => patternsReply.promise;
  deps.io.readCardZonesFromCard = () => zonesReply.promise;
  const run = guardedResolutionRun(deps, {
    strategy: 'reconstruct',
    isCurrent: () => true,
    projectMarker: { generation: 7, revision: 4 },
    isProjectLifecycleMarkerCurrent: () => lifecycleMarkerCurrent,
  });
  await new Promise(resolve => setImmediate(resolve));
  lifecycleMarkerCurrent = false; // e.g. a name/look edit after the owner started adoption
  patternsReply.resolve({ patterns: [] });
  zonesReply.resolve({ zones: [] });

  const result = await run;
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cancelled');
  assert.equal(calls.appliedParts.length, 0);
});

test('reconstruct drops readback when the same card reports a different installed project', async () => {
  const { deps, calls, latest } = makeDeps();
  const patternsReply = deferredReply();
  const zonesReply = deferredReply();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = () => patternsReply.promise;
  deps.io.readCardZonesFromCard = () => zonesReply.promise;
  const run = guardedResolutionRun(deps, { strategy: 'reconstruct' });
  await new Promise(resolve => setImmediate(resolve));
  latest.cardLink = cardLinkState({
    readiness: statusEnvelope({ projectId: 'newly-installed-project', projectRevision: 4 }),
  });
  patternsReply.resolve({ patterns: [] });
  zonesReply.resolve({ zones: [] });

  const result = await run;
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cancelled');
  assert.equal(calls.appliedParts.length, 0);
});

test('reconstruct saves editable work and re-reads the exact card project before it applies', async () => {
  const { deps, calls } = makeDeps();
  let reads = 0;
  deps.io.readCardStatusEnvelope = async () => {
    reads += 1;
    return statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  };
  const apply = deps.actions.applyCardParts;
  deps.actions.applyCardParts = (parts, status, { canApply }) => {
    assert.equal(calls.save, 1);
    assert.equal(reads, 2);
    assert.equal(canApply(), true);
    return apply(parts, status);
  };

  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct', preserveCurrentProject: true });
  assert.equal(result.ok, true);
  assert.equal(calls.appliedParts.length, 1);
});

test('reconstruct preserves the outgoing workspace if the save fails or the workspace or live project changes', async () => {
  for (const failure of ['save failed', 'workspace changed', 'installed revision changed']) {
    const { deps, calls } = makeDeps();
    let reads = 0;
    deps.io.readCardStatusEnvelope = async () => {
      reads += 1;
      return statusEnvelope({
        outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
        ...(reads === 2 && failure === 'installed revision changed' ? { projectRevision: 10 } : {}),
      });
    };
    if (failure === 'save failed') deps.actions.saveBeforeCardProjectSwitch = async () => ({ ok: false, reason: 'browser-library-failed' });
    if (failure === 'workspace changed') deps.actions.isProjectSwitchSnapshotCurrent = () => false;
    const result = await guardedResolutionRun(deps, { strategy: 'reconstruct', preserveCurrentProject: true });
    assert.equal(result.ok, false, failure);
    assert.equal(result.reason, failure === 'save failed' ? 'save-before-adoption' : 'cancelled', failure);
    assert.equal(calls.appliedParts.length, 0, failure);
  }
});

test('reconstruct rejects a disconnected shared link after its card identity is cleared', async () => {
  const { deps, calls } = makeDeps();
  deps.getSharedCardLink = () => ({ state: 'disconnected', card: null, readiness: null });
  deps.isCardLinkConnected = link => link.state === 'connected-direct' || link.state === 'connected-bridge';
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });

  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cancelled');
  assert.equal(calls.appliedParts.length, 0);
});

test('reconstruct drops readback after its owning Setup surface unmounts', async () => {
  const { deps, calls } = makeDeps();
  const patternsReply = deferredReply();
  const zonesReply = deferredReply();
  let active = true;
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = () => patternsReply.promise;
  deps.io.readCardZonesFromCard = () => zonesReply.promise;
  const run = guardedResolutionRun(deps, { strategy: 'reconstruct', isCurrent: () => active });
  await new Promise(resolve => setImmediate(resolve));
  active = false;
  patternsReply.resolve({ patterns: [] });
  zonesReply.resolve({ zones: [] });

  const result = await run;
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cancelled');
  assert.equal(calls.appliedParts.length, 0);
});

test('card reconstruction preserves saved section appearances and pattern ids through repeated exports', () => {
  const output = {
    id: 'one-output', pin: 18, pixels: 41,
    segments: [
      { id: 'run-first', count: 14, direction: 'forward' },
      { id: 'run-middle', count: 14, direction: 'forward' },
      { id: 'run-last', count: 13, direction: 'forward' },
    ],
  };
  const skeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: [output] }));
  const patterns = {
    currentId: 'combo-three-colors',
    patterns: [
      { id: 'combo-three-colors', label: 'Three colors', zones: [
        { id: 'strip-1', patternId: 'fire', brightness: 0.4, ranges: [{ start: 0, count: 14 }] },
        { id: 'strip-2', patternId: 'ocean', brightness: 0.6, ranges: [{ start: 14, count: 14 }] },
        { id: 'strip-3', patternId: 'plasma', brightness: 0.8, ranges: [{ start: 28, count: 13 }] },
      ] },
      { id: 'combo-aurora-30', label: 'Aurora — steady 30%', brightness: 1, zones: [
        { id: 'strip-1', patternId: 'aurora', brightness: 0.3, ranges: [{ start: 0, count: 41 }] },
      ] },
    ],
  };
  const zones = { startupPatternId: 'combo-three-colors', zones: patterns.patterns[0].zones };
  const first = reconstructInstalledCardState({ skeleton, patterns, zones });
  const controller = first.devices.standaloneController;
  assert.deepEqual(Object.keys(controller.looks[0].sectionLooks), ['patch-strip-1', 'patch-strip-2', 'patch-strip-3']);
  assert.deepEqual(Object.values(controller.looks[0].sectionLooks).map(look => look.brightness), [0.4, 0.6, 0.8]);
  assert.deepEqual(Object.keys(controller.looks[1].sectionLooks), ['patch-strip-1', 'patch-strip-2', 'patch-strip-3']);
  assert.deepEqual(Object.values(controller.looks[1].sectionLooks).map(look => look.brightness), [0.3, 0.3, 0.3]);
  const applied = applySavedLookToPatchBoard({ patchBoard: first.patchBoard, strips: first.strips, savedLook: controller.looks[0] });
  assert.deepEqual(applied.patches.map(patch => patch.playback.patternId), ['fire', 'ocean', 'plasma']);
  assert.deepEqual(applied.patches.map(patch => patch.playback.brightness), [0.4, 0.6, 0.8]);

  const exportProject = adopted => buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: adopted.strips,
    patchBoard: adopted.patchBoard, wiring: adopted.wiring,
    standaloneController: adopted.devices.standaloneController,
  });
  let exported = exportProject(first);
  for (let cycle = 0; cycle < 2; cycle += 1) {
    assert.deepEqual(exported.config.looks.map(look => look.id), ['combo-three-colors', 'combo-aurora-30']);
    assert.deepEqual(exported.config.looks[0].zones.map(zone => [zone.patternId, zone.brightness]), [
      ['fire', 0.4], ['ocean', 0.6], ['plasma', 0.8],
    ]);
    assert.deepEqual(exported.config.looks[1].zones.map(zone => [zone.patternId, zone.brightness]), [
      ['aurora', 0.3], ['aurora', 0.3], ['aurora', 0.3],
    ]);
    const nextSkeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: exported.config.led.outputs }));
    const next = reconstructInstalledCardState({
      skeleton: nextSkeleton,
      patterns: { currentId: exported.config.startupPatternId, patterns: exported.config.looks },
      zones: { startupPatternId: exported.config.startupPatternId, zones: exported.config.zones },
    });
    exported = exportProject(next);
  }
});

test('a look id already grown by old Studio builds stops growing through open-and-save round trips', () => {
  // Adrian's real card (lw-b0fe81f61b44, 2026-11-23 and 2026-11-24 snapshots)
  // holds this id: created around 2026-05-31 and re-wrapped by builds before
  // the 2026-09-28 prefix fix. The current open/save path must keep it exactly.
  const grownId = 'combo-combo-combo-1780274480570-1';
  const output = { id: 'one-output', pin: 18, pixels: 41, segments: [{ id: 'run-all', count: 41, direction: 'forward' }] };
  const skeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: [output] }));
  const zonesFor = patternId => [{ id: 'strip-1', patternId, brightness: 0.5, ranges: [{ start: 0, count: 41 }] }];
  const patterns = {
    currentId: grownId,
    patterns: [
      { id: grownId, label: 'Old look', zones: zonesFor('ocean') },
      { id: 'combo-sparkle', label: 'Sparkle', zones: zonesFor('sparkle') },
    ],
  };
  const exportProject = adopted => buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: adopted.strips,
    patchBoard: adopted.patchBoard, wiring: adopted.wiring,
    standaloneController: adopted.devices.standaloneController,
  });
  let adopted = reconstructInstalledCardState({ skeleton, patterns, zones: { startupPatternId: grownId, zones: patterns.patterns[0].zones } });
  for (let cycle = 0; cycle < 3; cycle += 1) {
    const exported = exportProject(adopted);
    assert.deepEqual(exported.config.looks.map(look => look.id), [grownId, 'combo-sparkle'], `cycle ${cycle}`);
    assert.equal(exported.config.startupPatternId, grownId, `cycle ${cycle}`);
    adopted = reconstructInstalledCardState({
      skeleton: projectSkeletonFromCardStatus(statusEnvelope({ outputs: exported.config.led.outputs })),
      patterns: { currentId: exported.config.startupPatternId, patterns: exported.config.looks },
      zones: { startupPatternId: exported.config.startupPatternId, zones: exported.config.zones },
    });
  }
});

test('card reconstruction hydrates current section playback from live zones without changing saved looks', () => {
  const counts = [11, 5, 10, 10, 5];
  const output = {
    id: 'one-output', pin: 18, pixels: 41,
    segments: counts.map((count, index) => ({ id: `run-strip-${index + 1}`, count, direction: 'forward' })),
  };
  const skeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: [output] }));
  const ids = counts.map((_, index) => `strip-${index + 1}`);
  const ranges = counts.map((count, index) => ({ start: counts.slice(0, index).reduce((sum, next) => sum + next, 0), count }));
  const livePatterns = ['aurora', 'ripple', 'sparkle', 'lava', 'sparkle'];
  const savedAllSparkle = ids.map((id, index) => ({
    id, label: `Strip ${index + 1}`, patternId: 'sparkle', ranges: [ranges[index]],
  }));
  const installedZones = ids.map((id, index) => ({
    ...savedAllSparkle[index], patternId: livePatterns[index], brightness: 0.5 + index / 10,
  }));
  const adopted = reconstructInstalledCardState({
    skeleton,
    patterns: { currentId: 'lightweaver-section-layout', patterns: [
      { id: 'lightweaver-section-layout', label: 'Current sections', zones: savedAllSparkle },
      { id: 'saved-inactive', label: 'Saved inactive look', zones: savedAllSparkle },
    ] },
    zones: { startupPatternId: 'lightweaver-section-layout', zones: installedZones },
  });
  const controller = adopted.devices.standaloneController;
  const active = controller.looks.find(look => look.id === controller.activeLookId);
  const inactive = controller.looks.find(look => look.id === 'card-saved-inactive');
  assert.equal(controller.activeLookId, 'card-lightweaver-section-layout');
  const currentSections = deriveSectionTargets({ strips: adopted.strips, patchBoard: adopted.patchBoard, wiring: adopted.wiring })
    .filter(target => target.kind === 'section');
  assert.deepEqual(currentSections.map(target => target.look.patternId), livePatterns);
  assert.deepEqual(currentSections.map(target => target.look.brightness), [0.5, 0.6, 0.7, 0.8, 0.9]);
  assert.deepEqual(ids.map(id => active.sectionLooks[`patch-${id}`].patternId), ids.map(() => 'sparkle'));
  assert.deepEqual(ids.map(id => inactive.sectionLooks[`patch-${id}`].patternId), ids.map(() => 'sparkle'));
});

test('reconstructed sections keep the card zone identities when a segment has a different id', () => {
  const counts = [11, 5, 10, 10, 5];
  const output = {
    id: 'out1', pin: 18, pixels: 41,
    segments: counts.map((count, index) => ({
      id: index === 0 ? 'bench-18-full' : `run-strip-${index + 1}`,
      count, direction: 'forward',
    })),
  };
  const installedZones = counts.map((count, index) => ({
    id: `strip-${index + 1}`, patternId: 'aurora',
    ranges: [{ start: counts.slice(0, index).reduce((total, next) => total + next, 0), count }],
  }));
  const skeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: [output] }));
  const adopted = reconstructInstalledCardState({
    skeleton,
    patterns: { currentId: 'aurora', patterns: [{ id: 'aurora', label: 'Aurora', zones: installedZones }] },
    zones: { startupPatternId: 'aurora', zones: installedZones },
  });
  assert.deepEqual(adopted.strips.map(strip => strip.id), installedZones.map(zone => zone.id));
  assert.deepEqual(adopted.wiring.runs.map(run => run.id), output.segments.map(segment => segment.id));
  assert.deepEqual(adopted.patchBoard.patches.map(patch => patch.id), installedZones.map(zone => `patch-${zone.id}`));
  const exported = buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: adopted.strips,
    patchBoard: adopted.patchBoard, wiring: adopted.wiring,
    standaloneController: adopted.devices.standaloneController,
  });
  assert.deepEqual(exported.config.zones.map(zone => zone.id), installedZones.map(zone => zone.id));
  assert.deepEqual(exported.config.zones.map(zone => zone.ranges), installedZones.map(zone => zone.ranges));

  const mismatchedZones = installedZones.map((zone, index) => index === 0
    ? { ...zone, ranges: [{ start: 0, count: 10 }] } : zone);
  const unaligned = reconstructInstalledCardState({ skeleton, zones: { zones: mismatchedZones } });
  assert.equal(unaligned.strips[0].id, 'bench-18-full', 'a different physical range must not be relabelled as the card zone');
});

function groupedCard() {
  const segments = [4, 2, 3, 6, 5].map((count, i) => ({
    id: `run-strip-${i + 1}`, count, direction: i === 1 ? 'reverse' : 'forward',
  }));
  const status = statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 20, segments }],
    led: { outputGammaEnabled: false, outputGammaValue: 2.3, calibration: { red: 0.9, green: 0.85, blue: 1 } },
  });
  const zones = [
    { id: 'layer-a', label: 'Branches', patternId: 'plasma', continuous: true, ranges: [{ start: 0, count: 4 }, { start: 6, count: 9 }] },
    { id: 'layer-b', label: 'Trunk', patternId: 'fire', ranges: [{ start: 15, count: 5 }] },
    { id: 'own-strip-2', label: 'Star', patternId: 'scanner', ranges: [{ start: 4, count: 2 }] },
  ];
  const patterns = {
    currentId: 'fire', startupPatternId: 'lightweaver-section-layout',
    patterns: [
      { id: 'fire', mode: 'procedural', preset: 'fire', runtimePatternId: 'fire', label: 'Fire' },
      { id: 'lightweaver-section-layout', mode: 'combo', label: 'Current sections',
        zones: zones.map(({ id, patternId }) => ({ id, patternId })) },
    ],
  };
  const input = { skeleton: projectSkeletonFromCardStatus(status), cardId: CARD_ID,
    firmwareInfo: { cardId: CARD_ID, led: { brightnessLimit: 0.26 } }, patterns, zones: { zones } };
  return { status, input, segments, zones };
}

test('one pickup restores grouped addresses, the separate startup look, and the exact LED output settings', () => {
  const { status, input, segments, zones } = groupedCard();
  const adopted = reconstructInstalledCardState(input);
  const project = recoveredProjectFromCardParts(adopted, status);
  const layout = project.layout;
  const standaloneController = defaultStandaloneController(project.devices.standaloneController);
  const compiledWiring = compileWiring({ ...layout, groups: layout.layerGroups });
  const targets = deriveSectionTargets({ ...layout, compiledWiring });
  const difference = cardSectionDifference(targets, input.zones);
  assert.equal(difference.held.length, 3);
  assert.deepEqual([difference.missing, difference.extra], [[], []]);
  assert.deepEqual(targets.slice(1).map(t => t.label), zones.map(z => z.label));
  const exportProject = controller => buildCardRuntimePackageFromProject({
    ...layout, projectId: 'test', standaloneController: controller,
  }).config;
  const config = exportProject(standaloneController);
  assert.equal(config.led.outputGammaEnabled, false);
  assert.equal(config.led.outputGammaValue, 2.3);
  assert.equal(config.led.brightnessLimit, 0.26);
  assert.deepEqual(config.led.calibration, status.led.calibration);
  assert.deepEqual(config.led.outputs[0].segments.map(s => [s.id, s.count, s.direction]), segments.map(s => [s.id, s.count, s.direction]));
  const geometry = zone => [zone.id, zone.patternId, zone.ranges, Boolean(zone.continuous)];
  assert.deepEqual(config.zones.map(geometry), zones.map(geometry));
  assert.deepEqual(config.looks.map(l => [l.id, l.mode]), [['fire', 'procedural'], ['lightweaver-section-layout', 'combo']]);
  assert.deepEqual(config.looks[1].zones.map(z => z.patternId), zones.map(z => z.patternId));
  assert.equal(config.startupPatternId, 'lightweaver-section-layout');
  const changed = defaultStandaloneController({ ...standaloneController, playlist: standaloneController.playlist.slice(1) });
  assert.equal(changed.recoveredStartup, undefined);
  const replaced = defaultStandaloneController({ ...standaloneController, playlist: standaloneController.playlist.slice(0, 1) });
  assert.equal(replaced.recoveredStartup, undefined);
});

test('recovery rejects partial, overlapping, duplicated or misaligned zones and never moves a later wiring edit', () => {
  for (const change of [
    zones => zones.pop(),
    zones => { zones[1].ranges[0] = { start: 0, count: 4 }; },
    zones => { zones[2].id = zones[0].id; },
    zones => { zones[0].ranges[1].count = 8; },
    zones => { zones[1].ranges[0].start = -1; },
    zones => { zones[0].ranges.reverse(); },
    zones => { zones[0].ranges[0].count = 1e12; },
  ]) {
    const { input, zones } = groupedCard();
    change(zones);
    const recovered = reconstructInstalledCardState(input);
    assert.equal(recovered.layerGroups, undefined);
    assert.deepEqual(recovered.wiring, input.skeleton.wiring);
  }
  const { input } = groupedCard();
  const adopted = reconstructInstalledCardState(input);
  const groups = adopted.layerGroups;
  groups[0].members = groups[0].members.slice(0, 1);
  const edited = compileWiring({ ...adopted, groups }).zones.find(zone => zone.id === 'layer-a');
  assert.deepEqual(edited.ranges, [{ start: 0, count: 4 }]);
  assert.equal(edited.continuous, undefined);
});

test('native journey card readback preserves exact phase through Lab handoff, edits, preview, and resave', async () => {
  const skeleton = {
    strips: [{ id: 'art', pixels: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }],
    wiring: {
      version: 1, locked: true, verified: true,
      outputs: [{ id: 'out1', pin: 16, runIds: ['run-art'] }],
      runs: [{ id: 'run-art', type: 'strip', source: { stripId: 'art', from: 0, to: 1 }, physicalDirection: 'source-reverse', verified: true }],
    },
  };
  const nativeRecipe = {
    version: 1, kind: 'color-journey', id: 'journey',
    journey: {
      version: 1,
      stops: [
        { color: '#ff0000', holdMs: 1_000, fadeMs: 2_000 },
        { color: '#0000ff', holdMs: 1_000, fadeMs: 2_000 },
      ],
      easing: 'smooth', loop: true, restart: 'restart', motionSpeedMs: 18_000, depth: 0.25,
      phase16: '1234abcd',
    },
  };
  const adopted = reconstructInstalledCardState({
    skeleton,
    patterns: { currentId: 'journey', patterns: [{ id: 'journey', label: 'Journey', nativeRecipe }] },
  });
  const look = adopted.devices.standaloneController.looks[0];
  assert.equal(look.patternLabRecipe.sourceLook.nativeSourcePhase16, 'abcd1234', 'preview phase is restored to logical artwork order');
  const preview = renderPatternLabRecipeFrame(look.patternLabRecipe, { strips: skeleton.strips, t: 7 }).pixels;
  assert.deepEqual(preview[0], sampleNativeColorJourneyPixel(nativeRecipe, 1, 7_000));
  assert.deepEqual(preview[1], sampleNativeColorJourneyPixel(nativeRecipe, 0, 7_000));

  const runtime = buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: skeleton.strips, wiring: skeleton.wiring,
    standaloneController: adopted.devices.standaloneController,
  });
  assert.equal(runtime.config.looks[0].nativeRecipe.journey.phase16, nativeRecipe.journey.phase16);

  const editedRecipe = recipeFromLook(look);
  editedRecipe.journey.stops[0].color = '#00ff00';
  const compatibility = classifyPatternLabCompatibility(editedRecipe, {
    metrics: { pixelCount: 2, fps: 30, operationsPerFrame: 128, stateBytes: 0, framebufferBytes: 6, nativeConfigBytes: 512, lwseqBytes: 1000, microSdBytes: 1000 },
  });
  const handoff = await createPatternLabHandoff({
    recipe: editedRecipe, compatibility, controller: adopted.devices.standaloneController,
    strips: skeleton.strips, wiring: skeleton.wiring,
  });
  const editedController = await applyPatternLabHandoff(adopted.devices.standaloneController, handoff);
  assert.equal(editedController.looks[0].nativeRecipe.journey.phase16, nativeRecipe.journey.phase16);
  assert.equal(editedController.looks[0].nativeRecipeLayoutKey, look.nativeRecipeLayoutKey);
  const edited = buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: skeleton.strips, wiring: skeleton.wiring,
    standaloneController: editedController,
  });
  assert.equal(edited.config.looks[0].nativeRecipe.journey.phase16, nativeRecipe.journey.phase16);
  assert.equal(edited.config.looks[0].nativeRecipe.journey.stops[0].color, '#00ff00', 'Lab edits replace authored journey data without discarding retained phase');
  const editedPreview = renderPatternLabRecipeFrame(editedController.looks[0].patternLabRecipe, { strips: skeleton.strips, t: 7 }).pixels;
  assert.deepEqual(editedPreview[0], sampleNativeColorJourneyPixel(edited.config.looks[0].nativeRecipe, 1, 7_000));
  assert.deepEqual(editedPreview[1], sampleNativeColorJourneyPixel(edited.config.looks[0].nativeRecipe, 0, 7_000));

  const changedStrips = structuredClone(skeleton.strips);
  changedStrips[0].pixels[1].y = 8;
  assert.throws(() => buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: changedStrips, wiring: skeleton.wiring,
    standaloneController: adopted.devices.standaloneController,
  }), /previous layout/i, 'layout edits fail closed instead of silently diverging from the retained preview phase');
});

test('reconstruct strategy falls back to the card link id when the status envelope omits cardId', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => {
    const { cardId: _omitted, ...rest } = statusEnvelope({
      outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
    });
    return rest;
  };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  assert.equal(calls.appliedParts[0].parts.origin.cardId, CARD_ID);
});

// L1 (live Studio 2738, bench card 1.2.6): this used to adopt the status
// skeleton alone when the look list could not be read, and the next save sent
// one look and wiped the other five off the card. Never adopt a partial project.
test('reconstruct opens nothing when the look list cannot be read, and says so', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = async () => { throw new Error('404'); };
  deps.io.readCardZonesFromCard = async () => { throw new Error('404'); };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'looks-unreadable');
  assert.equal(result.message, LOOKS_UNREADABLE_MESSAGE);
  assert.match(LOOKS_UNREADABLE_MESSAGE, /could not read every look on this card, so nothing was opened/);
  assert.equal(calls.appliedParts.length, 0, 'the open project is unchanged');
});

test('the bench card\'s 9,066-byte look list is read whole and opens all six looks (L1)', async () => {
  assert.equal(new TextEncoder().encode(BENCH_PATTERNS_TEXT.trim()).byteLength, 9066);
  const payload = JSON.parse(BENCH_PATTERNS_TEXT);
  const read = await readCardPatternsFromCard({ host: 'lightweaver.local', authority: { request: async () => payload } });
  assert.equal(read.patterns.length, 6);

  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  deps.io.readCardPatternsFromCard = async options => readCardPatternsFromCard({ ...options, authority: { request: async () => payload } });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  assert.equal(calls.appliedParts[0].parts.devices.standaloneController.looks.length, 6, 'all six looks opened');
});

test('a look list over the bound is refused by the reader, not truncated (L1)', async () => {
  const big = { currentId: 'fire', currentIndex: 0, patterns: [{ id: 'fire', label: 'x'.repeat(MAX_CARD_PATTERNS_RESPONSE_BYTES) }] };
  await assert.rejects(readCardPatternsFromCard({ host: 'lightweaver.local', authority: { request: async () => big } }), error => error.reason === 'response-too-large');
});

test('a look list shorter than the card\'s own look count opens nothing (L1)', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  deps.io.readCardFirmwareInfoEnvelope = async () => ({ lookCount: 6 });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.reason, 'looks-unreadable', 'one look read, six on the card');
  assert.equal(calls.appliedParts.length, 0);
  const { cardLooksUnreadable, resetCardLookReadState } = await import('./cardLookReadState.js');
  assert.equal(cardLooksUnreadable(CARD_ID), true, 'remembered, so Card Home never says the draft matches');
  resetCardLookReadState();
});

test('the look list is read alone, before zones and firmware-info (L1: the card answers one request at a time)', async () => {
  const { deps } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  const order = [];
  deps.io.readCardPatternsFromCard = async () => {
    order.push('patterns:start');
    await new Promise(resolve => setTimeout(resolve, 20));
    order.push('patterns:end');
    return { currentId: 'fire', currentIndex: 0, patterns: SIX_LOOKS };
  };
  deps.io.readCardZonesFromCard = async () => { order.push('zones'); return null; };
  deps.io.readCardFirmwareInfoEnvelope = async () => { order.push('firmware-info'); return { lookCount: 6 }; };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  assert.deepEqual(order.slice(0, 2), ['patterns:start', 'patterns:end']);
});

test('reconstruct opens nothing for a look list too large to read (L1)', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  let reads = 0;
  deps.io.readCardPatternsFromCard = async () => {
    reads += 1;
    throw new CardPushError('response-too-large', 'The card returned more than 131072 bytes for a control command.');
  };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.reason, 'looks-unreadable');
  assert.equal(reads, 1, 'an answer that is too large is not asked for again');
  assert.equal(calls.appliedParts.length, 0);
});

test('a slow card gets the read allowance and a retry before the looks are judged unreadable (L1)', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  const asked = [];
  deps.io.readCardPatternsFromCard = async options => {
    asked.push(options.timeoutMs);
    if (asked.length < 2) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return { currentId: 'fire', currentIndex: 0, patterns: SIX_LOOKS };
  };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  assert.deepEqual(asked, [CARD_READ_RETRY.timeoutMs, CARD_READ_RETRY.timeoutMs], 'late once, answered on the retry');
  assert.equal(calls.appliedParts[0].parts.devices.standaloneController.looks.length, 6);

  const late = makeDeps();
  late.deps.io.readCardStatusEnvelope = deps.io.readCardStatusEnvelope;
  let tries = 0;
  late.deps.io.readCardPatternsFromCard = async () => { tries += 1; throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
  const never = await guardedResolutionRun(late.deps, { strategy: 'reconstruct' });
  assert.equal(never.reason, 'looks-unreadable');
  assert.equal(tries, CARD_READ_RETRY.tries);
  assert.equal(late.calls.appliedParts.length, 0, 'a card that never answers in time opens nothing');
});

test('reconstruct refuses a card that reports no light outputs', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [] });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-geometry');
  assert.equal(calls.appliedParts.length, 0);
});

// F27: the "Use this card's project" button was a silent no-op on the live
// site 2 of 3 times on a fresh reload — zero network calls, zero status text.
// Root cause: `io.readCardPatternsFromCard(...)` and `io.readCardZonesFromCard(...)`
// are handed to Promise.allSettled as array elements, and a SYNCHRONOUS throw
// while that array is being built (not a rejected promise — a plain function
// that throws before ever returning one) escapes before allSettled ever runs,
// because allSettled only catches promise rejections. This is deliberately
// NOT the same shape as "reconstruct still adopts from the status skeleton
// alone when patterns and zones endpoints fail" above, which throws inside an
// async function and was always a well-behaved rejection.
test('reconstruct reports a synchronous throw from the patterns readback instead of losing it', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardPatternsFromCard = () => { throw new Error('bridge closed mid-read'); };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'looks-unreadable');
  assert.equal(result.error?.message, 'bridge closed mid-read');
  assert.equal(calls.appliedParts.length, 0);
});

// Same class, the other read: a synchronous throw from the zones readback
// (evaluated as the second array element, after patterns has already
// returned a real promise) must be caught too.
test('reconstruct reports a synchronous throw from the zones readback instead of losing it', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.io.readCardZonesFromCard = () => { throw new Error('bridge closed mid-read'); };
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, '');
  assert.equal(result.error?.message, 'bridge closed mid-read');
  assert.equal(calls.appliedParts.length, 0);
});

test('reconstruct surfaces a rejected replacement as its reason instead of silence', async () => {
  const { deps } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({
    outputs: [{ id: 'out1', pin: 18, pixels: 41 }],
  });
  deps.actions.applyCardParts = async () => ({ ok: false, reason: 'cancelled' });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cancelled');
});

test('a failed association after reconstruction must not roll the new document back onto the old card', async () => {
  const { deps } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  deps.actions.applyCardParts = async () => ({ ok: false, reason: 'association-handoff-failed', replacementCommitted: true });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, false);
  assert.equal(result.replacementCommitted, true);
});

test('resolvedMatchKey names each source unambiguously', () => {
  assert.equal(resolvedMatchKey({ source: 'browser', recordId: 'rec-9' }), 'browser:rec-9');
  assert.equal(resolvedMatchKey({ source: 'cloud', remoteId: 'rem-1', candidate: { revision: 5 } }), 'cloud:rem-1:5');
  assert.equal(resolvedMatchKey({ source: 'production', candidate: { jobId: 'job-1', digest: 'd'.repeat(64) } }), `production:job-1:${'d'.repeat(64)}`);
  assert.equal(resolvedMatchKey({ source: 'current', project: { id: 'p-1' } }), 'current:p-1');
});


// A probe is Studio looking around by itself, on a schedule the owner never
// asked for. It used to revoke the card-edit grant up front and re-issue
// nothing — it returns at the offer, before the authorize step — so merely
// opening Card Home silently removed card-edit authority, and an owner whose
// authority was not yet recorded in a VERIFIED installation record could not
// get it back (Patterns re-derives only from installation.verified === true).
// Nothing is weakened by keeping the grant: it is bound to the exact card,
// project, fingerprint and generation, and readCurrent() re-checks that
// binding on every use, so a grant that no longer matches is already inert.
test('a probe leaves an existing card-edit grant alone; a replacement still revokes it', async () => {
  const probe = makeDeps();
  await guardedResolutionRun(probe.deps, { strategy: 'probe' });
  assert.equal(probe.calls.cleared, 0);
  assert.equal(probe.calls.replace, 0);

  const commit = makeDeps();
  await guardedResolutionRun(commit.deps, { strategy: 'load' });
  assert.equal(commit.calls.cleared, 1);
});

test('adopting a card project takes the card’s name instead of leaving Untitled', () => {
  assert.equal(
    adoptedProjectName('Untitled Project', { piece: { name: 'Matrix piece' } }),
    'Matrix piece',
  );
  assert.equal(
    adoptedProjectName('Lotus Gate', { piece: { name: 'Matrix piece' } }),
    'Lotus Gate',
  );
  assert.equal(
    adoptedProjectName('Untitled Project', { piece: { name: 'Lightweaver Bench Discovery' } }),
    'Untitled Project',
  );
});

// Seen on the real gallery card lw-b0fe81f61b44 (2026-11-19): it reports
// encoder press on pin 6 with no alternate. Adoption dropped that, and the
// next Save to card wrote Studio's defaults (press 0, alternate 6) back.
const REPORTED_CARD_CONTROLS = {
  encoder: { a: 4, b: 5, press: 6, configuredAlternatePress: -1, effectiveAlternatePress: 0, rotateDirection: 'clockwise-brighter', brightnessStep: 18 },
  previous: 7, next: 8, blackout: 9, statusLed: 2, brightnessAnalog: -1,
};

test('reconstruct strategy carries the card-reported control pins into the adopted project', async () => {
  const { deps, calls } = makeDeps();
  deps.io.readCardStatusEnvelope = async () => statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] });
  deps.io.readCardPatternsFromCard = async () => ({ currentId: 'fire', patterns: [{ id: 'fire', label: 'Fire', zones: [{ id: 'strip-1', patternId: 'fire' }] }] });
  deps.io.readCardZonesFromCard = async () => ({ zones: [{ id: 'strip-1', patternId: 'fire', brightness: 1 }] });
  deps.io.readCardFirmwareInfoEnvelope = async () => ({ controls: REPORTED_CARD_CONTROLS });
  const result = await guardedResolutionRun(deps, { strategy: 'reconstruct' });
  assert.equal(result.ok, true);
  const adopted = calls.appliedParts[0].parts;
  const exported = buildCardRuntimePackageFromProject({
    projectId: 'readback', projectName: 'Readback', strips: adopted.strips,
    patchBoard: adopted.patchBoard, wiring: adopted.wiring,
    standaloneController: adopted.devices.standaloneController,
  });
  const { encoder, previous, next, blackout, statusLed } = exported.config.controls;
  assert.deepEqual([encoder.a, encoder.b, encoder.press, encoder.alternatePress], [4, 5, 6, -1]);
  assert.deepEqual([previous, next, blackout, statusLed], [7, 8, 9, 2]);
  assert.deepEqual(adopted.devices.standaloneController.controls.encoder.patternCycleIds, ['fire']);
});

test('a card that reports no complete control pins adopts without inventing any', () => {
  assert.deepEqual(controlPinsFromCardReport(null), {});
  assert.deepEqual(controlPinsFromCardReport({ encoder: { a: 4, b: 5 }, previous: 7 }), {});
  const skeleton = projectSkeletonFromCardStatus(statusEnvelope({ outputs: [{ id: 'out1', pin: 18, pixels: 41 }] }));
  const adopted = reconstructInstalledCardState({ skeleton, patterns: null, zones: { zones: [{ id: 'strip-1', patternId: 'fire' }] } });
  assert.deepEqual(Object.keys(adopted.devices.standaloneController.controls), ['encoder']);
  assert.deepEqual(Object.keys(adopted.devices.standaloneController.controls.encoder), ['patternCycleIds']);
});
