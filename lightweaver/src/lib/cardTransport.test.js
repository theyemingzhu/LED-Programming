import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  CARD_RESTARTED_REASON,
  CARD_TRANSPORTS,
  cardLocalStudioUrl,
  captureCardMutation,
  createTransportAuthority,
  fetchCardMutation,
  connectCardTransport,
  getActiveCardTransportAuthority,
  probeCardTransport,
  probeKnownStation,
  reacquireCardTransportAuthority,
} from './cardTransport.js';
import { createCardLink, getSharedCardLink, initialCardLinkState } from './cardLink.js';
import { canControlCard, canReadWithoutControl, observeCardController, requestCardControl } from './cardController.js';
import { statusReadBefore } from './cardConnection.js';
import { cardRequiresExactWrites } from './cardIdentity.js';

function response(body, ok = true) {
  return { ok, status: ok ? 200 : 503, json: async () => body };
}

function readyStatus(overrides = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: 'lw-card-a', firmwareVersion: '1.1.3', buildId: 'b'.repeat(40),
    bootId: 'boot-2', runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, playbackReady: true, outputReady: true,
    ...overrides,
  };
}

function linkFor(status) {
  let state = {
    host: '192.168.18.70',
    card: { id: status.cardId },
    readiness: status,
    validatedBootId: status.bootId,
    operationGeneration: 4,
    state: 'connected-direct',
  };
  return {
    getState: () => state,
    dispatch(event) {
      if (event.type === 'direct-status' && event.connected) state = {
        ...state,
        host: event.host,
        card: event.card,
        readiness: event.readiness,
        validatedBootId: event.readiness.bootId,
      };
    },
    replace(next) { state = next; },
  };
}

test('a route check begun before another pattern confirmation stays older when it finishes late', async () => {
  let release;
  const probe = probeCardTransport({
    host: 'lightweaver.local', expectedCardId: 'lw-card-a',
    fetchImpl: () => new Promise(resolve => { release = resolve; }),
  });
  await new Promise(resolve => setImmediate(resolve));
  const confirmedAt = performance.now();
  release(response(readyStatus({ currentPatternId: 'aurora' })));
  const result = await probe;
  assert.equal(result.connected, true);
  assert.ok(statusReadBefore(result.readiness, confirmedAt));
});

test('first USB status has a bounded permission window and resumes the short device timer after Allow', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const state of ['prompt', 'granted', 'unknown', 'ordinary', 'answered']) {
    let signal;
    const permission = Object.assign(new EventTarget(), { state: state === 'answered' ? 'prompt' : state });
    const result = probeCardTransport({
      host: 'lightweaver.local', pinLocalHandoff: true, timeoutMs: 1800,
      permission: state === 'ordinary' ? undefined : permission,
      fetchImpl: (_, init) => new Promise((resolve, reject) => {
        signal = init.signal;
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
    });
    if (state === 'answered') {
      t.mock.timers.tick(5100);
      assert.equal(signal.aborted, false);
      permission.state = 'granted';
      permission.dispatchEvent(new Event('change'));
    }
    const limit = state === 'prompt' ? 45000 : state === 'unknown' ? 20000 : 1800;
    t.mock.timers.tick(limit - 1);
    assert.equal(signal.aborted, false, state);
    t.mock.timers.tick(1);
    assert.equal(signal.aborted, true, state);
    assert.equal((await result).reason, 'direct-unavailable');
  }
});

test('a pending question that times out does not issue another local request', async () => {
  let reads = 0;
  const result = await probeKnownStation({ host: 'lightweaver.local', permission: { state: 'prompt' },
    fetchImpl: async () => { reads++; throw new DOMException('Timed out', 'AbortError'); },
  }, () => true);
  assert.equal(result.reason, 'network-prompt-timeout');
  assert.equal(reads, 1);
});

test('the first USB handoff accepts a slow second status at the exact address after a lost GET', async () => {
  const requests = [];
  const result = await probeKnownStation({
    host: '192.168.42.73', expectedCardId: 'lw-card-a', permission: { state: 'granted' },
    fetchImpl: async (url, init) => {
      requests.push([url, init.method, init.redirect, init.credentials]);
      if (requests.length === 1) throw new TypeError('Dropped GET');
      return new Promise((resolve, reject) => {
        const delivered = setTimeout(() => resolve(response(readyStatus())), 2200);
        init.signal.addEventListener('abort', () => { clearTimeout(delivered); reject(init.signal.reason); });
      });
    },
  }, () => true);
  assert.equal(result.connected, true);
  assert.deepEqual(requests, Array(2).fill(['http://192.168.42.73/api/status', 'GET', 'error', 'omit']));
});

test('the first USB handoff distinguishes malformed replies and HTTP errors without retrying an answer', async () => {
  for (const [answer, reason] of [
    [response({ message: 'private response' }, false), 'status-http'],
    [{ ok: true, json: async () => { throw new SyntaxError('private response'); } }, 'invalid-status'],
    [response({}), 'identity-missing'],
    [response(readyStatus({ cardId: 'lw-another' })), 'wrong-card'],
  ]) {
    let reads = 0;
    const result = await probeKnownStation({
      host: '192.168.42.73', expectedCardId: 'lw-card-a', permission: { state: 'granted' },
      fetchImpl: async () => { reads++; return answer; },
    }, () => true);
    assert.equal(reads, 1, reason);
    assert.equal(result.reason, reason);
    assert.doesNotMatch(JSON.stringify(result), /private response/);
  }
});

