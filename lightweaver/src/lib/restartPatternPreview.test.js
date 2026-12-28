import assert from 'node:assert/strict';
import test from 'node:test';
import { bindRestartPreview, capturePreviewCheck, previewAfterInterruption, previewAfterPickup, previewAfterRestore, previewAfterSave, trustedRestoreTile } from './restartPatternPreview.js';
import { reconstructInstalledCardState } from './cardProjectAdoption.js';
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

test('the first tap can follow exactly one automatic replacement of the empty starter', () => {
  const pending = { ...pick, plan: { ...plan, priorBoot: reading.bootId, starterId: 'empty' } };
  const paired = { ...state.paired, address: link.host };
  const opening = { ...state, paired, projectId: 'empty', untouched: true };
  const opened = { ...state, paired, generation: plan.generation + 1 };
  assert.equal(previewAfterPickup(pending, opening), 'wait');
  assert.equal(previewAfterPickup(pending, { ...opening, untouched: false }), 'cancel');
  assert.equal(previewAfterPickup(pending, opened), 'preview');
  for (const change of [
    { active: false }, { ready: false }, { now: 33000 }, { generation: 5 }, { generation: 7 },
    { projectId: 'different' }, { paired: { ...paired, pickerSelectionId: 'b' } },
    { link: { ...link, host: 'elsewhere.local' } }, { link: { ...link, disconnectGeneration: 4 } },
    { link: { ...link, validatedBootId: 'next', readiness: { ...reading, bootId: 'next' } } },
    ...[{ projectId: 'different' }, { projectRevision: 43 }, { projectFingerprint: '0000' }, { blackout: true }]
      .map(patch => ({ link: { ...link, readiness: { ...reading, ...patch } } })),
  ]) assert.equal(previewAfterPickup(pending, { ...opened, ...change }), 'cancel');
});

test('only a deliberate pick on an already dark card may follow pickup through the same blackout', () => {
  const dark = { ...reading, currentPatternId: 'blackout' };
  const tied = { ...plan, priorBoot: reading.bootId, starterId: 'empty', darkAtPress: true };
  const pending = { ...pick, plan: tied };
  const paired = { ...state.paired, address: link.host };
  const opening = { ...state, link: { ...link, readiness: dark }, paired, projectId: 'empty', untouched: true };
  const opened = { ...opening, projectId: plan.projectId, generation: plan.generation + 1 };
  assert.equal(previewAfterPickup(pending, opening), 'wait');
  assert.equal(previewAfterPickup(pending, opened), 'preview');
  assert.equal(previewAfterPickup({ ...pick, plan: { ...tied, darkAtPress: false } }, opened), 'cancel');
  assert.equal(previewAfterRestore(pending, { ...opening, projectId: plan.projectId }), 'unavailable');
  for (const patch of [{ currentPatternId: 'fire' }, { safeMode: true }, { streaming: true },
    { playlist: { playing: true } }, { frameSource: 'artnet' }, { outputSourceClass: 'external' },
    { playbackReady: false }, { bootId: 'replacement' }, { projectId: 'another' },
    { projectRevision: 2 }, { projectFingerprint: 'other' }]) {
    assert.equal(previewAfterPickup(pending, { ...opened, link: { ...link, readiness: { ...dark, ...patch } } }), 'cancel');
  }
  assert.equal(previewAfterPickup(pending, { ...opened, active: false }), 'cancel');
  assert.equal(previewAfterPickup(pending, { ...opened, paired: { ...paired, pickerSelectionId: 'other' } }), 'cancel');
});

