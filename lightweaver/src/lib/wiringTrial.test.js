import assert from 'node:assert/strict';
import test from 'node:test';
import { ownsWiringCandidate, saveTrialWiringPoll, verifyTrialBoot } from './wiringTrial.js';
import { activateAndWaitForCardWiring, CardWiringSafetyError, normalizeCardWiringStatus } from './cardWiringSafety.js';

const board = { app: 'Lightweaver', cardId: 'lw-aabbccddeeff', buildId: 'b'.repeat(40), firmwareVersion: '1.5.0' };
const outputs = [{ id: 'out1', pin: 17, pixels: 20 }];
const identity = { projectRevision: 2, projectFingerprint: 'a'.repeat(16), wiringRevision: 7, wiringDigest: 'e'.repeat(64) };
const testing = {
  ...board, ...identity, projectId: 'piece', bootId: 'new', projectHead: 'q'.repeat(64),
  runtimePhase: 'recovering', configValid: true, knownGoodProject: false, commandReady: false,
  outputReady: true, outputDriverReady: true, pixelCapacity: { allocatedBoot: 30 },
  wiringProbation: { active: true, remainingMs: 25000 }, outputs,
};
const wiring = {
  ...board, ...identity, ok: true, state: 'testing', hasCandidate: true, bootedCandidate: true,
  activationId: 'move-17', candidateState: 'awaiting-confirmation', remainingMs: 25000,
  candidateOutputs: outputs, ledType: 'WS2812B', maxMilliamps: 2000,
};
const trial = {
  prepared: { ...board, config: { ...identity, led: { outputs } } },
  before: { ...board, bootId: 'old', projectId: 'piece', projectHead: testing.projectHead },
  activationId: wiring.activationId, outputs, testBoot: testing.bootId, testHead: testing.projectHead,
};

function saveRestart() {
  const host = '192.168.42.73';
  const link = { host, transport: 'direct', state: 'revalidating', card: { id: board.cardId },
    operationGeneration: 8, validatedBootId: 'old', requiresStableRevalidation: true };
  const pairing = { id: board.cardId, pickerSelectionId: 'first' };
  const attempt = { host, bootBeforeTest: 'old', verifyTestOutputs: true, prepared: { ...trial.prepared,
    config: { ...trial.prepared.config, piece: { id: 'piece' } } } };
  const candidate = { attempt, activationId: wiring.activationId, wiring, generation: 8, selection: 'first' };
  const reports = [];
  const options = { getLink: () => link, getPairing: () => pairing, report: ({ status }) => {
    reports.push(status);
    if (!link.candidateBootId) link.candidateBootId = status.bootId;
    else Object.assign(link, { state: 'connected-direct', validatedBootId: status.bootId, readiness: status,
      requiresStableRevalidation: false, candidateBootId: '' });
  } };
  return { candidate, link, pairing, options, reports };
}