test('a second GET stays bounded and ordinary card switching keeps its short timeout', async () => {
  for (const firstUse of [true, false]) {
    const budgets = [];
    const result = await probeKnownStation({
      host: '192.168.42.73', permission: firstUse ? { state: 'granted' } : undefined,
    }, () => true, async options => {
      budgets.push(options.timeoutMs);
      return { reason: 'direct-unavailable', cause: new TypeError('No reply') };
    });
    assert.deepEqual(budgets, [1800, firstUse ? 4500 : 1800]);
    assert.equal(result.reason, 'direct-unavailable');
  }
});

test('direct transport is selected only after an exact fresh status probe', async () => {
  const status = readyStatus();
  const calls = [];
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70',
    expectedCardId: 'lw-card-a',
    link,
    fetchImpl: async (url, init) => { calls.push({ url, init }); return response(status); },
  });
  assert.equal(authority.transport, CARD_TRANSPORTS.DIRECT);
  assert.equal(authority.cardId, 'lw-card-a');
  assert.equal(authority.bootId, 'boot-2');
  assert.equal(calls[0].url, 'http://192.168.18.70/api/status');
  assert.equal(calls[0].init.targetAddressSpace, 'local');
  assert.deepEqual(calls[0].init.headers, { Accept: 'application/json' },
    'a read-only status GET must stay CORS-safelisted so released cards can answer it');
  assert.ok(Object.isFrozen(authority));
});

test('handoff rejects redirected status before issuing an authority', async () => {
  const status = readyStatus({ cardId: 'lw-a1b2c3d4e5f6' });
  const calls = [];
  const result = await probeCardTransport({
    host: 'lantern-demo.local', expectedCardId: status.cardId,
    transport: CARD_TRANSPORTS.LOCAL, pinLocalHandoff: true,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ...response(status), redirected: true };
    },
  });
  assert.equal(result.connected, false);
  assert.equal(calls[0].url, '/api/status');
  assert.equal(calls[0].init.redirect, 'error');
});

test('concurrent consumers share one exact-card transport acquisition', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  let releaseStatus;
  const statusGate = new Promise(resolve => { releaseStatus = resolve; });
  let probes = 0;
  const fetchImpl = async () => {
    probes += 1;
    await statusGate;
    return response(status);
  };
  const options = {
    host: '192.168.18.70',
    expectedCardId: 'lw-card-a',
    link,
    fetchImpl,
  };

  const first = connectCardTransport(options);
  const second = connectCardTransport(options);
  await Promise.resolve();
  releaseStatus();
  const [left, right] = await Promise.all([first, second]);

  assert.equal(left, right);
  assert.equal(probes, 1);
  assert.equal(left.revoked, false);
});

test('an exact transport reply from before disconnect cannot reclaim authority after reconnect', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const original = link.getState();
  let finishOldRead;
  const oldRead = new Promise(resolve => { finishOldRead = resolve; });
  const options = { host: original.host, expectedCardId: status.cardId, link };
  const pending = connectCardTransport({ ...options, fetchImpl: () => oldRead });

  link.replace({ ...original, state: 'disconnected', reason: 'disconnected-by-user', disconnectGeneration: 1 });
  const paused = await connectCardTransport({ ...options, fetchImpl: () => assert.fail('disconnected Studio probed the card') });
  assert.equal(paused.reason, 'connection-superseded');
  link.replace({ ...link.getState(), reason: 'never-connected' });
  const current = await connectCardTransport({ ...options, fetchImpl: async () => response(status) });
  assert.equal(current.connected, true);

  finishOldRead(response(status));
  assert.equal((await pending).reason, 'connection-superseded');
  assert.equal(getActiveCardTransportAuthority(original.host), current);
});

test('identified firmware that predates exact boot identity is an actionable incompatibility', async () => {
  const result = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a',
    fetchImpl: async () => response({
      app: 'Lightweaver', cardId: 'lw-card-a', firmwareVersion: '1.1.1',
      buildNumber: 1198, buildId: 'a'.repeat(40), bootId: 'boot-old-contract',
      provisioningContractVersion: 0, commandReady: true,
    }),
  });
  assert.equal(result.connected, false);
  assert.equal(result.reason, 'firmware-incompatible');
  assert.deepEqual(result.observedCard, {
    id: 'lw-card-a', firmwareVersion: '1.1.1', buildNumber: 1198,
    buildId: 'a'.repeat(40),
  });
});

test('a non-Lightweaver JSON response never becomes a firmware diagnosis', async () => {
  const result = await connectCardTransport({
    host: '192.168.18.70',
    fetchImpl: async () => response({
      app: 'Other device', cardId: 'lw-card-a', firmwareVersion: '1.1.1',
      buildNumber: 1198, buildId: 'a'.repeat(40),
    }),
  });
  assert.equal(result.connected, false);
  assert.equal(result.reason, 'identity-missing');
  assert.notEqual(result.reason, 'firmware-incompatible');
});

