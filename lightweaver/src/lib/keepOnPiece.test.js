import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as keep from './keepOnPiece.js';
import { KEEP_TRIES, cardHoldsDesign, cardSaveHoldsUpdate, holdUpdateForCardSave, keepIsDue, readKeepOwed, setKeepOwed } from './keepOnPiece.js';
import { followOf, followRetryDelay } from './followState.js';
import { layoutBackupWarning } from './cardLayoutBackup.js';

const due = { pending: true, owed: ['a'], projectId: 'a', held: false, saving: false, tries: 0 };

test('a failed renderer or a changed controller parks an owed save even when the card answers', () => {
  const underControl = { ...due, generation: 2, editGeneration: 2 };
  assert.equal(keepIsDue(underControl), true);
  for (const follow of ['preview-stopped', 'preview-waiting', 'viewing', 'window', 'paused']) {
    assert.equal(keepIsDue({ ...underControl, follow }), false, follow);
  }
  assert.equal(keepIsDue({ ...underControl, generation: 3 }), false);
  assert.equal(keepIsDue({ ...underControl, editGeneration: null }), false);
});

test('a design is stored only after an edit here, on the piece that already holds it', () => {
  assert.equal(keepIsDue(due), true);
  assert.equal(keepIsDue({ ...due, owed: [] }), false, 'opening a design stores nothing');
  assert.equal(keepIsDue({ ...due, owed: ['b'] }), false, 'another design is not this one');
  assert.equal(keepIsDue({ ...due, pending: false }), false, 'the piece already has it, or holds something else');
  assert.equal(keepIsDue({ ...due, held: true }), false);
  assert.equal(keepIsDue({ ...due, saving: true }), false);
  assert.equal(keepIsDue({ ...due, tries: KEEP_TRIES }), false);
});

test('an unstored edit is remembered over a reload', async () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  await setKeepOwed('a', true, storage);
  assert.deepEqual(readKeepOwed(storage), ['a']);
  await setKeepOwed('b', true, storage);
  await setKeepOwed('b', false, storage);
  assert.deepEqual(readKeepOwed(storage), ['a'], 'work on another piece in between does not lose it');
  await setKeepOwed('a', false, storage);
  assert.deepEqual(readKeepOwed(storage), []);
});

function quietStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

test('a quiet marker survives a passive visit, a different window and an older edit of the same card', async () => {
  const storage = quietStorage();
  const edit = { cardId: 'one', token: 'current' };
  await setKeepOwed('a', true, storage, edit);
  for (const viewer of [undefined, null, { cardId: 'one', token: 'elsewhere' }, { cardId: 'two', token: 'current' }]) {
    await setKeepOwed('a', false, storage, viewer);
    assert.deepEqual(readKeepOwed(storage), ['a']);
  }
  const later = { cardId: 'one', token: 'newer' };
  await setKeepOwed('a', true, storage, later);
  assert.deepEqual(readKeepOwed(storage), ['a'], 'edits do not duplicate the old project entry');
  await setKeepOwed('a', false, storage, edit);
  assert.deepEqual(readKeepOwed(storage), ['a']);
  await setKeepOwed('a', false, storage, later);
  assert.deepEqual(readKeepOwed(storage), []);
});

test('a quiet marker persists across a reload as a reminder and never as a controller grant', async () => {
  const storage = quietStorage();
  await setKeepOwed('a', true, storage, { cardId: 'one', token: 'local', generation: 3 });
  const waiting = { ...due, owed: readKeepOwed(storage), generation: 3 };
  assert.equal(keepIsDue(waiting), false, 'reload has no editor grant');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3, held: true }), false, 'Stage is open');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3, generation: 4 }), false, 'takeover');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3 }), true, 'the original editor after changing screens');
  assert.deepEqual(JSON.parse(storage.getItem('lw_keep_on_piece_v1')), ['a']);
  for (let i = 0; i < 24; ++i) await setKeepOwed('a', true, storage, { cardId: 'other-' + i, token: 'edit-' + i });
  assert.equal(JSON.parse(storage.getItem('lw_keep_on_piece_edits_v1')).length, 20);
});

