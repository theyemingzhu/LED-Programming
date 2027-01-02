import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardPickupKey, projectFromCardParts, recoveredProjectFromCardParts } from './cardPickup.js';
import * as picker from './cardPickup.js';
import { departingTabPickup, verifiedTabRecovery } from './cardTabRecovery.js';
import { guardSwitchedEditor } from './installedLook.js';
import { createProjectLifecycle, currentInstallation, hasUnsavedChanges, lifecycleRecordFromState, markEdited, markInstalled, replaceProjectLifecycle } from './projectLifecycle.js';
import { readKeepOwed } from './keepOnPiece.js';
import { createDefaultProject, migrateProject, normalizeCardBinding } from './projectModel.js';
import { ensureLibraryRecordFor, recallCardProject, rememberCardProject } from './cardProjectMemory.js';
import * as storage from './projectStorage.js';
import { cardPartialOrigin } from './projectCopyLabel.js';
import { runProjectSwitchSaveBarrier } from './projectSwitchSaveBarrier.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { whenPickupVisible } from './passiveCardPickup.js';
import { svgImportTarget } from './reconnectSvg.js';
import { deferPassiveLayoutRead, deferredLayoutNotice } from './cardLink.js';
import { matchesPickerProject, wifiJoinPending } from './cardPicker.js';
import { switchTargetKey } from './cardTabs.js';
import { probeKnownStation, probeCardTransport, interruptedStatusRead } from './cardTransport.js';

const readiness = { cardId: 'lw-one', bootId: 'b1', knownGoodProject: true, commandReady: true, projectId: 'art', projectFingerprint: 'ab12cd34ef56ab12' };
const starter = { id: 'starter', layout: { starterPending: true } };
const ok = { project: starter, projectLifecycle: createProjectLifecycle(), connected: true, readiness };

test('an untouched starter on a proven card picks up once per boot', () => {
  assert.equal(cardPickupKey(ok), 'lw-one:b1');
});

test('Connect can follow a second installed card from the untouched offline layout it just opened', () => {
  const lifecycle = replaceProjectLifecycle(createProjectLifecycle());
  const read = () => lifecycle;
  const project = { id: 'art', origin: { kind: 'card-partial', cardId: 'lw-one' } };
  const status = { ...readiness, projectRevision: 2, projectHead: 'head-one' };
  const source = { project, read, status, next: { id: 'lw-two', projectId: 'other' } };
  const picked = { head: status.projectHead, projectId: project.id, project };
  const marker = { generation: lifecycle.generation, revision: 0 };
  assert.equal(picker.canFollowPickerCopy(source), false, 'a provenance label alone proves nothing');
  picker.noteOpenedPickerCopy(read, status, picked, marker);
  assert.equal(picker.canFollowPickerCopy(source), true);
  assert.equal(picker.canFollowPickerCopy({ ...source, read: () => lifecycle }), false, 'another window');
  for (const change of [
    { project: { ...project, id: 'different' } }, { pending: true }, { next: { id: 'lw-two', projectId: '' } },
    { next: { id: 'lw-one', projectId: 'other' } }, { next: { id: 'lw-two', projectId: 'art' } },
    ...[{ cardId: 'other' }, { projectHead: 'different' }, { projectRevision: 3 }, { bootId: 'restarted' },
      { projectFingerprint: 'cd'.repeat(16) }, { provisionalSetup: true }, { knownGoodProject: false },
    ].map(patch => ({ status: { ...status, ...patch } })),
  ]) assert.equal(picker.canFollowPickerCopy({ ...source, ...change }), false, JSON.stringify(change));
  lifecycle.editedRevision++;
  assert.equal(picker.canFollowPickerCopy(source), false, 'draft work must remain open');
});

test('a verified unchanged install can follow another piece, a restored draft or stale installation cannot', () => {
  const status = { ...readiness, projectRevision: 2, projectHead: 'head-one' };
  const installation = { ...status, verified: true };
  const original = { installedRevision: 0, installation };
  const input = { project: { id: 'art' }, status, next: { id: 'lw-two', projectId: 'other' } };
  const eligible = change => picker.canFollowPickerCopy({ ...input, read: () => createProjectLifecycle({ ...original, ...change }) });
  assert.equal(eligible({}), true);
  assert.equal(eligible({ restored: true }), false);
  assert.equal(eligible({ editedRevision: 1 }), false);
  assert.equal(eligible({ installation: { ...installation, verified: false } }), false);
  assert.equal(eligible({ installation: { ...installation, cardId: 'different' } }), false);
  assert.equal(eligible({ installation: { ...installation, projectFingerprint: 'cd'.repeat(16) } }), false);
});

function sameIdPicker() {
  const status = { ...readiness, cardId: 'lw-111111111111', projectRevision: 2, projectHead: 'head-one' };
  const project = { id: status.projectId, origin: cardPartialOrigin(status.cardId),
    cardBinding: { cardId: status.cardId, projectRevision: status.projectRevision } };
  const next = { id: 'lw-222222222222', host: 'sky.local', exactWrites: true,
    projectId: project.id, projectRevision: 4, projectFingerprint: 'c'.repeat(16) };
  next.wifiChoice = { id: next.id, host: next.host, binding: 'exact observed target' };
  const lifecycle = createProjectLifecycle({ generation: 2, installedRevision: 0, installation: { ...status, verified: true } });
  return { project, status, next, read: () => lifecycle, freshRecovery: () => true };
}

test('only a just-recovered and saved partial can follow a freshly checked sibling with the same project ID', () => {
  const source = sameIdPicker();
  const { project, status, next } = source;
  assert.equal(picker.canFollowPickerCopy(source), true);
  for (const change of [
    { freshRecovery: () => false }, { pending: true }, { project: { ...project, origin: null } },
    { project: { ...project, cardBinding: { ...project.cardBinding, cardId: next.id } } },
    { project: { ...project, origin: cardPartialOrigin(next.id) } }, { project: { ...project, cardBinding: null } },
    ...[{ id: status.cardId }, { host: 'other.local' }, { wifiChoice: null }, { exactWrites: false },
      { projectFingerprint: '' }, { projectFingerprint: status.projectFingerprint }, { projectRevision: null },
    ].map(values => ({ next: { ...next, ...values } })),
    ...[{ restored: true }, { editedRevision: 1 }, { installation: { ...source.read().installation, projectRevision: 3 } },
    ].map(values => ({ read: () => ({ ...source.read(), ...values }) })),
  ]) assert.equal(picker.canFollowPickerCopy({ ...source, ...change }), false, JSON.stringify(change));
});

test('Guest Connect can leave an untouched strip recovery for another checked project, even without a source layout', () => {
  const source = sameIdPicker();
  const next = { ...source.next, projectId: 'other' };
  const input = { ...source, next };
  assert.equal(picker.canFollowPickerCopy(input), true);
  const exactEmpty = { ...input, status: { ...input.status, projectHead: '' } };
  assert.equal(picker.canFollowPickerCopy(exactEmpty), true);
  for (const change of [
    { pending: true }, { freshRecovery: () => false }, { freshRecovery: undefined },
    { status: { ...source.status, projectHead: undefined } }, { status: { ...source.status, bootId: '' } },
    { project: { ...input.project, cardBinding: null } }, { project: { ...input.project, origin: cardPartialOrigin(next.id) } },
    ...[{ restored: true }, { editedRevision: 1 }, { installation: { ...source.read().installation, verified: false } },
      { installation: { ...source.read().installation, projectRevision: 3 } },
    ].map(values => ({ read: () => ({ ...source.read(), ...values }) })),
    ...[{ noProject: true }, { exactWrites: false }, { projectFingerprint: '' }, { wifiChoice: null },
      { host: 'other.local' }, { projectRevision: null }].map(values => ({ next: { ...next, ...values } })),
  ]) assert.equal(picker.canFollowPickerCopy({ ...exactEmpty, ...change }), false, JSON.stringify(change));
});