test('wrong card is a blocked result with expected and observed evidence', async () => {
  const result = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-expected',
    fetchImpl: async () => response({ cardId: 'lw-other', bootId: 'boot-1', commandReady: true }),
  });
  assert.equal(result.connected, false);
  assert.equal(result.reason, 'wrong-card');
  assert.equal(result.expectedCardId, 'lw-expected');
  assert.equal(result.observedCardId, 'lw-other');
});

test('failed probe returns same-tab local fallback and never opens a window', async () => {
  let opened = 0;
  const result = await connectCardTransport({
    host: 'lightweaver.local',
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    openImpl: () => { opened += 1; },
  });
  assert.equal(result.recovery.localStudioUrl, 'http://lightweaver.local/studio/');
  assert.equal(cardLocalStudioUrl('192.168.4.1'), 'http://192.168.4.1/studio/');
  assert.equal(opened, 0);
});

test('authority is revoked immediately when its cardLink generation changes', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(status),
  });
  link.replace({ ...link.getState(), operationGeneration: 5 });
  await assert.rejects(() => authority.request('/api/control', { method: 'POST', body: {} }), /revoked/i);
});

for (const route of ['bridge', 'direct']) {
  test('a queued preview cannot use the prior direct connection after switching to ' + route, async () => {
    const status = readyStatus({ cardId: 'lw-01ea8a200024' });
    const link = linkFor(status);
    const writes = [];
    const options = {
      host: link.getState().host, expectedCardId: status.cardId, link,
      fetchImpl: async (url, init) => {
        if (init.method !== 'POST') return response(status);
        writes.push(JSON.parse(init.body).patternId);
        return response({ ok: true });
      },
    };
    const queued = await connectCardTransport(options);
    link.replace({ ...link.getState(), state: 'connected-' + route, transport: route, operationGeneration: 5 });
    assert.equal(queued.retireSupersededRoute(), true);
    assert.equal(getActiveCardTransportAuthority(options.host), null);
    await assert.rejects(queued.request('/api/control', { method: 'POST', body: { patternId: 'ocean' } }),
      { reason: 'transport-revoked', requestSent: false });
    assert.deepEqual(writes, []);

    // Selecting the now-verified card again is a new action. A late callback
    // about the previous route must never retire this replacement.
    const next = await connectCardTransport(options);
    assert.equal(queued.retireSupersededRoute(), true);
    assert.equal(getActiveCardTransportAuthority(options.host), next);
    assert.equal(next.retireSupersededRoute(), false);
    await next.request('/api/control', { method: 'POST', body: { patternId: 'plasma' } });
    assert.deepEqual(writes, ['plasma']);
  });
}

test('a route change after dispatch keeps the preview outcome uncertain', async () => {
  const status = readyStatus({ cardId: 'lw-01ea8a200025' });
  const link = linkFor(status);
  let writes = 0;
  const authority = await connectCardTransport({
    host: link.getState().host, expectedCardId: status.cardId, link,
    fetchImpl: async (_url, init) => {
      if (init.method !== 'POST') return response(status);
      writes++;
      link.replace({ ...link.getState(), operationGeneration: 5 });
      return response({ ok: true });
    },
  });
  assert.equal(authority.retireSupersededRoute(), false);
  await assert.rejects(authority.request('/api/control', { method: 'POST', body: { patternId: 'ocean' } }),
    { reason: 'transport-revoked', requestSent: true });
  assert.equal(writes, 1);
});

test('first card authority has a positive generation and a later generation still revokes it', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  link.replace({
    ...link.getState(),
    operationGeneration: initialCardLinkState('192.168.18.70').operationGeneration,
  });
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(status),
  });

  assert.ok(authority.operationGeneration > 0);
  link.replace({
    ...link.getState(),
    operationGeneration: authority.operationGeneration + 1,
  });
  await assert.rejects(() => authority.request('/api/control', { method: 'POST', body: {} }), /revoked/i);
});

test('authority surfaces the card owner-binding error from an HTTP response', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async url => url.endsWith('/api/status')
      ? response(status)
      : {
          ok: false,
          status: 400,
          json: async () => ({
            ok: false,
            error: 'owner binding is incomplete',
          }),
        },
  });

  await assert.rejects(
    () => authority.request('/api/owner/capability', { method: 'POST', body: {} }),
    error => {
      assert.equal(error.message, 'owner binding is incomplete');
      assert.equal(error.code, 'owner binding is incomplete');
      assert.equal(error.status, 400);
      return true;
    },
  );
});

test('owner capability issuance is explicit, bounded, and bound to the probed project head', async () => {
  const status = readyStatus({ projectHead: 'a'.repeat(64) });
  const calls = [];
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/api/owner/capability')) return response({ ok: true, capability: 'cap-1', expiresInMs: 60000, cardId: 'lw-card-a', bootId: 'boot-2' });
      return response(status);
    },
  });
  assert.equal(authority.ownerCapability, '');
  assert.equal(authority.projectHead, status.projectHead);
  await assert.rejects(() => authority.issueOwnerCapability(), /commissioning proof/i);
  assert.equal(calls.length, 1, 'missing proof never reaches the card');
  const issued = await authority.issueOwnerCapability({ commissioningProof: 'physical-pairing-confirmed' });
  assert.equal(issued, 'cap-1');
  assert.equal(authority.ownerCapability, 'cap-1');
  assert.equal(new URL(calls[1].url).pathname, '/api/owner/capability');
  assert.equal(JSON.parse(calls[1].init.body).expectedProjectHead, status.projectHead);
});

