import test from 'node:test';
import assert from 'node:assert/strict';
import { passivePatternAccessLoss, shouldClearRecoveryGate } from './patternGate.js';
import * as patternGate from './patternGate.js';
import { deriveCardAccess } from './cardAccess.js';
import { initialCardLinkState, reduceCardLink } from './cardLink.js';

test('a poll between the exact config save and reboot reply invalidates previews without inventing a refused tap', () => {
  const card = { id: 'lw-112233445566', pickerSelectionId: 'tree' };
  const before = {
    app: 'Lightweaver', provisioningContractVersion: 1, cardId: card.id, bootId: 'boot-1',
    firmwareVersion: '1.9.1', buildId: 'a'.repeat(40), projectId: 'tree', projectRevision: 1,
    projectFingerprint: '1'.repeat(64), runtimePhase: 'ready', knownGoodProject: true, outputReady: true,
    commandReady: true, playbackReady: true, configValid: true, ok: true,
  };
  const start = reduceCardLink(initialCardLinkState('tree.local'), {
    type: 'direct-status', connected: true, card, expectedCard: card, readiness: before,
  });
  // handleConfigPost applies the config and marks the restart pending
  // before Studio can receive the /reboot acknowledgement.
  const status = { ...before, projectFingerprint: '2'.repeat(64), projectRevision: 2,
    runtimePhase: 'recovering', commandReady: false, playbackReady: false };
  const link = reduceCardLink(start, { type: 'direct-ping-ok', readiness: status });
  const receipt = { cardId: card.id, projectId: 'tree', generation: 4, projectRevision: 2, projectFingerprint: status.projectFingerprint };
  const drafts = { all: { patternId: 'plasma' } };
  const save = { receipt, link: start, before, drafts };
  const saving = { save, link, projectId: 'tree', drafts, lifecycle: { generation: 4, editedRevision: 2 } };
  const loss = { previousAccess: deriveCardAccess(start).playback, access: deriveCardAccess(link).playback, explicitReadinessLoss: true };
  assert.equal(loss.previousAccess, 'ready');
  assert.equal(loss.access, 'recovery');
  assert.equal(link.plannedRestartUntil, 0);
  assert.equal(passivePatternAccessLoss({ ...loss, saving }), 'invalidate');
  assert.equal(passivePatternAccessLoss(loss), 'warn');
  const check = patch => passivePatternAccessLoss({ ...loss, saving: { ...saving, ...patch } });
  // Reopening a project can reuse the revision. The new fingerprint
  // still distinguishes this save from the earlier installation.
  assert.equal(check({ save: { ...save, before: { ...before, projectRevision: 2 } } }), 'invalidate');
  assert.equal(check({ drafts: { ...drafts } }), 'warn');
  assert.equal(check({ lifecycle: { ...saving.lifecycle, editedRevision: 3 } }), 'warn');
  assert.equal(check({ link: { ...link, state: 'disconnected' } }), 'warn');
  assert.equal(check({ link: { ...link, expectedCard: null } }), 'warn');
  assert.equal(check({ link: { ...link, operationGeneration: link.operationGeneration + 1 } }), 'warn');
  assert.equal(check({ link: { ...link, expectedCard: { ...card, pickerSelectionId: 'another' } } }), 'warn');
  for (const change of [{ cardId: 'lw-000011112222' }, { projectId: 'other' }, { bootId: 'other' },
    { projectRevision: 3 }, { projectFingerprint: before.projectFingerprint }, { projectFingerprint: '' },
    { ok: false }, { safeMode: true }, { outputReady: false }, { wifi: { transitionPending: true } }, { provisionalSetup: true },
    { wiringProbation: { active: true } }, { runtimePhase: 'starting' }]) {
    assert.equal(check({ link: { ...link, readiness: { ...status, ...change } } }), 'warn', JSON.stringify(change));
  }
});

