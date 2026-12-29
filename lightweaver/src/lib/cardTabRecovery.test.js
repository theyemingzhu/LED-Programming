import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { layoutBackupFromProject } from './cardLayoutBackup.js';
import { guardedResolutionRun, reconstructInstalledCardState } from './cardProjectAdoption.js';
import { cardPartialOrigin } from './projectCopyLabel.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { createDefaultProject, migrateProject } from './projectModel.js';
import { createProjectLibraryRecord } from './projectStorage.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { projectSkeletonFromCardStatus } from './discoveryCommit.js';
import { studioFingerprintForCard } from './cardCapabilityEvidence.js';
import * as pickup from './cardPickup.js';
import { verifiedTabRecovery } from './cardTabRecovery.js';

function guest({ direct = false, fail, change = () => {} } = {}) {
  const cardId = 'lw-123456789abc', projectId = 'lwproj-tree';
  const old = { ...createDefaultProject(), id: projectId, name: 'Tree' };
  old.layout.starterPending = false;
  old.devices.standaloneController.defaultLook.patternId = 'plasma';
  const backup = { head: 'b'.repeat(64), projectId, project: layoutBackupFromProject(old) };
  const fire = structuredClone(old);
  fire.devices.standaloneController.defaultLook.patternId = 'fire';
  const status = {
    app: 'Lightweaver', firmwareVersion: '1.9.1', buildId: 'a'.repeat(40), provisioningContractVersion: 1,
    cardId, projectId, projectName: 'Tree', bootId: 'boot', projectRevision: 4, projectHead: backup.head,
    projectFingerprint: cardProjectFingerprint(fire), currentPatternId: 'fire',
    knownGoodProject: true, commandReady: true, outputReady: true, runtimePhase: 'ready',
    outputs: [{ id: 'o1', pin: 16, pixels: 12, segments: [{ id: 'run-branch', count: 12, direction: 'forward' }] }],
  };
  const link = { host: 'lightweaver.local', state: 'connected-direct', transport: 'direct',
    validatedBootId: status.bootId, card: { id: cardId }, readiness: { ...status } };
  const patterns = { startupPatternId: 'fire', currentId: 'fire',
    patterns: ['fire', 'plasma', 'ocean'].map(id => ({ id, preset: id, label: id, mode: 'preset' })) };
  const zones = { startupPatternId: 'fire', zones: [{ id: 'all', patternId: 'fire' }] };
  const firmware = { ...status, lookCount: patterns.patterns.length };
  const parts = reconstructInstalledCardState({ skeleton: projectSkeletonFromCardStatus(status), patterns, zones, cardId, firmwareInfo: firmware });
  const recovered = direct ? fire : pickup.recoveredProjectFromCardParts(parts, status);
  const binding = { cardId, projectRevision: 4, at: 1 };
  const records = [createProjectLibraryRecord({ ...recovered, origin: cardPartialOrigin(cardId), cardBinding: binding }),
    createProjectLibraryRecord({ ...old, name: 'Original' })];
  const calls = [];
  const io = { patternReadRetry: { intervalMs: 0 }, ...Object.fromEntries(Object.entries({
    readCardStatusEnvelope: status, readCardFirmwareInfoEnvelope: firmware,
    readCardPatternsFromCard: patterns, readCardZonesFromCard: zones,
  }).map(([name, value]) => [name, async () => {
    calls.push(name);
    if (fail === name) throw Error('interrupted');
    return structuredClone(value);
  }])) };
  const actions = {
    openLibraryProject: async () => ({ ok: false, reason: 'not-in-library' }),
    saveBeforeSwitch: async () => { calls.push('save outgoing'); change({ records, link }); return { ok: fail !== 'save' }; },
    onMatchedProjectLoaded: async value => { calls.push(value.source); return { ok: fail !== 'association' }; },
    adoptCardProject: options => guardedResolutionRun({
      context: { ready: true, cardLink: link, currentProject: old, projectGeneration: 1 },
      getSharedCardLink: () => link, io, actions: { applyCardParts: options.applyCardParts },
    }, options),
  };
  const app = {
    readProjectLifecycle: () => ({ generation: 1, editedRevision: 0 }),
    isProjectLifecycleMarkerCurrent: () => fail !== 'marker',
    replaceProject: async (project, { canApply }) => {
      if (!canApply()) return { ok: false };
      calls.push('replace');
      app.opened = migrateProject(project);
      return { ok: true, project: app.opened, marker: { generation: 2, revision: 0 } };
    },
    markProjectInstalled: receipt => { calls.push('installed'); app.receipt = receipt; },
  };
  const source = readFileSync(new URL('../v3/CardPickup.jsx', import.meta.url), 'utf8');
  const deps = { ...pickup, verifiedTabRecovery, useCallback: fn => fn, useRef: current => ({ current }), useProject: () => app,
    useCardActions: () => actions, cardPartialOrigin, ARTWORK_READONLY_KIND: 'artwork-readonly',
    getCardLinkState: () => link, EMPTY_CARD_BACKUP: Symbol(), readCardBackupResult: async () => backup,
    listProjectLibraryRecords: () => structuredClone(records), installedProjectIdFromCardStatus, studioFingerprintForCard };
  const open = new Function(...Object.keys(deps),
    source.slice(source.indexOf('async function readInstalledBackup('), source.indexOf('export function guardStarterPickup('))
    + source.slice(source.indexOf('function useOpenCardProject()'), source.indexOf('export function CardPickup('))
    + 'return useOpenCardProject();')(...Object.values(deps));
  return { records, backup, calls, app, status, patterns, zones, firmware, link, open: options => open({ preferInstalled: true,
    switchCheck: { current: () => true, verifyTarget: async () => fail !== 'switch' }, ...options }) };
}