test('owner-initiated connect with no remembered card persists identity', async () => {
  const status = readyStatus();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); },
  };
  try {
    const authority = await connectCardTransport({
      host: '192.168.18.70',
      expectedCardId: '',
      link: linkFor(status),
      fetchImpl: async () => response(status),
    });
    assert.equal(authority.connected, true);
    const persisted = JSON.parse(store.get('lw_card_identity_v1') || 'null');
    assert.equal(persisted?.id, 'lw-card-a');
  } finally {
    delete globalThis.localStorage;
  }
});

test('Connection Center does not require physical confirmation for ordinary safe controls', async () => {
  const source = await readFile(new URL('../components/card/CardConnectionCenter.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Enable live control/);
  assert.doesNotMatch(source, /Touch a physical card control/);
  assert.doesNotMatch(source, /issueOwnerCapability/);
  assert.match(source, /Card verified/);
  assert.doesNotMatch(source, /Open local Studio/);
  assert.doesNotMatch(source, /Studio received no reply from the card/);
});

// A card that reboots — Recover lights' `restartCard`, a firmware update, a
// power cycle — comes back with a new bootId, which is exactly the fact an
// authority pins. These four cases are the whole recovery: name the refusal,
// re-acquire for the same card, and refuse to adopt anything else.

test('a rebooted card refuses its old authority by name, before anything is sent', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const calls = [];
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async url => { calls.push(url); return response(status); },
  });
  const rebooted = readyStatus({ bootId: 'boot-3' });
  // A real reboot moves BOTH facts: cardLink mints a fresh operation
  // generation the moment it sees a changed bootId. The restart is the cause,
  // so it is the reason that must survive.
  link.replace({
    ...link.getState(),
    readiness: rebooted,
    validatedBootId: 'boot-3',
    operationGeneration: authority.operationGeneration + 1,
  });
  const sentBefore = calls.length;

  assert.equal(authority.retireSupersededRoute(), false, 'a reboot has its own recovery path');
  await assert.rejects(
    () => authority.request('/api/control', { method: 'POST', body: {} }),
    error => {
      assert.equal(error.reason, CARD_RESTARTED_REASON);
      assert.equal(error.requestSent, false);
      assert.notEqual(error.reason, 'transport-revoked');
      return true;
    },
  );
  assert.equal(calls.length, sentBefore, 'a refused authority never reaches the card');
});

test('an authority that lost its claim without a reboot is still an anonymous revocation', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(status),
  });
  link.replace({ ...link.getState(), operationGeneration: authority.operationGeneration + 1 });

  await assert.rejects(
    () => authority.request('/api/control', { method: 'POST', body: {} }),
    error => {
      assert.equal(error.reason, 'transport-revoked');
      assert.notEqual(error.reason, CARD_RESTARTED_REASON);
      return true;
    },
  );
});

test('re-acquiring after a restart hands back a new authority bound to the new boot', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(status),
  });
  const rebooted = readyStatus({ bootId: 'boot-3' });
  link.replace({ ...link.getState(), readiness: rebooted, validatedBootId: 'boot-3' });

  const reacquired = await reacquireCardTransportAuthority({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(rebooted),
  });

  assert.equal(reacquired.connected, true);
  assert.equal(reacquired.cardId, 'lw-card-a');
  assert.equal(reacquired.bootId, 'boot-3');
  assert.notEqual(reacquired.bootId, authority.bootId);
  assert.equal(getActiveCardTransportAuthority('192.168.18.70'), reacquired);
  assert.equal(reacquired.revoked, false);
});

test('a connection renewed under the link\'s own word for it can still ask to stream', async () => {
  const status = readyStatus();
  const renewed = await reacquireCardTransportAuthority({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link: linkFor(status), transport: 'direct',
    fetchImpl: async () => response(status),
  });
  assert.equal(renewed.transport, 'direct-lna');
});

test('re-acquiring refuses a different card answering at the same address', async () => {
  const link = linkFor(readyStatus());
  const result = await reacquireCardTransportAuthority({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(readyStatus({ cardId: 'lw-other', bootId: 'boot-9' })),
  });

  assert.equal(result.connected, false);
  assert.equal(result.reason, 'wrong-card');
  assert.equal(result.expectedCardId, 'lw-card-a');
  assert.equal(result.observedCardId, 'lw-other');
});

test('re-acquiring without an expected card id refuses instead of adopting whoever answers', async () => {
  let probes = 0;
  const result = await reacquireCardTransportAuthority({
    host: '192.168.18.70',
    expectedCardId: '',
    fetchImpl: async () => { probes += 1; return response(readyStatus()); },
  });

  assert.equal(result.connected, false);
  assert.equal(result.reason, 'identity-missing');
  assert.equal(probes, 0, 'an unattended re-acquire with no identity never probes');
});

