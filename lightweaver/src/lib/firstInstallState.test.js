import assert from 'node:assert/strict';
import test from 'node:test';
import { checkingFirstLights, getFirstInstallState, resetFirstInstallState, saveCheckUntil, setFirstInstallState } from './firstInstallState.js';
import { initialCardLinkState, reduceCardLink } from './cardLink.js';

test('a checking sheet holds the exact card while a restart finishes, until dismissed', () => {
  const checking = { cardId: 'lw-012345667788', phase: 'checking' };
  assert.equal(checkingFirstLights(checking.cardId, checking), true);
  assert.equal(checkingFirstLights('lw-aabbccddeeff', checking), false);
  assert.equal(checkingFirstLights(checking.cardId, { ...checking, phase: 'done' }), false);
  assert.equal(checkingFirstLights(checking.cardId, {}), false);
});

const cardId = 'replacement';
const card = { id: cardId };
const check = {
  taskId: 'reconnect-card', lifecycle: 'verifying',
  link: { state: 'revalidating', reason: 'card-restarting', card, expectedCard: card, plannedRestartUntil: 46000 },
};
const returning = {
  ...check, lifecycle: 'confirming',
  link: { state: 'connected-direct', card, expectedCard: card, readiness: { cardId, commandReady: false } },
  firstSave: { cardId, phase: 'running', status: 'pending', verifyUntil: 46000 },
};

test('a planned restart and the returning blank replacement both show a bounded automatic save check', () => {
  assert.equal(saveCheckUntil(check, 1000), 46000);
  assert.equal(saveCheckUntil(returning, 16000), 46000);
  assert.equal(saveCheckUntil(check, 46000), 0);
  assert.equal(saveCheckUntil(returning, 46000), 0);
});

test('the same restart finishes automatically even when the worker closes Check the lights immediately', () => {
  const card = { id: 'lw-aabbccddeeff' };
  const status = bootId => ({
    type: 'direct-status', host: 'lightweaver.local', connected: true, card, expectedCard: card,
    readiness: { app: 'Lightweaver', provisioningContractVersion: 1, cardId: card.id, bootId,
      firmwareVersion: '1.0.0', buildId: 'a'.repeat(40), runtimePhase: 'ready',
      commandReady: true, knownGoodProject: true, outputReady: true },
  });
  const live = reduceCardLink(initialCardLinkState(), status('before'));
  const now = Date.now();
  const planned = reduceCardLink(live, { type: 'card-restart-planned', at: now });
  const until = planned.plannedRestartUntil;
  const restart = { cardId: card.id, generation: planned.operationGeneration, until };
  setFirstInstallState({ phase: 'running', status: 'pending', cardId: card.id, verifyUntil: until, restart });
  const settled = reduceCardLink(planned, { type: 'card-restart-settled' });
  const reading = reduceCardLink(settled, status('after'));
  const deadline = (link, at = now + 16000) => saveCheckUntil({ ...check, link, firstSave: getFirstInstallState() }, at);
  try {
    assert.equal(settled.reason, 'card-restarting');
    assert.equal(reading.reason, 'card-restarted');
    setFirstInstallState({ status: 'confirmed' });
    assert.equal(deadline(settled), until);
    setFirstInstallState({ phase: 'checking' });
    assert.equal(deadline(reading), until);
    resetFirstInstallState();
    assert.equal(getFirstInstallState().phase, '');
    assert.equal(getFirstInstallState().cardId, undefined);
    assert.equal(deadline(settled), until);
    assert.equal(deadline(reading), until);
    assert.equal(deadline(reading, until), 0);
    const other = { id: 'lw-112233445566' };
    assert.equal(deadline({ ...reading, card: other, expectedCard: other }), 0);
    const ready = reduceCardLink(reading, status('after'));
    assert.equal(deadline(ready), 0);
    assert.equal(deadline(reduceCardLink(ready, status('unplanned'))), 0);
  } finally {
    setFirstInstallState({ status: 'failed' });
    assert.equal(deadline(reading), 0);
    resetFirstInstallState();
    assert.equal(deadline(reading), 0);
  }
});

test('a restart alone, another card, failure and a lost link all retain recovery', () => {
  assert.equal(saveCheckUntil({ ...check, link: { ...check.link, plannedRestartUntil: 0, reason: 'card-restarted' } }, 2000), 0);
  for (const change of [
    { firstSave: { ...returning.firstSave, cardId: 'elsewhere' } },
    { firstSave: { ...returning.firstSave, status: 'failed' } },
    { link: { ...returning.link, expectedCard: { id: 'other' } } },
    { link: { ...returning.link, readiness: { cardId: 'other' } } },
    { link: { ...returning.link, activity: 'failed' } },
    { link: { ...returning.link, state: 'disconnected' } },
    { lifecycle: 'reconnecting' }, { lifecycle: 'wrong-card' }, { lifecycle: 'attention-required' },
    { taskId: 'pair-card' }, { taskId: 'update-firmware' }, { taskId: 'recover-operation' },
  ]) assert.equal(saveCheckUntil({ ...returning, ...change }, 2000), 0);
});
