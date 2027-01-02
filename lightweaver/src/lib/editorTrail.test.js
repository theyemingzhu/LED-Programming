import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as trail from './cardActionTrail.js';
import * as editor from './editorTrail.js';
import { cardSaveHoldsUpdate, holdUpdateForCardSave } from './keepOnPiece.js';
import * as bar from './cardTabs.js';
import { deriveCardSessionView } from './cardSessionView.js';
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

function switchPress() {
  const src = read('../components/card/CardTabs.jsx');
  const press = src.slice(src.indexOf('const canWait = tab'), src.indexOf('// The next gesture owns'));
  let reply, pending, cleanup, check, switched, markerCurrent = true;
  const tab = { id: 'lw-111111111111', piece: 'Private name', record: {},
    poll: { bootId: 'new-boot', checkedAt: Date.now() }, answer: { bootId: 'new-boot' } };
  const live = { card: { id: tab.id }, state: 'connected-direct', validatedBootId: 'new-boot', transport: 'direct',
    readiness: { cardId: tab.id, bootId: 'new-boot', projectId: 'sample-project', projectRevision: 7,
      knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true, runtimePhase: 'ready',
      projectFingerprint: 'a'.repeat(32), projectHead: 'b'.repeat(64) } };
  const open = { id: live.readiness.projectId, revision: 7, fingerprint: live.readiness.projectFingerprint };
  const action = { current: null };
  const deps = {
    ...trail, ...bar, link: live, switchingId: '', switches: () => true, close() {}, setSwitchingId() {},
    openPiece: () => new Promise(resolve => { reply = resolve; }), getCardLinkState: () => live,
    currentCardSwitch: () => ({ cardId: tab.id }), CARD_LOOK_MS: 30000,
    useCallback: fn => fn, useRef: () => action, useState: () => [pending, value => { pending = value; }],
    useLayoutEffect: effect => { cleanup = effect(); }, useEffect: effect => { check = effect; },
    readProjectLifecycle: () => ({ generation: 3, editedRevision: 0 }), isProjectLifecycleMarkerCurrent: () => markerCurrent,
    look(value) { switched = value; }, openCard() {}, setNotice() {},
  };
  const render = Function(...Object.keys(deps), 'session', press + '\nreturn press;');
  const commit = (project = open) => {
    const click = render(...Object.values(deps), deriveCardSessionView({ link: live, project }));
    check?.();
    return () => click(tab);
  };
  const click = commit({ id: 'previous' });
  return { click, live, open, commit, reply: value => reply(value), unmount: () => cleanup?.(),
    canSkip: () => switched?.current(), expire: () => { tab.poll.checkedAt -= 30000; },
    replace: () => { markerCurrent = false; } };
}

test('a switch waits for the actual opened target, never copying the last card into the reply', async () => {
  const { click, reply, commit, canSkip, expire } = switchPress();
  const pending = click();
  assert.equal(recent()[0]?.kind, 'switch');
  assert.ok(!recent().some(e => e.step === 'ok'));
  reply({ ok: true });
  await pending;
  assert.equal(canSkip(), false, 'the visible editor has not confirmed this switch yet');
  commit();
  assert.equal(canSkip(), true);
  expire();
  assert.equal(canSkip(), false);
  assert.equal(recent().at(-1).code, 'opened');
  assert.equal(recent().at(-1).revision, 7);
  const rejected = click();
  reply({ ok: false, reason: 'card-project-mismatch', message: 'Private message' });
  await rejected;
  assert.equal(canSkip(), undefined);
  assert.equal(recent().at(-1).step, 'failed');
  assert.doesNotMatch(JSON.stringify(recent()), /Private|sample-project/);
});

test('a connected switch to a different same-ID shared draft does not confirm the installation', async () => {
  const { click, reply, commit, open, canSkip } = switchPress();
  const pending = click();
  reply({ ok: true });
  await pending;
  const draft = { ...open, fingerprint: 'c'.repeat(32), name: 'Private comp' };
  commit(draft);
  commit(draft);
  assert.equal(canSkip(), false);
  assert.deepEqual(recent().map(e => [e.step, e.code]), [['start', undefined], ['draft', 'mismatch']]);
  assert.match(trail.formatCardActionTrail(), /switch · draft .*mismatch/);
  assert.doesNotMatch(trail.formatCardActionTrail(), /Private|sample-project|new-boot/);
});

test('an unverified switch settles without polling, while a partial verified on the next render counts as opened', async () => {
  for (const verified of [true, false]) {
    trail.clearCardActionTrail();
    const { click, reply, commit, live, open } = switchPress();
    const pending = click();
    reply({ ok: true });
    await pending;
    const partial = { id: open.id, origin: { kind: 'card-partial', cardId: live.card.id } };
    commit(partial);
    assert.equal(recent().length, 1);
    commit(verified ? { ...partial, ...open } : partial);
    assert.deepEqual(recent().map(e => e.step), ['start', verified ? 'ok' : 'draft']);
    assert.equal(recent().at(-1).code, verified ? 'opened' : 'unverified');
    commit(open);
    assert.equal(recent().length, 2);
  }
});