// revalidate() does its own live /api/status probe (used while re-acquiring a
// bounced connection, before the shared link has caught up) and must name the
// same two conditions request() names via snapshotDivergence: a reboot is
// `card-restarted` (recoverable, same card), a genuine identity change stays
// on the identity vocabulary already produced for a first connect — never the
// invented 'identity-changed'.

test('cancelling revalidation aborts the exact-card HTTP read without revoking the authority', async () => {
  const card = readyStatus();
  const controller = new AbortController();
  let first = true;
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: card.cardId, link: linkFor(card),
    fetchImpl: async (_url, init) => {
      if (first) {
        first = false;
        return response(card);
      }
      assert.equal(init.signal, controller.signal);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  });
  const reading = assert.rejects(authority.revalidate({ signal: controller.signal }), { name: 'AbortError' });
  controller.abort();
  await reading;
  assert.equal(authority.revoked, false);
});

test('revalidate() rejects a rebooted card with card-restarted, not identity-changed', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  let probeStatus = status;
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(probeStatus),
  });
  probeStatus = readyStatus({ bootId: 'boot-3' });

  await assert.rejects(
    () => authority.revalidate(),
    error => {
      assert.equal(error.reason, CARD_RESTARTED_REASON);
      assert.notEqual(error.reason, 'identity-changed');
      return true;
    },
  );
  assert.equal(authority.revoked, true);
});

test('revalidate() rejects a genuine identity change with the existing wrong-card vocabulary', async () => {
  const status = readyStatus();
  const link = linkFor(status);
  let probeStatus = status;
  const authority = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: 'lw-card-a', link,
    fetchImpl: async () => response(probeStatus),
  });
  probeStatus = readyStatus({ cardId: 'lw-other', bootId: 'boot-9' });

  await assert.rejects(
    () => authority.revalidate(),
    error => {
      assert.equal(error.reason, 'wrong-card');
      assert.notEqual(error.reason, 'identity-changed');
      return true;
    },
  );
  assert.equal(authority.revoked, true);
});

// ---------------------------------------------------------------------------
// F13 — a card that came back on a newer signed build is the same card.
// The transport pins identity, never firmware: `exactStatus` compares the id
// alone on purpose. What was missing is the other half — proving the new build
// is the first moment it can be written down, and the note has to move WHOLE.
// ---------------------------------------------------------------------------

function withMemoryLocalStorage(seed, run) {
  const values = new Map();
  if (seed) values.set('lw_card_identity_v1', JSON.stringify(seed));
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  });
  const read = () => JSON.parse(values.get('lw_card_identity_v1') || 'null');
  return Promise.resolve(run(read)).finally(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
}

const PAIRED_ON_OLD_BUILD = {
  version: 1,
  id: 'lw-card-a',
  name: 'Front Mandala',
  address: '192.168.18.70',
  firmwareVersion: '1.1.31',
  buildId: 'a'.repeat(40),
  buildNumber: 1524,
  acknowledgedAt: '2026-09-01T10:00:00.000Z',
};

test('an old pairing returning on exact firmware pins owner and control writes on the first verified direct connection', async () => {
  const paired = { ...PAIRED_ON_OLD_BUILD, pickerSelectionId: 'current' };
  for (const updated of [false, true]) {
    const status = readyStatus({
      ...(!updated ? { firmwareVersion: paired.firmwareVersion, buildId: paired.buildId } : {}),
      capabilities: { exactWrites: { version: 1 }, ownerNoTouch: { version: 1 } },
    });
    await withMemoryLocalStorage(paired, async read => {
      const link = createCardLink({ fetchImpl: null });
      const writes = [];
      try {
        const authority = await connectCardTransport({
          link, host: paired.address, expectedCardId: paired.id,
          fetchImpl: async (url, init) => {
            if (init.method === 'POST') {
              writes.push([new URL(url).pathname, init.headers.get('X-Lightweaver-Card-Id'), init.headers.get('X-Lightweaver-Boot-Id')]);
              return response({ ok: true, cardId: paired.id, bootId: status.bootId, capability: 'permission' });
            }
            return response(status);
          },
        });
        assert.equal(authority.connected, true);
        assert.deepEqual(writes, [], 'the status read itself must never claim the card');
        assert.equal(read().exactWritesRequired, true);
        assert.equal(read().pickerSelectionId, 'current');
        assert.equal(read().name, paired.name);
        assert.equal(link.getState().expectedCard.exactWritesRequired, true);
        assert.equal(authority.exactWritesRequired, true);
        await authority.issueOwnerCapability({ commissioningProof: 'test' });
        await authority.request('/api/control', { method: 'POST', body: { patternId: 'fire' } });
        assert.deepEqual(writes, ['owner/capability', 'control'].map(path => ['/api/exact/v1/' + path, paired.id, status.bootId]));
      } finally { link.destroy(); }
    });
  }
});

