import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as trail from './cardActionTrail.js';
import * as editor from './editorTrail.js';
import { sendToAll } from './placeSession.js';
import { releaseCardControl } from './cardController.js';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const recent = () => trail.readCardActionTrail().recent;
test.beforeEach(() => trail.clearCardActionTrail());

test('only the original comp edit can link its save countdown to the press', () => {
  const status = { cardId: 'lw-111111111111', bootId: 'first', projectId: 'original', projectRevision: 0 };
  const start = (previous = [], separate = false) => editor.beginCompAction(status, status.projectId, 'ocean', previous, separate);
  for (const changed of [{ cardId: 'lw-222222222222' }, { bootId: 'new' }, { projectId: 'other' }, { projectRevision: 1 }]) {
    assert.equal(start().takeTimer({ ...status, ...changed }), null);
  }
  assert.equal(start(null).takeTimer(status), null, 'same-tile audition');
  assert.equal(start([], true).takeTimer(status), null, 'separate preview');
  const press = start();
  const id = press.takeTimer(status);
  assert.ok(id);
  assert.equal(press.takeTimer(status), null, 'a later edit cannot borrow this click');
  press.accepted(status);
  trail.noteCardTimer(id, 'no-deadline');
  assert.equal(recent().at(-1).step, 'timer');
  assert.match(trail.formatCardActionTrail(), /no save deadline/i);
});

test('a composition receipt requires the selected grouping, column and rendered edit exactly once', () => {
  const status = { cardId: 'lw-111111111111', bootId: 'first', projectId: 'original', projectRevision: 0 };
  const old = [{}], fresh = [{ sourcePatternId: 'aurora' }, { sourcePatternId: 'fire' }];
  const chosen = { groupingId: 'private-group', columnId: 'private-column' };
  const start = () => editor.beginCompositionSwitch(status, status.projectId, chosen, old);
  const source = { ...chosen };
  const stale = editor.beginCompositionSwitch(status, status.projectId, { ...chosen, current: () => false }, old);
  assert.equal(stale.takeTimer(status, source), null, 'an intervening gesture cannot supply the save');
  const superseded = start();
  assert.ok(superseded.takeTimer(status, source));
  superseded.tag(new Uint8Array(6), fresh, source);
  superseded.takeTimer(status, { ...source });
  superseded.accepted(status);
  assert.equal(recent().at(-1).step, 'cancelled', 'a late reply cannot confirm an edit that was replaced');
  for (const wrong of [{ groupingId: 'other' }, { columnId: 'other' }]) {
    const press = start();
    assert.equal(press.takeTimer(status, { ...source, ...wrong }), null);
    assert.equal(press.takeTimer(status, source), null);
  }
  for (const wrong of [{ cardId: 'lw-222222222222' }, { bootId: 'new' }, { projectId: 'other' }, { projectRevision: 1 }]) {
    assert.equal(start().takeTimer({ ...status, ...wrong }, source), null);
  }
  const press = start(), pixels = new Uint8Array(6);
  press.tag(pixels, old);
  assert.equal(editor.pressForFrame(pixels), undefined);
  const id = press.takeTimer(status, source);
  assert.ok(id);
  assert.equal(press.takeTimer(status, source), null);
  press.tag(pixels, old, source);
  press.tag(pixels, fresh, { ...source });
  assert.equal(editor.pressForFrame(pixels), undefined);
  press.tag(pixels, fresh, source);
  assert.equal(editor.pressForFrame(pixels), press);
  press.accepted({ ...status, bootId: 'other' });
  assert.equal(recent().at(-1).step, 'preview');
  press.accepted(status);
  assert.equal(recent().at(-1).step, 'ok');
  assert.equal(recent().at(-1).kind, 'composition');
  assert.doesNotMatch(JSON.stringify(recent()), /private-|aurora|fire/);
});

test('only a deliberate release is recorded, preserving a real controller refusal', async () => {
  const link = { host: '127.0.0.1', card: { id: 'lw-111111111111' } };
  await releaseCardControl(link, { generation: 1, provisional: true });
  assert.deepEqual(recent(), []);
  const result = await releaseCardControl(link, { generation: 1 });
  assert.equal(result.reason, 'controller-required');
  assert.deepEqual(recent().map(e => [e.kind, e.step]), [['release', 'start'], ['release', 'blocked']]);
});

