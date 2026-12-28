import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as keep from './keepOnPiece.js';
import { KEEP_TRIES, cardHoldsDesign, keepIsDue, readKeepOwed, setKeepOwed } from './keepOnPiece.js';
import { followOf, followRetryDelay } from './followState.js';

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

test('an unstored edit is remembered over a reload', () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  setKeepOwed('a', true, storage);
  assert.deepEqual(readKeepOwed(storage), ['a']);
  setKeepOwed('b', true, storage);
  setKeepOwed('b', false, storage);
  assert.deepEqual(readKeepOwed(storage), ['a'], 'work on another piece in between does not lose it');
  setKeepOwed('a', false, storage);
  assert.deepEqual(readKeepOwed(storage), []);
});

function quietStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

test('a quiet marker survives a passive visit, a different window and an older edit of the same card', () => {
  const storage = quietStorage();
  const edit = { cardId: 'one', token: 'current' };
  setKeepOwed('a', true, storage, edit);
  for (const viewer of [undefined, null, { cardId: 'one', token: 'elsewhere' }, { cardId: 'two', token: 'current' }]) {
    setKeepOwed('a', false, storage, viewer);
    assert.deepEqual(readKeepOwed(storage), ['a']);
  }
  const later = { cardId: 'one', token: 'newer' };
  setKeepOwed('a', true, storage, later);
  assert.deepEqual(readKeepOwed(storage), ['a'], 'edits do not duplicate the old project entry');
  setKeepOwed('a', false, storage, edit);
  assert.deepEqual(readKeepOwed(storage), ['a']);
  setKeepOwed('a', false, storage, later);
  assert.deepEqual(readKeepOwed(storage), []);
});

test('a quiet marker persists across a reload as a reminder and never as a controller grant', () => {
  const storage = quietStorage();
  setKeepOwed('a', true, storage, { cardId: 'one', token: 'local', generation: 3 });
  const waiting = { ...due, owed: readKeepOwed(storage), generation: 3 };
  assert.equal(keepIsDue(waiting), false, 'reload has no editor grant');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3, held: true }), false, 'Stage is open');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3, generation: 4 }), false, 'takeover');
  assert.equal(keepIsDue({ ...waiting, editGeneration: 3 }), true, 'the original editor after changing screens');
  assert.deepEqual(JSON.parse(storage.getItem('lw_keep_on_piece_v1')), ['a']);
  for (let i = 0; i < 24; ++i) setKeepOwed('a', true, storage, { cardId: 'other-' + i, token: 'edit-' + i });
  assert.equal(JSON.parse(storage.getItem('lw_keep_on_piece_edits_v1')).length, 20);
});

test('a quiet marker remains when either of two cards with the same project saves first', () => {
  for (const order of [['one', 'two'], ['two', 'one']]) {
    const storage = quietStorage();
    const edits = order.map(cardId => ({ cardId, token: 'edit-' + cardId }));
    setKeepOwed('legacy', true, storage);
    for (const edit of edits) setKeepOwed('a', true, storage, edit);
    setKeepOwed('a', false, storage, edits[0]);
    assert.deepEqual(readKeepOwed(storage), ['legacy', 'a']);
    setKeepOwed('a', false, storage, edits[1]);
    assert.deepEqual(readKeepOwed(storage), ['legacy']);
  }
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
  const attempt = async (installation, before, byItself = true) => {
    const noop = () => {};
    const writes = [];
    const deps = { ...keep, cardLink: { card: { id }, readiness: live, host: 'lightweaver.local', validatedBootId: 'boot' },
      projectLifecycle: { installation }, currentProjectId: 'tree', cardStatus: {}, cardSaveRef: {}, setCardSavePending: noop,
      dismissNoticeKey: noop, beginEditorSave: noop, noteCardAction: noop, finishCardAction: noop, useCallback: fn => fn,
      prepareEditorSave: async () => () => true, withStudioHardwareOperation: (_kind, work) => work(),
      serializeProject: () => ({ id: 'tree' }), studioFingerprintForCard: noop, prepareCompOverlaysForSave: noop,
      compiledWiring: {}, sectionTargets: [], resolveShapeMapForProject: noop, connectedCardEvidence: noop,
      prepareCardDeployment: () => ({ config: {}, runtimePackage: {} }), cardSaveProjectFromSnapshot: noop,
      prepareCardStoragePayload: noop, connectedCardConfigLimitBytes: noop, runtimePackageForCardOperation: () => ({}),
      noteCardCheckHold: noop, noteCardCheckRelease: noop, withCardReadRetry: read => read(), CARD_READ_RETRY: {},
      readCardProjectEvidence: async () => before, syncRuntimePackageToCard: options => writes.push(options.allowProjectChange),
      waitForCardDeploymentVerification: () => ({ cardId: id }), storedByCard: noop, markProjectInstalled: noop,
      flushProjectAutosave: noop, setStandaloneController: noop, commitProjectStateWithoutEdit: noop };
    const save = new Function(...Object.keys(deps), code + 'return saveProjectToCard;')(...Object.values(deps));
    await save({ byItself });
    return writes;
  };
  assert.deepEqual(await attempt(record, { ...live, projectRevision: 3 }), []);
  assert.deepEqual(await attempt(record, { ...live, bootId: 'restart' }), []);
  assert.deepEqual(await attempt(record, { ...live, projectFingerprint: undefined }), []);
  assert.deepEqual(await attempt(record, live), [false]);
  assert.deepEqual(await attempt({ ...record, verified: false }, live, false), [true]);
});
