// One pin move, used by both Replace GPIO and Layout's temporary pin test.
// A staged ID is never a verdict. Read the active candidate on its own boot
// before asking about the lights, and once again before the physical verdict.
import { isExactProbationWiringMutation } from './cardBridge.js';
import { preflightCardCommissioningWiringVerdict } from './cardCommissioningFlow.js';
import { normalizeCardHost } from './cardConnection.js';
import { cardControlBinding, observeCardController, requestCardControl } from './cardController.js';
import { classifyCardDeploymentResume, verifyCardWiringTestOutputs } from './cardDeployment.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, isCardTransportConnected, noteCardRestartPlanned, noteCardRestartSettled, reportCardStatusEnvelope, subscribeCardLink } from './cardLink.js';
import { CARD_SLOW_READ_MS, readCardStatusEnvelope, withCardReadRetry } from './cardPushClient.js';
import { waitForCardOutputs } from './cardSetupDeploy.js';
import { currentCardSwitch } from './cardSwitch.js';
import { isUncertainCardWriteFailure } from './cardTransientFailure.js';
import {
  activateAndWaitForCardWiring, getCardWiringStatus, readCardWiringCandidateEvidence, rollbackCardWiringCandidate,
} from './cardWiringSafety.js';
import { sameReplacementOutputs } from './stripReplacement.js';
import { wifiJoinPending } from './wifiJoinPending.js';

const changed = message => Object.assign(new Error(message), { reason: 'candidate-mismatch', requestSent: false });

export const testOutputTimeout = 'The card did not answer while Studio checked the test outputs. Check outputs again or restore the working setup.';

function canCheckSaveOutputs(attempt) {
  // Older boards report the allocation and driver without candidateRollback.
  const previous = attempt.previousStatus;
  return attempt.verifyTestOutputs || (Number.isSafeInteger(previous?.pixelCapacity?.allocatedBoot)
    && typeof previous.outputDriverReady === 'boolean' && Array.isArray(previous.outputs));
}

function selectedSaveTrial({ attempt, generation, selection, assertCurrent }, getLink, getPairing) {
  assertCurrent?.(attempt);
  const link = getLink();
  const pairing = getPairing();
  const id = attempt.prepared.cardId;
  if (currentCardSwitch() || link.handoffCorrelation || link.host !== attempt.host || link.transport !== 'direct'
    || link.operationGeneration !== generation || link.card?.id !== id
    || (link.expectedCard?.id && link.expectedCard.id !== id)
    || pairing?.id !== id || pairing.pickerSelectionId !== selection
    || (!isCardTransportConnected(link) && link.state !== 'revalidating')) return null;
  return link;
}

const observedTrialBoot = link => link && !link.rivalBootId
  && (isCardTransportConnected(link) ? link.validatedBootId : link.candidateBootId);

// After two timeouts, pair the reads on an observed new boot. A new,
// acknowledged automatic trial can overlap them one poll sooner. Until
// the link independently sees the new boot its sample is provisional.
export function saveTrialWiringPoll(trial, {
  getLink = getCardLinkState, getPairing = readPersistedCardIdentity, now = Date.now,
  readWiring = getCardWiringStatus, readStatus = readCardStatusEnvelope,
} = {}) {
  let timeouts = 0;
  let polls = 0;
  let firstTimedOut = false;
  return async options => {
    const { attempt, activationId, generation } = trial;
    trial.outputRead = null;
    const early = ++polls === 2 && firstTimedOut && options.timeoutMs === CARD_SLOW_READ_MS
      && trial.automatic && attempt.resumeAction === 'stage-new' && options.activationAcknowledged;
    const link = (timeouts === 2 || early) && generation != null && !options.activationRefused
      && options.activationId === activationId && options.host === attempt.host && options.transport === 'direct'
      && canCheckSaveOutputs(attempt) && selectedSaveTrial(trial, getLink, getPairing);
    const bootId = observedTrialBoot(link);
    const started = now();
    const observeUntil = early && link?.state === 'revalidating' && !link.candidateBootId && !link.rivalBootId
      && link.validatedBootId === attempt.bootBeforeTest && link.plannedRestartUntil >= started + options.timeoutMs
      ? started + options.timeoutMs : 0;
    const transaction = readWiring(options);
    if (attempt.bootBeforeTest && (observeUntil || (bootId && bootId !== attempt.bootBeforeTest))) {
      const result = readStatus({ host: attempt.host, transport: 'direct', timeoutMs: options.timeoutMs })
        .then(status => ({ status }), error => ({ error }));
      trial.outputRead = { bootId, started, result, observeUntil };
    }
    try {
      const wiring = await transaction;
      timeouts = 0;
      return wiring;
    } catch (error) {
      timeouts = error.reason === 'timeout' ? timeouts + 1 : 0;
      firstTimedOut = polls === 1 && timeouts === 1 && options.timeoutMs === CARD_SLOW_READ_MS;
      throw error;
    }
  };
}