// The automatic direct test waited for an 11.129 s transaction and then a
// 10.439 s status. The independent link saw the new boot 1.301 s after the
// transaction finished. All times below are relative to the second poll.
async function firstSlowPoll(t, {
  change, noLink, manual, resumed, lost, refused, incomplete, short, statusPatch, wirePatch, interruptFresh,
} = {}) {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const { candidate, link, pairing, options, reports } = saveRestart();
  const { attempt, activationId } = candidate;
  candidate.automatic = !manual;
  attempt.resumeAction = resumed ? 'resume-activation' : 'stage-new';
  link.plannedRestartUntil = Date.now() + 45000;
  const writes = [], reads = [], listeners = new Set(), responses = [];
  const begin = Date.now();
  const timeout = short ? 6000 : 15000;
  const second = begin + timeout + 500;
  const after = ms => new Promise(resolve => setTimeout(resolve, ms));
  const deps = { ...options, now: () => Date.now(),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    readWiring: async ({ timeoutMs }) => {
      reads.push(['wiring', Date.now() - second]);
      if (reads.length === 1) {
        await after(timeoutMs);
        throw new CardWiringSafetyError('timeout', 'Restart');
      }
      await after(11129);
      return { ...wiring, remainingMs: 90000, ...wirePatch };
    },
    readStatus: async ({ host, transport, timeoutMs }) => {
      assert.equal(host, attempt.host);
      assert.equal(transport, 'direct');
      assert.ok(timeoutMs <= 15000);
      reads.push(['outputs', Date.now() - second]);
      await after(10439);
      if (responses.length && interruptFresh) throw new DOMException('Lost reply', 'AbortError');
      const status = { ...testing, wiringProbation: { active: true, remainingMs: 90000 },
        ...(!responses.length && statusPatch) };
      responses.push(status);
      return status;
    },
  };
  const run = async () => {
    candidate.wiring = await activateAndWaitForCardWiring(activationId, {
      host: attempt.host, transport: 'direct', timeoutMs: 45000, requestTimeoutMs: timeout,
      activateImpl: async id => {
        writes.push(id);
        if (lost || refused) throw new CardWiringSafetyError(refused ? 'card-rejected' : 'timeout', 'No acknowledgement');
        return normalizeCardWiringStatus({ state: 'testing', ok: true, activationId: id, rebooting: !incomplete });
      },
      statusImpl: saveTrialWiringPoll(candidate, deps),
    });
    return settleSaveTrialBoot(candidate, deps);
  };
  const answer = run().then(status => ({ status }), error => ({ error }));
  const advance = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  await advance(0);
  await advance(timeout);
  await advance(500);
  await advance(10439);
  await advance(690);
  assert.equal(reports.length, 0, 'a provisional sample cannot verify its own boot');
  await advance(1301);
  if (!noLink) {
    link.candidateBootId = testing.bootId;
    change?.({ link, pairing, candidate });
    for (const notify of listeners) notify();
  }
  await advance(0);
  const atIndependentAnswer = { elapsed: Date.now() - second, reports: reports.length };
  await advance(2570);
  await advance(10500);
  await advance(10500);
  const result = await answer;
  assert.deepEqual(writes, [activationId]);
  assert.equal(listeners.size, 0);
  return { ...result, atIndependentAnswer, reads, reports, responses };
}

test('a newly staged direct trial overlaps the second slow poll and uses only a separately observed boot', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const { status, error, atIndependentAnswer, reads } = await firstSlowPoll(t);
  assert.ifError(error);
  assert.deepEqual(reads, [['wiring', -15500], ['wiring', 0], ['outputs', 0]]);
  assert.deepEqual(atIndependentAnswer, { elapsed: 12430, reports: 1 });
  assert.equal(status.bootId, testing.bootId);
});

test('a late link cannot approve the wrong trial, changed route, expired sample or superseded selection', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  for (const change of [
    ({ link }) => { link.candidateBootId = 'another'; },
    ({ link }) => { link.rivalBootId = 'another'; },
    ({ link }) => { link.operationGeneration++; },
    ({ link }) => { link.transport = 'bridge'; },
    ({ link }) => { link.host = 'other.local'; },
    ({ pairing }) => { pairing.pickerSelectionId = 'another'; },
    ({ candidate }) => { candidate.assertCurrent = () => { throw new Error('attempt changed'); }; },
  ]) {
    const { error, reports } = await firstSlowPoll(t, { change });
    assert.match(error?.message, /changed/);
    assert.equal(reports.length, 0);
  }
  for (const negative of [
    { statusPatch: { cardId: 'lw-111111111111' } }, { wirePatch: { raw: { bootId: 'another' } } },
    { statusPatch: { wiringProbation: { active: true, remainingMs: 12000 } } },
  ]) {
    const { error, reports } = await firstSlowPoll(t, negative);
    assert.match(error?.message, /changed|did not answer/);
    assert.equal(reports.length, 0);
  }
});

test('no independent boot by the poll deadline discards the sample and still requires two fresh matching replies', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const result = await firstSlowPoll(t, { noLink: true });
  assert.ifError(result.error);
  assert.deepEqual(result.reads.slice(2), [['outputs', 0], ['outputs', 15000], ['outputs', 25500]]);
  assert.equal(result.reports.length, 2);
  assert.equal(result.reports[0], result.responses[1]);
  assert.equal(result.status, result.responses[2]);
  const lost = await firstSlowPoll(t, { noLink: true, interruptFresh: true });
  assert.match(lost.error?.message, /did not answer/);
  assert.equal(lost.reports.length, 0);
});