test('a pickup rendered again while claiming control cannot cancel or repeat the consumed tap', () => {
  const pending = { ...pick, epoch: 1, plan: { ...plan, priorBoot: reading.bootId, starterId: 'empty' } };
  const opened = { ...state, paired: { ...state.paired, address: link.host }, generation: plan.generation + 1, epoch: 1 };
  assert.equal(previewAfterPickup(pending, opened), 'preview');
  // Selecting the tile advances the epoch before control publishes and
  // React has committed the state update that removes this pending pick.
  assert.equal(previewAfterPickup(pending, { ...opened, epoch: 2 }), 'ignore');
  assert.equal(previewAfterPickup(pending, { ...opened, epoch: 3, active: false, link: null }), 'ignore');
  assert.equal(previewAfterPickup(pending, { ...opened, active: false }), 'cancel');
});

test('a first tap waits only for this paired card and visible editor', () => {
  const paired = { ...state.paired, address: '192.168.18.70' };
  const moved = { ...link, host: paired.address };
  const decide = change => previewAfterRestore(pick, { ...state, paired, link: moved, ...change });
  assert.equal(decide({ restoring: true }), 'wait');
  assert.equal(decide({}), 'preview');
  const afterDrop = priorBoot => previewAfterRestore({ ...pick, plan: { ...plan, priorBoot } }, { ...state, paired, link: moved });
  assert.equal(afterDrop(moved.validatedBootId), 'preview');
  assert.equal(afterDrop('different-boot'), 'unavailable');
  const confirming = { ...moved, state: 'revalidating', readiness: null };
  const pending = { ...pick, plan: { ...plan, priorBoot: moved.validatedBootId } };
  assert.equal(previewAfterRestore(pending, { ...state, paired, link: confirming, ready: false }), 'wait');
  assert.equal(previewAfterRestore(pending, { ...state, paired, link: confirming, active: false }), 'cancel');
  assert.equal(previewAfterRestore(pending, { ...state, paired, link: confirming, now: 32000 }), 'cancel');
  for (const change of [
    { paired: { ...paired, id: 'other' } }, { paired: { ...paired, pickerSelectionId: 'next' } },
    { projectId: 'other' }, { generation: 6 }, { active: false }, { now: 32000 },
    { link: { ...moved, card: { id: 'other' } } }, { link: { ...moved, disconnectGeneration: 4 } },
    { link: { ...moved, transport: 'bridge' } }, { link: { ...moved, handoffCorrelation: 'busy' } },
  ]) assert.equal(decide(change), 'cancel');
  assert.equal(decide({ link }), 'unavailable');
  assert.equal(decide({ ready: false }), 'unavailable');
  for (const change of [
    { cardId: 'other' }, { bootId: 'unverified' }, { commandReady: false }, { playbackReady: false },
    { blackout: true }, { streaming: true }, { safeMode: true }, { playlist: { playing: true } },
  ]) assert.equal(decide({ link: { ...moved, readiness: { ...reading, ...change } } }), 'unavailable');
});

const restored = { ...state, epoch: 3, control: { state: 'free' },
  paired: { ...state.paired, address: '192.168.18.70' },
  link: { ...link, host: '192.168.18.70', readiness: { ...reading, knownGoodProject: true, provisionalSetup: false } } };
const tile = { ...pick, epoch: 3, trustedTile: true, restoring: true, look: { patternId: 'plasma' } };
const starter = { ...tile, starter: true, plan: { ...plan, projectId: 'empty' } };

test('a trusted tile while finding the paired card waits for pickup without playing the empty starter', () => {
  const opening = { ...restored, projectId: 'empty', untouched: true };
  assert.equal(previewAfterRestore(starter, { ...opening, restoring: true, ready: false, link: { ...link, readiness: null } }), 'wait');
  assert.equal(previewAfterRestore(starter, opening), 'pickup');
  assert.equal(previewAfterRestore(starter, { ...opening, epoch: 4 }), 'ignore');
  for (const change of [{ untouched: false }, { active: false }, { generation: 6 },
    { paired: { ...opening.paired, pickerSelectionId: 'second' } },
    ...['other', 'view', 'busy'].map(value => ({ control: { state: value } })),
    ...[{ projectFingerprint: '' }, { provisionalSetup: true }, { productionJobId: 'saving' },
      { knownGoodProject: false }, { projectId: '' }, { controller: { busy: true } }]
      .map(patch => ({ link: { ...opening.link, readiness: { ...opening.link.readiness, ...patch } } })),
  ]) assert.equal(previewAfterRestore(starter, { ...opening, ...change }), 'cancel');
});

