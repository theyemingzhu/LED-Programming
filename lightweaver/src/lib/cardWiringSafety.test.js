import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CARD_WIRING_STATES,
  CardWiringSafetyError,
  activateAndWaitForCardWiring,
  activateCardWiringCandidate,
  confirmCardWiringCandidate,
  discoverCardWiring,
  getCardWiringStatus,
  normalizeCardWiringStatus,
  rollbackCardWiringCandidate,
  readCardWiringCandidateEvidence,
  stageCardWiringCandidate,
  waitForCardWiringReconnect,
} from './cardWiringSafety.js';
import { CARD_TRANSPORTS } from './cardTransport.js';

test('factory wiring status is a valid read-only state before the first project', () => {
  const status = normalizeCardWiringStatus({ app: 'Lightweaver', state: 'factory', hasCandidate: false, outputs: [] });
  assert.equal(status.state, 'factory');
  assert.equal(status.hasCandidate, false);
});

test('wiring status honors the explicit transport independently of the page protocol', async () => {
  const originalWindow = globalThis.window;
  const host = '192.168.4.1';
  try {
    globalThis.window = { location: { protocol: 'https:' } };
    for (const transport of [CARD_TRANSPORTS.DIRECT, CARD_TRANSPORTS.LOCAL]) {
      const status = await getCardWiringStatus({
        host,
        transport,
        bridgeRequestImpl: async () => assert.fail('explicit card transport must not use the bridge'),
        fetchImpl: async (url, request) => {
          assert.equal(url, `http://${host}/api/wiring/status`);
          assert.equal(request.method, 'GET');
          assert.equal(request.credentials, 'omit');
          assert.equal(request.targetAddressSpace, transport === CARD_TRANSPORTS.DIRECT ? 'local' : undefined);
          return jsonResponse({ app: 'Lightweaver', state: 'factory' });
        },
      });
      assert.equal(status.state, 'factory');
    }
    globalThis.window = { location: { protocol: 'http:' } };
    const bridged = await getCardWiringStatus({
      host,
      transport: CARD_TRANSPORTS.BRIDGE,
      fetchImpl: async () => assert.fail('explicit bridge transport must not fetch directly'),
      bridgeRequestImpl: async (type, _payload, options) => {
        assert.equal(type, 'wiring-status');
        assert.equal(options.host, host);
        return { app: 'Lightweaver', state: 'factory' };
      },
    });
    assert.equal(bridged.state, 'factory');
  } finally {
    globalThis.window = originalWindow;
  }
});

test('explicit direct wiring status rejects a nonlocal host before requesting it', async () => {
  await assert.rejects(
    getCardWiringStatus({
      host: 'example.com',
      transport: CARD_TRANSPORTS.DIRECT,
      fetchImpl: async () => assert.fail('nonlocal host must not be fetched'),
    }),
    error => error instanceof CardWiringSafetyError && error.reason === 'invalid-host',
  );
});

test('candidate evidence is an uncached exact status GET and rejects another activation', async () => {
  const calls = [];
  const common = { host: '192.168.4.1', transport: 'direct', fetchImpl: async (url, init) => {
    calls.push([url, init]);
    return jsonResponse({ app: 'Lightweaver', ok: true, state: 'staged', activationId: 'candidate-a', outputs: [], cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'a'.repeat(40), projectRevision: 7, projectFingerprint: 'f'.repeat(16), productionJobId: 'job-42', productionJobDigest: 'b'.repeat(64), wiringRevision: 2, wiringDigest: 'd'.repeat(64), ledType: 'WS2815', maxMilliamps: 1500 });
  } };
  const evidence = await readCardWiringCandidateEvidence('candidate-a', common);
  assert.equal(evidence.activationId, 'candidate-a');
  assert.equal(evidence.productionJobId, 'job-42');
  assert.equal(evidence.productionJobDigest, 'b'.repeat(64));
  assert.equal(evidence.ledType, 'WS2815');
  assert.equal(calls[0][1].method, 'GET');
  assert.equal(calls[0][1].cache, 'no-store');
  await assert.rejects(readCardWiringCandidateEvidence('candidate-b', common), /different wiring transaction/i);
});

test('candidate evidence requires a supported exact LED protocol readback', async () => {
  const base = {
    app: 'Lightweaver', ok: true, state: 'staged', activationId: 'candidate-a', outputs: [],
    cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
    projectRevision: 7, projectFingerprint: 'a'.repeat(16), wiringRevision: 2,
    wiringDigest: 'd'.repeat(64), maxMilliamps: 1500,
  };
  for (const ledType of [undefined, 'APA102']) {
    await assert.rejects(readCardWiringCandidateEvidence('candidate-a', {
      host: '192.168.4.1', transport: 'bridge',
      bridgeRequestImpl: async () => ({ ...base, ...(ledType ? { ledType } : {}) }),
    }), /LED protocol/i);
  }
});