test('a switch waits for the actual opened target, never copying the last card into the reply', async () => {
  const src = read('../components/card/CardTabs.jsx');
  const press = src.slice(src.indexOf('const press = async'), src.indexOf('// The next gesture owns'));
  let reply;
  const tab = { id: 'lw-111111111111', piece: 'Private name', record: {} };
  const live = { card: { id: tab.id }, state: 'connected-direct', validatedBootId: 'new-boot', transport: 'direct',
    readiness: { cardId: tab.id, bootId: 'new-boot', projectId: 'sample-project', projectRevision: 7 } };
  const deps = {
    ...trail, switchingId: '', canWait: () => false, switches: () => true, close() {}, setSwitchingId() {},
    openPiece: () => new Promise(resolve => { reply = resolve; }), getCardLinkState: () => live,
    look() {}, openCard() {}, setNotice() {},
  };
  const click = Function(...Object.keys(deps), press + '\nreturn press;')(...Object.values(deps));
  const pending = click(tab);
  assert.equal(recent()[0]?.kind, 'switch');
  assert.ok(!recent().some(e => e.step === 'ok'));
  reply({ ok: true });
  await pending;
  assert.equal(recent().at(-1).code, 'opened');
  assert.equal(recent().at(-1).revision, 7);
  const rejected = click(tab);
  reply({ ok: false, reason: 'card-project-mismatch', message: 'Private message' });
  await rejected;
  assert.equal(recent().at(-1).step, 'failed');
  assert.doesNotMatch(JSON.stringify(recent()), /Private|sample-project/);
});

test('a group click distinguishes two commands, an actual reply and a lost reply verified by readback', async () => {
  const pieces = ['01', '02'].map((n, i) => ({
    cardId: 'lw-1111111111' + n, artworkId: 'work-' + n, projectId: 'drawing-' + n, host: '127.0.0.' + (i + 1),
    bootId: 'boot-' + n, exact: true, reachable: true, looks: [{ name: 'Fire', id: 'fire' }],
  }));
  const id = editor.beginGroupLook({ kind: 'look' });
  const calls = [];
  const result = await sendToAll(pieces, { kind: 'look', name: 'Fire' }, {
    actionId: id,
    reservation: { verify() {}, live: () => true, failures: new Map(), discovered: 2 },
    fetchImpl: async (url, options) => {
      const first = new URL(url).hostname === pieces[0].host;
      calls.push(options.method || 'GET');
      if (first) return Response.json({ ok: true, cardId: pieces[0].cardId, appliedPatternId: 'fire' });
      if (options.method === 'POST') throw new Error('private failure');
      return Response.json({ cardId: pieces[1].cardId, bootId: pieces[1].bootId,
        projectId: pieces[1].projectId, capabilities: { exactWrites: { version: 1 } }, currentPatternId: 'fire' });
    },
  });
  assert.equal(result.summary.accepted, 1);
  assert.equal(result.results[1].readback, 'matches');
  assert.deepEqual(calls, ['POST', 'POST', 'GET']);
  const events = recent();
  assert.equal(events.filter(e => e.step === 'sent').length, 2);
  assert.equal(events.filter(e => e.code === 'command-accepted').length, 1);
  assert.equal(events.filter(e => e.code === 'readback-match').length, 1);
  assert.equal(new Set(events.slice(1).map(e => e.cardId)).size, 2);
  assert.equal(new Set(events.map(e => e.click)).size, 1);
  assert.doesNotMatch(JSON.stringify(events), /private|127\.0\.0/);
  editor.finishGroupLook(id, result.results, pieces, true);
  assert.deepEqual([recent().at(-1).step, recent().at(-1).code], ['failed', 'partial']);
});

test('a confirmed save records the returned revision exactly once, even if a later action is already open', () => {
  const link = { card: { id: 'lw-111111111111' }, readiness: { bootId: 'before', projectId: 'work', projectRevision: 2 } };
  const first = editor.beginEditorSave(link, 'layout', true);
  const other = editor.beginEditorSave({ card: { id: 'lw-222222222222' } }, 'pattern', false);
  editor.storedByCard(first, link.card.id, { projectId: 'work', projectRevision: 3 }, 'returned');
  trail.finishCardAction(first, 'blocked', { code: 'not-ready' });
  trail.finishCardAction(other, 'cancelled', { code: 'superseded' });
  const events = recent();
  assert.deepEqual(events.filter(e => e.click === events[0].click).map(e => [e.step, e.revision]),
    [['start', 2], ['verified', 3], ['ok', 3]]);
  assert.equal(events[3].code, 'stored');
  assert.equal(events[3].cardId, events[0].cardId);
  assert.notEqual(events[3].cardId, events[1].cardId);
  assert.notEqual(events[3].bootId, events[0].bootId);
  assert.deepEqual(trail.readCardActionTrail().frozen, []);
});

