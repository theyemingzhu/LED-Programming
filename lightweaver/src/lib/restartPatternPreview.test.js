import assert from 'node:assert/strict';
import test from 'node:test';
import { bindRestartPreview, previewAfterSave } from './restartPatternPreview.js';
import { CARD_TRANSPORTS } from './cardTransport.js';

const plan = {
  cardId: 'card-1', bootId: 'before', firmwareVersion: '1.8.1', buildId: 'dev',
  host: 'lightweaver.local', picker: 'a', disconnect: 3, generation: 5,
  projectId: 'project', projectRevision: 42, projectFingerprint: '123456789abcdef0', savedPattern: 'aurora',
};
const pick = { plan, time: 2000, verifiedBoot: 'after' };
const reading = {
  cardId: plan.cardId, firmwareVersion: plan.firmwareVersion, buildId: plan.buildId, bootId: 'after',
  currentPatternId: 'aurora', playbackReady: true, commandReady: true,
  projectId: plan.projectId, projectRevision: 42, projectFingerprint: plan.projectFingerprint,
};
const link = {
  state: 'connected-direct', host: plan.host, card: { id: plan.cardId }, disconnectGeneration: plan.disconnect,
  readiness: reading, validatedBootId: reading.bootId, operationGeneration: 7,
};
const state = {
  link, paired: { id: plan.cardId, pickerSelectionId: plan.picker },
  projectId: plan.projectId, generation: 5, active: true, ready: true, now: 19_000,
};

test('a new selection made during our own save waits for that exact verified reboot', () => {
  assert.equal(previewAfterSave(pick, state), 'preview');
  assert.equal(previewAfterSave({ ...pick, verifiedBoot: '' }, state), 'wait');
  assert.equal(previewAfterSave(pick, { ...state, ready: false }), 'wait');
  assert.equal(previewAfterSave(pick, { ...state, link: { ...link, state: 'revalidating', readiness: null } }), 'wait');
  assert.equal(previewAfterSave(pick, { ...state, link: { ...link, readiness: { ...reading, bootId: 'before' } } }), 'wait');
});

test('no queued preview after switching, losing focus, changing project, or leaving it too long', () => {
  for (const change of [
    { active: false }, { now: 33000 }, { now: 1900 }, { generation: 6 }, { projectId: 'other' },
    { paired: null }, { paired: { ...state.paired, id: 'other' } },
    { paired: { ...state.paired, pickerSelectionId: 'b' } },
  ]) assert.equal(previewAfterSave(pick, { ...state, ...change }), 'cancel');
  for (const change of [
    { state: 'connected-bridge' }, { handoffCorrelation: 'handoff' }, { validatedBootId: 'different' },
    { state: 'disconnected' }, { transport: 'bridge' }, { discoveredCard: { id: 'other' } }, { expectedCard: { id: 'other' } },
    { host: 'other.local' }, { disconnectGeneration: 4 }, { card: { id: 'other' } },
  ]) assert.equal(previewAfterSave(pick, { ...state, link: { ...link, ...change } }), 'cancel');
});

test('a new boot, different content, changed playback or lights off cancels the outstanding preview', () => {
  for (const change of [
    { cardId: 'other' }, { firmwareVersion: '2' }, { buildId: 'other' }, { bootId: 'third' },
    { projectId: 'other' }, { projectRevision: 43 }, { projectFingerprint: 'other' },
    { currentPatternId: 'ocean' }, { blackout: true }, { currentPatternId: 'blackout' },
    { streaming: true }, { playlist: { playing: true } }, { safeMode: true },
    { frameSource: 'artnet' }, { lwOutput: { sourceClass: 'external' } }, { outputSourceClass: 'external' },
  ]) assert.equal(previewAfterSave(pick, {
    ...state, link: { ...link, readiness: { ...reading, ...change } },
  }), 'cancel');
});

test('the save verification replaces a stale direct authority once and reuses the resulting boot', () => {
  const bound = {
    host: plan.host, connected: true, cardId: plan.cardId, bootId: reading.bootId,
    operationGeneration: link.operationGeneration, transport: CARD_TRANSPORTS.DIRECT,
  };
  const activate = (probe, options) => {
    assert.equal(probe.readiness, reading);
    assert.equal(probe.card, link.card);
    assert.equal(options.expectedCardId, plan.cardId);
    assert.equal(options.expectedPersistedCardId, plan.cardId);
    assert.equal(options.acknowledge, false);
    return bound;
  };
  for (const active of [null, { ...bound, bootId: plan.bootId }, { ...bound, operationGeneration: 3 }]) {
    assert.equal(bindRestartPreview(link, plan.host, { current: () => active, activate }), bound);
  }
  const noChange = () => assert.fail('must not activate another connection');
  assert.equal(bindRestartPreview(link, plan.host, { current: () => bound, activate: noChange }), bound);
  for (const change of [{ host: 'another.local' }, { cardId: 'different' }, { transport: CARD_TRANSPORTS.LOCAL }]) {
    assert.equal(bindRestartPreview(link, plan.host, { current: () => ({ ...bound, ...change }), activate: noChange }), null);
  }
  assert.equal(bindRestartPreview(link, plan.host, { current: () => null, activate: () => ({ connected: false }) }), null);
  assert.equal(bindRestartPreview(link, 'another.local', { current: noChange, activate: noChange }), null);
});