test('candidate evidence rejects status without an exact Lightweaver provenance marker', async () => {
  await assert.rejects(readCardWiringCandidateEvidence('candidate-a', {
    host: '192.168.4.1',
    transport: 'bridge',
    bridgeRequestImpl: async () => ({
      ok: true,
      state: 'staged',
      activationId: 'candidate-a',
      cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.3',
      buildId: 'build-123',
      projectRevision: 7,
      projectFingerprint: 'a'.repeat(16),
    }),
  }), /Lightweaver/i);
});

test('candidate evidence rejects malformed card-owned project identity', async () => {
  await assert.rejects(readCardWiringCandidateEvidence('candidate-a', {
    host: '192.168.4.1',
    transport: 'bridge',
    bridgeRequestImpl: async () => ({
      app: 'Lightweaver',
      ok: true,
      state: 'staged',
      activationId: 'candidate-a',
      outputs: [],
      cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.3',
      buildId: 'build-123',
      projectRevision: 7,
      projectFingerprint: 'NOT-HEX',
      wiringRevision: 2, wiringDigest: 'd'.repeat(64), ledType: 'WS2815', maxMilliamps: 1500,
    }),
  }), /project identity/i);
});

test('candidate evidence rejects a partial production job identity', async () => {
  await assert.rejects(readCardWiringCandidateEvidence('candidate-a', {
    host: '192.168.4.1',
    transport: 'bridge',
    bridgeRequestImpl: async () => ({
      app: 'Lightweaver',
      ok: true,
      state: 'staged',
      activationId: 'candidate-a',
      cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.3',
      buildId: 'build-123',
      projectRevision: 7,
      projectFingerprint: 'a'.repeat(16),
      productionJobId: 'job-42',
      wiringRevision: 2, wiringDigest: 'd'.repeat(64), ledType: 'WS2815', maxMilliamps: 1500,
    }),
  }), /production job identity/i);
});

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('normalizes every public wiring state and rejects unknown states', () => {
  assert.deepEqual(CARD_WIRING_STATES, [
    'factory',
    'known-good',
    'staged',
    'testing',
    'rolled-back',
    'safe-mode',
  ]);
  const normalized = normalizeCardWiringStatus({
      ok: true,
      state: 'awaiting-confirmation',
      activationId: 'card-7',
      currentOutputs: [{ pin: 18, pixels: 44 }],
      probationRemainingMs: 81234,
      nextStep: 'confirm',
      candidateState: 'awaiting-confirmation',
      hasCandidate: true,
      bootedCandidate: true,
      wiringRevision: 3,
      wiringDigest: 'd'.repeat(64),
      maxMilliamps: 1500,
    });
  assert.deepEqual(
    { ...normalized, raw: undefined },
    {
      ok: true,
      state: 'testing',
      activationId: 'card-7',
      outputs: [{ pin: 18, pixels: 44 }],
      remainingMs: 81234,
      nextStep: 'confirm',
      candidateState: 'awaiting-confirmation',
      hasCandidate: true,
      bootedCandidate: true,
      wiringRevision: 3,
      wiringDigest: 'd'.repeat(64),
      maxMilliamps: 1500,
      raw: undefined,
    },
  );
  assert.equal(normalized.raw.state, 'awaiting-confirmation');
  assert.throws(
    () => normalizeCardWiringStatus({ ok: true, state: 'mystery' }),
    error => error instanceof CardWiringSafetyError && error.reason === 'invalid-response',
  );
});

