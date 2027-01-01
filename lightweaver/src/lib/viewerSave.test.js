import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';
import { getCardController, observeCardController } from './cardController.js';
import { getSharedCardLink } from './cardLink.js';
import { editorLeads, prepareEditorSave } from './editorControl.js';
import { cardActionReducer, createCardActionState } from './cardAction.js';
import { CARD_READ_RETRY, CardPushError, cardConfigRequiresWiringTest, cardGaveNoAnswer, withCardReadRetry } from './cardPushClient.js';
import { canOfferViewerSave, patternStorageTarget } from './viewerSave.js';
import { reverifyInstallation } from './projectLifecycle.js';
import { cardChangedSinceSeen } from './patternGate.js';
import * as keep from './keepOnPiece.js';
import { beginEditorSave, storedByCard } from './editorTrail.js';
import { finishCardAction, noteCardAction } from './cardActionTrail.js';

const id = 'lw-112233445566';
const paired = { id, pickerSelectionId: 'picked' };
const projectId = 'folds';
const installation = { verified: true, cardId: id, projectRevision: 0, projectFingerprint: 'ab'.repeat(32) };
const readiness = { cardId: id, bootId: 'b1', projectId, projectRevision: 0, projectFingerprint: installation.projectFingerprint,
  commandReady: true, knownGoodProject: true, outputReady: true };
const link = { card: { id }, expectedCard: paired, host: 'lightweaver.local', validatedBootId: 'b1',
  state: 'connected-direct', transport: 'direct', readiness };
const cards = { connected: true, liveId: id, edited: { id } };
const args = { paired, link, cards, projectId, installation, control: { state: 'free' } };