test('an earlier sample needs a fresh read after the wiring transaction, even on a matching new boot', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const result = await firstSlowPoll(t, { statusPatch: { wiringProbation: { active: true, remainingMs: 92000 } } });
  assert.ifError(result.error);
  assert.deepEqual(result.reads.slice(2), [['outputs', 0], ['outputs', 12430]]);
  assert.equal(result.status, result.responses[1]);
});

test('short, manual, resumed, unacknowledged and refused activations do not start a speculative output read', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  for (const mode of ['manual', 'resumed', 'lost', 'refused', 'short', 'incomplete']) {
    const { reads } = await firstSlowPoll(t, { [mode]: true });
    assert.deepEqual(reads.slice(1), [['wiring', 0], ['outputs', 11129]], mode);
  }
});

// Bench build 2464. After the 3.5 s candidate, read-back and activation
// checks, the restart and a Wi-Fi gap consume two full 15 s polls. The
// two last replies take 3.5 + 5.5 s and 3.5 + 7.5 s on the same boot.
async function slowSaveTrial({ connected = false, change = () => {}, statusPatch = {}, wirePatch = {} } = {}) {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const { candidate, link, pairing, options, reports } = saveRestart();
  const { attempt, activationId } = candidate;
  attempt.verifyTestOutputs = false;
  attempt.previousStatus = { ...trial.before, outputDriverReady: true,
    pixelCapacity: { allocatedBoot: 512 }, outputs: [{ id: 'bench-18', pin: 18, pixels: 256 }] };
  const status = { ...testing, pixelCapacity: { allocatedBoot: 512 },
    wiringProbation: { active: true, remainingMs: 90000 } };
  const transaction = { ...wiring, remainingMs: 90000, outputs, ...wirePatch };
  const writes = [], reads = [];
  let now = 11130, polls = 0, statusReads = 0;
  const readWiring = async ({ timeoutMs }) => {
    reads.push(['wiring', now]);
    if (++polls < 3) {
      now += timeoutMs;
      if (polls === 2) {
        if (connected) Object.assign(link, { state: 'connected-direct', requiresStableRevalidation: false,
          validatedBootId: status.bootId, readiness: { ...status } });
        else link.candidateBootId = status.bootId;
      }
      throw new CardWiringSafetyError('timeout', 'Unanswered read');
    }
    const start = now;
    await Promise.resolve();
    now = Math.max(now, start + 9000);
    return transaction;
  };
  const readStatus = async ({ host, transport, timeoutMs }) => {
    assert.equal(host, attempt.host);
    assert.equal(transport, 'direct');
    assert.ok(timeoutMs <= 15000);
    reads.push(['outputs', now]);
    const start = now;
    await Promise.resolve();
    now = Math.max(now, start + 11000);
    change({ link, pairing });
    return { ...status, ...(Array.isArray(statusPatch) ? statusPatch[statusReads++] : statusPatch) };
  };
  const deps = { ...options, now: () => now, readStatus, readWiring };
  candidate.wiring = await activateAndWaitForCardWiring(activationId, {
    host: attempt.host, transport: 'direct', timeoutMs: 45000, requestTimeoutMs: 15000,
    activateImpl: async id => { writes.push(id); now += 3650; },
    statusImpl: saveTrialWiringPoll(candidate, deps), nowImpl: deps.now, waitImpl: async ms => { now += ms; },
  });
  const answer = await settleSaveTrialBoot(candidate, deps);
  return { answer, reports, reads, writes, now };
}

test('after two interrupted polls the slow bench trial reaches confirmation within 60 s of staging', async () => {
  for (const connected of [false, true]) {
    const { answer, reports, reads, writes, now } = await slowSaveTrial({ connected });
    assert.ok(now < 60000, 'confirmation took ' + now + ' ms after staging');
    assert.deepEqual(writes, [wiring.activationId]);
    assert.equal(answer.bootId, testing.bootId);
    assert.equal(reports.length, connected ? 0 : 1);
    assert.deepEqual(reads, [['wiring', 14780], ['wiring', 30280], ['wiring', 45780], ['outputs', 45780]]);
  }
});

