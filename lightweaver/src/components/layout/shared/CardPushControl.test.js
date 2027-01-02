import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { normalizeCardProjectEvidence } from '../../../lib/cardIdentity.js';
import { classifyCardDeploymentResume, correlateCardDeploymentReadinessEvidence, waitForCardDeploymentVerification } from '../../../lib/cardDeployment.js';
import { conflictsWithHeldRoute, discoverCardStatus } from '../../../lib/cardConnection.js';
import { cardControlBinding } from '../../../lib/cardController.js';
import { initialCardLinkState, noteCardRestartPlanned, noteCardRestartSettled, reduceCardLink } from '../../../lib/cardLink.js';
import { activateAndWaitForCardWiring } from '../../../lib/cardWiringSafety.js';
import { saveTrialWiringPoll } from '../../../lib/wiringTrial.js';
import { beginEditorSave, manualLayoutIssue, storedByCard } from '../../../lib/editorTrail.js';
import { cardActionLabel, clearCardActionTrail, noteCardAction, readCardActionTrail } from '../../../lib/cardActionTrail.js';
import { cardSaveHoldsUpdate, holdUpdateForCardSave } from '../../../lib/keepOnPiece.js';
import { LAYOUT_BACKUP_TOO_BIG_SENTENCE, layoutBackupWarning } from '../../../lib/cardLayoutBackup.js';

const source = await readFile(new URL('./CardPushControl.jsx', import.meta.url), 'utf8');