test('same-ID Connect requires an exact copy and propagates a committed change even when the handoff fails', async () => {
  const { project, status, next, read } = sameIdPicker();
  const source = readFileSync(new URL('../v3/useFoundCard.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function usePickerConnection()'), source.indexOf('export function useFoundCard()'));
  for (const failure of ['none', 'no copy', 'committed', 'changed']) {
    const EMPTY_CARD_BACKUP = Symbol();
    const changed = { ok: false, reason: 'changed' };
    const selected = { connected: true, ok: true };
    const backup = { project: { id: next.projectId } };
    const calls = [];
    const deps = {
      ...picker, EMPTY_CARD_BACKUP, CHANGED_TARGET: changed, useRef: current => ({ current }),
      useProject: () => ({ serializeProject: () => project, readProjectLifecycle: read, hasSavedCardPickup: () => true }),
      useOptionalCloudLibrary: () => ({ session: { status: 'unauthenticated' } }),
      getCardLinkState: () => ({ card: { id: status.cardId }, expectedCard: { id: status.cardId }, readiness: status }),
      returnTarget: () => true, pendingLayoutBackup: () => false, readKeepOwed: () => [],
      selectPickerCard: () => ({ ok: false, reason: 'controls only' }),
      openOnCard: (_, open) => open({ readiness: { ...status, cardId: next.id, projectFingerprint: next.projectFingerprint } },
        { current: () => true, verifyTarget: async () => failure !== 'changed' }, selected),
      readInstalledBackup: async () => failure === 'no copy' ? EMPTY_CARD_BACKUP : backup,
      useOpenCardProject: () => async options => {
        calls.push(options.backup);
        return failure === 'committed' ? { ok: false, replacementCommitted: true } : { ok: true };
      },
    };
    const connect = new Function(...Object.keys(deps), code + 'return usePickerConnection();')(...Object.values(deps));
    const result = await connect(next, { connect: true, explicitReconnect: true });
    assert.equal(result.ok, failure === 'none', failure);
    if (failure === 'committed') assert.equal(result.replacementCommitted, true);
    assert.deepEqual(calls, ['none', 'committed'].includes(failure) ? [backup] : []);
  }
});
test('a Guest strip recovery follows only a current checked offline layout and never transfers a draft or cloud work', async () => {
  const source = readFileSync(new URL('../v3/useFoundCard.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function returnTarget('), source.indexOf('export async function openOnCard('))
    + source.slice(source.indexOf('function usePickerConnection()'), source.indexOf('export function useFoundCard()'));
  const { project, status, next, read } = sameIdPicker();
  const target = { ...next, projectId: 'different' };
  const EMPTY_CARD_BACKUP = Symbol();
  for (const scenario of ['layout', 'empty head', 'changed', 'unreadable', 'no layout', 'cloud', 'cloud changed', 'draft', 'pending', 'implicit']) {
    const before = { card: { id: status.cardId }, expectedCard: { id: status.cardId }, host: 'tree.local',
      validatedBootId: status.bootId, readiness: { ...status, projectHead: scenario === 'empty head' ? '' : status.projectHead } };
    const destination = { ...status, projectId: target.projectId, cardId: target.id, projectHead: 'head-two' };
    const backup = { head: destination.projectHead, projectId: target.projectId, project: { id: target.projectId } };
    const guest = { current: false };
    const calls = [];
    const selection = { ok: true, connected: true };
    const deps = {
      ...picker, EMPTY_CARD_BACKUP, CHANGED_TARGET: { ok: false }, useRef: () => guest,
      useProject: () => ({ serializeProject: () => project, readProjectLifecycle: read,
        hasSavedCardPickup: (_, options) => scenario !== 'draft' && options.fresh }),
      useOptionalCloudLibrary: () => ({ session: { status: 'unauthenticated' }, activeRemoteProject: scenario === 'cloud' }),
      isCardLinkConnected: () => true, installedProjectIdFromCardStatus: s => s.projectId,
      wifiJoinPending: () => false, getCardLinkState: () => before, pendingLayoutBackup: () => false,
      readKeepOwed: () => scenario === 'pending' ? [project.id] : [],
      selectPickerCard: () => { calls.push('connection only'); return selection; },
      openOnCard: (_, open) => open({ readiness: destination },
        { current: () => true, verifyTarget: async () => scenario !== 'changed' }, selection),
      readInstalledBackup: async () => {
        calls.push('read');
        if (scenario === 'cloud changed') guest.current = false;
        return scenario === 'unreadable' ? null : scenario === 'no layout' ? EMPTY_CARD_BACKUP : backup;
      },
      useOpenCardProject: () => async options => {
        assert.equal(options.useBackup, true);
        assert.equal(options.backup, backup);
        assert.equal(options.starterCurrent(), true);
        calls.push('open layout');
        return { ok: true };
      },
    };
    const connect = new Function(...Object.keys(deps), code + 'return usePickerConnection();')(...Object.values(deps));
    const result = await connect(target, { connect: true, explicitReconnect: scenario !== 'implicit' });
    assert.equal(result.ok, !['changed', 'unreadable', 'cloud changed'].includes(scenario), scenario);
    assert.deepEqual(calls, ['layout', 'empty head'].includes(scenario) ? ['read', 'open layout']
      : ['cloud', 'draft', 'pending', 'implicit'].includes(scenario) ? ['connection only'] : ['read'], scenario);
  }
});

test('owner work, an unproven card or a production job never picks up', () => {
  assert.equal(cardPickupKey({ ...ok, project: { ...starter, layout: { starterPending: false } } }), '');
  assert.equal(cardPickupKey({ ...ok, projectLifecycle: markEdited(createProjectLifecycle()) }), '');
  assert.equal(cardPickupKey({ ...ok, connected: false }), '');
  assert.equal(cardPickupKey({ ...ok, readiness: { ...readiness, projectFingerprint: '' } }), '');
  assert.equal(cardPickupKey({ ...ok, readiness: { ...readiness, productionJobId: 'job' } }), '');
  assert.equal(cardPickupKey({ ...ok, readiness: { ...readiness, provisionalSetup: true } }), '');
  assert.equal(cardPickupKey({ ...ok, readiness: { ...readiness, knownGoodProject: false } }), '');
});
test('the rebuilt project takes the card id and its strips, and is no longer a starter', () => {
  const p = projectFromCardParts(starter, { strips: [{ id: 's', pixels: 41, pin: 18 }], outputs: [{ pin: 18, pixels: 41 }] }, { projectId: 'art' });
  assert.equal(p.id, 'art');
  assert.equal(p.layout.starterPending, false);
  assert.equal(p.devices.standaloneController.led.pixels, 41);
});