test('a completed save cannot release an update over another pending card edit', async () => {
  const storage = quietStorage();
  const first = { cardId: 'one', token: 'first' };
  const next = { cardId: 'two', token: 'second' };
  await setKeepOwed('a', true, storage, first);
  assert.equal(cardSaveHoldsUpdate(), false, 'a remembered draft alone is not a countdown');
  const complete = holdUpdateForCardSave();
  await setKeepOwed('a', true, storage, next);
  const cancel = holdUpdateForCardSave();
  try {
    await setKeepOwed('a', false, storage, first);
    complete();
    complete();
    assert.equal(cardSaveHoldsUpdate(), true);
    assert.deepEqual(readKeepOwed(storage), ['a']);
  } finally {
    complete();
    cancel();
  }
  assert.equal(cardSaveHoldsUpdate(), false, 'a failed or abandoned edit can return to browser recovery');
  assert.deepEqual(readKeepOwed(storage), ['a']);
  assert.equal(keepIsDue({ ...due, generation: 2, owed: readKeepOwed(storage) }), false, 'no grant after reload');
});

test('a quiet marker remains when either of two cards with the same project saves first', async () => {
  for (const order of [['one', 'two'], ['two', 'one']]) {
    const storage = quietStorage();
    const edits = order.map(cardId => ({ cardId, token: 'edit-' + cardId }));
    await setKeepOwed('legacy', true, storage);
    for (const edit of edits) await setKeepOwed('a', true, storage, edit);
    await setKeepOwed('a', false, storage, edits[0]);
    assert.deepEqual(readKeepOwed(storage), ['legacy', 'a']);
    await setKeepOwed('a', false, storage, edits[1]);
    assert.deepEqual(readKeepOwed(storage), ['legacy']);
  }
});

// Two windows share an origin. Requests for the same Web Lock wait their turn.
function sharedLocks() {
  const queues = new Map();
  return { request(name, options, run) {
    assert.equal(options.mode, 'exclusive');
    const result = (queues.get(name) || Promise.resolve()).then(run);
    queues.set(name, result);
    return result;
  } };
}

test('a finished save cannot erase a new edit published between its last read and its first write', async () => {
  for (const [cardId, projectId] of [['two', 'b'], ['two', 'a'], ['one', 'a']]) {
    const storage = quietStorage();
    const locks = sharedLocks();
    const first = { cardId: 'one', token: 'first' };
    const next = { cardId, token: 'later' };
    await setKeepOwed('a', true, storage, first, locks);
    let published;
    const resume = () => {
      published ??= setKeepOwed(projectId, true, storage, next, locks);
    };
    const finishing = {
      ...storage,
      setItem(key, value) { resume(); storage.setItem(key, value); },
      removeItem(key) { resume(); storage.removeItem(key); },
    };
    await setKeepOwed('a', false, finishing, first, locks);
    assert.ok(published);
    await published;
    const owed = readKeepOwed(storage);
    assert.equal(keepIsDue({ ...due, projectId, owed, generation: 2, editGeneration: 2 }), true,
      'the newer editor still owes its save after changing rooms');
    assert.deepEqual(owed, [projectId], 'a reload still sees the outstanding project');
    assert.equal(keepIsDue({ ...due, projectId, owed, generation: 2 }), false, 'a reload gets no permission to write');
    await setKeepOwed(projectId, false, storage, next, locks);
    assert.deepEqual(readKeepOwed(storage), []);
  }
});

test('queued publications and a stale same-card completion are compared under the lock', async () => {
  const storage = quietStorage();
  const locks = sharedLocks();
  const old = { cardId: 'one', token: 'old' };
  const newer = { cardId: 'one', token: 'new' };
  const other = { cardId: 'two', token: 'also' };
  await setKeepOwed('a', true, storage, old, locks);
  await Promise.all([
    setKeepOwed('a', true, storage, newer, locks),
    setKeepOwed('b', true, storage, other, locks),
    setKeepOwed('a', false, storage, old, locks),
  ]);
  assert.deepEqual(readKeepOwed(storage), ['a', 'b']);
  const refused = { request: async () => { throw new Error('Lock unavailable'); } };
  await setKeepOwed('a', false, storage, newer, refused);
  assert.deepEqual(readKeepOwed(storage), ['a', 'b'], 'a failed lock must not remove an edit outside the queue');
  await Promise.all([
    setKeepOwed('a', false, storage, newer, locks),
    setKeepOwed('b', false, storage, other, locks),
  ]);
  assert.deepEqual(readKeepOwed(storage), []);
});