test('an unmount, changed foreground or newer selection cancels exactly the outstanding switch', async () => {
  for (const change of [
    t => t.unmount(), t => t.replace(),
    t => { t.live.validatedBootId = t.live.readiness.bootId = 'again'; },
    t => { t.live.card.id = t.live.readiness.cardId = 'other'; },
    t => { t.live.readiness.projectFingerprint = 'c'.repeat(32); },
    t => { t.live.readiness.projectRevision++; },
    t => { t.live.operationGeneration = 2; },
    t => { t.live.requiresStableRevalidation = true; },
  ]) {
    trail.clearCardActionTrail();
    const trip = switchPress();
    const pending = trip.click();
    trip.reply({ ok: true });
    await pending;
    change(trip);
    trip.commit();
    trip.commit();
    assert.equal(trip.canSkip(), false);
    assert.deepEqual(recent().map(e => e.step), ['start', 'cancelled'], String(change));
  }
  for (const next of ['unmount', 'cancel', 'another click']) {
    trail.clearCardActionTrail();
    const t = switchPress();
    const first = t.click();
    if (next === 'unmount') t.unmount();
    t.reply(next === 'cancel' ? { ok: false, reason: 'cancelled' } : { ok: true });
    await first;
    if (next === 'another click') {
      const second = t.commit({ id: t.open.id })();
      t.reply({ ok: true });
      await second;
    }
    t.commit();
    assert.deepEqual(recent().map(e => e.step), next === 'another click'
      ? ['start', 'cancelled', 'start', 'ok'] : ['start', 'cancelled'], next);
  }
});