// Run the actual two callbacks in the same tick. React's serializer still
// captures the starter until it renders the successful replacement.
function setupPickup(t, fault = '') {
  const context = readFileSync(new URL('../state/ProjectContext.jsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const section = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const primary = 'lw_autosave_v3', backup = 'lw_autosave_v3_backup';
  const old = createDefaultProject();
  const previous = JSON.stringify(old);
  const copies = new Map([[primary, previous], [backup, previous]]);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => copies.get(key) ?? null, removeItem: key => copies.delete(key),
    setItem: (key, value) => {
      if (fault === 'quota' && key === primary) throw new DOMException('Full', 'QuotaExceededError');
      copies.set(key, value);
    },
  } });
  t.after(() => original ? Object.defineProperty(globalThis, 'localStorage', original) : delete globalThis.localStorage);
  const status = { ...readiness, cardId: 'lw-aabbccddeeff', projectId: 'lwproj-matrix-piece', projectName: 'Matrix piece', projectRevision: 7 };
  const link = { card: { id: status.cardId }, readiness: status, validatedBootId: status.bootId, state: 'connected-direct' };
  let active = link, binding, effect, editor = old;
  const projectLifecycle = replaceProjectLifecycle(createProjectLifecycle());
  const marker = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
  const projectLifecycleRef = { current: { ...projectLifecycle } };
  const deps = {
    ...storage, ...picker, normalizeCardBinding, currentInstallation, hasUnsavedChanges, readKeepOwed,
    lifecycleRecordFromState, ensureLibraryRecordFor, rememberCardProject,
    LS_AUTOSAVE_KEY: primary, LS_AUTOSAVE_BACKUP_KEY: backup, autosaveEnabled: true, cardDraft: null,
    recoveryBaselineRef: { current: { primary: previous, backup: previous } }, onlineHandoffRef: {}, saveTimerRef: {},
    projectLifecycleRef, projectLifecycle, useCallback: fn => fn, useRef: current => ({ current }), useEffect: fn => { effect = fn; },
    serializeProject: () => editor, cardBinding: null, setCardBinding: value => { binding = value; }, commitBaseline() {},
    dispatchProjectLifecycle: ({ installation }) => {
      projectLifecycleRef.current = markInstalled(projectLifecycleRef.current, installation);
      Object.assign(projectLifecycle, projectLifecycleRef.current);
      return projectLifecycleRef.current;
    },
    studioFingerprintForCard: () => 'b'.repeat(16), readProjectLifecycle: () => projectLifecycleRef.current,
    svgRecoveryRef: { current: null }, studioFingerprintsForCard: () => ['b'.repeat(16)],
    dispatchLayout: action => {
      assert.equal(action.type, 'layout/mapArtworkStrips');
      assert.equal(action.originalStrips, editor.layout.strips);
      assert.equal(action.history, false);
      editor = { ...editor, layout: { ...editor.layout, ...action.artwork, strips: action.strips } };
    },
    cardLink: link, getCardLinkState: () => active, isCardLinkConnected: () => true, recoveredProjectFromCardParts,
    replaceProject: async project => ({ ok: true, project: migrateProject(project), marker }),
    isProjectLifecycleMarkerCurrent: () => fault !== 'edited',
    browserAssociationRef: { current: null }, projectFingerprintRef: { current: '' }, projectAssociationSaveBlocked: false, cloudLibrary: {},
    runProjectSwitchSaveBarrier, latestProjectSaveStateRef: { current: null }, isProjectSwitchSnapshotCurrent: () => true,
    markProjectPersisted() {}, flushProjectAutosave: () => true,
    saveProjectToBrowserGuarded: project => storage.saveCurrentProjectToLibraryGuarded(project, {
      lockManager: { request: (_, __, perform) => perform() },
    }),
    onMatchedProjectLoaded: async () => {
      if (fault === 'other card') active = { ...link, card: { id: 'lw-0123456789ab' } };
      if (fault === 'other tab') copies.set(primary, 'newer draft');
      return { ok: fault !== 'association' };
    },
  };
  const apply = new Function(...Object.keys(deps),
    section(context, 'const lifecycleRecordWriteReadyRef', 'const prepareOnlineCardHandoff')
    + section(context, 'const recoverCardArtwork =', 'const readProjectLifecycle =')
    + section(setup, 'const recordCardInstallation =', 'const applyCardParts =')
    + section(setup, 'const applyRecoveredCardParts =', 'const startFromCard =')
    + section(app, 'const saveBeforeCardProjectSwitch =', '// Test strip mode')
    + 'return { applyRecoveredCardParts, saveBrowserRecovery, saveBeforeCardProjectSwitch, hasSavedCardPickup, recoverCardArtwork };')(...Object.values(deps));
  return { copies, previous, primary, backup, status, binding: () => binding,
    run: origin => apply.applyRecoveredCardParts({ strips: [{ id: 's', pin: 18, pixels: 41 }], origin }, status, { canApply: () => true }),
    mount: project => { editor = project; deps.projectFingerprintRef.current = JSON.stringify(editor); effect(); effect(); },
    drawing: source => {
      apply.recoverCardArtwork(source, marker, { svgText: '<svg/>', layers: [{ layerId: 'outline' }] }, source.layout.strips);
      return editor;
    },
    fresh: project => apply.hasSavedCardPickup({ project, marker }, { fresh: true }),
    view: (project, mode = '') => {
      const entry = { ...status, projectHead: '1'.repeat(64) };
      const installation = mode === 'other digest' ? { ...entry, projectFingerprint: 'c'.repeat(16) } : entry;
      deps.dispatchProjectLifecycle({ installation: { ...installation, revision: 0, generation: marker.generation, verified: true } });
      const read = mode === 'another window' ? () => projectLifecycleRef.current : deps.readProjectLifecycle;
      const receipt = mode === 'prior generation' ? { ...marker, generation: marker.generation - 1 } : marker;
      picker.noteOpenedPickerCopy(read, entry, { project, head: entry.projectHead, projectId: project.id }, receipt, mode !== 'ordinary');
    },
    saveOutgoing: (project, revision = 0) => {
      deps.latestProjectSaveStateRef.current = { project, marker: { ...marker, revision }, remoteId: '' };
      return apply.saveBeforeCardProjectSwitch();
    },
    flushIdle: project => apply.saveBrowserRecovery(undefined, project),
    flushLifecycle: () => { effect(); effect(); } };
}

test('first playback has the adopted copy, verified receipt and matching recovery record before autosave', async t => {
  const snapshot = setupPickup(t);
  const { status, copies, primary, backup } = snapshot;
  assert.equal((await snapshot.run()).ok, true);
  const memory = recallCardProject(status.cardId);
  assert.equal(memory.projectId, status.projectId);
  const [record] = storage.listProjectLibraryRecords();
  assert.equal(record.id, memory.libraryRecordId);
  for (const project of [record.project, JSON.parse(copies.get(primary)), JSON.parse(copies.get(backup))]) {
    assert.equal(project.id, status.projectId);
    assert.equal(project.name, status.projectName);
    assert.equal(project.layout.starterPending, false);
    assert.equal(project.cardBinding.cardId, status.cardId);
    assert.equal(project.cardBinding.projectRevision, status.projectRevision);
    assert.deepEqual(project.cardBinding, snapshot.binding());
  }
  assert.equal(storage.readProjectLifecycleRecord().installation.projectFingerprint, status.projectFingerprint);
});

test('idle pickup preserves an existing library original and a newer recovery copy from another tab', async t => {
  const snapshot = setupPickup(t);
  const { status, copies, primary, backup } = snapshot;
  const original = storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord({
    ...createDefaultProject(), id: status.projectId, name: 'Saved original',
  }));
  assert.equal((await snapshot.run()).ok, true);
  assert.equal(recallCardProject(status.cardId).libraryRecordId, original.id);
  assert.equal(storage.listProjectLibraryRecords()[0].project.name, 'Saved original');
  const adopted = JSON.parse(copies.get(primary));
  const newer = JSON.stringify({ ...adopted, name: 'More recent work' });
  copies.set(primary, newer);
  copies.set(backup, newer);
  assert.equal(snapshot.flushIdle(adopted), false);
  assert.equal(copies.get(primary), newer);
  assert.equal(copies.get(backup), newer);
});