// A link poll may finish just after both trial reads. Listen only for the
// unused part of this poll's budget, without publishing either reply.
async function awaitTrialBoot(check, subscribe, ms) {
  if (ms <= 0) return;
  let timer, unsubscribe;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(resolve, ms);
      unsubscribe = subscribe(() => {
        try { if (observedTrialBoot(check())) resolve(); }
        catch (error) { reject(error); }
      });
    });
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
  }
}

// A planned direct restart needs two matching replies, which the link can
// also obtain itself. Its last fresh status already contains the output
// evidence. Spend the former extra GET only on an interrupted read. The
// person's later verdict still takes a new, independent reading.
export async function settleSaveTrialBoot(trial, {
  getLink = getCardLinkState, report = reportCardStatusEnvelope, readStatus = readCardStatusEnvelope,
  getPairing = readPersistedCardIdentity, now = Date.now, subscribe = subscribeCardLink,
} = {}) {
  const { attempt, activationId, wiring, generation } = trial;
  let { outputRead } = trial;
  let pairedBoot = outputRead?.bootId;
  if (generation == null || !wiring?.bootedCandidate || !canCheckSaveOutputs(attempt)) return;
  const { host, prepared, bootBeforeTest } = attempt;
  const mismatch = () => changed('The card or the active light test changed. Check the card again.');
  if (!bootBeforeTest || !activationId || wiring.state !== 'testing' || !wiring.hasCandidate || !wiring.bootedCandidate
    || !(wiring.remainingMs > 0) || classifyCardDeploymentResume({ ...prepared, activationId }, wiring) !== 'resume-confirmation') {
    throw mismatch();
  }
  const check = () => {
    const link = selectedSaveTrial(trial, getLink, getPairing);
    if (!link || (outputRead && (link.rivalBootId || (pairedBoot && observedTrialBoot(link) !== pairedBoot)))) throw mismatch();
    if (outputRead) pairedBoot ||= observedTrialBoot(link);
    return link;
  };
  const until = (outputRead?.started ?? now()) + Math.min(3 * CARD_SLOW_READ_MS, wiring.remainingMs);
  let interrupted = false;
  let first, failedOutputs;
  for (let read = 0; read < 3; read++) {
    check();
    const timeoutMs = Math.min(CARD_SLOW_READ_MS, until - now());
    if (timeoutMs <= 0) throw changed(testOutputTimeout);
    let status;
    try {
      if (!read && outputRead) {
        const reply = await outputRead.result;
        if (reply.error) throw reply.error;
        status = reply.status;
      } else status = await readStatus({ host, transport: 'direct', timeoutMs });
    } catch (error) {
      check();
      if (error?.reason || error?.status || error?.delivery === 'rejected' || error?.name !== 'AbortError') throw error;
      if (interrupted) throw changed(testOutputTimeout);
      interrupted = true;
      if (!pairedBoot) outputRead = null;
      continue;
    }
    if (!read && outputRead?.observeUntil && !observedTrialBoot(check())) {
      await awaitTrialBoot(check, subscribe, Math.min(until, outputRead.observeUntil) - now());
    }
    const before = check();
    if (now() >= until) throw changed(testOutputTimeout);
    if (!status?.projectId || status.projectId !== prepared.config.piece?.id || status.safeMode
      || wifiJoinPending(status.wifi) || !(status.wiringProbation?.remainingMs > 0)
      || (before.candidateBootId && before.candidateBootId !== status.bootId)
      || (first && (first.bootId !== status.bootId || first.projectHead !== status.projectHead))) throw mismatch();
    const verified = verifyCardWiringTestOutputs(prepared, status, bootBeforeTest);
    if (outputRead) {
      // Both endpoints sample one on-card probation deadline. Network
      // arrival order is not sampling order. If outputs were sampled
      // earlier, require the ordinary fresh serial read before use.
      const remaining = status.wiringProbation.remainingMs;
      const elapsed = now() - outputRead.started;
      if ((pairedBoot && status.bootId !== pairedBoot) || (wiring.raw?.bootId && wiring.raw.bootId !== status.bootId)
        || elapsed < 0 || !Number.isSafeInteger(remaining) || !Number.isSafeInteger(wiring.remainingMs)
        || remaining <= elapsed || (verified.ok && !isExactProbationWiringMutation(
          'wiring-confirm', { activationId }, status, wiring, prepared))) throw mismatch();
      if (!read && outputRead.observeUntil && (!pairedBoot || now() > outputRead.observeUntil)) {
        // An uncorroborated sample cannot count toward either boot read.
        // Fall back to the ordinary serial checks, on the same deadline.
        if (!verified.ok) throw mismatch();
        outputRead = null;
        continue;
      }
      if (verified.ok && remaining > wiring.remainingMs) {
        if (read) throw mismatch();
        first = status;
        continue;
      }
    }
    if (!verified.ok) {
      if (!['output-not-ready', 'output-allocation'].includes(verified.reason)) throw mismatch();
      // Finish binding the exact boot for Restore, but never mask a failed
      // output check with a later success while the link settles.
      failedOutputs ||= status;
    }
    if (!isCardTransportConnected(before)) report({ host, status, transport: 'direct' });
    const link = check();
    if (isCardTransportConnected(link)) {
      const binding = cardControlBinding(link);
      if (!binding || link.validatedBootId !== status.bootId || cardControlBinding({ ...link, readiness: status }) !== binding) throw mismatch();
      return failedOutputs || status;
    }
    if (first || link.candidateBootId !== status.bootId) throw mismatch();
    first = status;
  }
  throw changed(testOutputTimeout);
}