for (const direct of [true, false]) test('Guest returns to current Fire, not the older same-head Plasma copy: '
  + (direct ? 'exact runtime' : 'verified prior readback'), async () => {
  const { open, app, status, records, calls, backup } = guest({ direct });
  const before = structuredClone({ backup, records });
  const result = await open();
  assert.equal(result.ok, true);
  assert.equal(app.opened.devices.standaloneController.defaultLook.patternId, 'fire');
  assert.deepEqual(app.opened.layout, records[0].project.layout);
  assert.deepEqual(app.opened.devices, records[0].project.devices);
  assert.equal(app.receipt?.projectFingerprint, status.projectFingerprint);
  assert.equal(app.receipt?.projectRevision, status.projectRevision);
  assert.equal(app.receipt?.cardId, status.cardId);
  assert.deepEqual(calls.slice(-4), ['save outgoing', 'replace', 'unassociated', 'installed']);
  assert.equal(calls.includes('readCardPatternsFromCard'), !direct);
  assert.deepEqual({ backup, records }, before);
});

test('Card settings first pickup includes the empty layout fields from the mounted starter', async () => {
  const { open, app, records } = guest();
  Object.assign(records[0].project.layout, { projectWarnings: [], sectionFamilies: [], stripDensities: {}, stripCountOverrides: {} });
  assert.equal((await open()).source, 'browser');
  assert.deepEqual(app.opened.layout, records[0].project.layout);
});

for (const fail of ['readCardStatusEnvelope', 'readCardPatternsFromCard', 'readCardZonesFromCard', 'readCardFirmwareInfoEnvelope']) {
  test('an interrupted ' + fail + ' cannot promote a reconstruction', async () => {
    const { open, app, calls } = guest({ fail });
    await open();
    assert.ok(calls.includes(fail));
    assert.equal(app.receipt, undefined);
  });
}

test('a playing pattern, shared name or uncertain readback cannot displace the saved draft', async () => {
  for (const change of [
    ({ firmware }) => { firmware.cardId = 'lw-001122330000'; },
    ({ firmware }) => { firmware.bootId = 'older'; },
    ({ firmware }) => { firmware.projectId = 'not-tree'; },
    ({ firmware }) => { firmware.piece = { id: 'other-project' }; },
    ({ firmware }) => { firmware.projectRevision++; },
    ({ firmware }) => { firmware.projectFingerprint = '1'.repeat(64); },
    ({ firmware }) => { firmware.lookCount++; },
    ({ status }) => { status.projectHead = 'different'; },
    ({ status }) => { status.currentPatternId = 'ocean'; },
    ({ status }) => { status.outputs[0].pin = 18; },
    ({ zones }) => { zones.zones = null; },
    ({ patterns }) => { patterns.patterns.pop(); },
    ({ records }) => { records[0].project.layout.svgText = '<svg />'; },
    ({ records }) => { records[0].project.devices.standaloneController.led.brightnessLimit = 0.13; },
    ({ records }) => { records[0].project.name = 'An edited title'; },
  ]) {
    const trial = guest();
    change(trial);
    await trial.open();
    assert.equal(trial.app.receipt, undefined, String(change));
  }
});

test('a normal backup, changed title only, unrelated or ambiguous local copies and explicit choices retain their original path', async () => {
  for (const change of [
    ({ backup, records }) => { backup.project = layoutBackupFromProject(records[0].project); },
    ({ backup, records }) => { backup.project = layoutBackupFromProject({ ...records[0].project, name: 'Earlier' }); },
    ({ records }) => { records[0].project.origin.cardId = 'lw-999999999999'; },
    ({ records }) => { records[0].project.cardBinding.projectRevision++; },
    ({ records }) => { records[0].project.cardBinding.cardId = 'lw-999999999999'; },
    ({ records }) => { records[0].updatedAt++; },
    ({ records }) => { records[0].project.layout.svgText = '<svg/>'; },
    ({ records }) => { records[0].project.origin = null; },
    ({ records }) => { records.push({ ...records[0], id: 'second' }); },
    ({ link }) => { link.validatedBootId = 'wrong'; },
    ({ link }) => { link.readiness.projectFingerprint = ''; },
    ({ link }) => { link.readiness.productionJobId = 'job'; },
    ({ link }) => { link.readiness.wifi = { transitionPending: true }; },
    ({ backup }) => ({ useBackup: true, backup }),
    () => ({ preferInstalled: false }),
  ]) {
    const trial = guest({ direct: true });
    const options = change(trial);
    const before = structuredClone(trial.records);
    const result = await trial.open(options);
    assert.equal(result.source, 'backup', String(change));
    assert.equal(trial.app.receipt, undefined);
    assert.equal(trial.calls.includes('readCardPatternsFromCard'), false);
    assert.deepEqual(trial.records, before);
  }
});

test('a failed outgoing save, changed choice, local mutation or lost association cannot authorize a replacement', async () => {
  for (const fault of [
    { fail: 'save' }, { fail: 'switch' }, { fail: 'marker' },
    { change: ({ records }) => { records[0].project.layout.svgText = '<svg/>'; } },
    { change: ({ records }) => { records.splice(0, 1); } },
    { change: ({ records }) => { records.push({ ...records[0], id: 'second' }); } },
    { change: ({ link }) => { link.readiness = { ...link.readiness, bootId: 'again' }; } },
    { fail: 'association' },
  ]) {
    const { open, app, calls } = guest({ direct: true, ...fault });
    const result = await open();
    assert.equal(result.ok, false);
    assert.equal(calls.includes('replace'), fault.fail === 'association');
    assert.equal(Boolean(result.replacementCommitted), fault.fail === 'association');
    assert.equal(app.receipt, undefined);
  }
});