test('a recovery record must belong to this exact card, even if an original and a sibling share its ID', async t => {
  const snapshot = setupPickup(t);
  const { status } = snapshot;
  for (const origin of [null, cardPartialOrigin('lw-111111111111')]) storage.saveProjectLibraryRecord(
    storage.createProjectLibraryRecord({ ...createDefaultProject(), id: status.projectId, name: 'Tree', origin }),
  );
  const originals = storage.listProjectLibraryRecords();
  assert.equal((await snapshot.run(cardPartialOrigin(status.cardId))).ok, true);
  const { libraryRecordId } = recallCardProject(status.cardId);
  const rows = storage.listProjectLibraryRecords();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter(row => row.id !== libraryRecordId), originals);
  assert.equal(rows.find(row => row.id === libraryRecordId).project.origin.cardId, status.cardId);
});

test('switching away preserves one unchanged pickup, but always keeps a separate edited draft', async t => {
  const snapshot = setupPickup(t);
  const { status } = snapshot;
  assert.equal((await snapshot.run(cardPartialOrigin(status.cardId))).ok, true);
  const initial = storage.listProjectLibraryRecords();
  const editor = structuredClone(initial[0].project);
  editor.layout.sectionFamilies = []; // Defaults added when the editor mounts.
  assert.equal(snapshot.fresh(editor), false);
  snapshot.mount(editor);
  assert.equal(snapshot.fresh(editor), true);
  assert.equal(snapshot.fresh({ ...editor, name: 'Draft' }), false);
  assert.equal((await snapshot.saveOutgoing(editor)).ok, true);
  assert.deepEqual(storage.listProjectLibraryRecords(), initial);
  assert.equal((await snapshot.saveOutgoing({ ...editor, name: 'Chosen draft title' }, 1)).ok, true);
  const updated = storage.listProjectLibraryRecords();
  assert.equal(updated.length, 2);
  assert.deepEqual(updated.find(row => row.id === initial[0].id), initial[0]);
  assert.ok(updated.find(row => row.name === 'Chosen draft title'));
  snapshot.mount({ ...editor, name: 'Draft' });
  assert.equal(snapshot.fresh(editor), false);
});

test('an automatically reconnected drawing leaves the original browser pickup alone and follows the first real edit', async t => {
  const snapshot = setupPickup(t);
  assert.equal((await snapshot.run(cardPartialOrigin(snapshot.status.cardId))).ok, true);
  const initial = storage.listProjectLibraryRecords();
  const editor = structuredClone(initial[0].project);
  snapshot.mount(editor);
  assert.equal(snapshot.drawing({ ...editor, name: 'Stale' }), editor);
  const connected = snapshot.drawing(editor);
  assert.equal(connected.layout.svgText, '<svg/>');
  snapshot.mount(connected);
  assert.equal((await snapshot.saveOutgoing(connected)).ok, true);
  assert.deepEqual(storage.listProjectLibraryRecords(), initial);
  const draft = { ...connected, name: 'Changed drawing' };
  snapshot.mount(draft);
  assert.equal((await snapshot.saveOutgoing(draft, 1)).ok, true);
  const rows = storage.listProjectLibraryRecords();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.name === draft.name).project.layout.svgText, '<svg/>');
  assert.deepEqual(rows.find(row => row.id === initial[0].id), initial[0]);
});

for (const variant of ['receipt only', 'no active record', 'another revision', 'different binding', 'changed artwork', 'two records', 'edit']) {
  test(`a restored partial with a new verification receipt keeps its original copy safe: ${variant}`, async t => {
    const snapshot = setupPickup(t);
    const { status } = snapshot;
    assert.equal((await snapshot.run(cardPartialOrigin(status.cardId))).ok, true);
    const [record] = storage.listProjectLibraryRecords();
    const opened = structuredClone(record.project);
    // A partial browser record can predate Studio adding its installation receipt.
    delete record.project.cardBinding;
    storage.saveProjectLibraryRecord(record);
    if (variant === 'two records') storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(record.project));
    storage.writeActiveProjectLibraryRecordId(variant === 'no active record' ? '' : record.id);
    const before = storage.listProjectLibraryRecords();
    if (variant === 'another revision') opened.cardBinding.projectRevision++;
    if (variant === 'different binding') opened.cardBinding.cardId = 'lw-111111111111';
    if (variant === 'changed artwork') opened.layout.svgText = '<svg/>';
    snapshot.mount(opened);
    assert.equal(snapshot.fresh(opened), false);
    assert.equal((await snapshot.saveOutgoing(opened, variant === 'edit' ? 1 : 0)).ok, true);
    const after = storage.listProjectLibraryRecords();
    assert.equal(after.length, before.length + (variant === 'receipt only' ? 0 : 1));
    for (const row of before) assert.deepEqual(after.find(item => item.id === row.id), row);
  });
}

for (const svgText of ['', '<svg/>']) {
  test(`a layout-only return compares empty SVG values without discarding artwork (${svgText || 'empty'})`, async t => {
    const snapshot = setupPickup(t);
    const { status } = snapshot;
    const saved = createDefaultProject();
    saved.id = status.projectId;
    saved.origin = cardPartialOrigin(status.cardId);
    saved.layout.svgText = svgText;
    storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(saved));
    const [original] = storage.listProjectLibraryRecords();
    const opened = structuredClone(original.project);
    opened.origin.at++;
    opened.layout.svgText = null;
    snapshot.mount(opened);
    assert.equal(snapshot.fresh(opened), false);
    assert.equal((await snapshot.saveOutgoing(opened)).ok, true);
    const rows = storage.listProjectLibraryRecords();
    assert.equal(rows.length, svgText ? 2 : 1);
    assert.deepEqual(rows.find(row => row.id === original.id), original);
  });
}

test('empty collections added at startup do not fork a partial, but a real count override does', async t => {
  const snapshot = setupPickup(t);
  const project = createDefaultProject();
  project.origin = cardPartialOrigin(snapshot.status.cardId);
  const { stripCountOverrides, stripDensities, sectionFamilies, ...layout } = project.layout;
  storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord({ ...project, layout }));
  const [record] = storage.listProjectLibraryRecords();
  const opened = structuredClone(record.project);
  Object.assign(opened.layout, { stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [] });
  snapshot.mount(opened);
  assert.equal((await snapshot.saveOutgoing(opened)).ok, true);
  assert.deepEqual(storage.listProjectLibraryRecords(), [record]);
  opened.layout.stripCountOverrides[opened.layout.strips[0].id] = 55;
  snapshot.mount(opened);
  assert.equal((await snapshot.saveOutgoing(opened)).ok, true);
  assert.equal(storage.listProjectLibraryRecords().length, 2);
});

function unboundCopies(t) {
  const snapshot = setupPickup(t);
  const project = createDefaultProject();
  project.id = snapshot.status.projectId;
  project.origin = cardPartialOrigin(snapshot.status.cardId);
  project.layout.starterPending = false;
  for (const at of [10, 20, 30]) {
    const copy = structuredClone(project);
    copy.origin.at = at;
    copy.layout.svgText = at === 10 ? '' : null;
    if (at === 20) copy.cardBinding = { cardId: snapshot.status.cardId, projectRevision: 7, at };
    storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(copy, { now: at }));
  }
  const records = storage.listProjectLibraryRecords();
  const editor = structuredClone(records[0].project);
  Object.assign(editor.layout, { stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [] });
  return { snapshot, records, editor };
}

test('leaving the same unbound card layout repeatedly does not consume another library slot', async t => {
  const { snapshot, records, editor } = unboundCopies(t);
  for (const at of [40, 50]) {
    editor.origin.at = at;
    snapshot.mount(editor);
    assert.equal(snapshot.fresh(editor), false);
    assert.equal((await snapshot.saveOutgoing(editor)).ok, true);
    assert.deepEqual(storage.listProjectLibraryRecords(), records);
    assert.equal(storage.readActiveProjectLibraryRecordId(), '');
  }
});