test('a quiet save without write permission is blocked, never reported as stored', async () => {
  const src = read('../v3/lw-pattern.jsx');
  const handler = src.slice(src.indexOf('const savePreviewToCard = async'), src.indexOf('// A cancelled press must'));
  const deps = { ...trail, ...editor, layoutHasLights: true, installPreparing: false, cardSwitchPending: () => false,
    staleCardConflict: false, lookLoss: false, lookKeepOutcome: null, setSavedDraft() {}, setInstallPreparing() {},
    noteCardCheckHold() {}, noteCardCheckRelease() {}, setSavingLayoutCopy() {}, saveAnywayRef: {},
    cardLink: { card: { id: 'lw-111111111111' }, readiness: { bootId: 'original', projectId: 'test' } },
    prepareEditorSave: async () => null, reportStoppedSave() {}, projectId: 'test',
  };
  const save = Function(...Object.keys(deps), handler + '\nreturn savePreviewToCard;')(...Object.values(deps));
  await save({ byItself: true });
  assert.deepEqual(recent().map(e => [e.kind, e.step, e.code]),
    [['save', 'start', 'quiet-save'], ['save', 'blocked', 'not-ready']]);
  assert.match(trail.formatCardActionTrail(), /could not confirm control/i);
});

test('manual wiring confirmation records only a verified current save, never a trial, refusal or rollback', async () => {
  const source = read('../components/layout/shared/CardPushControl.jsx');
  const handler = source.slice(source.indexOf('const finishWiringTest = async'), source.indexOf('const pushing = action.status'));
  const cardId = 'lw-111111111111', projectId = 'private-project';
  const status = { cardId, projectId, projectRevision: 4, bootId: 'new-boot' };
  const attempt = { projectId, host: 'card.invalid', revision: 3, generation: 2,
    prepared: { cardId, config: { piece: { id: projectId }, projectRevision: 4 } } };
  const noop = () => {};
  for (const action of ['confirmed', 'writer busy', 'trial changed', 'no reply', 'superseded', 'rollback']) {
    trail.clearCardActionTrail();
    const calls = [];
    const deps = {
      ...trail, ...editor, wiringCandidate: { attempt, activationId: 'trial' }, CARD_SLOW_READ_MS: 15_000,
      getCardLinkState: () => ({ transport: 'direct' }), setWiringTestState: noop, setPushStatus: noop,
      setLightTestActivity: noop, getLightTestActivity: noop, dispatchAction: noop, setWiringCandidate: noop,
      markCardLookConfirmed: noop, standaloneController: {}, installerSetup: false, failedAttemptRef: {},
      withCardWriteOwnership: async (op, host, run) => action === 'writer busy' ? undefined : run(),
      withStudioHardwareOperation: async (op, run) => run(),
      verifyWiringTestOutput: async () => status, settleLinkAfterTestRestart: async () => {},
      checkSaveTrial: async () => { if (action === 'trial changed') throw new Error('private'); },
      confirmCardWiringCandidate: async () => { calls.push('confirm'); },
      rollbackCardWiringCandidate: async () => { calls.push('rollback'); },
      waitForReadyDeploymentVerification: async () => {
        calls.push('read');
        if (recent().some(e => e.code === 'stored')) calls.push('premature receipt');
        if (action === 'no reply') throw new Error('private');
        return { verification: { ok: true, cardId }, sample: { verified: true, status } };
      },
      assertCurrentAttempt: () => {
        if (action === 'superseded' && calls.includes('read')) throw Object.assign(new Error('private'), { reason: 'project-changed' });
      },
      markProjectInstalled: () => calls.push('install'), publishVerifiedReadiness: async () => {},
      recordInstallerWiringConfirmation: noop, recordArtworkVersion: noop, onInstalled: noop,
      writeOfflineBackup: () => calls.push('copy'),
    };
    const finish = Function(...Object.keys(deps), handler + '\nreturn finishWiringTest;')(...Object.values(deps));
    await finish(action !== 'rollback');
    const entries = recent();
    if (action === 'rollback') {
      assert.deepEqual(calls, ['rollback']);
      assert.deepEqual(entries, []);
      continue;
    }
    assert.equal(entries[0]?.code, 'manual-save', action);
    assert.equal(new Set(entries.map(e => e.click)).size, 1);
    assert.doesNotMatch(JSON.stringify(entries), /private|card\.invalid|new-boot/);
    if (action === 'confirmed') {
      assert.deepEqual(calls, ['confirm', 'read', 'install', 'copy']);
      assert.deepEqual(entries.map(e => e.step), ['start', 'storing', 'verified', 'ok']);
      assert.equal(entries.at(-1).code, 'stored');
      assert.equal(entries.at(-1).revision, 4);
      assert.equal(entries.at(-1).cardId, entries[0].cardId);
      assert.ok(entries.at(-1).bootId);
    } else {
      const blocked = ['writer busy', 'trial changed'].includes(action);
      assert.deepEqual(calls, blocked ? [] : ['confirm', 'read']);
      assert.equal(entries.at(-1).step, blocked ? 'blocked' : action === 'superseded' ? 'cancelled' : 'failed');
      assert.equal(entries.some(e => e.code === 'stored'), false);
    }
  }
});

