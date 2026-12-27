import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardLifecycle } from './cardLifecycle.js';
import { runtimeRecoveryExplanation } from './cardRecoveryReason.js';

function explanation(readiness, change = {}) {
  const card = { id: 'lw-283e4e8fee68' };
  const link = {
    state: 'connected-direct', card, expectedCard: card, validatedBootId: 'new-boot',
    readiness: { cardId: card.id, bootId: 'new-boot', runtimePhase: 'recovering', uptimeMs: 35000,
      knownGoodProject: true, outputReady: true, playbackReady: false, commandReady: false, ...readiness },
    ...change,
  };
  return runtimeRecoveryExplanation({ link, lifecycle: deriveCardLifecycle({ link }) });
}

test('runtime recovery identifies the actual not-ready signal without claiming a failed write', () => {
  assert.match(explanation({}), /recovering.*playback/i);
  assert.match(explanation({ safeMode: true }), /safe mode/i);
  assert.match(explanation({ configValid: false }), /invalid/i);
  assert.match(explanation({ outputReady: false }), /outputs/i);
  assert.match(explanation({ knownGoodProject: false }), /project/i);
  assert.match(explanation({ playbackReady: true }), /playback.*settings/i);
  assert.match(explanation({ wifi: { transitionPending: true } }), /Wi-Fi/);
  assert.match(explanation({ runtimePhase: 'ready', commandReady: true, playbackReady: undefined }), /not reported.*playback/i);
});

test('do not blame runtime for an unconfirmed change, a different card, an old boot or a current startup', () => {
  assert.equal(explanation({}, { activity: 'failed' }), '');
  assert.equal(explanation({}, { reason: 'operation-uncertain' }), '');
  assert.equal(explanation({}, { state: 'disconnected' }), '');
  assert.equal(explanation({ bootId: 'older' }), '');
  assert.equal(explanation({ cardId: 'lw-40402bad4f7c' }), '');
  assert.equal(explanation({ uptimeMs: 3 }), '');
  assert.equal(explanation({ runtimePhase: 'ready', commandReady: true, playbackReady: true }), '');
});