for (const scenario of ['verified', 'ordinary', 'another window', 'prior generation', 'other digest', 'pending', 'real edit', 'all edited']) {
  test('only an unchanged verified tab view can use a clean copy alongside edited duplicates: ' + scenario, async t => {
    const { snapshot, records, editor } = unboundCopies(t);
    storage.saveProjectLibraryRecord(records[0], { now: 100 });
    if (scenario === 'all edited') storage.saveProjectLibraryRecord(records[2], { now: 101 });
    if (scenario === 'pending') snapshot.copies.set('lw_keep_on_piece_v1', JSON.stringify([editor.id]));
    const before = storage.listProjectLibraryRecords();
    snapshot.mount(editor);
    snapshot.view(editor, scenario);
    assert.equal(snapshot.fresh(editor), false);
    assert.equal((await snapshot.saveOutgoing(editor, scenario === 'real edit' ? 1 : 0)).ok, true);
    const after = storage.listProjectLibraryRecords();
    assert.equal(after.length, before.length + (scenario === 'verified' ? 0 : 1));
    for (const row of before) assert.deepEqual(after.find(saved => saved.id === row.id), row);
    if (scenario === 'verified') assert.equal(storage.readActiveProjectLibraryRecordId(), '');
  });
}

test('a full library can leave duplicate offline layouts but must still stop on an unsaved edit', async t => {
  const { snapshot, records, editor } = unboundCopies(t);
  for (let i = records.length; i < storage.PROJECT_LIBRARY_LIMIT; i++) {
    storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(createDefaultProject()));
  }
  const before = storage.listProjectLibraryRecords();
  snapshot.mount(editor);
  assert.equal((await snapshot.saveOutgoing(editor)).ok, true);
  const edited = { ...editor, name: 'New draft' };
  snapshot.mount(edited);
  assert.equal((await snapshot.saveOutgoing(edited, 1)).reason, 'library-full');
  assert.deepEqual(storage.listProjectLibraryRecords(), before);
});

for (const variant of ['pending', 'revision', 'document', 'changed row', 'artwork']) {
  test('an unbound duplicate still gets a guarded save with ' + variant, async t => {
    const { snapshot, records, editor } = unboundCopies(t);
    if (variant === 'pending') snapshot.copies.set('lw_keep_on_piece_v1', JSON.stringify([editor.id]));
    if (variant === 'changed row') storage.saveProjectLibraryRecord(records[0], { now: 100 });
    if (variant === 'artwork') {
      editor.layout.svgText = '<svg/>';
      for (const row of records) {
        row.project.layout.svgText = editor.layout.svgText;
        storage.saveProjectLibraryRecord(row);
      }
    }
    const before = storage.listProjectLibraryRecords();
    snapshot.mount(editor);
    const outgoing = structuredClone(editor);
    if (variant === 'document') outgoing.layout.stripDensities = { s1: 0.5 };
    assert.equal((await snapshot.saveOutgoing(outgoing, variant === 'revision' ? 1 : 0)).ok, true);
    const after = storage.listProjectLibraryRecords();
    assert.equal(after.length, before.length + 1);
    for (const old of before) assert.deepEqual(after.find(row => row.id === old.id), old);
  });
}

test('repeated reads keep their original recovery timestamps, never reusing a changed record or ambiguous draft', async t => {
  const snapshot = setupPickup(t);
  const { status } = snapshot;
  await snapshot.run(cardPartialOrigin(status.cardId));
  const original = storage.listProjectLibraryRecords();
  const editor = structuredClone(original[0].project);
  editor.origin.at++;
  editor.cardBinding.at++;
  snapshot.mount(editor);
  assert.equal((await snapshot.saveOutgoing(editor)).ok, true);
  assert.deepEqual(storage.listProjectLibraryRecords(), original);
  for (const change of [
    { id: 'different' }, { name: 'Revised' }, { origin: null }, { layout: { ...editor.layout, svgText: '<svg/>' } },
    { cardBinding: { ...editor.cardBinding, projectRevision: 99 } }, { origin: cardPartialOrigin('lw-111111111111') },
  ]) assert.deepEqual(picker.matchingPickupRecords({ ...editor, ...change }, original), []);
  storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(editor));
  assert.equal((await snapshot.saveOutgoing(editor)).ok, true);
  assert.equal(storage.listProjectLibraryRecords().length, 3, 'neither of two existing records can become a save target');
});

for (const fault of ['quota', 'other tab', 'other card', 'edited', 'association']) {
  test('pickup cannot attach an installation to an older recovery copy after ' + fault, async t => {
    const snapshot = setupPickup(t, fault);
    const result = await snapshot.run();
    snapshot.flushLifecycle();
    assert.equal(snapshot.copies.get(snapshot.primary), fault === 'other tab' ? 'newer draft' : snapshot.previous);
    assert.equal(snapshot.copies.get(snapshot.backup), snapshot.previous);
    assert.equal(storage.readProjectLifecycleRecord()?.installation ?? null, null);
    if (['other card', 'edited', 'association'].includes(fault)) {
      assert.equal(result.ok, false);
      assert.equal(recallCardProject(snapshot.status.cardId), null);
    }
  });
}

test("the rebuilt project shows what the card plays, not this window's last pick", () => {
  const mine = { id: 'art', layout: { starterPending: false }, pattern: { activePatternId: 'rainbow', palette: ['#f00'] } };
  const p = projectFromCardParts(mine, { strips: [{ id: 's', pixels: 41, pin: 18 }] }, { projectId: 'art', currentPatternId: 'ocean' });
  assert.equal(p.pattern.activePatternId, 'ocean');
  assert.equal(p.pattern.palette, undefined);
});