test('a delayed earlier sample cannot certify the test by arriving after its transaction', async () => {
  const wirePatch = { remainingMs: 75000 };
  const later = { wiringProbation: { active: true, remainingMs: 69000 } };
  const result = await slowSaveTrial({ wirePatch, statusPatch: [{}, later] });
  assert.equal(result.answer.wiringProbation.remainingMs, 69000);
  assert.equal(result.reports.length, 1);
  assert.deepEqual(result.reads.slice(-2), [['outputs', 45780], ['outputs', 56780]]);
  assert.deepEqual(result.writes, [wiring.activationId]);
  await assert.rejects(slowSaveTrial({ wirePatch }), /changed/);
  await assert.rejects(slowSaveTrial({ wirePatch, statusPatch: [{}, { ...later, projectHead: 'changed' }] }), /changed/);
});

test('overlapped reads cannot confer approval across another activation, target, boot or expired test', async () => {
  for (const change of [
    ({ pairing }) => { pairing.pickerSelectionId = 'new'; },
    ({ link }) => { link.operationGeneration++; },
    ({ link }) => { link.rivalBootId = 'newer'; },
    ({ link }) => { link.transport = 'bridge'; },
    ({ link }) => { link.host = 'another.local'; },
  ]) await assert.rejects(slowSaveTrial({ change }), /changed/);
  for (const statusPatch of [
    { bootId: 'old' }, { bootId: 'newer' }, { projectId: 'another' }, { cardId: 'lw-111111111111' },
    { wiringRevision: 8 }, { projectFingerprint: '' }, { configValid: undefined },
    { outputs: [{ pin: 18, pixels: 20 }] }, { wiringProbation: { active: true, remainingMs: 10900 } },
  ]) await assert.rejects(slowSaveTrial({ statusPatch }), /changed|did not answer/);
  for (const wirePatch of [{ raw: { bootId: 'different' } }, { remainingMs: 10000 }, { projectRevision: 3 }]) {
    await assert.rejects(slowSaveTrial({ wirePatch }), /changed|did not answer/);
  }
});

test('a single unanswered status read at restart still settles the test on two fresh replies, without a redundant output read', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  for (const interrupted of [1, 2, 0]) {
    const { candidate, options, reports } = saveRestart();
    let count = 0;
    const result = await settleSaveTrialBoot(candidate, { ...options, readStatus: async ({ host, transport, timeoutMs }) => {
      assert.equal(host, candidate.attempt.host);
      assert.equal(transport, 'direct');
      assert.ok(timeoutMs > 0 && timeoutMs <= 15000);
      if (++count === interrupted) throw new DOMException('signal is aborted without reason', 'AbortError');
      return { ...testing };
    } });
    assert.equal(count, interrupted ? 3 : 2);
    assert.equal(reports.length, 2);
    assert.notEqual(reports[0], reports[1]);
    assert.equal(result, reports[1]);
  }
});

test('build 2464 provides output evidence without candidateRollback and recovers after one interrupted status GET', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const { candidate, options, reports } = saveRestart();
  const previousStatus = { ...trial.before, pixelCapacity: { schemaLimit: 65535, allocatedBoot: 512 },
    outputDriverReady: true, outputs: [{ id: 'bench-18', pin: 18, pixels: 256 }] };
  candidate.attempt.previousStatus = previousStatus;
  candidate.attempt.verifyTestOutputs = previousStatus.pixelCapacity.candidateRollback === true;
  let reads = 0;
  const readStatus = async () => {
    if (++reads === 1) throw new DOMException('signal is aborted without reason', 'AbortError');
    return { ...testing, pixelCapacity: previousStatus.pixelCapacity };
  };
  const status = await settleSaveTrialBoot(candidate, { ...options, readStatus });
  assert.equal(reads, 3);
  assert.equal(reports.length, 2);
  assert.equal(status, reports[1]);
  for (const unsupported of [{ generation: undefined }, { wiring: { ...wiring, bootedCandidate: false } },
    { attempt: { ...candidate.attempt, previousStatus: {} } }]) {
    assert.equal(await settleSaveTrialBoot({ ...candidate, ...unsupported }, { ...options, readStatus }), undefined);
  }
  assert.equal(reads, 3);
});

