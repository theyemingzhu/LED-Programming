import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { layoutBackupFromProject } from './cardLayoutBackup.js';
import { guardedResolutionRun, reconstructInstalledCardState } from './cardProjectAdoption.js';
import { cardPartialOrigin } from './projectCopyLabel.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { createDefaultProject, migrateProject } from './projectModel.js';
import { createProjectLibraryRecord, createRecentProjectReader, PROJECT_LIBRARY_STORAGE_KEY } from './projectStorage.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { projectSkeletonFromCardStatus } from './discoveryCommit.js';
import { studioFingerprintForCard } from './cardCapabilityEvidence.js';
import * as pickup from './cardPickup.js';
import * as recovery from './cardTabRecovery.js';
import * as lights from './installedLook.js';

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
  const deps = { ...pickup, ...recovery, useCallback: fn => fn, useRef: current => ({ current }), useProject: () => app,
    useCardActions: () => actions, cardPartialOrigin, ARTWORK_READONLY_KIND: 'artwork-readonly',
    getCardLinkState: () => link, EMPTY_CARD_BACKUP: Symbol(), readCardBackupResult: async () => backup,
    listProjectLibraryRecords: () => structuredClone(records), installedProjectIdFromCardStatus, studioFingerprintForCard };
  const open = new Function(...Object.keys(deps),
    source.slice(source.indexOf('async function readInstalledBackup('), source.indexOf('export function guardStarterPickup('))
    + source.slice(source.indexOf('function useOpenCardProject()'), source.indexOf('export function CardPickup('))
    + 'return useOpenCardProject();')(...Object.values(deps));
  return { records, backup, calls, app, status, patterns, zones, firmware, link, actions, open: options => open({ preferInstalled: true,
    switchCheck: { current: () => true, verifyTarget: async () => fail !== 'switch' }, ...options }) };
}

// Run the tab press twice with the same mounted footer. Setup has already
// opened the installed strips and a different browser Tree also exists.
async function returnTrip(trial, { leaving = () => {}, away = () => {}, preferInstalled = true, verify = true,
  control, trips = 1, returned = () => {} } = {}) {
  const { records, link, open, status } = trial;
  const project = structuredClone(records[1].project);
  const state = { generation: 1, editedRevision: 0, installedRevision: 0, installation: {
    cardId: status.cardId, projectRevision: status.projectRevision, projectFingerprint: status.projectFingerprint,
    studioFingerprint: studioFingerprintForCard(project, link), verified: true,
  } };
  const another = { id: 'lw-112233445566', projectId: 'mandala' };
  const other = { ...link, card: another, readiness: { ...link.readiness, cardId: another.id, projectId: another.projectId } };
  let live = link, editor = project, lifecycle = state;
  const refs = [];
  let cursor = 0;
  const deps = { ...recovery, getCardLinkState: () => live, listProjectLibraryRecords: () => structuredClone(records),
    guardSwitchedEditor: (target, read) => lights.guardSwitchedEditor(target, read,
      id => id === status.cardId && control ? control : { state: 'free' }),
    useProject: () => ({ serializeProject: () => editor, readProjectLifecycle: () => lifecycle, projectLifecycle: lifecycle }),
    useOptionalCloudLibrary: () => trial.cloud || null, useCardActions: () => ({}), useCardTabs: () => null,
    useMemo: (fn, deps) => {
      const i = cursor++;
      if (!refs[i] || deps.some((value, index) => value !== refs[i].deps[index])) refs[i] = { deps, value: fn() };
      return refs[i].value;
    },
    useRef: current => refs[cursor++] ??= { current }, useCallback: fn => fn, useEffect() {},
    sortHomeItems: () => [], buildHomeItems: () => [], OPEN_PROBLEM: 'open failed',
    openOnCard: (card, run) => {
      live = card === another ? other : link;
      return run(live, { projectId: live.readiness.projectId, current: () => true, verifyTarget: async () => verify });
    },
    useOpenCardProject: () => async options => {
      const result = live === other ? { ok: true } : await open(options);
      if (result.ok) {
        editor = live === other ? { id: another.projectId } : trial.app.opened || records[0].project;
        lifecycle = { generation: lifecycle.generation + 1, editedRevision: 0,
          ...(live === link && trial.app.receipt ? { installation: trial.app.receipt, installedRevision: 0 } : {}) };
      }
      return result;
    } };
  const source = readFileSync(new URL('../v3/useFoundCard.js', import.meta.url), 'utf8');
  const render = new Function(...Object.keys(deps),
    source.slice(source.indexOf('function useFoundCard()'), source.indexOf('const prepare = useCallback'))
    + 'return openPiece; } return useFoundCard();');
  leaving({ project, state, link });
  let result;
  for (let trip = 0; trip < trips; trip++) {
    cursor = 0;
    assert.equal((await render(...Object.values(deps))(another, { preferInstalled: true })).ok, true);
    away(trial, trip);
    cursor = 0;
    result = await render(...Object.values(deps))(link.card, { preferInstalled });
    returned({ lifecycle, editor, trip });
  }
  return result;
}