test('a pending moved-card tile follows only the exact adoption, never another newly opened project', () => {
  const pickup = { ...starter, pickup: true, plan: { ...plan, starterId: 'empty', priorBoot: reading.bootId, host: restored.link.host } };
  const installation = { verified: true, cardId: reading.cardId, projectFingerprint: reading.projectFingerprint, projectRevision: reading.projectRevision };
  const opened = { ...restored, generation: plan.generation + 1, installation };
  assert.equal(previewAfterPickup(pickup, { ...restored, projectId: 'empty', untouched: true }), 'wait');
  assert.equal(previewAfterPickup(pickup, { ...opened, installation: null }), 'wait');
  assert.equal(previewAfterPickup(pickup, opened), 'preview');
  for (const change of [{ active: false }, { control: { state: 'other' } }, { control: { state: 'owned', busy: true } },
    { projectId: 'elsewhere' }, { generation: plan.generation + 2 }, { edited: true },
    ...[{ cardId: 'other' }, { verified: false }, { projectRevision: 41 }, { projectFingerprint: 'different' }]
      .map(patch => ({ installation: { ...installation, ...patch } })),
  ]) assert.equal(previewAfterPickup(pickup, { ...opened, ...change }), 'cancel');
});

test('only an unsent deliberate choice for the same open project may request control after a move', () => {
  const moved = { ...tile, plan: { ...plan, priorBoot: reading.bootId } };
  assert.equal(previewAfterRestore(moved, restored), 'claim');
  assert.equal(previewAfterRestore({ ...moved, trustedTile: false }, restored), 'preview');
  assert.equal(previewAfterRestore(moved, { ...restored, epoch: 5 }), 'ignore');
  for (const change of [{ active: false }, { generation: 6 }, { projectId: 'other' },
    { control: { state: 'view' } }, { control: { state: 'owned', busy: true } },
    ...[{ projectId: 'different' }, { projectRevision: 43 }, { projectFingerprint: 'other' }]
      .map(patch => ({ link: { ...restored.link, readiness: { ...restored.link.readiness, ...patch } } })),
  ]) assert.equal(previewAfterRestore(moved, { ...restored, ...change }), 'cancel');
});

test('a plain Fire look reconstructed from the card keeps a trusted Plasma tap when the address moves', () => {
  const prior = { ...reading, currentPatternId: 'fire' };
  const zones = [{ id: 'all', patternId: 'fire' }];
  const parts = reconstructInstalledCardState({ cardId: reading.cardId,
    patterns: { currentId: 'fire', patterns: [{ id: 'fire', mode: 'procedural', runtimePatternId: 'fire', zones }] },
    zones: { zones },
  });
  const { activeLookId, looks } = parts.devices.standaloneController;
  const savedLook = looks.find(item => item.id === activeLookId);
  assert.equal(savedLook.defaultLook.patternId, 'fire');
  const context = { trusted: true, whole: true, origin: parts.origin, projectId: reading.projectId, prior, savedLook };
  const moved = { ...tile, plan: { ...plan, priorBoot: prior.bootId }, trustedTile: trustedRestoreTile(context) };
  assert.equal(previewAfterRestore(moved, restored), 'claim');
  assert.equal(previewAfterRestore(moved, { ...restored, control: { state: 'other' } }), 'cancel');
  for (const patch of [{ trusted: false }, { whole: false }, { layersMode: true }, { saveRestarting: true },
    { prior: null }, { origin: null }, { origin: { ...parts.origin, cardId: 'another' } }, { projectId: 'different' },
    ...[{ projectOnly: true }, { patternLabRecipe: {} }, { nativeRecipe: {} },
      { sectionLooks: { left: { patternId: 'ocean' } } }].map(item => ({ savedLook: { ...savedLook, ...item } })),
  ]) assert.equal(trustedRestoreTile({ ...context, ...patch }), false);
});