test('a recurring direct check promotes only the selected, revalidated boot, and never accepts a later downgrade', async () => {
  await withMemoryLocalStorage(PAIRED_ON_OLD_BUILD, async read => {
    const link = createCardLink({ fetchImpl: null });
    const status = readyStatus({ capabilities: { ownerNoTouch: { version: 1 } } });
    const upgraded = { ...status, bootId: 'new', capabilities: { exactWrites: { version: 1 } } };
    const check = (type, readiness) => link.dispatch({ type, connected: true, host: PAIRED_ON_OLD_BUILD.address,
      expectedCard: read(), card: { id: readiness.cardId }, readiness });
    try {
      assert.equal(check('direct-status', status).state, 'connected-direct');
      assert.equal(read().exactWritesRequired, undefined);
      assert.equal(check('direct-ping-ok', upgraded).state, 'revalidating');
      assert.equal(read().exactWritesRequired, undefined, 'one new boot is only a candidate');
      assert.equal(check('direct-ping-ok', { ...upgraded }).state, 'connected-direct');
      assert.equal(read().exactWritesRequired, true);
      assert.equal(link.getState().expectedCard.exactWritesRequired, true);
      assert.equal(check('direct-ping-ok', { ...status, bootId: 'new' }).reason, 'firmware-incompatible');
      assert.equal(read().exactWritesRequired, true);
    } finally { link.destroy(); }
  });
});

test('a full pairing store cannot send an upgraded card back to legacy writes', async () => {
  await withMemoryLocalStorage(PAIRED_ON_OLD_BUILD, async read => {
    const link = createCardLink({ fetchImpl: null });
    globalThis.localStorage.setItem = () => { throw new Error('full'); };
    try {
      const status = readyStatus({ capabilities: { exactWrites: { version: 1 } } });
      const result = link.dispatch({ type: 'direct-status', host: read().address, connected: true,
        card: { id: read().id }, expectedCard: read(), readiness: status });
      assert.equal(cardRequiresExactWrites(read().id), true);
      assert.equal(result.expectedCard.exactWritesRequired, true);
    } finally { link.destroy(); }
  });
});

test('passive discovery, bridge connection and replaced selection do not promote a legacy pair', async () => {
  const paired = { ...PAIRED_ON_OLD_BUILD, pickerSelectionId: 'chosen' };
  const status = readyStatus({ capabilities: { exactWrites: { version: 1 } } });
  await withMemoryLocalStorage(paired, async read => {
    await probeCardTransport({ host: paired.address, expectedCardId: paired.id, fetchImpl: async () => response(status) });
    assert.equal(read().exactWritesRequired, undefined);
    for (const type of ['card-verified', 'direct-status']) {
      const link = createCardLink({ fetchImpl: null });
      try {
        const result = link.dispatch({ type, connected: true, host: paired.address, readiness: status, card: { id: status.cardId },
          expectedCard: type === 'direct-status' ? { ...paired, pickerSelectionId: 'old' } : paired });
        if (type === 'card-verified') assert.equal(result.state, 'connected-bridge');
        assert.equal(read().exactWritesRequired, undefined);
      } finally { link.destroy(); }
    }
  });
});

test('the paired card connects on a newer build, and its firmware note is rewritten whole', async () => {
  const status = readyStatus({ firmwareVersion: '1.1.33', buildId: 'c'.repeat(40), buildNumber: 1548 });
  await withMemoryLocalStorage(PAIRED_ON_OLD_BUILD, async (readIdentity) => {
    const authority = await connectCardTransport({
      host: '192.168.18.70',
      expectedCardId: 'lw-card-a',
      link: linkFor(status),
      fetchImpl: async () => response(status),
    });
    assert.equal(authority.connected, true,
      'refusing the paired card because Studio’s own note is out of date is F13');
    assert.equal(authority.cardId, 'lw-card-a');

    const stored = readIdentity();
    assert.equal(stored.buildId, 'c'.repeat(40));
    assert.equal(stored.firmwareVersion, '1.1.33');
    assert.equal(stored.buildNumber, 1548);
    assert.equal(stored.id, 'lw-card-a', 'the pairing itself is untouched');
    assert.equal(stored.name, 'Front Mandala', 'nothing but the firmware note moves');
  });
});

test('a different card on a newer build is still refused, and the note is untouched', async () => {
  const status = readyStatus({
    cardId: 'lw-someone-elses', firmwareVersion: '1.1.33', buildId: 'c'.repeat(40), buildNumber: 1548,
  });
  await withMemoryLocalStorage(PAIRED_ON_OLD_BUILD, async (readIdentity) => {
    const result = await connectCardTransport({
      host: '192.168.18.70',
      expectedCardId: 'lw-card-a',
      link: linkFor(status),
      fetchImpl: async () => response(status),
    });
    assert.equal(result.connected, false);
    assert.equal(result.reason, 'wrong-card');
    assert.deepEqual(readIdentity(), PAIRED_ON_OLD_BUILD);
  });
});

function pickerPairing(t, identity) {
  const values = new Map();
  const previous = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const set = (value) => values.set('lw_card_identity_v1', JSON.stringify({ version: 1, ...value }));
  set(identity);
  return set;
}