test('a quiet marker requires the original editor generation or a receipt for its exact save', () => {
  const edit = { screen: 'pattern', generation: 3 };
  const current = { screen: 'pattern', generation: 3 };
  assert.equal(keep.canSettleKeep(edit, current), true, 'the owner undid the edit');
  assert.equal(keep.canSettleKeep(undefined, current), false, 'passive visit or reload');
  assert.equal(keep.canSettleKeep({ ...edit, generation: null }, current), false, 'never earned control');
  assert.equal(keep.canSettleKeep(edit, { ...current, generation: 5 }), false, 'a different grant');
  assert.equal(keep.canSettleKeep(edit, { ...current, screen: 'layout' }), false, 'Layout cannot see a Patterns-only draft');
  const afterSave = { screen: 'layout', generation: 5, savingEdit: edit };
  assert.equal(keep.canSettleKeep(edit, afterSave), true, 'manual or quiet save with a restart');
  assert.equal(keep.canSettleKeep({ ...edit }, afterSave), false, 'a later edit is still owed');
});

test('a fault reads as reconnecting, and retries slow down without ending', () => {
  assert.equal(followOf({ tone: 'live' }), 'follows');
  assert.equal(followOf(null, 'no answer'), 'reconnecting');
  assert.equal(followOf({ tone: 'refused' }), '');
  assert.deepEqual([1, 2, 3, 4, 40].map(followRetryDelay), [3000, 6000, 12000, 30000, 30000]);
});

const id = 'lw-aaaabbbb1111';
const record = { verified: true, cardId: id, projectRevision: 2, projectFingerprint: 'aa'.repeat(16) };
const live = { ...record, bootId: 'boot', projectId: 'tree' };

test('only the card this design was saved to, and that still says so, is written without a press', () => {
  const tree = { installation: record, readiness: live, cardId: id, projectId: 'tree' };
  assert.equal(cardHoldsDesign(tree), true);
  assert.equal(cardHoldsDesign({ ...tree, cardId: 'c2' }), false, 'another card');
  assert.equal(cardHoldsDesign({ ...tree, readiness: { ...live, projectId: '' } }), false, 'an erased card');
  assert.equal(cardHoldsDesign({ ...tree, readiness: null }), false);
  assert.equal(cardHoldsDesign({ ...tree, readiness: { ...live, projectId: 'mandala' } }), false, 'another piece was put on it');
  assert.equal(cardHoldsDesign({ ...tree, installation: null }), false, 'never saved from here');
});

test('Layout cannot schedule an unverified, stale or incomplete installation even for a same-name length edit', () => {
  const app = readFileSync(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('const holdsDesign ='), app.indexOf('const openCardControl = useCallback'));
  const pending = (installation, readiness) => {
    const deps = { ...keep, cardLink: { card: { id }, readiness, validatedBootId: 'boot' }, projectLifecycle: { installation },
      currentProjectId: 'tree', view: 'layout', customerHome: false, projectName: 'Tree', saveSurface: 'length-save',
      isCardTransportConnected: () => true, projectLifecycleLabel: 'Previously installed', cardBlackedOut: false,
      wiringNeedsTest: false, wireTestOn: false, installActive: false, hardwareOperationActive: false,
      commissioningActive: false, routeHash: '', cardSavePending: false, useKeepOnPiece: options => options };
    return new Function(...Object.keys(deps), code + 'return keeping.pending;')(...Object.values(deps));
  };
  assert.equal(pending(record, live), true);
  assert.equal(pending({ ...record, verified: false }, live), false);
  for (const change of [{ projectRevision: 3 }, { projectFingerprint: '' }, { projectRevision: undefined }, { cardId: 'other' }]) {
    assert.equal(pending(record, { ...live, ...change }), false);
  }
  const old = { ...record, projectRevision: 0, projectFingerprint: '', studioFingerprint: record.projectFingerprint };
  assert.equal(pending(old, { ...live, projectRevision: 0, projectFingerprint: '' }), true);
  assert.equal(pending({ ...old, studioFingerprint: '' }, { ...live, projectRevision: 0, projectFingerprint: '' }), false);
});