test('only a matching Patterns save may defer its own project change warning while two receipts arrive', () => {
  const before = {
    cardId: 'lw-card', bootId: 'boot', buildId: 'build', firmwareVersion: '1.8', projectId: 'tree',
    projectRevision: 2, projectFingerprint: 'old', projectHead: 'layout',
  };
  const link = { host: 'test.invalid', card: { id: before.cardId }, validatedBootId: before.bootId,
    operationGeneration: 1, disconnectGeneration: 0, transport: 'direct', readiness: before };
  const drafts = { all: { patternId: 'plasma' } };
  const receipt = { cardId: before.cardId, generation: 4, projectId: 'tree', projectRevision: 3, projectFingerprint: 'new' };
  const pending = { receipt, link, before, drafts };
  const editor = { link, projectId: 'tree', lifecycle: { generation: 4, editedRevision: 3 }, drafts };
  const changed = { ...before, projectRevision: 3, projectFingerprint: 'new' };
  const installed = { ...editor.lifecycle, installation: { ...receipt, verified: true }, installedRevision: 3 };
  // A poll can reach the new config before the editor is committed, or the
  // verified editor can land while the shared status still has the old one.
  assert.equal(patternGate.awaitingPatternSave(pending, { ...editor, link: { ...link, readiness: changed } }), true);
  assert.equal(patternGate.awaitingPatternSave(pending, { ...editor, lifecycle: installed, drafts: {} }), true);
  const check = patch => patternGate.awaitingPatternSave(pending, { ...editor, ...patch });
  assert.equal(check({ drafts: { all: { patternId: 'ripple' } } }), false);
  assert.equal(check({ lifecycle: { ...editor.lifecycle, editedRevision: 4 } }), false);
  assert.equal(check({ lifecycle: { ...editor.lifecycle, generation: 5 } }), false);
  assert.equal(check({ projectId: 'mandala' }), false);
  for (const patch of [{ projectRevision: 4 }, { projectFingerprint: 'foreign' }, { bootId: 'other' },
    { cardId: 'different' }, { buildId: 'other' }, { projectId: 'different' }]) {
    assert.equal(check({ link: { ...link, readiness: { ...changed, ...patch } } }), false, JSON.stringify(patch));
  }
});

test('Patterns explains a separate connected card and save destination only while both still match', () => {
  const sky = { id: 'sky', projectId: 'tree', displayName: 'Sky' };
  const spirit = { id: 'spirit', projectId: 'mandala', displayName: 'Spirit' };
  const cards = { edited: sky, tabs: [sky, spirit], liveId: 'spirit', connected: true };
  const link = { card: { id: 'spirit' }, validatedBootId: 's2', readiness: { cardId: 'spirit', bootId: 's2', projectId: 'mandala' } };
  const message = (c = cards, l = link, id = 'tree') => patternGate.splitPatternCardNotice(c, l, id);
  assert.equal(message(), 'Connected to Spirit. Save still goes to Sky. Choose the Spirit tab to open its project.');
  for (const patch of [{ edited: spirit }, { liveId: sky.id }, { edited: null }, { switchingCard: true },
    { connected: false }, { tabs: [sky] }]) assert.equal(message({ ...cards, ...patch }), '');
  assert.equal(message(cards, { ...link, validatedBootId: 's3' }), '');
  assert.equal(message(cards, { ...link, readiness: { ...link.readiness, projectId: 'tree' } }), '');
  assert.equal(message(cards, link, 'mandala'), '');
});

test('switching cards or disconnecting invalidates previews without inventing a refused tap', () => {
  const loss = { previousAccess: 'ready', access: 'recovery' };
  assert.equal(passivePatternAccessLoss({ ...loss, switchingCard: true }), 'invalidate');
  assert.equal(passivePatternAccessLoss({ ...loss, userDisconnected: true }), 'invalidate');
  assert.equal(passivePatternAccessLoss({ ...loss, switchingCard: true, transitionalBridgeCheck: true, explicitReadinessLoss: true }), 'invalidate');
});

test('an unexpected loss still warns and an ordinary bridge recheck does not cancel a pending tap', () => {
  const loss = { previousAccess: 'ready', access: 'recovery' };
  assert.equal(passivePatternAccessLoss(loss), 'warn');
  assert.equal(passivePatternAccessLoss({ ...loss, access: 'blank' }), 'warn');
  assert.equal(passivePatternAccessLoss({ ...loss, transitionalBridgeCheck: true }), '');
  assert.equal(passivePatternAccessLoss({ ...loss, transitionalBridgeCheck: true, explicitReadinessLoss: true }), 'warn');
  assert.equal(passivePatternAccessLoss({ ...loss, previousAccess: 'recovery' }), '');
  assert.equal(passivePatternAccessLoss({ ...loss, access: 'ready' }), '');
});