test('a settled link still needs one fresh matching output check and no additional GET', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const { candidate, link, options, reports } = saveRestart();
  Object.assign(link, { state: 'connected-direct', requiresStableRevalidation: false, validatedBootId: 'new',
    readiness: { ...testing } });
  let reads = 0;
  const result = await settleSaveTrialBoot(candidate, { ...options, readStatus: async () => { reads++; return testing; } });
  assert.equal(result, testing);
  assert.equal(reads, 1);
  assert.equal(reports.length, 0);
});

test('a failed output check stays failed during link recovery and keeps the card’s explanation for restore', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const { candidate, options, reports } = saveRestart();
  const failure = { ...testing, outputReady: false, outputInitialization: { ok: false, message: 'test candidate outputs did not initialize' } };
  const result = await settleSaveTrialBoot(candidate, { ...options, readStatus: async () => reports.length ? testing : failure });
  assert.equal(reports.length, 2);
  assert.equal(result, failure);
});

test('the test stops on a refusal, a bad reply, a changed selection or the second interruption', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  const abort = () => { throw new DOMException('signal is aborted without reason', 'AbortError'); };
  const denied = Object.assign(new Error('Refused'), { reason: 'readback', status: 403 });
  for (const [response, expected, count = 1] of [
    [abort, /did not answer/, 2],
    [() => { throw denied; }, /Refused/],
    [() => { throw Object.assign(new TypeError('Failed to fetch'), { reason: 'permission-denied' }); }, /Failed to fetch/],
    [({ pairing }) => { pairing.pickerSelectionId = 'other'; abort(); }, /changed/],
    [({ link }) => { link.host = '192.168.42.72'; abort(); }, /changed/],
    [({ link }) => { link.operationGeneration++; return testing; }, /changed/],
    [({ link }) => { link.candidateBootId = 'different'; return testing; }, /changed/],
    [({ link }) => { link.transport = 'bridge'; return testing; }, /changed/],
    ...[{ bootId: 'old' }, { projectId: 'another' }, { cardId: 'lw-111111111111' }, { projectRevision: 4 },
      { wiringProbation: { active: false } }, { outputs: [] }].map(patch =>
      [() => ({ ...testing, ...patch }), /changed|test outputs/]),
  ]) {
    const restart = saveRestart();
    let reads = 0;
    await assert.rejects(settleSaveTrialBoot(restart.candidate, { ...restart.options,
      readStatus: async () => { reads++; return response(restart); } }), expected);
    assert.equal(reads, count);
    assert.equal(restart.reports.length, 0);
  }
  const { candidate, options } = saveRestart();
  candidate.wiring = { ...wiring, activationId: 'some-other-test' };
  await assert.rejects(settleSaveTrialBoot(candidate, { ...options, readStatus: () => assert.fail('wrong test') }), /changed/);
});

test('a later reply cannot change boot or project head or outlive the active trial', async () => {
  const { settleSaveTrialBoot } = await import('./wiringTrial.js');
  for (const wrong of [{ bootId: 'later' }, { projectHead: 'other' }]) {
    const { candidate, options, reports } = saveRestart();
    await assert.rejects(settleSaveTrialBoot(candidate, { ...options,
      readStatus: async () => reports.length ? { ...testing, ...wrong } : testing }), /changed/);
    assert.equal(reports.length, 1);
  }
  const { candidate, options } = saveRestart();
  let now = 0;
  const timeouts = [];
  await assert.rejects(settleSaveTrialBoot(candidate, { ...options, now: () => now,
    readStatus: async ({ timeoutMs }) => {
      timeouts.push(timeoutMs);
      now += timeoutMs;
      if (timeouts.length === 1) throw new DOMException('aborted', 'AbortError');
      return testing;
    } }), /changed|did not answer/);
  assert.deepEqual(timeouts, [15000, 10000]);
});

