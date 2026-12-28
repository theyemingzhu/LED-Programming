import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverCardLightsVerified, recoverySupportMode, requireExactReadyCardStatus } from './cardRecoverLights.js';

const READY_STATUS = Object.freeze({
  cardId: 'lw-recover-test',
  runtimePhase: 'ready',
  knownGoodProject: true,
  commandReady: true,
  outputReady: true,
});

test('requireExactReadyCardStatus accepts an exact ready answer', () => {
  assert.equal(requireExactReadyCardStatus({ ...READY_STATUS }, 'lw-recover-test').cardId, 'lw-recover-test');
});

test('requireExactReadyCardStatus refuses a different card by name', () => {
  assert.throws(
    () => requireExactReadyCardStatus({ ...READY_STATUS, cardId: 'lw-impostor' }, 'lw-recover-test'),
    /A different card answered the hardware check/,
  );
});

test('requireExactReadyCardStatus refuses a half-ready runtime', () => {
  for (const broken of [
    { runtimePhase: 'recovering' },
    { knownGoodProject: false },
    { commandReady: false },
    { outputReady: false },
  ]) {
    assert.throws(
      () => requireExactReadyCardStatus({ ...READY_STATUS, ...broken }, 'lw-recover-test'),
      /runtime or LED output is not ready/,
    );
  }
});

test('send-only recovery forwards look and options and never reads status', async () => {
  const sends = [];
  let statusReads = 0;
  const response = await recoverCardLightsVerified(
    { patternId: 'warm-white', brightness: 1, syncZones: true },
    {
      host: 'lightweaver.local',
      timeoutMs: 3200,
      restartCard: true,
      recoverImpl: async (look, options) => { sends.push({ look, options }); return { ok: true, restarted: true }; },
      readStatusImpl: async () => { statusReads += 1; return READY_STATUS; },
    },
  );
  assert.equal(response.restarted, true);
  assert.equal(statusReads, 0);
  assert.deepEqual(sends[0].look, { patternId: 'warm-white', brightness: 1, syncZones: true });
  assert.deepEqual(sends[0].options, { host: 'lightweaver.local', timeoutMs: 3200, restartCard: true });
});

test('verified recovery reads back the same host and requires the expected card', async () => {
  const statusHosts = [];
  const response = await recoverCardLightsVerified(
    { patternId: 'warm-white', brightness: 0.35, syncZones: true },
    {
      host: 'lightweaver.local',
      timeoutMs: 3200,
      verifyReadback: { expectedCardId: 'lw-recover-test' },
      recoverImpl: async () => ({ ok: true, restarted: false }),
      readStatusImpl: async ({ host }) => { statusHosts.push(host); return { ...READY_STATUS }; },
    },
  );
  assert.equal(response.ok, true);
  assert.deepEqual(statusHosts, ['lightweaver.local']);

  await assert.rejects(
    recoverCardLightsVerified({}, {
      host: 'lightweaver.local',
      verifyReadback: { expectedCardId: 'lw-recover-test' },
      recoverImpl: async () => ({ ok: true }),
      readStatusImpl: async () => ({ ...READY_STATUS, cardId: 'lw-impostor' }),
    }),
    /A different card answered the hardware check/,
  );
});

// W1-6: the verifying read must take the same route as the send. Card Home
// holds a connected-direct link on an https page whose browser allows the
// plain-http card fetch; a read that re-guessed from the page protocol went
// to a card-page bridge that was never opened.
test('verified recovery reads status over the same transport as the send', async () => {
  const reads = [];
  await recoverCardLightsVerified({}, {
    host: '192.168.18.70',
    transport: 'direct',
    verifyReadback: { expectedCardId: 'lw-recover-test' },
    recoverImpl: async () => ({ ok: true }),
    readStatusImpl: async options => { reads.push(options); return { ...READY_STATUS }; },
  });
  assert.deepEqual(reads, [{ host: '192.168.18.70', transport: 'direct' }]);
});

test('an acknowledged recovery followed by a slow runtime or missed read directs the next press to a read only', async () => {
  for (const status of [
    { ...READY_STATUS, runtimePhase: 'recovering', commandReady: false, playbackReady: true },
    { ...READY_STATUS, outputReady: false },
    null,
  ]) {
    const calls = [];
    await assert.rejects(recoverCardLightsVerified({}, {
      host: 'test.local', transport: 'direct', verifyReadback: { expectedCardId: READY_STATUS.cardId },
      recoverImpl: async () => { calls.push('recover'); return { ok: true, accepted: true }; },
      readStatusImpl: async () => {
        calls.push('status');
        if (!status) throw new Error('unavailable');
        return status;
      },
    }), error => {
      assert.equal(error.recoveryAcknowledged, true);
      assert.match(error.message, /acknowledged/i);
      assert.match(error.message, /Verify hardware/);
      assert.doesNotMatch(error.message, /Open support before retrying|try Recover lights|were recovered/i);
      return true;
    });
    assert.deepEqual(calls, ['recover', 'status']);
  }
});

test('a failed recovery send never becomes an acknowledgement or a second send', async () => {
  const calls = [];
  const failure = new Error('no reply');
  await assert.rejects(recoverCardLightsVerified({}, {
    verifyReadback: { expectedCardId: READY_STATUS.cardId },
    recoverImpl: async () => { calls.push('recover'); throw failure; },
    readStatusImpl: async () => { calls.push('status'); return READY_STATUS; },
  }), error => error === failure);
  assert.deepEqual(calls, ['recover']);
});

test('a changed boot, safe mode or explicit refusal of playback cannot verify recovery', () => {
  for (const status of [{ bootId: 'later' }, { safeMode: true }, { playbackReady: false }, { ok: false }]) {
    assert.throws(() => requireExactReadyCardStatus({ ...READY_STATUS, bootId: 'first', ...status }, READY_STATUS.cardId, 'first'));
  }
});

test('Support offers a status read on a verified recovering card without suggesting another connection', () => {
  const id = READY_STATUS.cardId;
  const readiness = { ...READY_STATUS, bootId: 'start', runtimePhase: 'recovering', commandReady: false };
  const lifecycle = { exactCard: true, state: 'attention-required', installedControlsReady: false };
  const link = { state: 'connected-direct', card: { id }, expectedCard: { id }, readiness, validatedBootId: 'start' };
  for (const state of ['connected-direct', 'connected-bridge']) {
    assert.equal(recoverySupportMode({ ...link, state }, lifecycle), 'read');
  }
  for (const change of [
    { state: 'disconnected' }, { expectedCard: { id: 'lw-other' } }, { validatedBootId: 'retired' },
    { readiness: { ...readiness, cardId: 'lw-other' } }, { missedPings: 1 }, { requiresStableRevalidation: true },
  ]) assert.equal(recoverySupportMode({ ...link, ...change }, lifecycle), 'reconnect');
  assert.equal(recoverySupportMode(link, { ...lifecycle, exactCard: false }), 'reconnect');
  assert.equal(recoverySupportMode(link, { ...lifecycle, state: 'wiring-test' }), 'inspect');
  assert.equal(recoverySupportMode(link, { ...lifecycle, state: 'setup-required' }), 'inspect');
  const ready = { ...link, readiness: { ...READY_STATUS, bootId: 'start', playbackReady: true } };
  assert.equal(recoverySupportMode(ready, { ...lifecycle, state: 'ready', installedControlsReady: true }), 'ready');
});