// Run the actual Patterns preflight and its header slot with the previous
// installation still verified. Stop before issuing any hardware command.
async function interruptedSave(interruption, byItself = false, evidence = {}) {
  const source = readFileSync(new URL('../v3/lw-pattern.jsx', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('const savePreviewToCard = async'), source.indexOf('const saveReceipt ='));
  const start = source.indexOf('<PieceStatus testId="pattern-install-on-card"');
  const slot = source.slice(start, source.indexOf('</PieceStatus>', start) + '</PieceStatus>'.length);
  const { code } = transformSync(`const render = () => (${slot})`, { loader: 'jsx' });
  const noop = () => {};
  let allowed = true, reads = 0, sends = 0, writes = 0, message = '';
  const notices = [];
  let tone = '';
  let cardSave = createCardActionState();
  const record = evidence.record || installation;
  const live = evidence.live || readiness;
  const projectLifecycle = { installation: record, generation: 1, editedRevision: 0 };
  const quietEdit = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
  const currentQuietEdit = { current: quietEdit };
  let latestLifecycle = projectLifecycle;
  const captures = [];
  const remembered = [];
  let pendingNote = null;
  const deps = {
    ...keep, patternStorageTarget,
    beginEditorSave, storedByCard, finishCardAction, noteCardAction,
    cardLink: { ...link, readiness: live }, cardHost: link.host, layoutHasLights: true, cardSwitchPending: () => false, installPreparing: false,
    projectId, liveCardId: id, previewEditor: { current: { active: true, generation: 1, projectId } },
    setSavedDraft: noop, setInstallPreparing: noop, noteCardCheckHold: noop, noteCardCheckRelease: noop,
    staleCardConflict: false, lookLoss: null, lookKeepOutcome: null, compHoldingLights: {}, saveAnywayRef: {},
    prepareEditorSave: async () => {
      if (interruption === 'refused') throw new Error('Another window has control.');
      return interruption === 'before' ? null : () => allowed;
    },
    editingProjectOnly: false, currentPatternInstallAccess: () => 'ready', installIntentRef: {}, projectAuthorizationRef: {},
    pendingSaveRef: {}, cancelRestartPick: noop, projectLifecycle, quietEdit, currentQuietEdit, quietWiringNotice: {},
    capturePatternInstall: targetId => {
      captures.push([targetId, latestLifecycle.generation, latestLifecycle.editedRevision]);
      return installed => remembered.push(installed);
    },
    isProjectLifecycleMarkerCurrent: marker => Number.isSafeInteger(marker?.generation)
      && marker.generation === latestLifecycle.generation && Number.isSafeInteger(marker?.revision)
      && marker.revision === latestLifecycle.editedRevision,
    draftLooks: {}, board: {}, standaloneController: {}, serializeProject: noop,
    preparePatternSave: () => ({ prepared: { runtimePackage: evidence.target || {}, config: { projectRevision: 0, projectFingerprint: 'cd'.repeat(32) } } }), runtimePackageForCardOperation: value => value,
    setHandoffUrl: noop, setStatusKind: value => { tone = value; }, setSavingLayoutCopy: noop,
    setStatus: value => { message = value; if (value) notices.push({ tone, message }); },
    window: { location: { hash: '#screen=pattern' } },
    prepareCardStoragePayload: noop, connectedCardConfigLimitBytes: noop, checkCardLayoutWriteSafety: async () => ({ ok: true }),
    withCardReadRetry: (read, options) => withCardReadRetry(read, { ...options, sleep: noop }), CARD_READ_RETRY, cardGaveNoAnswer,
    readCardProjectEvidence: async () => { reads++; if (interruption === 'silent') throw new TypeError('offline'); return evidence.before || live; },
    matchesCurrentCardProjectEvidence: () => true, structurallyInstalledRecord: () => record, studioFingerprintsForCard: noop,
    cardChangedSinceSeen, setStaleCardConflict: () => { message = 'conflict'; }, readCardStatusEnvelope: async () => evidence.status || live,
    getCardWiringStatus: async () => {
      allowed = interruption === 'ready';
      if (interruption === 'replacement') deps.previewEditor.current.generation++;
      if (evidence.change === 'comp') currentQuietEdit.current = { ...quietEdit };
      if (evidence.change === 'revision') latestLifecycle = { ...projectLifecycle, editedRevision: 1 };
      if (evidence.change === 'card') deps.cardReadingRef.current = { ...live, cardId: 'lw-0123456789ab' };
      return evidence.wiring || {};
    },
    assertCardDeploymentPreflightIdentity: noop,
    cardConfigRequiresWiringTest, cardReadingRef: { current: live }, allowLookRemovalRef: {},
    newSaveAttemptId: () => 'attempt', pendingDraftFingerprint: noop,
    writePendingCardSave: receipt => { pendingNote = receipt; return true; },
    clearPendingCardSave: ({ pending }) => { assert.equal(pending, pendingNote); pendingNote = null; return true; },
    pushConfigToCard: async (_, { canApply }) => {
      sends++;
      if (evidence.change === 'before-dispatch') latestLifecycle = { ...projectLifecycle, editedRevision: 1 };
      if (canApply && !canApply(live)) {
        throw Object.assign(new Error('superseded'), { reason: 'project-changed', delivery: 'not-sent' });
      }
      writes++;
      if (evidence.failure) throw evidence.failure;
      throw Object.assign(new Error('mock stopped'), { status: 409 });
    },
    dispatchCardSave: action => { cardSave = cardActionReducer(cardSave, action); },
    React, PieceStatus: 'piece-status', SaveToCardButton: 'save-button', connected: true, pieceHasLook: true,
    hasUnsavedLookChanges: false, pieceIsOurs: true, holdPreviewSave: false, colorOrderOpen: false, switchingCard: false,
    comp: false, previewCue: false, following: 'viewing', keeping: {}, storing: false, cardBlackedOut: false, currentSave: false,
    stackInstallBlockerIds: null, handoffInvalid: false, installGate: { allowed: true }, savingLayoutCopy: false,
  };
  const save = new Function(...Object.keys(deps), handler + '\nreturn savePreviewToCard;')(...Object.values(deps));
  const pending = save({ byItself });
  assert.equal(keep.cardSaveHoldsUpdate(), true, 'preflight protects the save even before a write');
  await pending;
  if (evidence.retry) await save({ byItself });
  assert.equal(keep.cardSaveHoldsUpdate(), false, 'interrupted manual and automatic attempts release the update');
  const attempts = ['before', 'refused'].includes(interruption) ? 0 : evidence.retry ? 2 : 1;
  assert.deepEqual(captures, Array(attempts).fill([projectId, quietEdit.generation, quietEdit.revision]));
  // Even the mock send stops without a verified install. Nothing may sync.
  assert.deepEqual(remembered, []);
  const slotDeps = { ...deps, savePreviewToCard: save, cardSave, keepsItself: cardSave.status !== 'failed' };
  const props = new Function(...Object.keys(slotDeps), code + '\nreturn render().props;')(...Object.values(slotDeps));
  return { reads, sends, writes, message, cardSave, props, notices, pendingNote, route: deps.window.location.hash };
}

for (const [status, message] of [
  [0, 'The card reports this look, but the save receipt was incomplete. Check the card before saving again.'],
  [503, 'Studio could not confirm this save. Check the card before saving again.'],
]) test(`Patterns preserves an unconfirmed live save after ${status || 'a lost reply'}`, async () => {
  const failure = new CardPushError('live-look-unconfirmed', message, null, status);
  const result = await interruptedSave('ready', status === 503, { failure });
  assert.equal(result.writes, 1);
  assert.equal(result.message, message);
  assert.equal(result.pendingNote?.attemptId, 'attempt');
  assert.equal(result.pendingNote?.projectFingerprint, 'cd'.repeat(32));
  assert.equal(result.props.onPiece, false);
  assert.equal(result.props.children.props.onCard, false);
});

test('Patterns retires the pending note after a definitive card refusal', async () => {
  const failure = new CardPushError('http', 'The card refused this change.', null, 409);
  const result = await interruptedSave('ready', false, { failure });
  assert.equal(result.writes, 1);
  assert.equal(result.pendingNote, null);
  assert.equal(result.message, failure.message);
});

test('Patterns cannot confirm a failed save with the previous installation after all reads time out', async () => {
  const { reads, writes, message, props } = await interruptedSave('silent');
  assert.equal(reads, CARD_READ_RETRY.tries);
  assert.equal(writes, 0);
  assert.match(message, /Not saved to the card: it did not answer/);
  assert.equal(props.children.props.children, 'Retry card save');
  assert.equal(props.children.props.onCard, false);
  assert.equal(props.onPiece, false);
});

test('Patterns reports an interrupted manual save before a check or while waiting for wiring, without a send', async () => {
  for (const stage of ['wiring', 'before']) {
    const { reads, writes, message, props } = await interruptedSave(stage);
    assert.equal(reads, stage === 'before' ? 0 : 1);
    assert.equal(writes, 0);
    assert.match(message, /Nothing was sent/);
    assert.equal(props.children.props.onCard, false);
    assert.equal(props.children.props.children, 'Retry card save');
    const quiet = await interruptedSave(stage, true);
    assert.equal(quiet.cardSave.status, 'idle');
    assert.equal(quiet.message, '');
    assert.equal(quiet.writes, 0);
  }
  const replacement = await interruptedSave('replacement');
  assert.equal(replacement.cardSave.status, 'idle');
  assert.equal(replacement.message, '');
  assert.equal(replacement.writes, 0);
  assert.equal(replacement.props.children.props.onCard, true);
});

test('Patterns keeps the controller refusal and does not confirm a save against the earlier receipt', async () => {
  const { reads, writes, message, props } = await interruptedSave('refused');
  assert.equal(reads, 0);
  assert.equal(writes, 0);
  assert.equal(message, 'Another window has control.');
  assert.equal(props.children.props.onCard, false);
});

test('a matching installation never makes the starter preview strips eligible for a pattern save', () => {
  const target = { projectId, installation, readiness, cardId: id, layoutHasLights: true };
  assert.equal(patternStorageTarget(target), true);
  assert.equal(patternStorageTarget({ ...target, layoutHasLights: false }), false);
  assert.equal(patternStorageTarget({ ...target, projectId: 'other' }), false);
  assert.equal(patternStorageTarget({ ...target, cardId: 'other' }), false);
  assert.equal(patternStorageTarget({ ...target, readiness: { ...readiness, projectFingerprint: 'cd'.repeat(32) } }), false);
});

test('Patterns only schedules a quiet save after the restored receipt is reverified for this exact installation', () => {
  const target = { cardId: id, projectId, layoutHasLights: true, readiness };
  const restored = { installation: { ...installation, verified: false }, installedRevision: 0, editedRevision: 0 };
  const check = current => reverifyInstallation(restored, { ...current, studioProjectId: projectId }).installation;
  const newer = { ...readiness, projectRevision: 1 };
  assert.equal(check(newer).verified, false);
  assert.equal(patternStorageTarget({ ...target, installation: check(newer), readiness: newer }), false);
  assert.equal(patternStorageTarget({ ...target, installation: restored.installation }), false);
  assert.equal(patternStorageTarget({ ...target, installation: check(readiness) }), true);
  for (const change of [{ projectRevision: 1 }, { projectRevision: undefined }, { cardId: 'lw-0123456789ab' },
    { projectFingerprint: '' }, { projectFingerprint: null }, { projectFingerprint: 'invalid' }]) {
    assert.equal(patternStorageTarget({ ...target, installation, readiness: { ...readiness, ...change } }), false);
  }
});

test('Patterns rechecks quiet saves at the send boundary without blocking a deliberate draft save', async () => {
  const newer = { ...readiness, projectRevision: 1 };
  const restored = { ...installation, verified: false };
  for (const evidence of [{ record: restored, live: newer }, { before: newer }, { status: newer },
    { status: { ...readiness, bootId: 'new' } }, { before: { ...readiness, projectFingerprint: undefined } }]) {
    const result = await interruptedSave('ready', true, evidence);
    assert.equal(result.writes, 0);
    assert.equal(result.message, '');
  }
  const conflict = await interruptedSave('ready', true, { before: { ...readiness, projectFingerprint: 'cd'.repeat(32) } });
  assert.equal(conflict.message, 'conflict');
  assert.equal(conflict.writes, 0);
  assert.equal((await interruptedSave('ready', true)).writes, 1);
  assert.equal((await interruptedSave('ready', false, { record: restored, live: newer })).writes, 1);
});

test('a changed quiet edit stops the save during wiring or at the final sender check', async () => {
  for (const change of ['comp', 'revision', 'before-dispatch']) {
    const result = await interruptedSave('ready', true, { change });
    assert.equal(result.reads, 1, change);
    assert.equal(result.sends, change === 'before-dispatch' ? 1 : 0, change);
    assert.equal(result.writes, 0, change);
    assert.equal(result.cardSave.status, 'idle', change);
    assert.equal(result.message, '', change);
  }
});

test('quiet wiring blocks explain the light test once without opening it or saving', async () => {
  const outputs = [{ id: 'out1', pin: 16, pixels: 12 }];
  const target = { led: { outputs } };
  for (const wiring of [{ hasCandidate: true, outputs }, { outputs: [{ ...outputs[0], pin: 17 }] }]) {
    const result = await interruptedSave('ready', true, { wiring, target, retry: true });
    assert.equal(result.reads, 2);
    assert.equal(result.sends, 0);
    assert.equal(result.writes, 0);
    assert.equal(result.route, '#screen=pattern');
    assert.equal(result.cardSave.status, 'idle');
    assert.equal(result.notices.length, 1);
    assert.equal(result.notices[0].tone, 'info');
    assert.match(result.notices[0].message, /not saved.*wiring.*light test/i);
    assert.doesNotMatch(result.notices[0].message, /opening|save to card/i);
  }
  for (const change of ['comp', 'revision', 'card', 'lost-control']) {
    const result = await interruptedSave(change === 'lost-control' ? 'wiring' : 'ready', true,
      { change, target, wiring: { hasCandidate: true, outputs } });
    assert.deepEqual(result.notices, [], change);
    assert.equal(result.sends, 0);
  }
  const manual = await interruptedSave('ready', false, { target, wiring: { hasCandidate: true, outputs } });
  assert.match(manual.route, /screen=card&section=setup&task=install-project.*resume=candidate/);
  assert.equal(manual.sends, 0);
});

test('an idle exact installation offers an explicit save on Wi-Fi or through the card page without claiming', () => {
  assert.equal(canOfferViewerSave(args), true);
  assert.equal(canOfferViewerSave({ ...args, link: { ...link, transport: 'bridge', state: 'connected-bridge' } }), true);
  assert.equal(canOfferViewerSave({ ...args, control: { state: 'owned', reason: 'save' } }), true);
  assert.deepEqual(args.control, { state: 'free' });
});

test('renaming a matched drawing in Layout leaves an explicit in-place save in the passive header', () => {
  const source = readFileSync(new URL('../components/LayoutScreen.jsx', import.meta.url), 'utf8');
  const save = source.slice(source.indexOf('const saveToCard = () =>'), source.indexOf('const renderSideActions ='));
  const { code } = transformSync(save, { loader: 'jsx' });
  let presses = 0;
  const deps = {
    React, PieceStatus: 'piece-status', SaveToCardButton: 'save-to-card',
    connected: true, installedOnCard: false, layoutHasLights: true, onSaveInPlace: () => presses++,
    keepFailed: false, wiringNeedsTest: false, installerSetup: false, cardSavePending: false,
    changeSentence: '', layoutChangeKind: '', showRefreshWarning: false, saveTip: '',
  };
  const render = new Function(...Object.keys(deps), code + '\nreturn renderSave;')(...Object.values(deps));
  for (const variant of ['full', 'text', 'icon']) {
    const { props } = render(variant);
    assert.equal(props.onPiece, false);
    assert.equal(props.needsSave, false);
    assert.equal(props.allowViewerSave && canOfferViewerSave(args), true, variant);
    assert.equal(props.children.props.onCard, false);
    assert.equal(props.children.props.disabled, false);
  }
  assert.equal(presses, 0);
  render('full').props.children.props.onClick();
  assert.equal(presses, 1);
});

test('a viewer never offers to save over another controller, a parked viewer or a test', () => {
  for (const control of [{ state: 'other' }, { state: 'checking' }, { state: 'view' }, { state: 'busy' },
    { state: 'free', label: 'Desk' }, { state: 'free', busy: true }, { state: 'owned', reason: 'test' },
    { state: 'owned', reason: 'group' }, { state: 'owned', reason: 'save', busy: true }]) {
    assert.equal(canOfferViewerSave({ ...args, control }), false, JSON.stringify(control));
  }
});

test('the visible project and live, paired, selected card must still be the exact installation', () => {
  for (const change of [{ paired: { ...paired, pickerSelectionId: 'other' } }, { projectId: 'new' },
    { installation: { ...installation, verified: false } }, { installation: { ...installation, cardId: 'other' } },
    { cards: { ...cards, switchingCard: true } }, { cards: { ...cards, edited: { id: 'elsewhere' } } },
    { cards: { ...cards, liveId: 'elsewhere' } }]) {
    assert.equal(canOfferViewerSave({ ...args, ...change }), false, JSON.stringify(change));
  }
  for (const change of [{ state: 'revalidating' }, { missedPings: 1 }, { activity: 'pending' }, { cardBlank: true },
    { requiresStableRevalidation: true }, { handoffCorrelation: {} }, { validatedBootId: '' },
    ...[{ bootId: 'b2' }, { cardId: 'other' }, { projectId: 'elsewhere' }, { projectRevision: 1 },
      { projectFingerprint: 'cd'.repeat(32) }, { projectFingerprint: 1 }, { commandReady: false }, { wiringProbation: { active: true } },
      { wifi: { transitionPending: true } }].map(status => ({ readiness: { ...readiness, ...status } }))]) {
    assert.equal(canOfferViewerSave({ ...args, link: { ...link, ...change } }), false, JSON.stringify(change));
  }
});

test('only the press requests save control, never takes it or starts the editor, and loses it on takeover', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const current = { ...link, readiness: { ...readiness, capabilities: { controllerLease: 1 },
    controller: { active: false, busy: false, generation: 0 } } };
  const actions = [];
  const grant = { active: true, busy: false, generation: 1, expiresInMs: 15000 };
  t.mock.method(getSharedCardLink(), 'getState', () => current);
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    actions.push(JSON.parse(options.body).action);
    return { ok: true, json: async () => ({ ok: true, cardId: id, bootId: 'b1', controller: grant }) };
  });
  observeCardController(current);
  const offer = () => canOfferViewerSave({ ...args, link: current, control: getCardController(id) });
  assert.equal(offer(), true);
  assert.equal(await prepareEditorSave(current, true), null);
  assert.deepEqual(actions, []);
  const allowed = await prepareEditorSave(current);
  assert.equal(allowed(), true);
  assert.equal(offer(), true);
  assert.equal(editorLeads(getCardController(id)), false);
  observeCardController({ ...current, readiness: { ...current.readiness, controller: { ...grant, generation: 2 } } });
  assert.equal(allowed(), false);
  assert.equal(offer(), false);
  await assert.rejects(prepareEditorSave(current), /Another window has control/);
  assert.deepEqual(actions, ['claim']);
});