// During a restart the candidate can be lit before the card reports its
// confirmation phase. Wait on reads alone. The verdict still needs its
// independent, fresh authorization when the person presses the button.
export async function waitForSaveTrial({ attempt, activationId }, status, {
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  readStatus = readCardStatusEnvelope, readWiring = getCardWiringStatus,
} = {}) {
  const starting = read => read?.runtimePhase === 'ready' && read.knownGoodProject === true
    && read.commandReady === false && read.wiringProbation?.active === true;
  if (!starting(status)) return status;
  const { host, prepared, testedBinding } = attempt;
  const link = getCardLinkState();
  const options = { host, transport: link.transport, timeoutMs: 2000 };
  const check = read => {
    const current = getCardLinkState();
    if (currentCardSwitch() || !testedBinding || current.host !== host || current.transport !== link.transport
      || current.operationGeneration !== link.operationGeneration || cardControlBinding(current) !== testedBinding
      || cardControlBinding({ ...link, readiness: read }) !== testedBinding || read.safeMode
      || read.projectId !== prepared.config.piece?.id || !(read.wiringProbation?.remainingMs > 0)
      || !verifyCardWiringTestOutputs(prepared, read, attempt.bootBeforeTest).ok) {
      throw changed('The card or the active light test changed. Check the card again.');
    }
  };
  for (let n = 0; n < 6; n += 1) {
    check(status);
    await wait(500);
    check(status);
    status = await readStatus(options);
    if (starting(status)) continue;
    check(status);
    const wiring = await readWiring(options);
    check(status);
    if (wiring.remainingMs > 0 && classifyCardDeploymentResume({ ...prepared, activationId }, wiring) === 'resume-confirmation'
      && isExactProbationWiringMutation('wiring-confirm', { activationId }, status, wiring, prepared)) return status;
    throw changed('The card or the active light test changed. Check the card again.');
  }
  throw changed('The card is still starting the light test. Check outputs again.');
}