async function startingSaveTrial(t) {
  const { getSharedCardLink } = await import('./cardLink.js');
  const { cardControlBinding } = await import('./cardController.js');
  const host = '192.168.42.73';
  const initial = { ...testing, runtimePhase: 'ready', knownGoodProject: true };
  const link = { host, transport: 'direct', state: 'connected-direct', card: { id: board.cardId },
    readiness: initial, validatedBootId: initial.bootId };
  t.mock.method(getSharedCardLink(), 'getState', () => link);
  const candidate = { activationId: wiring.activationId, attempt: { host, prepared: {
    ...trial.prepared, config: { ...trial.prepared.config, piece: { id: 'piece' } },
  }, bootBeforeTest: 'old', testedBinding: cardControlBinding(link) } };
  return { candidate, initial };
}

test('the default timer spaces status reads across the 1.5 second startup of an active trial', async t => {
  const { waitForSaveTrial } = await import('./wiringTrial.js');
  const { candidate, initial } = await startingSaveTrial(t);
  const start = performance.now();
  const reads = [];
  const status = await waitForSaveTrial(candidate, initial, {
    readStatus: async () => {
      const elapsed = performance.now() - start;
      reads.push(elapsed);
      return elapsed < 1500 ? initial : testing;
    },
    readWiring: async () => wiring,
  });
  assert.equal(status, testing);
  assert.ok(reads.length >= 1 && reads.length <= 4);
  assert.ok(reads[0] >= 450);
});

test('a booted trial waits through transitional ready replies before showing the physical verdict', async t => {
  const { waitForSaveTrial } = await import('./wiringTrial.js');
  const { candidate, initial } = await startingSaveTrial(t);
  let elapsed = 0;
  const read = {
    wait: async ms => { elapsed += ms; },
    readStatus: async () => elapsed < 1500 ? initial : testing, readWiring: async () => wiring,
  };
  assert.equal(await waitForSaveTrial(candidate, initial, read), testing);
  assert.ok(elapsed >= 1500 && elapsed <= 3000);
  assert.equal(await waitForSaveTrial(candidate, testing, read), testing);
  for (const wrong of [{ projectId: 'other' }, { bootId: 'newer' }, { projectHead: 'different' },
    { safeMode: true }, { outputReady: false }, { wiringProbation: { active: false } }]) {
    await assert.rejects(waitForSaveTrial(candidate, initial, { ...read, readStatus: async () => ({ ...testing, ...wrong }) }),
      { reason: 'candidate-mismatch' });
  }
  await assert.rejects(waitForSaveTrial(candidate, initial, { ...read, readWiring: async () => ({ ...wiring, activationId: 'other' }) }),
    { reason: 'candidate-mismatch' });
  elapsed = 0;
  await assert.rejects(waitForSaveTrial(candidate, initial, { ...read, readStatus: async () => initial }), /starting/);
  assert.ok(elapsed > 0 && elapsed <= 5000);
});

test('a deliberate save verdict may reclaim only its exact active legacy test boot', async t => {
  const { authorizeSaveTrial } = await import('./wiringTrial.js');
  const { getSharedCardLink } = await import('./cardLink.js');
  const { canControlCard, cardControlBinding, controllerForCommand, observeCardController, requestCardControl } = await import('./cardController.js');
  const { getCardWriteLeaseRegistry } = await import('./cardWriteLease.js');
  const host = '192.168.42.73';
  const memory = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: board.cardId, address: host })]]);
  globalThis.window = { localStorage: { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) } };
  t.after(() => { getCardWriteLeaseRegistry().close(); delete globalThis.window; });
  const link = status => ({ host, state: 'connected-direct', transport: 'direct', card: { id: board.cardId },
    readiness: status, validatedBootId: status.bootId });
  let active = link(trial.before);
  t.mock.method(getSharedCardLink(), 'getState', () => active);
  observeCardController(active);
  assert.equal((await requestCardControl(active, { save: true })).ok, true);
  for (const restore of [false, true]) {
    const status = { ...testing, bootId: restore ? 'test-restore' : 'test-keep', outputReady: !restore };
    active = link(status);
    observeCardController(active);
    const candidate = { activationId: wiring.activationId, attempt: { host, prepared: { ...trial.prepared,
      config: { ...trial.prepared.config, piece: { id: 'piece' } } }, bootBeforeTest: 'old', testedBinding: cardControlBinding(active) } };
    const path = restore ? '/api/wiring/rollback' : '/api/wiring/confirm';
    await assert.rejects(controllerForCommand(active, path), { reason: 'controller-required' });
    const verdict = (read, info) => authorizeSaveTrial(candidate, read, info, restore);
    for (const wrong of [{ bootId: 'old' }, { bootId: 'unseen' }, { cardId: 'lw-aabbccddee00' }, { projectId: 'other' },
      { projectHead: 'another' }, { wiringProbation: { active: false } }, { capabilities: { controllerLease: 1 } }]) {
      await assert.rejects(verdict({ ...status, ...wrong }, wiring), { reason: 'candidate-mismatch' });
    }
    for (const wrong of [{ activationId: 'other' }, { state: 'staged' }, { bootedCandidate: false },
      { projectRevision: 7 }, { wiringDigest: 'another' }, { remainingMs: 0 }]) {
      await assert.rejects(verdict(status, { ...wiring, ...wrong }), { reason: 'candidate-mismatch' });
    }
    assert.equal(canControlCard(active), false);
    const check = await verdict(status, wiring);
    check(status);
    assert.ok(await controllerForCommand(active, path));
    assert.throws(() => check({ ...status, bootId: 'moved' }), { reason: 'candidate-mismatch' });
  }
});