test('a refusal from a dropped card clears once the card is ready again', () => {
  assert.equal(shouldClearRecoveryGate({ access: 'ready', gate: 'recovery', raisedWhileUnready: true }), true);
});
test('a refusal raised while access was already ready stays visible', () => {
  assert.equal(shouldClearRecoveryGate({ access: 'ready', gate: 'recovery', raisedWhileUnready: false }), false);
});
test('nothing clears while the card is still not ready, or for blank/project refusals', () => {
  assert.equal(shouldClearRecoveryGate({ access: 'recovery', gate: 'recovery', raisedWhileUnready: true }), false);
  assert.equal(shouldClearRecoveryGate({ access: 'ready', gate: 'project', raisedWhileUnready: true }), false);
  assert.equal(shouldClearRecoveryGate({ access: 'ready', gate: 'blank', raisedWhileUnready: true }), false);
});

import { shouldRetryAfterTransientFailure as retryOwed, isTransientPreviewFailure, TRANSIENT_RETRY_WINDOW_MS } from './patternGate.js';

test('a timed-out tap is resent once when a newer reading shows the card ready', () => {
  const failed = { at: 1 };
  const fresh = { at: 2 };
  const timeout = { code: 'timeout' };
  assert.equal(retryOwed({ access: 'ready', failure: timeout, failedReading: failed, reading: failed, alreadyRetried: false, failedAt: 1000, now: 2000 }), false);
  assert.equal(retryOwed({ access: 'offline', failure: timeout, failedReading: failed, reading: fresh, alreadyRetried: false, failedAt: 1000, now: 2000 }), false);
  assert.equal(retryOwed({ access: 'ready', failure: timeout, failedReading: failed, reading: fresh, alreadyRetried: false, failedAt: 1000, now: 2000 }), true);
  assert.equal(retryOwed({ access: 'ready', failure: timeout, failedReading: failed, reading: fresh, alreadyRetried: true, failedAt: 1000, now: 2000 }), false);
});

test('only failures about timing are resent by themselves', () => {
  for (const code of ['timeout', 'card-restarted', 'not-ready']) assert.equal(isTransientPreviewFailure({ code }), true);
  for (const code of ['conflict', 'wrong-card', 'card-rejected', 'refused', 'section-layout-mismatch', 'unknown']) assert.equal(isTransientPreviewFailure({ code }), false);
});

test('a late resend is not owed: past the window, the message stays', () => {
  const base = { access: 'ready', failure: { code: 'timeout' }, failedReading: { at: 1 }, reading: { at: 2 }, alreadyRetried: false };
  assert.equal(retryOwed({ ...base, failedAt: 0, now: TRANSIENT_RETRY_WINDOW_MS }), true);
  assert.equal(retryOwed({ ...base, failedAt: 0, now: TRANSIENT_RETRY_WINDOW_MS + 1 }), false);
  assert.equal(retryOwed({ ...base, failedAt: null, now: 5 }), false);
});

test('a 409 from a card busy with another change is never resent by itself', () => {
  // Another browser usually caused it; a resend would override its newer choice.
  assert.equal(retryOwed({ access: 'ready', failure: { code: 'conflict' }, failedReading: { at: 1 }, reading: { at: 2 }, alreadyRetried: false, failedAt: 0, now: 1 }), false);
});

import { cardChangedSinceSeen } from './patternGate.js';
test('a save notices when another window changed the card first', () => {
  const seen = { cardId: 'lw-one', projectFingerprint: 'aaaaaaaaaaaaaaaa' };
  assert.equal(cardChangedSinceSeen(seen, { cardId: 'lw-one', projectFingerprint: 'bbbbbbbbbbbbbbbb' }), true);
  assert.equal(cardChangedSinceSeen(seen, { cardId: 'lw-one', projectFingerprint: 'aaaaaaaaaaaaaaaa' }), false);
  // Nothing seen yet, or a card that reports no fingerprint: no claim either way.
  assert.equal(cardChangedSinceSeen(null, { projectFingerprint: 'bbbbbbbbbbbbbbbb' }), false);
  assert.equal(cardChangedSinceSeen(seen, { projectFingerprint: '' }), false);
});

test('the restarting-on-purpose refusal steps down once the card is ready, like recovery (D4)', () => {
  assert.equal(shouldClearRecoveryGate({ access: 'ready', gate: 'restarting', raisedWhileUnready: true }), true);
  assert.equal(shouldClearRecoveryGate({ access: 'recovery', gate: 'restarting', raisedWhileUnready: true }), false);
});