test('Recent check describes the draft without claiming confirmation', () => {
  const source = read('../components/card/CardActionTrail.jsx');
  const summary = Function('saveReasonText', 'layoutSummary', 'tabReasonText',
    source.slice(source.indexOf('const titles ='), source.indexOf('const durationLabel'))
    + 'return summary;')(trail.saveReasonText, trail.layoutSummary, trail.tabReasonText);
  const label = code => summary({ click: 2, kind: 'switch', step: 'draft', elapsed: 12, code });
  assert.match(label('mismatch'), /Card switch · editing a separate draft/);
  assert.match(label('unverified'), /editing a draft · match unverified/);
  trail.finishCardAction(trail.beginCardAction('switch'), 'draft', {
    code: 'mismatch', tabReason: 'layout-differs', tabCopies: 2, tabMatches: 0,
  });
  assert.match(summary(recent().at(-1)),
    /Card switch · editing a separate draft · Saved layout differs from playback · Browser copies 2 · Playback matches 0/);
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

test('the returning editor sees the exact manual layout failure until a newer stored save', () => {
  const status = { cardId: 'lw-111111111111', bootId: 'returned', projectId: 'private-art',
    projectRevision: 7, projectFingerprint: 'a'.repeat(16) };
  const link = { card: { id: status.cardId }, readiness: status, validatedBootId: status.bootId };
  const installed = { ...status, verified: true };
  const issue = (current = link, id = status.projectId, installation = installed) =>
    editor.manualLayoutIssue(current, id, installation);
  const save = (screen = 'card') => editor.storedByCard(editor.beginEditorSave(link, screen, false),
    status.cardId, status, status.bootId);
  const previous = save();
  const writer = save();
  assert.equal(issue(), '');
  let observed;
  const unsubscribe = trail.subscribeCardActionTrail(() => { observed = issue(); });
  Object.assign(writer.check, { stage: 'readback', issue: 'refused' });
  writer.finish({ ok: false, reason: 'failed' });
  unsubscribe();
  assert.equal(observed, 'refused');
  assert.equal(issue({ ...link, readiness: { ...status, projectHead: 'changed' } }), 'refused');
  assert.equal(issue({ ...link, card: { id: 'other' } }), '');
  assert.equal(issue({ ...link, validatedBootId: 'older' }), '');
  assert.equal(issue(link, 'other'), '');
  assert.equal(issue(link, status.projectId, null), '');
  assert.equal(issue(link, status.projectId, { ...installed, verified: false }), '');
  for (const key of Object.keys(status)) {
    assert.equal(issue({ ...link, readiness: { ...status, [key]: 'other' } }), '', key);
  }
  assert.equal(issue(link, status.projectId, { ...installed, projectRevision: 8 }), '');
  assert.equal(issue(link, status.projectId, { ...installed, projectFingerprint: 'different' }), '');
  previous.finish({ ok: true, verifiedHead: 'b'.repeat(64) });
  assert.equal(issue(), 'refused', 'a late copy cannot hide the latest refusal');
  trail.finishCardAction(editor.beginEditorSave(link, 'pattern', true), 'blocked', { code: 'not-ready' });
  assert.equal(issue(), 'refused');
  const late = save();
  assert.equal(issue(), '');
  save().finish({ ok: true, verifiedHead: 'c'.repeat(64) });
  late.finish({ ok: false });
  assert.equal(issue(), '', 'stale failure cannot replace a verified result');
  save('pattern').finish({ ok: false });
  assert.equal(issue(), '', 'only the manual Card writer is reported here');
  save().finish({ ok: false, reason: 'too-big' });
  assert.equal(issue(), 'full');
  assert.doesNotMatch(JSON.stringify(trail.readCardActionTrail()), /lw-111111111111|returned|private-art|aaaaaaaaaaaaaaaa/);
  trail.clearCardActionTrail();
  assert.equal(issue(), '');
});

test('a Card copy caution requires the selected card and a known revision, including zero', () => {
  for (const projectRevision of [0, undefined, null, -1, 0.5, '0']) {
    const status = { cardId: 'lw-aaaaaaaa1111', projectId: 'piece', projectRevision,
      bootId: 'current', projectFingerprint: 'a'.repeat(16) };
    const card = { id: status.cardId };
    const link = { card, expectedCard: card, readiness: status, validatedBootId: status.bootId };
    const installed = { ...status, verified: true };
    editor.storedByCard(editor.beginEditorSave(link, 'card', false), card.id, status, status.bootId)
      .finish({ ok: false });
    assert.equal(editor.manualLayoutIssue(link, status.projectId, installed),
      projectRevision === 0 ? 'unconfirmed' : '', String(projectRevision));
    for (const expectedCard of [{ id: 'lw-bbbbbbbb1111' }, { cardId: 'lw-bbbbbbbb1111' }]) {
      assert.equal(editor.manualLayoutIssue({ ...link, expectedCard }, status.projectId, installed), '');
    }
  }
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
    holdUpdateForCardSave, prepareEditorSave: async () => null, reportStoppedSave() {}, projectId: 'test',
  };
  const save = Function(...Object.keys(deps), handler + '\nreturn savePreviewToCard;')(...Object.values(deps));
  await save({ byItself: true });
  assert.equal(cardSaveHoldsUpdate(), false, 'refused preflight releases the update');
  assert.deepEqual(recent().map(e => [e.kind, e.step, e.code]),
    [['save', 'start', 'quiet-save'], ['save', 'blocked', 'not-ready']]);
  assert.match(trail.formatCardActionTrail(), /could not confirm control/i);
});

test('manual wiring confirmation records only a verified current save, never a trial, refusal or rollback', async () => {
  const source = read('../components/layout/shared/CardPushControl.jsx');
  const handler = source.slice(source.indexOf('const finishWiringTest = async'), source.indexOf('const pushing = action.status'));
  const cardId = 'lw-111111111111', projectId = 'private-project';
  const status = { cardId, projectId, projectRevision: 4, bootId: 'new-boot', projectFingerprint: 'a'.repeat(16) };
  const attempt = { projectId, host: 'card.invalid', revision: 3, generation: 2,
    prepared: { cardId, config: { piece: { id: projectId }, projectRevision: 4 } } };
  const noop = () => {};
  for (const action of ['confirmed', 'writer busy', 'trial changed', 'no reply', 'superseded', 'rollback']) {
    trail.clearCardActionTrail();
    const calls = [];
    let backup;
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
      writeOfflineBackup: (savedAttempt, report) => { calls.push('copy'); backup = { savedAttempt, report }; },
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
      assert.equal(backup.savedAttempt, attempt);
      assert.ok(backup.report?.check, 'the confirmed wiring save must hand its receipt to the layout copy');
      Object.assign(backup.report.check, { stage: 'readback', issue: 'refused' });
      backup.report.finish({ ok: false, reason: 'failed' });
      const layout = recent().at(-1);
      assert.equal(recent().length, entries.length + 1);
      assert.equal(layout.step, 'layout');
      assert.equal(layout.layoutResult, 'refused');
      assert.equal(layout.layoutStage, 'readback');
      const link = { card: { id: cardId }, validatedBootId: status.bootId, readiness: status };
      const issue = generation => editor.manualLayoutIssue(link, projectId, { ...status, verified: true }, generation);
      assert.equal(issue(attempt.generation), 'refused');
      assert.equal(issue(attempt.generation + 1), '');
      for (const key of ['click', 'cardId', 'bootId', 'projectId', 'revision']) assert.equal(layout[key], entries.at(-1)[key]);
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
  let send, resolve, finishCapture;
  const capturing = new Promise(done => { finishCapture = done; });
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
    REAL_PATTERN_BY_ID: new Map(), previewReplyTimeout: () => 100, previewRestoreRef: { current: { dirty: false, capturing } },
    projectAuthorizationRef: { current: null }, retryWhileTransient: task => task(),
    pushLivePreviewToCard: () => new Promise(done => { resolve = done; }), noteControllerScreen: noop,
    lastCardPlayingRef: {}, setStatusKind: noop, setStatus: noop,
  };
  const click = Function(...Object.keys(deps), run + browse + '\nreturn scheduleBrowseLivePreview;')(...Object.values(deps));
  for (const patternId of ['ocean', 'fire']) {
    click({ patternId }, deps.selectedTarget);
    await Promise.resolve();
    const pending = send();
    if (patternId === 'ocean') {
      await new Promise(done => setImmediate(done));
      assert.equal(resolve, undefined, 'the first press waits for the selected card’s own look');
      finishCapture();
    }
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