test('direct transport uses the wiring endpoints and card-issued activation id', async () => {
  const requests = [];
  const replies = [
    { ok: true, state: 'known-good', outputs: [{ pin: 16, pixels: 44 }] },
    { ok: true, state: 'staged', activationId: 'activation-card-1', outputs: [{ pin: 18, pixels: 44 }] },
    { ok: true, state: 'testing', activationId: 'activation-card-1', remainingMs: 90000 },
    { ok: true, state: 'known-good', activationId: 'activation-card-1' },
    { ok: true, state: 'rolled-back', activationId: 'activation-card-1' },
    { ok: true, batch: 2, assignments: [{ pin: 16, color: '#ff0000', label: 'Red' }] },
  ];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    return jsonResponse(replies.shift());
  };
  const common = { host: '192.168.18.70', transport: 'direct', fetchImpl };

  await getCardWiringStatus(common);
  const staged = await stageCardWiringCandidate({ led: { outputs: [{ pin: 18, pixels: 44 }] } }, common);
  assert.equal(staged.activationId, 'activation-card-1');
  await activateCardWiringCandidate(staged.activationId, common);
  await confirmCardWiringCandidate(staged.activationId, common);
  await rollbackCardWiringCandidate(staged.activationId, common);
  const discovery = await discoverCardWiring({ pins: [16, 17], batch: 2 }, common);

  assert.deepEqual(requests.map(request => [request.options.method || 'GET', request.url]), [
    ['GET', 'http://192.168.18.70/api/wiring/status'],
    ['POST', 'http://192.168.18.70/api/wiring/candidate'],
    ['POST', 'http://192.168.18.70/api/wiring/activate'],
    ['POST', 'http://192.168.18.70/api/wiring/confirm'],
    ['POST', 'http://192.168.18.70/api/wiring/rollback'],
    ['POST', 'http://192.168.18.70/api/wiring/discover'],
  ]);
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    candidate: { led: { outputs: [{ pin: 18, pixels: 44 }] } },
  });
  for (const index of [2, 3, 4]) {
    assert.deepEqual(JSON.parse(requests[index].options.body), { activationId: 'activation-card-1' });
  }
  assert.deepEqual(JSON.parse(requests[5].options.body), { pins: [16, 17], batch: 2 });
  assert.deepEqual(discovery.assignments, [{ pin: 16, color: '#ff0000', label: 'Red' }]);
  assert.equal(discovery.batch, 2);
});

test('direct wiring mutations verify expected identity before every POST', async () => {
  const values = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-expected' })]]);
  globalThis.window = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  };
  try {
    for (const reportedIdentity of [{ cardId: 'lw-wrong' }, {}]) {
      const requests = [];
      const options = {
        host: '192.168.18.70',
        transport: 'direct',
        fetchImpl: async (url, request = {}) => {
          requests.push({ url, request });
          return jsonResponse(reportedIdentity);
        },
      };
      for (const operation of [
        () => stageCardWiringCandidate({ led: { outputs: [] } }, options),
        () => activateCardWiringCandidate('activation-1', options),
        () => confirmCardWiringCandidate('activation-1', options),
        () => rollbackCardWiringCandidate('activation-1', options),
        () => discoverCardWiring({ batch: 1 }, options),
        () => discoverCardWiring({ stop: true }, options),
      ]) {
        await assert.rejects(operation(), error => ['wrong-card', 'identity-missing'].includes(error?.reason));
      }
      assert.equal(requests.some(({ request }) => request.method === 'POST'), false, 'identity failure sends zero wiring POSTs');
    }
  } finally {
    delete globalThis.window;
  }
});

test('bridge transport uses the matching message types and retry policy', async () => {
  const calls = [];
  const bridgeRequestImpl = async (type, payload, options) => {
    calls.push({ type, payload, options });
    if (type === 'wiring-discover') {
      return { ok: true, assignments: [{ pin: 21, color: 'blue', label: 'Blue' }] };
    }
    return {
      ok: true,
      state: type === 'wiring-status' ? 'known-good' : 'staged',
      activationId: type === 'wiring-candidate' ? 'bridge-card-2' : undefined,
    };
  };
  const common = {
    host: 'lightweaver.local',
    transport: 'bridge',
    bridgeRequestImpl,
    timeoutMs: 1234,
  };

  await getCardWiringStatus(common);
  const staged = await stageCardWiringCandidate({ led: { outputs: [] } }, common);
  await discoverCardWiring({ batch: 0 }, common);

  assert.equal(staged.activationId, 'bridge-card-2');
  assert.deepEqual(calls.map(call => call.type), [
    'wiring-status',
    'wiring-candidate',
    'wiring-discover',
  ]);
  assert.equal(calls[0].options.retryOnTimeout, true);
  assert.equal(calls[1].options.retryOnTimeout, false);
  assert.equal(calls[2].options.retryOnTimeout, false);
  assert.deepEqual(calls[1].payload, { candidate: { led: { outputs: [] } } });
});

test('mutating transaction calls require the card-issued activation id', async () => {
  for (const operation of [
    activateCardWiringCandidate,
    confirmCardWiringCandidate,
    rollbackCardWiringCandidate,
  ]) {
    await assert.rejects(
      operation('', { transport: 'direct', fetchImpl: async () => assert.fail('must not fetch') }),
      error => error instanceof CardWiringSafetyError && error.reason === 'activation-required',
    );
  }
});