test('cached retry and candidate mutations revalidate the prepared project transaction', () => {
  assert.match(source, /assertCurrentAttempt\(attempt\)[\s\S]*pushConfigToCard/);
  assert.match(source, /assertCurrentAttempt\(wiringCandidate\.attempt\)[\s\S]*activateAndWaitForCardWiring/);
  assert.match(source, /if \(visible\)[\s\S]*assertCurrentAttempt\(wiringCandidate\.attempt\)[\s\S]*confirmCardWiringCandidate/);
  assert.match(source, /else \{[\s\S]*assertCurrentAttempt\(wiringCandidate\.attempt\)[\s\S]*rollbackCardWiringCandidate/);
});

test('final card verification combines project identity with fresh runtime readiness', () => {
  assert.match(source, /readReadyDeploymentEvidence/);
  assert.match(source, /readCardProjectEvidence/);
  assert.match(source, /readCardStatusEnvelope/);
});

test('a resumed or expiring wiring test re-reads the exact card and clears stale confirmation controls', () => {
  assert.match(source, /resume-physical-test[\s\S]*expiresAt/);
  assert.match(source, /!\['testing', 'unverified'\]\.includes\(wiringTestState\)[\s\S]*getCardWiringStatus/);
  assert.match(source, /status\.cardId === expectedCardId/);
  assert.match(source, /setWiringCandidate\(null\)[\s\S]*dispatchAction\(\{ type: 'fail'/);
});

test('reading an uncertain activation only resumes its exact staged or active transaction', async () => {
  const start = source.indexOf('  const readWiringActivation = async () => {');
  const end = source.indexOf('  const finishWiringTest = async', start);
  assert.ok(start > 0 && end > start);
  const activationId = 'same-light-test';
  const exactStatus = {
    activationId, cardId: 'card-a', buildId: 'build-a',
    projectRevision: 1, projectFingerprint: 'exact-project', remainingMs: 35_000,
  };
  const attempt = { host: 'lightweaver.local', prepared: {
    cardId: exactStatus.cardId, buildId: exactStatus.buildId,
    config: { projectRevision: exactStatus.projectRevision, projectFingerprint: exactStatus.projectFingerprint },
  } };
  for (const [status, next, showsTest] of [
    [{ ...exactStatus, state: 'staged' }, 'staged', false],
    [{ ...exactStatus, state: 'testing' }, 'testing', true],
    [{ ...exactStatus, state: 'testing', cardId: 'card-b' }, 'activation-unverified', false],
    [{ ...exactStatus, state: 'testing', activationId: 'other-test' }, 'activation-unverified', false],
  ]) {
    let phase;
    let checks = 0;
    let candidate;
    const deps = {
      wiringCandidate: { attempt, activationId },
      setWiringTestState: value => { phase = value; },
      assertCurrentAttempt: value => assert.equal(value, attempt),
      getCardLinkState: () => ({ transport: 'direct' }),
      getCardWiringStatus: async ({ host, transport, timeoutMs }) => {
        assert.deepEqual({ host, transport, timeoutMs }, { host: attempt.host, transport: 'direct', timeoutMs: 15_000 });
        checks += 1;
        return status;
      },
      CARD_SLOW_READ_MS: 15_000,
      classifyCardDeploymentResume,
      setPushStatus: () => {},
      setWiringCandidate: value => { candidate = value; },
      showActiveWiringTest: async verifiedAttempt => {
        assert.equal(verifiedAttempt, attempt);
        phase = 'testing';
      },
      CardPushError: Error,
      dispatchAction: () => assert.fail('recovery must not reset to a new install'),
    };
    const read = new Function(...Object.keys(deps), `${source.slice(start, end)}\nreturn readWiringActivation;`)(...Object.values(deps));
    await read();
    assert.equal(checks, 1);
    assert.equal(phase, next);
    assert.equal(Boolean(candidate?.expiresAt), showsTest);
  }
});

// Captured from the paired GPIO 18 / 41-pixel card after its successful
// reboot. These are the identity and readiness fields from its real
// /api/firmware-info and /api/status responses (boot-ba0b2420).
const installedCard = {
  app: 'Lightweaver', cardId: 'lw-b0fe81f61b44', firmwareVersion: '1.1.47',
  buildId: '8c45aa2a2bf97acdfd73cc318d86d71fc51bb6ac',
  bootId: 'boot-ba0b2420-b0fe81f61b44', projectRevision: 1,
  projectFingerprint: '5114901f1ff2db01f25fc15b660464e95114901f1ff2db01f25fc15b660464e9',
  outputs: [{ pin: 18, pixels: 41 }], knownGoodProject: true,
  commandReady: true, runtimePhase: 'ready', playbackReady: true, outputReady: true,
};

test('a slow wiring activation keeps the station route through both new boot reads', async t => {
  const start = source.indexOf('  const startWiringTest = async () => {');
  const end = source.indexOf('  const readWiringActivation = async', start);
  assert.ok(start > 0 && end > start);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = '192.168.42.73';
  const card = { id: installedCard.cardId, address: host };
  const before = { ...installedCard, provisioningContractVersion: 1, projectId: 'temporary' };
  const trial = { ...before, bootId: 'new', projectId: 'piece', runtimePhase: 'recovering',
    commandReady: false, knownGoodProject: false, wiringProbation: { active: true, remainingMs: 45000 } };
  const attempt = { host, prepared: { cardId: card.id, buildId: before.buildId }, bootBeforeTest: before.bootId };
  const read = (readiness, at = host) => ({ type: 'direct-status', connected: true, host: at, card, expectedCard: card, readiness });
  const initial = reduceCardLink(initialCardLinkState(host), read(before));
  const scenarios = {
    testing: initial,
    'reply-lost': initial,
    refused: initial,
    'selection-changed': { ...initial, operationGeneration: initial.operationGeneration + 1 },
    'project-changed': { ...initial, readiness: { ...before, projectRevision: 7 } },
    'boot-changed': { ...initial, readiness: trial, validatedBootId: trial.bootId },
    'address-changed': { ...initial, host: 'lightweaver.local' },
  };
  for (const [outcome, afterDispatch] of Object.entries(scenarios)) {
    let state = initial;
    const link = { dispatch: event => { state = reduceCardLink(state, event); } };
    const requests = [];
    let activation, pending, shown;
    const deps = {
      wiringCandidate: { attempt, activationId: 'this-trial' },
      wiringTestState: outcome === 'testing' ? 'auto-starting' : 'staged',
      getCardLinkState: () => state, cardControlBinding, readPersistedCardIdentity: () => card,
      saveTrialWiringPoll: restart => {
        assert.equal(restart.automatic, outcome === 'testing');
        return saveTrialWiringPoll(restart);
      },
      withCardWriteOwnership: (_, _host, run) => run(), withStudioHardwareOperation: (_, run) => run(),
      CARD_SLOW_READ_MS: 15000, CARD_RESTART_WAIT_MS: 45000,
      noteCardRestartPlanned: opts => noteCardRestartPlanned({ ...opts, link }),
      noteCardRestartSettled: () => noteCardRestartSettled({ link }),
      assertCurrentAttempt: () => {}, setWiringTestState: () => {}, setLightTestActivity: () => {},
      setPushStatus: () => {}, setWiringCandidate: () => {}, showActiveWiringTest: () => { shown = state; },
      activateAndWaitForCardWiring: (id, options) => activateAndWaitForCardWiring(id, {
        ...options,
        activateImpl: async () => {
          activation = state;
          state = afterDispatch;
          if (outcome === 'refused') throw Object.assign(new Error('refused'), { reason: 'card-rejected' });
          if (outcome === 'reply-lost') throw new Error('timeout');
        },
        waitForReconnectImpl: async () => {
          if (!['testing', 'reply-lost'].includes(outcome)) throw new Error(outcome);
          link.dispatch(read(trial));
          pending = state;
          // The setup network answers first for the same ID while the station is slow.
          const search = discoverCardStatus({ preferredHost: host, expectedCard: card, activeLink: state,
            pinLiveRoute: true, persist: false, timeoutMs: 12000,
            fetchImpl: async url => {
              const at = new URL(url).hostname;
              requests.push(at);
              if (at === host) await new Promise(resolve => setTimeout(resolve, 5000));
              else if (at !== '192.168.4.1') throw new Error('no reply');
              return { ok: true, json: async () => trial };
            } });
          t.mock.timers.tick(1000);
          await new Promise(resolve => setImmediate(resolve));
          t.mock.timers.tick(4000);
          const result = await search;
          if (!conflictsWithHeldRoute(result, state, card, host)) link.dispatch(read(result.status, result.host));
          return { remainingMs: 45000 };
        },
      }),
    };
    const run = new Function(...Object.keys(deps), source.slice(start, end) + '\nreturn startWiringTest;')(...Object.values(deps));
    await run();
    assert.equal(activation, initial, 'the current boot must remain live until activation dispatch');
    if (['testing', 'reply-lost'].includes(outcome)) {
      assert.equal(pending.candidateBootId, trial.bootId);
      assert.equal(pending.readiness, null);
      assert.equal(shown.host, host, 'the verdict is bound to the address that started the trial');
      assert.equal(shown.validatedBootId, trial.bootId);
      assert.deepEqual(requests, [host]);
    } else {
      assert.equal(shown, undefined);
      assert.equal(state, afterDispatch, outcome);
    }
  }
});

const backupHandler = source.slice(source.indexOf('  const writeOfflineBackup = async'), source.indexOf('  // "Check the wall"'));

test('the shared install backup defers Studio updates even after leaving the wiring screen', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const deps = { latestBackupRef: {}, cloudSession: null, holdUpdateForCardSave, saveCardBackupAfterInstall: () => promise };
  const write = Function(...Object.keys(deps), backupHandler + '\nreturn writeOfflineBackup;')(...Object.values(deps));
  const done = write({});
  try { assert.equal(cardSaveHoldsUpdate(), true); }
  finally { resolve({ ok: true, verifiedHead: 'd'.repeat(64) }); await done; }
  assert.equal(cardSaveHoldsUpdate(), false);
});

test('a direct manual install and its read-only Retry keep one exact playback and offline layout receipt', async t => {
  t.after(clearCardActionTrail);
  const installStart = source.indexOf('      let verification;');
  const install = source.slice(installStart, source.indexOf('\n    } catch (err) {', installStart));
  const retry = source.slice(source.indexOf('  const retryAfterCardRestart = async'), source.indexOf('  const startWiringTest = async'));
  const status = { ...installedCard, projectId: 'fixture-project', projectRevision: 7 };
  const config = { piece: { id: status.projectId }, projectRevision: 7, projectFingerprint: status.projectFingerprint };
  const prepared = { cardId: status.cardId, config };
  const readEvidence = async () => ({ ...correlateCardDeploymentReadinessEvidence(normalizeCardProjectEvidence(status), status), readiness: status });
  const verification = await waitForCardDeploymentVerification(prepared, { readEvidence, attempts: 1, requireReady: true });
  const noop = () => {};
  for (const path of ['direct', 'late', 'late refused', 'refused', 'no proof', 'rejected', 'superseded', 'too big', 'svg-protected']) {
    const late = path === 'late' || path === 'late refused';
    clearCardActionTrail();
    const attempt = { host: 'fixture.invalid', projectId: status.projectId, generation: 2, revision: 3, zoneCount: 1, prepared };
    const latestBackupRef = { current: null };
    const copies = [];
    let message, warning, complete, fail, publishes = 0;
    const writing = new Promise((resolve, reject) => { complete = resolve; fail = reject; });
    const deps = {
      beginEditorSave, storedByCard, noteCardAction, holdUpdateForCardSave, latestBackupRef, attempt, cleanHost: attempt.host,
      cardIsRestarting: true, bootBeforeSave: 'earlier-boot', restartPlanned: true, noteCardRestartSettled: noop,
      failedAttemptRef: {}, standaloneController: {}, onInstalled: noop, setInstallRestarting: noop, cloudSession: null,
      layoutBackupWarning, setLayoutWarning: value => { warning = value; },
      setPushStatus: value => { message = typeof value === 'function' ? value(message) : value; },
      dispatchAction: noop, markProjectInstalled: noop, markCardLookConfirmed: noop, recordArtworkVersion: noop,
      assertCurrentAttempt: noop, actionLabel: 'Save to card', pushToCard: () => assert.fail('Retry sent another config'),
      waitForReadyDeploymentVerification: async () => {
        if (late) throw new Error('offline');
        return { verification, sample: { verified: true, status } };
      },
      readReadyDeploymentEvidence: readEvidence, waitForCardDeploymentVerification,
      publishVerifiedReadiness: async () => { if (late && !publishes++) throw new Error('refresh interrupted'); },
      saveCardBackupAfterInstall: options => { copies.push(options); return writing; },
    };
    const run = Function(...Object.keys(deps), backupHandler + retry + '\nreturn { install: async () => {' + install
      + '}, retry: retryAfterCardRestart };')(...Object.values(deps));
    await run.install();
    if (late) {
      assert.equal(readCardActionTrail().recent.some(e => e.code === 'stored'), false);
      await run.retry();
      assert.equal(copies.length, 0);
      await run.retry();
    }
    const snapshot = readCardActionTrail();
    assert.equal(snapshot.recent.filter(e => e.code === 'manual-save').length, 1, path);
    assert.equal(snapshot.recent.filter(e => e.step === 'verified').length, 1, path);
    const stored = snapshot.recent.filter(e => e.code === 'stored');
    assert.equal(stored.length, 1, path);
    assert.equal(copies.length, 1, path);
    assert.equal(cardSaveHoldsUpdate(), true);
    assert.equal(snapshot.recent.some(e => e.step === 'layout'), false);
    assert.match(message, /Installed revision 3 on card/);
    const playback = message;
    if (path === 'superseded') { latestBackupRef.current = null; message = 'Sending a newer save'; }
    if (path === 'rejected') fail(new Error('no answer'));
    else if (path === 'too big') complete({ ok: false, reason: 'too-big' });
    else if (path === 'svg-protected') complete({ ok: false, reason: 'svg-protected' });
    else if (path === 'no proof') complete({ ok: true });
    else if (['refused', 'late refused', 'superseded'].includes(path)) {
      Object.assign(copies[0].layoutCheck, { stage: 'readback', issue: 'refused' });
      complete({ ok: false, reason: 'failed' });
    } else complete({ ok: true, verifiedHead: 'c'.repeat(64) });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cardSaveHoldsUpdate(), false);
    const layouts = readCardActionTrail().recent.filter(e => e.step === 'layout');
    assert.equal(layouts.length, 1, path);
    for (const receipt of [stored[0], layouts[0]]) {
      assert.equal(receipt.click, snapshot.recent[0].click);
      assert.equal(receipt.revision, 7);
      for (const field of ['cardId', 'bootId', 'projectId']) assert.equal(receipt[field], cardActionLabel(snapshot, status[field]));
    }
    const expected = path === 'too big' ? 'full' : path === 'svg-protected' ? path
      : ['refused', 'late refused', 'superseded'].includes(path) ? 'refused'
      : ['direct', 'late'].includes(path) ? 'verified' : 'unconfirmed';
    assert.equal(layouts[0].layoutResult, expected, path);
    const connected = { card: { id: status.cardId }, validatedBootId: status.bootId, readiness: status };
    const issue = generation => manualLayoutIssue(connected, status.projectId, { ...status, verified: true }, generation);
    assert.equal(issue(attempt.generation), expected === 'verified' ? '' : expected);
    assert.equal(issue(attempt.generation + 1), '', 'another document cannot inherit a layout warning');
    if (expected === 'refused') assert.equal(layouts[0].layoutStage, 'readback');
    assert.equal(message, path === 'superseded' ? 'Sending a newer save' : playback, 'the green message covers playback only');
    if (path === 'superseded' || expected === 'verified') assert.equal(warning, undefined);
    else {
      if (path === 'svg-protected') assert.match(warning.text, /Playback saved.*previous layout.*SVG/);
      else assert.equal(warning.text, path === 'too big' ? LAYOUT_BACKUP_TOO_BIG_SENTENCE : 'Studio could not verify the offline layout copy.');
      const visible = Function('layoutWarning', 'link', 'projectId', 'projectLifecycle',
        source.slice(source.indexOf('  const showLayoutWarning ='), source.indexOf('  const [staleLookIds,')) + 'return showLayoutWarning;');
      const current = (different = {}) => visible(warning, { card: { id: different.card || status.cardId } },
        different.project || status.projectId, { generation: attempt.generation, editedRevision: attempt.revision, ...different });
      assert.equal(current(), true);
      for (const other of [{ card: 'other' }, { project: 'other' }, { generation: 3 }, { editedRevision: 4 }]) {
        assert.equal(current(other), false);
      }
    }
  }
});

test('verified reboot readback remains installed when Studio changes, and Retry never resends an inconclusive write', async () => {
  const project = normalizeCardProjectEvidence(installedCard);
  const status = { ...installedCard };
  const prepared = { cardId: installedCard.cardId, config: {
    projectRevision: installedCard.projectRevision,
    projectFingerprint: installedCard.projectFingerprint,
  } };
  const readEvidence = async () => ({ ...correlateCardDeploymentReadinessEvidence(project, status), readiness: status });
  const verified = await waitForCardDeploymentVerification(prepared, { readEvidence, attempts: 1, requireReady: true });
  assert.equal(verified.ok, true);

  // Exercise the component's actual post-POST decision and Retry functions
  // with injected card I/O, so no browser, hardware, or duplicate write runs.
  const installStart = source.indexOf('      let verification;');
  const installEnd = source.indexOf('\n    } catch (err) {', installStart);
  const retryStart = source.indexOf('  const retryAfterCardRestart = async () => {');
  const retryEnd = source.indexOf('\n  const startWiringTest = async () => {', retryStart);
  assert.ok(installStart > 0 && installEnd > installStart && retryStart > 0 && retryEnd > retryStart);

  const actions = [];
  const statuses = [];
  const failedAttemptRef = { current: null };
  let localGeneration = 3;
  let postCount = 1; // the one already accepted /api/config POST
  const attempt = { host: 'lightweaver.local', revision: 1, generation: 3, zoneCount: 1, prepared };
  const changedError = Object.assign(new Error('Studio project changed'), { reason: 'project-changed' });
  const deps = {
    beginEditorSave, storedByCard, noteCardAction,
    attempt, response: { requiresReboot: true }, cleanHost: attempt.host,
    cardIsRestarting: true, bootBeforeSave: 'boot-before-save', restartPlanned: true, noteCardRestartSettled: () => {},
    failedAttemptRef, standaloneController: {}, onInstalled: () => {},
    setPushStatus: value => statuses.push(value), setInstallRestarting: () => {},
    dispatchAction: value => actions.push(value), markProjectInstalled: () => assert.fail('stale local project was marked installed'),
    markCardLookConfirmed: () => assert.fail('stale local project was confirmed'),
    waitForReadyDeploymentVerification: async () => ({ verification: verified, sample: { verified: true, status } }),
    publishVerifiedReadiness: async () => { localGeneration += 1; },
    assertCurrentAttempt: () => { if (localGeneration !== attempt.generation) throw changedError; },
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction(...Object.keys(deps), source.slice(installStart, installEnd))(...Object.values(deps));
  assert.equal(postCount, 1);
  assert.equal(failedAttemptRef.current.cardVerified, true);
  assert.equal(failedAttemptRef.current.verifyReason, 'project-changed');
  assert.match(statuses.at(-1), /Installed revision 1 on the card, but the Studio project changed/);
  assert.doesNotMatch(statuses.at(-1), /does not hold this project|Confirmed revision 0/);

  const retryDeps = {
    ...deps,
    actionLabel: 'Save to card',
    pushToCard: async () => { postCount += 1; },
    readReadyDeploymentEvidence: readEvidence,
    waitForCardDeploymentVerification,
  };
  const retry = new Function(...Object.keys(retryDeps), `${source.slice(retryStart, retryEnd)}\nreturn retryAfterCardRestart;`)(...Object.values(retryDeps));
  await retry();
  assert.equal(postCount, 1);
  assert.equal(failedAttemptRef.current.verifyReason, 'project-changed');
  assert.match(statuses.at(-1), /Studio project changed/);

  // The first Retry can obtain exact proof and then fail while publishing.
  // Its stored attempt must retain that new proof for later offline reads.
  failedAttemptRef.current = { ...attempt, awaitingRestartConfirmation: true, cardVerified: false };
  await retry();
  assert.equal(failedAttemptRef.current.cardVerified, true);
  assert.equal(postCount, 1);

  // Offline or missing readiness is also inconclusive, including after a
  // prior exact readback. It cannot turn Retry into another POST.
  retryDeps.waitForCardDeploymentVerification = async () => { throw Object.assign(new Error('offline'), { reason: 'read-back-missing' }); };
  const offlineRetry = new Function(...Object.keys(retryDeps), `${source.slice(retryStart, retryEnd)}\nreturn retryAfterCardRestart;`)(...Object.values(retryDeps));
  await offlineRetry();
  assert.equal(postCount, 1);
  assert.match(statuses.at(-1), /read-back-missing/);
  assert.equal(actions.at(-1).type, 'fail');

  failedAttemptRef.current = { ...attempt, awaitingRestartConfirmation: true, cardVerified: false };
  await offlineRetry();
  assert.equal(postCount, 1);
  assert.match(statuses.at(-1), /use Save to card to start a new send/);
});