function threeTrees(options) {
  const trial = guest(options);
  const { records } = trial;
  const draft = structuredClone(records[0].project);
  draft.devices.standaloneController.led.brightnessLimit = 0.45;
  draft.layout.svgText = '<svg/>';
  // The installed readback sits between another partial and a Studio original.
  records.unshift(createProjectLibraryRecord(draft));
  return trial;
}

test('a tab return rechecks the preloaded library through replacement and never lends the editor its immutable copy', async () => {
  for (const change of ['none', 'account', 'removed', 'artwork', 'logout during save']) {
    let current = true;
    const trial = threeTrees({ change: () => { if (change === 'logout during save') current = false; } });
    const storage = { getItem: key => key === PROJECT_LIBRARY_STORAGE_KEY ? JSON.stringify(trial.records) : null };
    const read = createRecentProjectReader(() => current);
    let reads = 0;
    trial.cloud = { readRecentBrowserProjects: () => { reads++; return read({ storage }); } };
    const original = read({ storage }).find(row => row.id === trial.records[1].id).project;
    let fallback = false;
    trial.actions.openLibraryProject = () => { fallback = true; return { ok: true }; };
    const result = await returnTrip(trial, { away: () => {
      if (change === 'account') trial.cloud = { readRecentBrowserProjects: () => read({ storage }) };
      if (change === 'removed') trial.records.splice(1, 1);
      if (change === 'artwork') trial.records[1].project.layout.svgText = '<svg/>';
    } });
    assert.ok(reads > 0, 'the tab must use the preloaded reader');
    assert.equal(fallback, ['account', 'removed', 'artwork'].includes(change), change);
    assert.equal(result.ok, change !== 'logout during save', change);
    assert.equal(Boolean(trial.app.receipt), change === 'none', change);
    if (change === 'none') {
      assert.ok(reads >= 5, 'check the current bytes at each asynchronous boundary');
      assert.notEqual(trial.app.opened.layout.strips, original.layout.strips);
      assert.deepEqual(trial.app.opened.layout.strips, original.layout.strips);
    }
  }
});

test('a changed saved source cannot send the replacement draft on a previous editor grant', async t => {
  const trial = threeTrees();
  const { cardId, projectId } = trial.status;
  t.after(() => lights.resumeEditor(cardId, projectId));
  trial.actions.openLibraryProject = async () => ({ ok: true });
  await returnTrip(trial, {
    control: { state: 'owned', reason: 'take', generation: 7 }, trips: 2,
    away: ({ records }, trip) => {
      if (trip) records.splice(1, 1);
      else records[1].project.devices.standaloneController.led.brightnessLimit = 0.41;
    },
    returned: ({ editor, lifecycle, trip }) => {
      assert.equal(editor.devices.standaloneController.led.brightnessLimit, 0.45);
      assert.equal(lifecycle.installation, undefined);
      assert.equal(lights.editorPaused(cardId, projectId), true, 'park before the switch unlocks on return ' + (trip + 1));
      assert.equal(lights.resumeSharedPreview(cardId, projectId, 6), false);
      assert.equal(lights.editorPaused(cardId, projectId), true);
    },
  });
  assert.equal(lights.resumeSharedPreview(cardId, projectId, 7), true);
  assert.equal(lights.editorPaused(cardId, projectId), false);
});

test('an edited project without a pinned tab copy also parks a different draft until a deliberate edit', async t => {
  const trial = threeTrees();
  const { cardId, projectId } = trial.status;
  t.after(() => lights.resumeEditor(cardId, projectId));
  trial.actions.openLibraryProject = async () => ({ ok: true });
  await returnTrip(trial, {
    control: { state: 'owned', reason: 'tap', generation: 8 },
    leaving: ({ state }) => { state.editedRevision++; },
  });
  assert.equal(lights.editorPaused(cardId, projectId), true);
  assert.equal(lights.editorPaused(cardId, 'another'), false);
  lights.resumeEditor(cardId, projectId);
  assert.equal(lights.editorPaused(cardId, projectId), false);
});