test('a native tile has one click number until its verified reply, and an obsolete answer cannot confirm it', async () => {
  const src = read('../v3/lw-pattern.jsx');
  const run = src.slice(src.indexOf('const scheduleLivePreview = useCallback'), src.indexOf('const retryLatestPreview ='));
  const browse = src.slice(src.indexOf('const scheduleBrowseLivePreview = useCallback'), src.indexOf('// Clicking a target tab'));
  const cardLink = { card: { id: 'lw-111111111111' }, transport: 'direct',
    readiness: { cardId: 'lw-111111111111', bootId: 'boot-3', projectId: 'work', projectRevision: 3 } };
  const noop = () => {};
  let send, resolve;
  const deps = {
    ...trail, ...editor, cardLink, useCallback: fn => fn, document: { hidden: false }, cardHost: '127.0.0.10',
    placeCardId: cardLink.card.id, projectId: 'work', getCardLinkState: () => cardLink, selectedTarget: { id: 'all' },
    setSameTabPreviewCard: noop, restartPickEpoch: { current: 1 }, currentPatternPreviewAccess: () => 'ready',
    editorMaySend: () => true, getCardController: () => ({ generation: 3 }), claimEditor: async () => 3,
    resolveCardBridgePreference: async () => ({ needsBridge: false }), blockPatternCardEffect: noop,
    cardSwitchPending: () => false, setPatternCardGate: noop, setHandoffUrl: noop, onOpenLocalHandoff: noop,
    setPlaceLook: noop, setCardMovedTo: noop, latestPreviewDelivery: {}, latestPreviewIntent: {}, livePreviewTimer: {},
    livePreviewSeq: { current: 0 }, patternAccessRef: { current: 'ready' }, setPreviewChecks: noop, setPreviewFailure: noop,
    dispatchPreviewAction: noop, markCardLookConfirmed: noop, setTimeout: fn => { send = fn; }, clearTimeout: noop,
    getActiveCardTransportAuthority: () => null, resumeEditor: noop, editorPaused: () => false,
    REAL_PATTERN_BY_ID: new Map(), previewReplyTimeout: () => 100, previewRestoreRef: { current: { dirty: true } },
    projectAuthorizationRef: { current: null }, retryWhileTransient: task => task(),
    pushLivePreviewToCard: () => new Promise(done => { resolve = done; }), noteControllerScreen: noop,
    lastCardPlayingRef: {}, setStatusKind: noop, setStatus: noop,
  };
  const click = Function(...Object.keys(deps), run + browse + '\nreturn scheduleBrowseLivePreview;')(...Object.values(deps));
  for (const patternId of ['ocean', 'fire']) {
    click({ patternId }, deps.selectedTarget);
    await Promise.resolve();
    const pending = send();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(recent().at(-1)?.kind, 'pattern');
    assert.ok(!recent().some(e => e.step === 'ok' && e.patternId === patternId));
    if (patternId === 'fire') deps.livePreviewSeq.current++;
    resolve({ ok: true, appliedPatternId: patternId });
    await pending;
  }
  assert.deepEqual(recent().filter(e => e.step === 'ok').map(e => [e.patternId, e.code]), [['ocean', 'command-accepted']]);
  assert.equal(recent().at(-1).step, 'cancelled');
});