// Exercise the actual hook with an offline guest, including the interval
// between replacing the editor and the following React render.
function guestSwitch({ shared = false, failure = '', readLayout, projectHead = 'spirit-head' } = {}) {
  const status = { ...readiness, cardId: 'lw-222222222222', projectRevision: 2, projectName: 'Mandala Test',
    projectHead, currentPatternId: 'fire' };
  const link = { host: 'spirit.local', state: 'connected-direct', card: { id: status.cardId }, readiness: status };
  const owner = { ...createDefaultProject(), name: 'Tree', id: shared ? status.projectId : 'tree',
    origin: cardPartialOrigin('lw-111111111111'), cardBinding: { cardId: 'lw-111111111111', projectRevision: 9, at: 1 } };
  owner.layout.svgText = '<svg/>';
  owner.pattern.palette = ['#111111'];
  owner.pattern.activePatternId = 'fire';
  owner.devices.standaloneController.led.brightnessLimit = 0.013;
  owner.devices.standaloneController.playlist = [{ id: 'old-look' }];
  const parts = { strips: [{ id: 's', pin: 18, pixels: 12 }], origin: cardPartialOrigin(status.cardId) };
  const marker = { generation: 4, revision: 0 };
  const calls = [];
  const app = {
    origin: owner.origin, serializeProject: () => owner, readProjectLifecycle: () => ({ generation: 3, editedRevision: 0 }),
    isProjectLifecycleMarkerCurrent: () => failure !== 'edited',
    replaceProject: async (project, { canApply }) => {
      if (!canApply()) return { ok: false, reason: 'changed' };
      calls.push({ replace: project });
      return { ok: true, marker, project: migrateProject(project) };
    },
    markProjectInstalled: (receipt, options) => calls.push({ receipt, ...options }),
  };
  const actions = {
    openLibraryProject: async () => ({ ok: false, reason: 'not-in-library' }),
    saveBeforeSwitch: async () => {
      calls.push('save');
      if (failure === 'disconnect') link.state = 'disconnected';
      return { ok: failure !== 'save' };
    },
    onMatchedProjectLoaded: async options => { calls.push(options); return { ok: failure !== 'association' }; },
    adoptCardProject: async options => {
      if (options.preserveCurrentProject && !(await actions.saveBeforeSwitch()).ok) return { ok: false };
      return options.applyCardParts(parts, status, { canApply: () => true });
    },
  };
  const EMPTY_CARD_BACKUP = Symbol('confirmed empty');
  const backup = { project: { ...createDefaultProject(), id: status.projectId, name: status.projectName,
    cardBinding: owner.cardBinding }, projectId: status.projectId, head: status.projectHead };
  const deps = { ...picker, cardPartialOrigin, verifiedTabRecovery, useProject: () => app, useCardActions: () => actions,
    useRef: current => ({ current }), useCallback: fn => fn, getCardLinkState: () => link,
    ARTWORK_READONLY_KIND: 'readonly', EMPTY_CARD_BACKUP, studioFingerprintForCard: () => 'studio',
    readCardBackupResult: async () => readLayout ? readLayout(backup) : EMPTY_CARD_BACKUP,
    installedProjectIdFromCardStatus: value => value.projectId };
  const source = readFileSync(new URL('../v3/CardPickup.jsx', import.meta.url), 'utf8');
  const open = new Function(...Object.keys(deps),
    source.slice(source.indexOf('async function readInstalledBackup('), source.indexOf('export function guardStarterPickup('))
    + source.slice(source.indexOf('function useOpenCardProject()'), source.indexOf('export function CardPickup('))
    + 'return useOpenCardProject();')(...Object.values(deps));
  const options = { switchCheck: { projectId: status.projectId, current: () => true, verifyTarget: async () => failure !== 'changed' } };
  function mountStarter(page) {
    const lifecycle = createProjectLifecycle();
    let cleanup;
    const setup = {
      ...deps, useProject: () => ({ ...app, serializeProject: () => starter, projectLifecycle: lifecycle, readProjectLifecycle: () => lifecycle }),
      svgImportTarget, useOptionalCloudLibrary: () => null, useMemo: fn => fn(), useLayoutEffect: fn => fn(),
      useSyncExternalStore: (_, get) => get(), subscribeCardSwitch() {}, cardSwitchPending: () => false,
      useEffect: run => { cleanup = run(); }, keepProjectForCardControls: () => false,
      automaticPickupCurrent: () => () => true, deferPassiveLayoutRead, lifecycleLabel: () => 'New project',
      whenPickupVisible: run => whenPickupVisible(run, page), link,
    };
    Function(...Object.keys(setup),
      source.slice(source.indexOf('async function readInstalledBackup('), source.indexOf('export function forgetCardBackupReads(')).replaceAll('export function', 'function')
      + source.slice(source.indexOf('function useOpenCardProject()')).replace('export function CardPickup(', 'function CardPickup(')
      + 'CardPickup({cardLink: link, active: true});')(...Object.values(setup));
    return cleanup;
  }
  return { open: extra => open({ ...options, ...extra }), calls, owner, marker, status, backup, link, mountStarter };
}

test('a named editor blocks automatic starter layout reads, including a late library miss, but not an explicit open', async () => {
  for (const late of [false, true]) {
    let reads = 0;
    const { link, calls, mountStarter, open } = guestSwitch({ readLayout: backup => { reads++; return backup; } });
    Object.assign(link, { transport: 'direct', validatedBootId: link.readiness.bootId });
    const streaming = { ...link.readiness, capabilities: { studioStreamPriority: 1 }, studioStream: true, streamWindow: 'other' };
    if (!late) link.readiness = streaming;
    const close = mountStarter(new EventTarget());
    if (late) link.readiness = streaming;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 0);
    assert.deepEqual(calls, []);
    close?.();
    assert.equal((await open()).ok, true);
    assert.equal(reads, 1);
  }
});

test('Card Home keeps the explicit open available while automatic layout pickup waits for another editor', () => {
  const source = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const { link } = guestSwitch();
  Object.assign(link, { transport: 'direct', validatedBootId: link.readiness.bootId });
  Object.assign(link.readiness, { capabilities: { studioStreamPriority: 1 }, studioStream: true, streamWindow: 'other', streamScreen: 'pattern' });
  const deps = {
    cardLink: link, installedHome: true, untouchedStarter: true, keepProjectForCardControls: () => false,
    session: { capabilities: { installedControl: true }, draft: { relationship: 'none' },
      installation: { fingerprint: readiness.projectFingerprint }, identity: link.readiness },
    artworkReadOnly: false, pickupFinished: '', resolution: { kind: 'none' }, deferPassiveLayoutRead, deferredLayoutNotice,
  };
  const home = new Function(...Object.keys(deps),
    source.slice(source.indexOf('  const autoPickupTarget ='), source.indexOf('  useEffect(', source.indexOf('  const openingInstalled =')))
    + 'return { openingInstalled, notice: layoutWait };');
  const status = patch => home(...Object.values({ ...deps, ...patch }));
  assert.equal(status().openingInstalled, false);
  assert.equal(status().notice, 'Another Studio window is sending from Patterns. The saved layout check is waiting.');
  assert.equal(status({ untouchedStarter: false }).notice, '');
  assert.equal(status({ pickupFinished: link.readiness.cardId + ':' + link.readiness.bootId }).notice, '');
  const projectHead = link.readiness.projectHead;
  link.readiness.projectHead = '';
  assert.equal(status().notice, '');
  link.readiness.projectHead = projectHead;
  link.readiness.studioStream = false;
  assert.equal(status().openingInstalled, true);
  assert.equal(status().notice, '');
});

test('a prerendered starter waits for both activation and visibility, then opens only once', async () => {
  const page = Object.assign(new EventTarget(), { hidden: true, prerendering: true });
  let reads = 0;
  const { mountStarter } = guestSwitch({ readLayout: backup => { reads++; return backup; } });
  const close = mountStarter(page);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 0);
  page.prerendering = false;
  page.dispatchEvent(new Event('prerenderingchange'));
  page.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  close();
});

test('a delayed library miss cannot attach a new listener after the starter unmounts or changes card', async t => {
  for (const cancelled of [true, false]) {
    const page = new EventTarget();
    const listen = t.mock.method(page, 'addEventListener');
    const { link, mountStarter } = guestSwitch();
    const close = mountStarter(page);
    page.hidden = true;
    if (cancelled) close();
    else link.operationGeneration = 9;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(listen.mock.callCount(), 0);
    close();
  }
});

test('a starter hidden while the library is resolving defers the card read and rechecks its selection on activation', async () => {
  for (const change of ['none', 'unmounted', 'boot', 'operation', 'address']) {
    const page = new EventTarget();
    let reads = 0;
    const { link, calls, mountStarter } = guestSwitch({ readLayout: backup => { reads++; return backup; } });
    const close = mountStarter(page);
    page.hidden = true; // The library promise resolves on the next microtask.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 0);
    assert.deepEqual(calls, []);
    if (change === 'unmounted') close();
    if (change === 'boot') link.readiness = { ...link.readiness, bootId: 'new' };
    if (change === 'operation') link.operationGeneration = 8;
    if (change === 'address') link.host = 'other.invalid';
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, change === 'none' ? 1 : 0, change);
    if (change !== 'none') assert.deepEqual(calls, []);
    close();
  }
});