test('transaction replies must echo the matching card-issued activation id', async () => {
  await assert.rejects(
    confirmCardWiringCandidate('current-activation', {
      transport: 'direct',
      fetchImpl: async () => jsonResponse({ ok: true, state: 'known-good' }),
    }),
    error => error instanceof CardWiringSafetyError && error.reason === 'activation-mismatch',
  );
});

test('direct and bridge failures are normalized', async () => {
  await assert.rejects(
    getCardWiringStatus({
      transport: 'direct',
      fetchImpl: async () => jsonResponse({ ok: false, error: 'unsafe pin' }, { ok: false, status: 422 }),
    }),
    error => error instanceof CardWiringSafetyError && error.reason === 'http' && error.status === 422,
  );
  await assert.rejects(
    getCardWiringStatus({
      transport: 'bridge',
      bridgeRequestImpl: async () => {
        const error = new Error('bridge down');
        error.reason = 'bridge-timeout';
        throw error;
      },
    }),
    error => error instanceof CardWiringSafetyError && error.reason === 'bridge-timeout',
  );
});

test('reconnect polling ignores outages and stale activation replies', async () => {
  const replies = [
    new TypeError('card rebooting'),
    { ok: true, state: 'testing', activationId: 'old-activation', remainingMs: 85000 },
    { ok: true, state: 'testing', activationId: 'current-activation', remainingMs: 82000 },
  ];
  let now = 0;
  const result = await waitForCardWiringReconnect({
    activationId: 'current-activation',
    timeoutMs: 1000,
    pollIntervalMs: 10,
    nowImpl: () => now,
    waitImpl: async milliseconds => { now += milliseconds; },
    statusImpl: async () => {
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return normalizeCardWiringStatus(next);
    },
  });

  assert.equal(result.state, 'testing');
  assert.equal(result.activationId, 'current-activation');
  assert.equal(replies.length, 0);
});

test('reconnect succeeds only for the exact activation in testing state', async () => {
  for (const [state, reason] of [
    ['rolled-back', 'activation-rolled-back'],
    ['known-good', 'activation-not-testing'],
    ['safe-mode', 'activation-wrong-state'],
  ]) {
    let now = 0;
    await assert.rejects(
      waitForCardWiringReconnect({
        activationId: 'current-activation',
        timeoutMs: 100,
        pollIntervalMs: 10,
        nowImpl: () => now,
        waitImpl: async milliseconds => { now += milliseconds; },
        statusImpl: async () => normalizeCardWiringStatus({ ok: true, state, activationId: 'current-activation' }),
      }),
      error => error instanceof CardWiringSafetyError && error.reason === reason,
    );
  }
});

test('reconnect polling reports a typed timeout with the last failure', async () => {
  let now = 0;
  await assert.rejects(
    waitForCardWiringReconnect({
      activationId: 'never-returned',
      timeoutMs: 20,
      pollIntervalMs: 10,
      nowImpl: () => now,
      waitImpl: async milliseconds => { now += milliseconds; },
      statusImpl: async () => { throw new TypeError('offline'); },
    }),
    error => error instanceof CardWiringSafetyError &&
      error.reason === 'reconnect-timeout' &&
      error.cause?.message === 'offline',
  );
});

test('the selected wiring boot remains valid through activation, including a dropped acknowledgement', async () => {
  for (const lost of [false, true]) {
    const events = [];
    await activateAndWaitForCardWiring('move-1', {
      activateImpl: async () => {
        events.push('activate');
        if (lost) throw new CardWiringSafetyError('network', 'connection closed');
      },
      onRestart: () => events.push('restart'),
      waitForReconnectImpl: async () => events.push('read'),
    });
    assert.deepEqual(events, ['activate', 'restart', 'read']);
  }
});

test('a denied wiring activation never waits through a fictitious reboot', async () => {
  for (const error of [
    Object.assign(new Error('stale authority'), { reason: 'binding-changed', requestSent: false }),
    Object.assign(new Error('stale selection'), { reason: 'controller-changed', delivery: 'not-sent' }),
  ]) {
    const events = [];
    await assert.rejects(activateAndWaitForCardWiring('move-1', {
      activateImpl: async () => { throw error; },
      onRestart: () => events.push('restart'),
      waitForReconnectImpl: async () => events.push('read'),
    }), error);
    assert.deepEqual(events, []);
  }
});

test('ambiguous activation transport failure still polls the card-owned transaction', async () => {
  const calls = [];
  const status = await activateAndWaitForCardWiring('current-activation', {
    activateImpl: async () => {
      calls.push('activate');
      throw new CardWiringSafetyError('network', 'connection closed during reboot');
    },
    waitForReconnectImpl: async options => {
      calls.push(['poll', options.activationId]);
      return normalizeCardWiringStatus({
        ok: true,
        state: 'testing',
        activationId: 'current-activation',
        remainingProbationMs: 84000,
      });
    },
  });

  assert.deepEqual(calls, ['activate', ['poll', 'current-activation']]);
  assert.equal(status.state, 'testing');
  assert.equal(status.remainingMs, 84000);
});