test('Layout compares the last quiet firmware read with the verified binding before syncing a project', async () => {
  const app = readFileSync(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('const saveProjectToCard = useCallback'), app.indexOf('// The card holds what this browser last saved'));
  const attempt = async (installation, before, byItself = true, { switching = false, current = true, returned = live, reason } = {}) => {
    const noop = () => {};
    const writes = [];
    const backups = [];
    const warnings = [];
    let reading = before;
    const deps = { ...keep, cardLink: { card: { id }, readiness: live, host: 'lightweaver.local', validatedBootId: 'boot' },
      cloudLibrary: { session: null }, isProjectLifecycleMarkerCurrent: () => current, cardSwitchPending: () => switching,
      saveCardBackupAfterInstall: async options => { backups.push(options); return reason ? { ok: false, reason } : { ok: true }; },
      layoutBackupWarning, getCardLinkState: () => ({ card: { id } }), publishNotice: notice => warnings.push(notice),
      projectLifecycle: { installation }, currentProjectId: 'tree', cardStatus: {}, cardSaveRef: {}, setCardSavePending: noop,
      dismissNoticeKey: noop, beginEditorSave: noop, noteCardAction: noop, finishCardAction: noop, useCallback: fn => fn,
      prepareEditorSave: async () => () => true, withStudioHardwareOperation: (_kind, work) => work(),
      serializeProject: () => ({ id: 'tree' }), studioFingerprintForCard: noop, prepareCompOverlaysForSave: noop,
      compiledWiring: {}, sectionTargets: [], resolveShapeMapForProject: noop, connectedCardEvidence: noop,
      prepareCardDeployment: () => ({ config: {}, runtimePackage: {} }), cardSaveProjectFromSnapshot: noop,
      prepareCardStoragePayload: noop, connectedCardConfigLimitBytes: noop, runtimePackageForCardOperation: () => ({}),
      noteCardCheckHold: noop, noteCardCheckRelease: noop, withCardReadRetry: read => read(), CARD_READ_RETRY: {},
      readCardProjectEvidence: async () => reading,
      syncRuntimePackageToCard: options => {
        writes.push(options.allowProjectChange);
        reading = returned;
        return { rebooting: false };
      },
      waitForCardDeploymentVerification: async (_prepared, { readEvidence }) => readEvidence(), storedByCard: noop, markProjectInstalled: noop,
      flushProjectAutosave: noop, setStandaloneController: noop, commitProjectStateWithoutEdit: noop };
    const save = new Function(...Object.keys(deps), code + 'return saveProjectToCard;')(...Object.values(deps));
    await save({ byItself });
    const safeBackup = writes.length && !switching && current && returned === live;
    assert.equal(backups.length, safeBackup ? 1 : 0);
    if (backups.length) {
      assert.equal(backups[0].verifiedBootId, live.bootId);
      assert.equal(backups[0].project.id, live.projectId);
      assert.equal(backups[0].previousStatus, live);
      assert.equal(backups[0].sameBootSave.evidence, returned);
      if (reason) {
        assert.equal(warnings.length, 1);
        assert.match(warnings[0].title, reason === 'too-big' ? /did not fit/ : /Playback saved.*previous layout.*SVG/);
      }
    }
    return writes;
  };
  assert.deepEqual(await attempt(record, { ...live, projectRevision: 3 }), []);
  assert.deepEqual(await attempt(record, { ...live, bootId: 'restart' }), []);
  assert.deepEqual(await attempt(record, { ...live, projectFingerprint: undefined }), []);
  assert.deepEqual(await attempt(record, live), [false]);
  for (const reason of ['too-big', 'svg-protected']) assert.deepEqual(await attempt(record, live, true, { reason }), [false]);
  assert.deepEqual(await attempt({ ...record, verified: false }, live, false), [true]);
  assert.deepEqual(await attempt(record, live, true, { switching: true }), [false]);
  assert.deepEqual(await attempt(record, live, true, { current: false }), [false]);
  for (const changed of [{ bootId: 'different' }, { cardId: 'other' }, { projectId: 'other' }]) {
    assert.deepEqual(await attempt(record, live, true, { returned: { ...live, ...changed } }), [false]);
  }
});