// Commissioning has its own fenced flow and candidate evidence. The local
// controller for the boot that started the trial cannot decide its outcome.
export function captureCommissioningTrial(flow, link) {
  return {
    flowId: flow.flowId, activationId: flow.project.pendingActivationId, cardId: link.card?.id,
    host: link.host, transport: link.transport, bootId: link.validatedBootId,
    disconnect: link.disconnectGeneration || 0, selection: readPersistedCardIdentity()?.pickerSelectionId,
    lease: link.readiness?.capabilities?.controllerLease,
  };
}

export async function authorizeCommissioningTrial({ trial, flow, observed, status, wiring, mutation, assertAuthority }) {
  const binding = cardControlBinding(observed);
  const check = read => {
    assertAuthority();
    const link = getCardLinkState();
    const pairing = readPersistedCardIdentity();
    if (!trial?.bootId || trial.bootId === observed.validatedBootId || trial.lease
      || trial.flowId !== flow.flowId || trial.activationId !== flow.project.pendingActivationId
      || trial.cardId !== flow.expectedCard.id || pairing?.id !== trial.cardId || pairing.pickerSelectionId !== trial.selection
      || currentCardSwitch() || link.host !== trial.host || link.transport !== trial.transport
      || (link.disconnectGeneration || 0) !== trial.disconnect || link.readiness?.capabilities?.controllerLease
      || !binding || cardControlBinding(link) !== binding || cardControlBinding({ ...link, readiness: read }) !== binding
      || read.capabilities?.controllerLease || !read.wiringProbation?.active || !(read.wiringProbation.remainingMs > 0)
      || !preflightCardCommissioningWiringVerdict(flow, read, wiring, observed.validatedBootId, { mutation }).ok) {
      throw changed('The card or the active light test changed. Check the card again.');
    }
    return link;
  };
  const link = check(status);
  observeCardController(link);
  const grant = await requestCardControl(link, { screen: 'Wiring', save: true });
  if (!grant.ok) throw changed(grant.message);
  check(status);
  return check;
}

// A save can replace the whole project. On a pre-lease card its fresh test
// boot needs local control again, but only for this deliberate verdict.
// A failed output is a reason to restore, never a reason to prevent it.
export async function authorizeSaveTrial({ attempt, activationId }, status, wiring, restore) {
  const { prepared, testedBinding, bootBeforeTest, host } = attempt;
  const check = read => {
    const link = getCardLinkState();
    const pairing = readPersistedCardIdentity();
    if (!testedBinding || currentCardSwitch() || normalizeCardHost(link.host) !== normalizeCardHost(host)
      || pairing?.id !== prepared.cardId || pairing.pickerSelectionId !== attempt.testSelection
      || cardControlBinding(link) !== testedBinding || cardControlBinding({ ...link, readiness: read }) !== testedBinding
      || link.readiness.capabilities?.controllerLease || read.capabilities?.controllerLease
      || read.bootId === bootBeforeTest || read.safeMode || read.wiringProbation?.active !== true
      || !(read.wiringProbation.remainingMs > 0) || read.buildId !== prepared.buildId
      || !read.projectId || read.projectId !== prepared.config.piece?.id
      || read.projectRevision !== prepared.config.projectRevision || read.projectFingerprint !== prepared.config.projectFingerprint
      || !activationId || wiring.state !== 'testing' || !wiring.hasCandidate || !wiring.bootedCandidate || !(wiring.remainingMs > 0)
      || classifyCardDeploymentResume({ ...prepared, activationId }, wiring) !== 'resume-confirmation'
      || (!restore && !isExactProbationWiringMutation('wiring-confirm', { activationId }, read, wiring, prepared))) {
      throw changed('The card or the active light test changed. Check the card again.');
    }
    return link;
  };
  const link = check(status);
  observeCardController(link);
  const grant = await requestCardControl(link, { screen: 'Wiring', save: true });
  if (!grant.ok) throw changed(grant.message);
  check(status);
  return check;
}