test('a lost bridge activation reply switches to readback without permitting replay', async () => {
  const activationId = 'bridge-light-test';
  const operations = [];
  let retryOnTimeout;
  const status = await activateAndWaitForCardWiring(activationId, {
    host: 'lightweaver.local',
    transport: 'bridge',
    bridgeRequestImpl: async (operation, _, options) => {
      operations.push(operation);
      if (operation === 'wiring-activate') {
        retryOnTimeout = options.retryOnTimeout;
        throw new CardWiringSafetyError('bridge-timeout', 'activation may have reached the card');
      }
      return { state: 'testing', activationId };
    },
  });
  assert.equal(status.state, 'testing');
  assert.deepEqual(operations, ['wiring-activate', 'wiring-status']);
  assert.equal(retryOnTimeout, false);
});

test('an explicit refusal still requires status before exposing a staged activation again', async () => {
  const activationId = 'not-activated';
  const staged = { activationId, state: 'staged', cardId: 'expected-card', buildId: 'expected-build' };
  let reads = 0;
  await assert.rejects(
    activateAndWaitForCardWiring(activationId, {
      activateImpl: async () => { throw new CardWiringSafetyError('http', 'busy', { status: 503 }); },
      statusImpl: async () => { reads += 1; return staged; },
    }),
    error => error?.reason === 'activation-staged' && error.response === staged,
  );
  assert.equal(reads, 1);
});

test('activation reports the transport error only after reconnect polling also fails', async () => {
  const activationError = new CardWiringSafetyError('network', 'connection closed during reboot');
  await assert.rejects(
    activateAndWaitForCardWiring('current-activation', {
      activateImpl: async () => { throw activationError; },
      waitForReconnectImpl: async () => {
        throw new CardWiringSafetyError('reconnect-timeout', 'card did not return');
      },
    }),
    error => error?.reason === 'reconnect-timeout' && error?.cause === activationError,
  );
});

// D9: a card back from its restart that takes ~5 s to answer is testing the
// wiring; the wait must hear it, not report a timeout.
test('a slow reply from a card that is testing this wiring is heard, not timed out', async () => {
  let now = 0;
  const timeouts = [];
  const status = await waitForCardWiringReconnect({
    activationId: 'wiring-slow',
    timeoutMs: 45000,
    nowImpl: () => now,
    waitImpl: async ms => { now += ms; },
    statusImpl: async ({ timeoutMs }) => {
      timeouts.push(timeoutMs);
      now += 5000;
      if (timeoutMs < 5000) throw new Error('aborted');
      return { activationId: 'wiring-slow', state: 'testing' };
    },
  });
  assert.equal(status.state, 'testing');
  assert.ok(timeouts[0] >= 5000, `each poll waits long enough for a 5 s card (got ${timeouts[0]} ms)`);
});

test('the exact test wiring is heard during slow post-restart settling', async () => {
  const activationId = 'wiring-slow-and-settling';
  let now = 0;
  const status = await waitForCardWiringReconnect({
    activationId,
    timeoutMs: 45_000,
    nowImpl: () => now,
    waitImpl: async ms => { now += ms; },
    statusImpl: async ({ timeoutMs }) => {
      const duringRestart = now < 14_200;
      const delay = duringRestart ? 14_200 - now + 14_700 : 14_700;
      now += Math.min(timeoutMs, delay);
      if (timeoutMs < delay) throw new Error('the slow card has not answered yet');
      return { activationId, state: 'testing', remainingMs: 68_000 };
    },
  });
  assert.deepEqual(status, { activationId, state: 'testing', remainingMs: 68_000 });
  assert.ok(now < 45_000, 'the card is heard before Studio runs out of reconnect time');
});

test('when the deadline passes, the card is asked once more before Studio reports a timeout', async () => {
  let now = 0;
  let calls = 0;
  const status = await waitForCardWiringReconnect({
    activationId: 'wiring-late',
    timeoutMs: 1000,
    nowImpl: () => now,
    waitImpl: async ms => { now += ms; },
    statusImpl: async () => {
      calls += 1;
      now += 600;
      if (now < 1000) throw new Error('not back yet');
      return { activationId: 'wiring-late', state: 'testing' };
    },
  });
  assert.equal(status.state, 'testing');
  assert.ok(calls >= 2);
});
