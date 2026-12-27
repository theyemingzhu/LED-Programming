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