function selected(trial) {
  const link = getCardLinkState();
  const pairing = readPersistedCardIdentity();
  if (currentCardSwitch() || link.handoffCorrelation
    || normalizeCardHost(link.host) !== normalizeCardHost(trial.options.host)
    || link.transport !== trial.options.transport || link.card?.id !== trial.before.cardId
    || (link.expectedCard?.id && link.expectedCard.id !== trial.before.cardId)
    || (link.disconnectGeneration || 0) !== trial.disconnectGeneration
    || pairing?.id !== trial.before.cardId || pairing?.pickerSelectionId !== trial.selection) {
    throw changed('The selected card changed during the light test. Check the card again.');
  }
  return link;
}

export function makeWiringTrial({ before, options, outputs, prepared }) {
  const trial = { before, options, outputs, prepared, selection: readPersistedCardIdentity()?.pickerSelectionId,
    disconnectGeneration: getCardLinkState().disconnectGeneration || 0 };
  if (!before.bootId || selected(trial).validatedBootId !== before.bootId) throw changed('Check the card again before testing this pin.');
  return trial;
}

export function ownsWiringCandidate(trial, wiring) {
  const { cardId, buildId, config } = trial.prepared;
  return !!trial.activationId && wiring?.activationId === trial.activationId && wiring.hasCandidate === true
    && wiring.cardId === cardId && wiring.buildId === buildId && wiring.firmwareVersion === trial.before.firmwareVersion
    && (!config.led?.maxMilliamps || wiring.maxMilliamps === config.led.maxMilliamps)
    && (!config.led?.type || wiring.ledType === config.led.type)
    && (!config.led?.colorOrder || wiring.colorOrder === config.led.colorOrder)
    && wiring.projectRevision === config.projectRevision && wiring.projectFingerprint === config.projectFingerprint
    && wiring.wiringDigest === config.wiringDigest && wiring.wiringRevision === config.wiringRevision
    && sameReplacementOutputs(trial.outputs, wiring.candidateOutputs);
}

function sameBoard(trial, status) {
  const { before } = trial;
  return status?.cardId === before.cardId && status.buildId === before.buildId
    && status.firmwareVersion === before.firmwareVersion && status.projectId === before.projectId
    && status.capabilities?.controllerLease === before.capabilities?.controllerLease && !wifiJoinPending(status.wifi)
    && !status.productionJobId && !status.productionJobDigest && !status.safeMode;
}

export function verifyTrialBoot(trial, status, wiring) {
  if (!sameBoard(trial, status) || !ownsWiringCandidate(trial, wiring)
    || (trial.testBoot && status.bootId !== trial.testBoot)
    || (trial.testBoot && status.projectHead !== trial.testHead)
    || (status.projectHead !== trial.before.projectHead
      && !(trial.before.projectHead === trial.before.projectFingerprint && status.projectHead === status.projectFingerprint))
    || !verifyCardWiringTestOutputs(trial.prepared, status, trial.before.bootId).ok
    || !sameReplacementOutputs(trial.outputs, status.outputs)
    || !(status.wiringProbation.remainingMs > 0) || !(wiring.remainingMs > 0)
    || (status.capabilities?.controllerLease && (status.controller?.active !== false || status.controller.busy !== true))
    || !isExactProbationWiringMutation('wiring-rollback', { activationId: trial.activationId }, status, wiring, trial.before)) {
    throw changed('The card no longer verifies the tested outputs. Restore the previous setup.');
  }
}

// Publish distinct verified reads. A fast click need not wait for the next
// keepalive, but may never use a stale owner, host or pre-restart boot.
async function publish(trial, status, check) {
  for (let n = 0; n < 2; n++) {
    const read = n ? await withCardReadRetry(() => readCardStatusEnvelope(trial.options)) : status;
    selected(trial);
    check(read);
    if (read.bootId !== status.bootId) break;
    const link = reportCardStatusEnvelope({ ...trial.options, status: read });
    if (!link.requiresStableRevalidation && link.validatedBootId === read.bootId && link.readiness?.bootId === read.bootId) {
      check(link.readiness);
      observeCardController(link);
      return link;
    }
  }
  throw changed('The card restarted again. Check the wiring before trying again.');
}