test('one tab press returns to the verified strips among three same-ID Trees without opening a draft', async () => {
  const trial = threeTrees();
  const { records, app, calls, status } = trial;
  const before = structuredClone(records);
  const control = { state: 'owned', reason: 'tap', generation: 7 };
  assert.equal((await returnTrip(trial, { control })).ok, true);
  assert.equal(lights.editorPaused(status.cardId, status.projectId), false);
  assert.equal(app.opened.devices.standaloneController.defaultLook.patternId, 'fire');
  assert.equal(app.receipt?.projectFingerprint, status.projectFingerprint);
  assert.deepEqual(calls, ['save outgoing', 'replace', 'unassociated', 'installed']);
  assert.deepEqual(records, before);
});

test('a deliberate tab return preserves the restored installation without taking the same-ID online drawing', async () => {
  const trial = threeTrees();
  trial.actions.openLibraryProject = () => assert.fail('the installed selection already had its own proof');
  const result = await returnTrip(trial, { leaving: ({ project, state }) => {
    state.restored = true;
    Object.assign(project.layout, { sectionFamilies: [], stripDensities: {}, stripCountOverrides: {}, svgText: '' });
  } });
  assert.equal(result.ok, true);
  assert.deepEqual(trial.app.opened, trial.records[1].project);
  assert.equal(trial.app.receipt?.projectRevision, trial.status.projectRevision);
});

test('a draft, stale receipt, different installation or changed local document cannot claim a previous tab selection', async () => {
  for (const options of [
    { preferInstalled: false },
    { leaving: ({ state }) => { state.editedRevision++; } },
    { leaving: ({ state }) => { state.installation.verified = false; } },
    { leaving: ({ state }) => { state.installation.studioFingerprint = 'a'.repeat(16); } },
    { leaving: ({ project }) => { project.cardBinding.projectRevision++; } },
    { leaving: ({ project }) => { project.origin.cardId = 'lw-112233445566'; } },
    { away: ({ link }) => { link.validatedBootId = link.readiness.bootId = 'restart'; } },
    { away: ({ link }) => { link.readiness.projectRevision++; } },
    { away: ({ link }) => { link.readiness.projectFingerprint = '1'.repeat(64); } },
    { away: ({ link }) => { link.readiness.projectHead = '2'.repeat(64); } },
    { away: ({ link }) => { link.readiness.buildId = '3'.repeat(40); } },
    { away: ({ link }) => { link.readiness.wifi = { transitionPending: true }; } },
    { away: ({ records }) => { records[1].project.layout.svgText = '<svg/>'; } },
    { away: ({ records }) => { records.splice(1, 1); } },
  ]) {
    const trial = threeTrees();
    const fallback = [];
    trial.actions.openLibraryProject = async () => { fallback.push('ordinary open'); return { ok: true }; };
    await returnTrip(trial, options);
    assert.deepEqual(fallback, ['ordinary open'], String(options.leaving || options.away || 'explicit choice'));
    assert.equal(trial.app.receipt, undefined);
  }
});

test('the remembered selection still needs an outgoing save, exact target and stable record through replacement', async () => {
  for (const fault of [
    { fail: 'save' }, { verify: false }, { fail: 'marker' },
    { change: ({ records }) => { records[1].project.name = 'My draft'; } },
    { change: ({ records }) => { records[1].updatedAt++; } },
    { fail: 'association' },
  ]) {
    const trial = threeTrees(fault);
    const result = await returnTrip(trial, fault);
    assert.equal(result.ok, false);
    assert.equal(trial.calls.includes('replace'), fault.fail === 'association');
    assert.equal(Boolean(result.replacementCommitted), fault.fail === 'association');
    assert.equal(trial.app.receipt, undefined);
  }
});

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

test('the current illustrated card backup wins over ambiguous old partials without reconstructing a drawing', async () => {
  const trial = guest({ direct: true });
  const { backup, records, calls, app } = trial;
  const project = structuredClone(records[0].project);
  project.layout.svgText = '<svg><path d="M0 0L3 4"/></svg>';
  project.layout.layers = [{ layerId: 'leaf', name: 'Leaf', pathData: 'M0 0L3 4', svgLength: 5 }];
  project.layout.layerOrder = [{ type: 'layer', id: 'leaf' }];
  backup.project = layoutBackupFromProject(project);
  records.push({ ...structuredClone(records[0]), id: 'second' });
  const before = structuredClone(records);
  assert.equal((await trial.open()).source, 'backup');
  assert.equal(app.opened.layout.svgText, project.layout.svgText);
  assert.deepEqual(app.opened.layout.layers, project.layout.layers);
  assert.deepEqual(app.opened.layout.layerOrder, project.layout.layerOrder);
  assert.equal(calls.includes('readCardPatternsFromCard'), false);
  assert.deepEqual(records, before);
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