test('a silent preview waits for a fresh reading, even if Wi-Fi returns on the same boot', () => {
  const check = capturePreviewCheck(link, state.paired, plan.host, state);
  assert.equal(check.previousReading, reading);
  const pending = { plan: check, time: 2000 };
  const decide = change => previewAfterInterruption(pending, { ...state, ...change });
  assert.equal(decide({}), 'wait');
  const fresh = { ...link, readiness: { ...reading } };
  assert.equal(decide({ link: fresh }), 'check');
  const reboot = { ...link, validatedBootId: 'next', readiness: { ...reading, bootId: 'next' } };
  assert.equal(decide({ link: reboot }), 'check');
  assert.equal(decide({ link: fresh, ready: false }), 'wait');
  assert.equal(decide({ link: fresh, active: false }), 'cancel');
  assert.equal(decide({ link: fresh, now: 32000 }), 'cancel');
  assert.equal(decide({ link: fresh, generation: 6 }), 'cancel');
  assert.equal(decide({ link: fresh, paired: { ...state.paired, id: 'other' } }), 'cancel');
  for (const change of [
    { cardId: 'other' }, { projectFingerprint: 'other' }, { projectRevision: 43 }, { bootId: 'not-verified' },
    { blackout: true }, { playlist: { playing: true } }, { streaming: true }, { safeMode: true },
  ]) assert.equal(decide({ link: { ...fresh, readiness: { ...reading, ...change } } }), 'cancel');
  for (const wrong of [
    { ...link, state: 'connected-bridge' }, { ...link, validatedBootId: 'stale' },
    { ...link, readiness: { ...reading, projectFingerprint: '' } },
  ]) assert.equal(capturePreviewCheck(wrong, state.paired, plan.host, state), null);
  assert.equal(capturePreviewCheck(link, state.paired, plan.host, { ...state, projectId: 'another' }), null);
  assert.equal(previewAfterSave(pending, state), 'cancel', 'a read is never evidence of a verified save');
});

test('a silent preview follows the same card to its other address, but only on the same start-up', () => {
  const pending = { plan: capturePreviewCheck(link, state.paired, plan.host, state), time: 2000 };
  const moved = { ...link, host: '192.168.18.70', readiness: { ...reading } };
  const decide = change => previewAfterInterruption(pending, { ...state, link: { ...moved, ...change } });
  assert.equal(decide({}), 'check');
  assert.equal(decide({ state: 'revalidating', readiness: null }), 'wait');
  // It restarted as well: the owner is asked to tap again, never left guessing.
  assert.equal(decide({ validatedBootId: 'next', readiness: { ...reading, bootId: 'next' } }), 'unavailable');
  for (const change of [
    { card: { id: 'other' } }, { readiness: { ...reading, cardId: 'other' } }, { validatedBootId: 'stale' },
    { readiness: { ...reading, projectFingerprint: 'other' } }, { readiness: { ...reading, buildId: 'other' } },
    { transport: 'bridge' }, { disconnectGeneration: 4 },
  ]) assert.equal(decide(change), 'cancel');
  assert.equal(previewAfterSave(pick, { ...state, link: moved }), 'cancel', 'a save restart still needs the same address');
});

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
  const old = { ...bound, host: 'old.local' };
  assert.equal(bindRestartPreview(link, plan.host, { previousHost: 'old.local', current: () => old, activate }), bound);
  assert.equal(bindRestartPreview(link, plan.host, { previousHost: 'old.local', current: () => ({ ...old, cardId: 'different' }), activate: noChange }), null);
  assert.equal(bindRestartPreview(link, plan.host, { current: () => null, activate: () => ({ connected: false }) }), null);
  assert.equal(bindRestartPreview(link, 'another.local', { current: noChange, activate: noChange }), null);
});