// Find another card → Open. The first card has a saved layout from an
// earlier look. It must never supply the second card's project evidence.
function guestFoundPiece(answer, { polledId, displayed = {}, fromFind = true, stream } = {}) {
  const { link, open, calls, status } = guestSwitch({ readLayout: layout => layout });
  Object.assign(status, { app: 'Lightweaver', provisioningContractVersion: 1, runtimePhase: 'ready',
    buildId: 'b'.repeat(40), firmwareVersion: '1.9.1', outputReady: true, playbackReady: true });
  Object.assign(link, { operationGeneration: 2, disconnectGeneration: 0, validatedBootId: status.bootId, transport: 'direct' });
  const previous = { state: 'connected-direct', transport: 'direct', card: { id: 'lw-111111111111' }, host: 'tree.local',
    validatedBootId: 'before', readiness: { ...status, cardId: 'lw-111111111111', bootId: 'before',
      projectId: 'tree', projectHead: 'older-layout', currentPatternId: 'fire' } };
  let live = previous, reads = 0;
  const fetchImpl = (url, init) => {
    assert.equal(url, 'http://spirit.local/api/status');
    assert.equal(init.method, 'GET');
    return answer(++reads, init.signal, status, link);
  };
  const deps = {
    useCallback: fn => fn, starter: false, openCardProject: open, cloud: null,
    project: { id: 'tree' }, lifecycle: () => ({}), departingTabPickup, tabPickups: { records: () => [], prior: new Map() },
    guardSwitchedEditor, readProjectLifecycle: () => ({ generation: 1 }),
    listProjectLibraryRecords: () => [],
    cards: { tabs: stream ? [{ id: link.card.id, poll: { checkedAt: Date.now() - (stream.age || 0), bootId: status.bootId },
      answer: { ...status, host: link.host, exact: true } }] : polledId ? [{ id: link.card.id, answer: { projectId: polledId } }] : [] },
    beginCardSwitch: () => () => {}, getCardLinkState: () => live, suspendLights: () => stream?.stop(),
    getFrameEvidence: () => ({ ...previous.readiness, level: 'screen', screen: stream.screen || 'pattern' }),
    getLightsDirector: () => ({ isFollowing: () => stream.following }),
    canControlCard: () => stream.owned, cardControlGeneration: id => id === previous.card.id ? stream.generation : stream.destination, switchTargetKey,
    watchTabDestination: () => { const before = stream.destination; return () => stream.destination === before; },
    performance: { now: () => stream.now }, CARD_LOOK_MS: 30000,
    readPersistedCardIdentity: () => ({ id: live.card.id, pickerSelectionId: 'choice' }),
    isCardLinkConnected: snapshot => snapshot.state === 'connected-direct',
    selectPickerCard: async (card, { expectedProject, liveSwitch, readTabLabels }) => {
      if (card.id === previous.card.id) return { ok: false }; // unavailable on return
      if (stream) {
        stream.tabLabels = readTabLabels === deps.tabPickups.records;
        stream.events.push('read');
        if (stream.read) await stream.read();
      }
      if (liveSwitch) {
        await liveSwitch.stopped;
        if (!liveSwitch.current()) return { reason: 'connection-superseded' };
      }
      if (!matchesPickerProject(status, expectedProject)) return { reason: 'card-project-mismatch' };
      if (stream) stream.events.push('activate');
      live = link;
      return { connected: true };
    },
    disconnectCardLink: () => { calls.push('disconnect'); }, projectAfterLayoutBackup: (_, expected) => expected,
    matchesPickerProject, wifiJoinPending, installedProjectIdFromCardStatus, interruptedStatusRead,
    probeKnownStation: (options, current, probe) => probeKnownStation({ ...options, fetchImpl }, current, probe),
    probeCardTransport: options => probeCardTransport({ ...options, fetchImpl }),
  };
  const source = readFileSync(new URL('../v3/useFoundCard.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('const CONNECT_PROBLEMS'), source.indexOf('export function usePickerConnection(')).replaceAll('export async', 'async')
    + source.slice(source.indexOf('const openPiece ='), source.indexOf('const prepare = useCallback'));
  const found = new Function(...Object.keys(deps), code + 'return openPiece;')(...Object.values(deps));
  const row = { ...link.card, host: link.host, projectId: status.projectId, projectRevision: status.projectRevision,
    projectFingerprint: status.projectFingerprint, ...displayed };
  return { calls, reads: () => reads, previous, status, run: () => found(row, fromFind ? { foundProject: true } : { preferInstalled: true }) };
}

test('a warm card tab can read during live stop but cannot carry a stale handoff into the editor', async () => {
  for (const scenario of ['live', 'idle', 'Find', 'expired', 'lost owner', 'retaken', 'destination owner', 'old boot', 'new boot', 'different route']) {
    let release;
    const events = [];
    const stream = { following: scenario !== 'idle', now: 0, owned: true, generation: 3, events,
      stop: () => new Promise(resolve => { events.push('stop'); release = resolve; }) };
    const f = guestFoundPiece(async (_, signal, reply) => Response.json(reply), { fromFind: scenario === 'Find', stream });
    const pending = f.run();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['idle', 'Find'].includes(scenario) ? ['stop'] : ['stop', 'read'], scenario);
    assert.deepEqual(f.calls, []);
    if (scenario === 'expired') stream.now = 4000;
    if (scenario === 'lost owner') stream.owned = false;
    if (scenario === 'retaken') stream.generation++;
    if (scenario === 'destination owner') stream.destination = 3;
    if (scenario === 'old boot') f.previous.readiness = { ...f.previous.readiness, bootId: 'restarted' };
    if (scenario === 'new boot') f.status.bootId = 'restarted';
    if (scenario === 'different route') f.previous.host = 'other.local';
    release();
    const switched = ['live', 'idle', 'Find'].includes(scenario);
    const result = await pending;
    assert.equal(result.ok, switched, scenario);
    assert.equal(stream.tabLabels, scenario !== 'Find', 'only tab presses reuse the session reader');
    assert.deepEqual(events, switched ? ['stop', 'read', 'activate'] : ['stop', 'read'], scenario);
    assert.equal(f.reads(), switched ? 1 : 0, 'only a current selection gets an independent final check');
    if (!switched) assert.deepEqual(f.calls, []);
  }
});

test('a 40 ms destination read fits inside a 120 ms live stop only on a recently checked tab', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (const age of [0, 30000]) {
    const stream = { following: true, now: 0, owned: true, generation: 3, events: [], age, screen: 'layout',
      stop: () => delay(120), read: () => delay(40) };
    const f = guestFoundPiece(async (_, signal, reply) => Response.json(reply), { fromFind: false, stream });
    const pending = f.run();
    const tick = async ms => {
      stream.now += ms;
      t.mock.timers.tick(ms);
      await new Promise(resolve => setImmediate(resolve));
    };
    await tick(40);
    assert.deepEqual(stream.events, age ? [] : ['read']);
    await tick(80);
    assert.deepEqual(stream.events, age ? ['read'] : ['read', 'activate']);
    if (age) await tick(40);
    assert.deepEqual(stream.events, ['read', 'activate']);
    assert.equal((await pending).ok, true);
    assert.equal(f.reads(), 1, 'independent post-load verification still runs');
  }
});

test('Open a found card checks the search result instead of the older tab answer', async () => {
  const answer = async (_, signal, status) => Response.json(status);
  const f = guestFoundPiece(answer, { polledId: 'earlier' });
  assert.equal((await f.run()).ok, true);
  assert.equal(f.calls.find(call => Object.hasOwn(call, 'replace')).replace.name, 'Mandala Test');
  const tab = guestFoundPiece(answer, { polledId: 'earlier', fromFind: false });
  assert.equal((await tab.run()).ok, false, 'a press on the tab still checks the tab answer');
});

test('Open a found card refuses another project or revision even if the old tab expected it', async () => {
  for (const displayed of [{ projectId: 'other' }, { projectRevision: 1 }, { projectFingerprint: 'c'.repeat(16) }]) {
    const f = guestFoundPiece(async (_, signal, status) => Response.json(status), { polledId: 'art', displayed });
    assert.equal((await f.run()).ok, false, JSON.stringify(displayed));
    assert.deepEqual(f.calls, [], 'no selection, outgoing save or replacement');
    assert.equal(f.reads(), 0);
  }
});

test('Open a found card accepts one slow exact verification of the offline layout without a second press', async () => {
  const f = guestFoundPiece((_, signal, status) => new Promise((resolve, reject) => {
    const answer = setTimeout(() => resolve(Response.json(status)), 2200);
    signal.addEventListener('abort', () => { clearTimeout(answer); reject(signal.reason); }, { once: true });
  }));
  const result = await f.run();
  assert.equal(result.ok, true, result.message);
  assert.equal(f.reads(), 2);
  assert.deepEqual(f.calls.map(step => typeof step === 'string' ? step : step.replace?.name || step.source),
    ['save', 'Mandala Test', 'unassociated']);
});

test('Open a found card distinguishes missing verification from a proven project change', async () => {
  const f = guestFoundPiece(async () => { throw new TypeError('Failed to fetch'); });
  const result = await f.run();
  assert.equal(f.reads(), 2);
  assert.deepEqual(f.calls, ['save', 'disconnect']);
  assert.equal(result.ok, false);
  assert.match(result.message, /did not answer/);
  assert.doesNotMatch(result.message, /project changed/);
});

test('Open a found card ignores a late answer from a previous route or selection', async () => {
  for (const field of ['host', 'validatedBootId', 'operationGeneration', 'disconnectGeneration']) {
    const f = guestFoundPiece(async (_, signal, status, link) => {
      link[field] = 'changed';
      return Response.json(status);
    });
    assert.equal((await f.run()).ok, false, field);
    assert.equal(f.reads(), 1);
    assert.equal(f.calls.some(c => Object.hasOwn(c, 'replace')), false);
  }
});

test('Open a found card never retries an answered mismatch or a refusal', async () => {
  for (const patch of [{ projectId: 'tree' }, { bootId: 'b2' }, { projectHead: 'other' }, { projectRevision: 3 },
    { projectFingerprint: 'ab'.repeat(8) }, { cardId: 'lw-111111111111' }, { wifi: { transitionPending: true } }, null]) {
    const f = guestFoundPiece(async (_, signal, status) => Response.json({ ...status, ...patch }, { status: patch ? 200 : 403 }));
    const result = await f.run();
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(f.reads(), 1);
    assert.deepEqual(f.calls, ['save', 'disconnect']);
  }
});

test('a tab cannot substitute generated strips for an unreadable saved layout, then a fresh press opens the real copy', async () => {
  let attempts = 0;
  const { open, calls } = guestSwitch({ readLayout: backup => ++attempts === 1 ? null : backup });
  assert.deepEqual(await open(), { ok: false, reason: 'layout-read-failed' });
  assert.equal(attempts, 1);
  assert.deepEqual(calls, [], 'no outgoing save, replacement, association or installation receipt');
  assert.deepEqual(await open(), { ok: true, source: 'backup' });
  assert.equal(attempts, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls.some(call => call.receipt), false);
});

test('a tab rejects a changed layout head or project rather than verifying a reconstruction', async () => {
  for (const patch of [{ head: 'old' }, { projectId: 'other' }]) {
    const { open, calls } = guestSwitch({ readLayout: backup => ({ ...backup, ...patch }) });
    assert.equal((await open()).ok, false);
    assert.deepEqual(calls, []);
  }
});

test('a switch superseded during the layout read cannot apply or reconstruct the old selection', async () => {
  for (const readable of [true, false]) {
    let current = true;
    const { open, calls } = guestSwitch({ readLayout: backup => {
      current = false;
      return readable ? backup : null;
    } });
    const result = await open({ switchCheck: { current: () => current, verifyTarget: async () => true } });
    assert.deepEqual(result, { ok: false, reason: 'card-project-mismatch' });
    assert.deepEqual(calls, []);
  }
});

test('an absent layout head, automatic starter pickup and an explicit rebuild still allow installed strips', async () => {
  for (const mode of ['no head', 'starter', 'rebuild']) {
    let reads = 0;
    const { open, calls } = guestSwitch({ projectHead: mode === 'no head' ? '' : 'spirit-head',
      readLayout: () => { reads++; return null; } });
    const options = mode === 'starter' ? { switchCheck: undefined, starterCurrent: () => true } : { rebuild: mode === 'rebuild' };
    assert.equal((await open(options)).ok, true, mode);
    assert.equal(reads, mode === 'starter' ? 1 : 0, mode);
    assert.equal(calls.some(call => call.receipt), true, mode);
  }
});

test('a guest tab rebuild starts with the selected card even if the previous project shares its embedded ID', async () => {
  for (const shared of [false, true]) {
    const { open, calls, owner, marker, status } = guestSwitch({ shared });
    assert.equal((await open()).ok, true);
    const incoming = calls.find(call => Object.hasOwn(call, 'replace')).replace;
    assert.equal(incoming.name, 'Mandala Test');
    assert.equal(incoming.id, status.projectId);
    assert.equal(incoming.layout.strips[0].pixels, 12);
    assert.equal(incoming.layout.svgText, null);
    assert.equal(incoming.cardBinding, undefined);
    assert.notDeepEqual(incoming.pattern.palette, owner.pattern.palette);
    assert.notDeepEqual(incoming.devices.standaloneController.playlist, owner.devices.standaloneController.playlist);
    assert.notEqual(incoming.devices.standaloneController.led.brightnessLimit, 0.013);
    assert.equal(calls[0], 'save');
    assert.deepEqual(calls[2], { source: 'unassociated', expectedMarker: marker });
    assert.equal(calls[3].adoptedProject.name, status.projectName);
    assert.equal(calls[3].receipt.cardId, status.cardId);
    assert.equal(owner.name, 'Tree');
  }
});

test('an offline layout detaches the previous destination and cannot inherit another card binding', async () => {
  const { open, calls, marker, backup } = guestSwitch({ shared: true });
  assert.equal((await open({ useBackup: true, backup })).ok, true);
  assert.equal(calls[0], 'save');
  assert.deepEqual(calls[2], { source: 'unassociated', expectedMarker: marker });
  assert.equal(calls[1].replace.cardBinding, undefined);
  assert.equal(backup.project.cardBinding.cardId, 'lw-111111111111');
  assert.equal(calls.length, 3, 'an offline copy is not an installation receipt');
});

test('a guest tab cannot issue a receipt on save, verification, edit or association failure', async () => {
  for (const failure of ['save', 'changed', 'association', 'edited']) {
    const { open, calls } = guestSwitch({ failure });
    const result = await open();
    assert.equal(result.ok, false, failure);
    assert.equal(calls.some(call => call.receipt), false);
    if (['save', 'changed'].includes(failure)) assert.equal(calls.some(call => Object.hasOwn(call, 'replace')), false);
    else assert.equal(result.replacementCommitted, true, failure);
  }
});

test('a stale offline layout or a disconnect during the outgoing save cannot replace the open work', async () => {
  for (const failure of ['disconnect', 'stale head', 'stale project']) {
    const { open, calls, backup } = guestSwitch({ failure });
    if (failure === 'stale head') backup.head = 'earlier';
    if (failure === 'stale project') backup.projectId = backup.project.id = 'other';
    const result = await open({ useBackup: true, backup });
    assert.equal(result.ok, false, failure);
    assert.equal(calls.some(call => Object.hasOwn(call, 'replace')), false);
  }
});