export async function testedWiringOptions(trial, wiring) {
  const status = await withCardReadRetry(() => readCardStatusEnvelope(trial.options));
  const live = wiring || await withCardReadRetry(() => getCardWiringStatus(trial.options));
  verifyTrialBoot(trial, status, live);
  trial.testBoot = status.bootId;
  trial.testHead = status.projectHead;
  const checkWiringTarget = read => { selected(trial); verifyTrialBoot(trial, read, live); };
  const link = await publish(trial, status, checkWiringTarget);
  if (!status.capabilities?.controllerLease) {
    const grant = await requestCardControl(link, { screen: 'Wiring', save: true });
    if (!grant.ok) throw changed(grant.message || 'Another window controls this card.');
  }
  checkWiringTarget(selected(trial).readiness);
  return { ...trial.options, checkWiringTarget };
}

function previous(trial, read) {
  const { before } = trial;
  return sameBoard(trial, read) && !!read.bootId && read.bootId !== trial.testBoot
    && read.knownGoodProject === true && read.commandReady === true && read.wiringProbation?.active !== true
    && read.projectRevision === before.projectRevision && read.projectFingerprint === before.projectFingerprint
    && read.projectHead === before.projectHead && sameReplacementOutputs(before.outputs, read.outputs);
}

function stagedOptions(trial) {
  const checkWiringTarget = read => {
    if (read?.bootId !== trial.before.bootId || !previous(trial, read) || selected(trial).validatedBootId !== read.bootId) {
      throw changed('The card or project changed before the light test.');
    }
  };
  checkWiringTarget(selected(trial).readiness);
  return { ...trial.options, checkWiringTarget };
}

export async function startWiringTrial(trial, checkProject = () => {}) {
  const staged = await withCardReadRetry(() => readCardWiringCandidateEvidence(trial.activationId, trial.options));
  if (!ownsWiringCandidate(trial, staged)) throw changed('The card did not report the exact staged replacement.');
  checkProject();
  let planned = false;
  try {
    const testing = await activateAndWaitForCardWiring(trial.activationId, { ...stagedOptions(trial), timeoutMs: 45000,
      onRestart() {
        if (selected(trial).validatedBootId !== trial.before.bootId) return;
        noteCardRestartPlanned();
        planned = true;
      },
    });
    const verified = await testedWiringOptions(trial, testing);
    checkProject();
    return verified;
  } finally {
    if (planned && getCardLinkState().card?.id === trial.before.cardId) noteCardRestartSettled();
  }
}

export async function restoreWiringTrial(trial, { requireTest = false } = {}) {
  const { options, before } = trial;
  selected(trial);
  const wiring = await getCardWiringStatus(options);
  if (wiring.hasCandidate) {
    if (!ownsWiringCandidate(trial, wiring) || (wiring.state !== 'testing' && (requireTest || trial.testBoot || wiring.state !== 'staged'))) {
      throw changed('The wiring test changed. Check the card before restoring.');
    }
    const request = wiring.state === 'testing' ? await testedWiringOptions(trial, wiring) : stagedOptions(trial);
    try { await rollbackCardWiringCandidate(trial.activationId, request); }
    catch (error) { if (!isUncertainCardWriteFailure(error)) throw error; }
  }
  const prior = { piece: { id: before.projectId }, projectRevision: before.projectRevision,
    projectFingerprint: before.projectFingerprint, led: { outputs: before.outputs } };
  const restored = await waitForCardOutputs(options.host, prior, {
    ...options, attempts: 12, expectedCardId: before.cardId,
    statusImpl: async request => {
      const [status, state] = await Promise.all([readCardStatusEnvelope(request), getCardWiringStatus(request)]);
      return previous(trial, status) && ['known-good', 'rolled-back'].includes(state.state) && !state.hasCandidate
        && state.cardId === before.cardId && state.buildId === before.buildId
        && sameReplacementOutputs(before.outputs, state.outputs) ? status : null;
    },
  });
  const check = read => { if (!previous(trial, read)) throw changed('Studio couldn’t verify the previous setup.'); };
  check(restored);
  await publish(trial, restored, check);
  if (requireTest && !wiring.hasCandidate) {
    throw Object.assign(new Error('The light test ended before Studio could check the answer. The saved wiring is back.'), { restored: true });
  }
  return restored;
}
