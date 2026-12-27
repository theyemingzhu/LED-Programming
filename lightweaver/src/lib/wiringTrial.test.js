import assert from 'node:assert/strict';
import test from 'node:test';
import { ownsWiringCandidate, verifyTrialBoot } from './wiringTrial.js';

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
