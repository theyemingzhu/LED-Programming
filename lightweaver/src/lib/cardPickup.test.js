import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardPickupKey, projectFromCardParts, recoveredProjectFromCardParts } from './cardPickup.js';
import * as picker from './cardPickup.js';
import { createProjectLifecycle, currentInstallation, lifecycleRecordFromState, markEdited, markInstalled, replaceProjectLifecycle } from './projectLifecycle.js';
import { createDefaultProject, migrateProject, normalizeCardBinding } from './projectModel.js';
import { ensureLibraryRecordFor, recallCardProject, rememberCardProject } from './cardProjectMemory.js';
import * as storage from './projectStorage.js';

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
  let active = link, binding, effect;
  const projectLifecycle = replaceProjectLifecycle(createProjectLifecycle());
  const marker = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
  const projectLifecycleRef = { current: { ...projectLifecycle } };
  const deps = {
    ...storage, normalizeCardBinding, currentInstallation, lifecycleRecordFromState, ensureLibraryRecordFor, rememberCardProject,
    LS_AUTOSAVE_KEY: primary, LS_AUTOSAVE_BACKUP_KEY: backup, autosaveEnabled: true, cardDraft: null,
    recoveryBaselineRef: { current: { primary: previous, backup: previous } }, onlineHandoffRef: {}, saveTimerRef: {},
    projectLifecycleRef, projectLifecycle, useCallback: fn => fn, useRef: current => ({ current }), useEffect: fn => { effect = fn; },
    serializeProject: () => old, cardBinding: null, setCardBinding: value => { binding = value; }, commitBaseline() {},
    dispatchProjectLifecycle: ({ installation }) => {
      projectLifecycleRef.current = markInstalled(projectLifecycleRef.current, installation);
      Object.assign(projectLifecycle, projectLifecycleRef.current);
      return projectLifecycleRef.current;
    },
    studioFingerprintForCard: () => 'b'.repeat(16), readProjectLifecycle: () => projectLifecycleRef.current,
    cardLink: link, getCardLinkState: () => active, isCardLinkConnected: () => true, recoveredProjectFromCardParts,
    replaceProject: async project => ({ ok: true, project: migrateProject(project), marker }),
    isProjectLifecycleMarkerCurrent: () => fault !== 'edited',
    onMatchedProjectLoaded: async () => {
      if (fault === 'other card') active = { ...link, card: { id: 'lw-0123456789ab' } };
      if (fault === 'other tab') copies.set(primary, 'newer draft');
      return { ok: fault !== 'association' };
    },
  };
  const apply = new Function(...Object.keys(deps),
    section(context, 'const lifecycleRecordWriteReadyRef', 'const prepareOnlineCardHandoff')
    + section(context, 'const markProjectInstalled =', 'const readProjectLifecycle =')
    + section(setup, 'const recordCardInstallation =', 'const applyCardParts =')
    + section(setup, 'const applyRecoveredCardParts =', 'const startFromCard =')
    + 'return { applyRecoveredCardParts, saveBrowserRecovery };')(...Object.values(deps));
  return { copies, previous, primary, backup, status, binding: () => binding,
    run: () => apply.applyRecoveredCardParts({ strips: [{ id: 's', pin: 18, pixels: 41 }] }, status, { canApply: () => true }),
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