test('a pin move needs the exact staged ID, project, wiring and outputs even for a rollback', () => {
  assert.equal(ownsWiringCandidate(trial, wiring), true);
  for (const wrong of [
    { activationId: '' }, { activationId: 'another' }, { cardId: 'lw-112233445566' }, { buildId: 'elsewhere' },
    { projectFingerprint: 'c'.repeat(16) }, { projectRevision: 1 }, { wiringRevision: 8 },
    { wiringDigest: 'f'.repeat(64) }, { hasCandidate: false }, { candidateOutputs: [{ ...outputs[0], pin: 16 }] },
  ]) assert.equal(ownsWiringCandidate(trial, { ...wiring, ...wrong }), false);
  assert.equal(ownsWiringCandidate({ ...trial, activationId: '' }, wiring), false);
});

test('the same candidate must still be on the verified test boot and within probation', () => {
  assert.doesNotThrow(() => verifyTrialBoot(trial, testing, wiring));
  const starting = { ...trial, testBoot: '', before: { ...trial.before, projectFingerprint: 'b'.repeat(16), projectHead: 'b'.repeat(16) } };
  assert.doesNotThrow(() => verifyTrialBoot(starting, { ...testing, projectHead: testing.projectFingerprint }, wiring));
  assert.throws(() => verifyTrialBoot(starting, testing, wiring), /no longer verifies/);
  for (const wrong of [
    { bootId: 'old' }, { bootId: 'changed-again' }, { cardId: 'lw-112233445566' }, { projectId: 'other' },
    { projectRevision: 1 }, { projectHead: 'e'.repeat(64) }, { productionJobId: 'foreign' },
    { wiringProbation: { active: true, remainingMs: 0 } }, { wiringProbation: { active: false } },
    { outputs: [{ ...outputs[0], pin: 16 }] }, { outputDriverReady: false }, { wifi: { transitionPending: true } },
  ]) assert.throws(() => verifyTrialBoot(trial, { ...testing, ...wrong }, wiring), /no longer verifies/);
  assert.throws(() => verifyTrialBoot(trial, testing, { ...wiring, remainingMs: 0 }), /no longer verifies/);
});

test('a controller-aware wiring verdict never reuses a pre-restart hold or a newly claimed card', () => {
  const capabilities = { controllerLease: 1 };
  const modern = { ...trial, before: { ...trial.before, capabilities } };
  const active = { ...testing, capabilities, controller: { active: false, busy: true } };
  assert.doesNotThrow(() => verifyTrialBoot(modern, active, wiring));
  for (const controller of [null, { active: true, busy: true }, { active: false, busy: false }]) {
    assert.throws(() => verifyTrialBoot(modern, { ...active, controller }, wiring), /no longer verifies/);
  }
  assert.throws(() => verifyTrialBoot(modern, testing, wiring), /no longer verifies/);
});