test('preflight policy applies only to unambiguous exact direct frame POSTs without a caller cache choice', async t => {
  const id = 'lw-123456789abc';
  pickerPairing(t, { id, exactWritesRequired: true, pickerSelectionId: 'selection-1' });
  const status = readyStatus({ cardId: id, capabilities: { exactWrites: { version: 1 } } });
  const link = linkFor(status);
  const frame = '/api/stream/frame';
  const send = async ({ path = frame, transport = CARD_TRANSPORTS.DIRECT, patch = {}, init = {}, newerFrame = () => false, cancel = false } = {}) => {
    const calls = [];
    const controller = new AbortController();
    const authority = createTransportAuthority({
      transport, host: link.getState().host, status, link,
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        if (cancel) {
          controller.abort();
          options.signal.throwIfAborted();
        }
        return Response.json({ ok: true, nextSequence: 2, expiresInMs: 6000 });
      },
    });
    const { projectHead: expectedHead, ...binding } = authority.snapshot();
    const body = { ...binding, capability: 'practice', expectedHead, leaseId: 'lease', sequence: 1,
      start: 0, lwPhysical: 1, rgbBase64: 'AQID', ...patch };
    const pending = authority.request(path, { method: 'POST', signal: controller.signal, body, ...init }, newerFrame);
    if (cancel) await assert.rejects(pending, { name: 'AbortError' });
    else assert.equal((await pending).nextSequence, 2);
    assert.equal(calls.length, 1);
    const [{ url, options }] = calls;
    assert.ok(url.endsWith('/api/exact/v1' + path.slice(4)));
    assert.equal(options.headers.get('X-Lightweaver-Card-Id'), id);
    assert.equal(options.headers.get('X-Lightweaver-Boot-Id'), status.bootId);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), body);
    return options.cache;
  };
  for (const other of [
    { transport: CARD_TRANSPORTS.LOCAL }, { transport: CARD_TRANSPORTS.BRIDGE },
    { path: '/api/control' }, { path: '/api/stream/lease' }, { path: '/api/stream/stop' },
    { newerFrame: null }, { init: { credentials: 'include' } }, { init: { cache: 'no-store' } },
    { patch: { cardId: '' } }, { patch: { cardId: 'lw-987654321abc' } }, { patch: { bootId: '' } },
    { patch: { bootId: 'another' } }, { patch: { start: 12 } }, { patch: { lwPhysical: 0 } }, { patch: { rgbBase64: '' } },
  ]) assert.equal(await send(other), 'no-store');
  assert.equal(await send({ init: { cache: 'no-cache' } }), 'no-cache');
  assert.equal(await send(), 'default');
  assert.equal(await send({ cancel: true }), 'default');
});

test('only the current exact preview rejection moves the boot check forward, without repeating a frame', async t => {
  const id = 'lw-123456789abc';
  const identity = { id, exactWritesRequired: true, pickerSelectionId: 'selection-1' };
  const select = pickerPairing(t, identity);
  for (const change of ['none', 'lease', 'boot', 'host', 'pairing', 'generation', 'project', 'different card', 'sequence', 'other write']) {
    select(identity);
    const status = readyStatus({ cardId: id, projectId: 'first', capabilities: { exactWrites: { version: 1 } } });
    const link = linkFor(status);
    const bound = link.getState();
    const checks = [];
    link.checkForController = expected => checks.push(expected);
    let calls = 0;
    const reason = change === 'different card' ? 'wrong-card' : change === 'sequence' ? 'sequence' : 'card-restarted';
    const authority = createTransportAuthority({
      transport: CARD_TRANSPORTS.DIRECT, host: bound.host, status, link,
      fetchImpl: async () => {
        calls++;
        if (change === 'boot') link.replace({ ...bound, validatedBootId: 'boot-3' });
        if (change === 'host') link.replace({ ...bound, host: 'lightweaver.local' });
        if (change === 'pairing') select({ ...identity, pickerSelectionId: 'selection-2' });
        if (change === 'generation') link.replace({ ...bound, operationGeneration: bound.operationGeneration + 1 });
        if (change === 'project') link.replace({ ...bound, readiness: { ...status, projectId: 'second' } });
        return Response.json({ error: reason }, { status: 409 });
      },
    });
    const path = change === 'other write' ? '/api/control' : change === 'lease' ? '/api/stream/lease' : '/api/stream/frame';
    const active = change === 'none' || change === 'lease';
    await assert.rejects(authority.request(path, { method: 'POST' }), { status: 409, code: reason });
    if (active) {
      await assert.rejects(authority.request(path, { method: 'POST' }), { reason: CARD_RESTARTED_REASON, requestSent: false });
    }
    assert.equal(calls, 1, change);
    assert.deepEqual(checks, active ? [bound] : [], change);
  }
});

test('the owner read after a refused frame can advance the boot check without trying another lease', async t => {
  const identity = { id: 'lw-123456789abc', exactWritesRequired: true, pickerSelectionId: 'a' };
  const select = pickerPairing(t, identity);
  for (const change of ['restart', 'ordinary read', 'same boot', 'missing boot', 'other card', 'pairing', 'project']) {
    select(identity);
    const status = readyStatus({ cardId: identity.id, projectId: 'first', capabilities: { exactWrites: { version: 1 } } });
    const link = linkFor(status), bound = link.getState(), checks = [], sent = [];
    link.checkForController = expected => checks.push(expected);
    const authority = createTransportAuthority({
      transport: CARD_TRANSPORTS.DIRECT, host: bound.host, status, link,
      fetchImpl: async (url, init) => {
        sent.push([new URL(url).pathname, init.method || 'GET']);
        if (change === 'pairing') select({ ...identity, pickerSelectionId: 'b' });
        if (change === 'project') link.replace({ ...bound, readiness: { ...status, projectId: 'second' } });
        return Response.json({ ...status, cardId: change === 'other card' ? 'lw-ff0000000001' : identity.id,
          bootId: change === 'same boot' ? status.bootId : change === 'missing boot' ? '' : 'boot-3' });
      },
    });
    await authority.request('/api/status', { afterFrameRefusal: change !== 'ordinary read' });
    assert.deepEqual(checks, change === 'restart' ? [bound] : [], change);
    assert.deepEqual(sent, [['/api/status', 'GET']]);
    assert.equal(link.getState().validatedBootId, status.bootId, 'a single read must never validate the new boot');
  }
});

test('picker authority pins each write to the active hardware, boot and selection, with no legacy retry', async t => {
  const id = 'lw-123456789abc';
  const host = '192.168.18.70';
  const identity = { id, exactWritesRequired: true, pickerSelectionId: 'selection-1' };
  const setPairing = pickerPairing(t, identity);
  const status = readyStatus({ cardId: id, capabilities: { exactWrites: { version: 1 } } });
  const calls = [];
  const authority = createTransportAuthority({
    transport: CARD_TRANSPORTS.DIRECT, host, status, link: linkFor(status),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  await assert.rejects(authority.request('/api/control', { method: 'POST', body: { brightness: 0.1 } }),
    { status: 404 });
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), ['/api/exact/v1/control']);
  assert.equal(calls[0].init.headers.get('x-lightweaver-card-id'), id);
  assert.equal(calls[0].init.headers.get('x-lightweaver-boot-id'), status.bootId);
  assert.equal(calls[0].init.redirect, 'error');

  setPairing({ ...identity, pickerSelectionId: 'selection-2' });
  await assert.rejects(authority.request('/api/reboot', { method: 'POST' }), { reason: 'transport-revoked' });
  assert.equal(calls.length, 1);
});

test('an exact reboot retires control only on a positive receipt, leaving a new boot readable', async t => {
  const id = 'lw-123456789ab0';
  return withMemoryLocalStorage({ version: 1, id, exactWritesRequired: true, pickerSelectionId: 'selection-1' }, async () => {
    const status = readyStatus({ cardId: id, capabilities: { exactWrites: { version: 1 }, controllerLease: 1 },
      controller: { active: false, generation: 0, busy: false, expiresInMs: 0 } });
    const link = linkFor(status);
    const before = link.getState();
    t.mock.method(getSharedCardLink(), 'getState', () => link.getState());
    const writes = [];
    let receipt;
    const fetchImpl = async (url, init) => {
      const path = new URL(url).pathname;
      writes.push(path);
      if (path === '/api/controller') return response({ ok: true, cardId: id, bootId: status.bootId,
        controller: { active: true, generation: 1, busy: false, expiresInMs: 15000 } });
      assert.equal(new Headers(init.headers).get('X-Lightweaver-Boot-Id'), status.bootId);
      return Response.json(receipt);
    };
    observeCardController(before);
    await requestCardControl(before, { fetchImpl });
    const reboot = () => fetchCardMutation('http://' + before.host + '/api/reboot', { method: 'POST', body: '{}' }, fetchImpl);
    for (receipt of [{ ok: false }, { ok: true, cardId: 'lw-000000000000' }, { ok: true, bootId: 'old' }]) {
      await reboot();
      assert.equal(canControlCard(before), true);
    }
    receipt = { ok: true, message: 'rebooting' };
    assert.deepEqual(await (await reboot()).json(), receipt);
    assert.equal(canControlCard(before), false);
    const fresh = linkFor({ ...status, bootId: 'boot-3' }).getState();
    link.replace(fresh);
    observeCardController(fresh);
    assert.equal(canReadWithoutControl(fresh), true);
    assert.equal(canControlCard(fresh), false);
    assert.deepEqual(writes, ['/api/controller', ...Array(4).fill('/api/exact/v1/reboot')]);
  });
});

test('a late legacy operation does not borrow the identity of another selection at the same IP', t => {
  const host = '192.168.18.70';
  const setPairing = pickerPairing(t, { id: 'lw-123456789abc' });
  const binding = captureCardMutation(host);
  setPairing({ id: 'lw-abcdef012345', exactWritesRequired: true, pickerSelectionId: 'selection-2' });
  let sent = false;
  assert.throws(() => fetchCardMutation('http://' + host + '/api/config', { method: 'POST' }, () => {
    sent = true;
  }, binding), { reason: 'wrong-card' });
  assert.equal(sent, false);
});

test('a picker pairing does not reconnect with write authority after a firmware downgrade', async t => {
  const id = 'lw-123456789abc';
  pickerPairing(t, { id, exactWritesRequired: true, pickerSelectionId: 'selection-1' });
  const status = readyStatus({ cardId: id });
  const result = await connectCardTransport({
    host: '192.168.18.70', expectedCardId: id, link: linkFor(status),
    fetchImpl: async () => response(status),
  });
  assert.equal(result.connected, false);
  assert.equal(result.reason, 'firmware-incompatible');
});
