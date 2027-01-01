import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverCardStatus, reduceCardConnectionState } from './cardConnection.js';

import {
  CARD_LINK_DIRECT_PING_INTERVAL_MS,
  createCardLink,
  captureCardStatusRecheck,
  getCardLinkState,
  getSharedCardLink,
  initialCardLinkState,
  noteCardCheckHold,
  noteCardCheckRelease,
  noteCardRestartPlanned,
  invalidateCardLinkOperationLease,
  isCardLinkConnected,
  reportDirectCardStatus,
  reduceCardLink,
} from './cardLink.js';

const CARD_ID = 'lw-aabbccddeeff';

function readyEnvelope(overrides = {}) {
  return {
    app: 'Lightweaver',
    provisioningContractVersion: 1,
    cardId: CARD_ID,
    firmwareVersion: '1.0.0',
    buildId: 'a'.repeat(40),
    bootId: 'boot-1',
    runtimePhase: 'ready',
    knownGoodProject: true,
    commandReady: true,
    outputReady: true,
    ...overrides,
  };
}

function recoveringCard(t, options = {}) {
  const host = '192.168.18.70';
  const link = createCardLink({ host, directPingIntervalMs: 60000, ...options });
  t.after(() => link.destroy());
  const card = { id: CARD_ID, exactWritesRequired: true };
  const status = readyEnvelope({ playbackReady: true, uptimeMs: 38000, buildNumber: 3511,
    projectId: 'mandala', projectRevision: 3, projectFingerprint: 'a'.repeat(16), projectHead: 'c'.repeat(64),
    capabilities: { exactWrites: { version: 1 } } });
  const initial = { ...status, commandReady: false, playbackReady: false, runtimePhase: 'recovering', uptimeMs: 36000 };
  link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness: initial });
  const capture = () => captureCardStatusRecheck(link.getState(), { link });
  return { link, status, initial, capture };
}

async function pendingDirectPing(t, { afterRefusal, fresh = {} } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const old = Promise.withResolvers();
  const reads = [];
  const { link, status, capture } = recoveringCard(t, {
    visibilityTarget: page, directPingIntervalMs: CARD_LINK_DIRECT_PING_INTERVAL_MS,
    fetchImpl: async (url, init) => {
      reads.push([url, init.method || 'GET']);
      return reads.length === 1 ? old.promise : Response.json({ ...status, projectFingerprint: 'b'.repeat(16), ...fresh });
    },
  });
  const { host, card } = link.getState();
  link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness: status });
  const tick = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  const hide = hidden => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); };
  if (afterRefusal) assert.ok(link.checkForController(link.getState(), afterRefusal));
  await tick(afterRefusal ? 1 : CARD_LINK_DIRECT_PING_INTERVAL_MS);
  assert.equal(reads.length, 1);
  const finish = async failed => {
    if (failed) old.reject(new Error('interrupted'));
    else old.resolve(Response.json({ ...status, projectFingerprint: 'c'.repeat(16) }));
    await new Promise(resolve => setImmediate(resolve));
  };
  return { link, status, reads, tick, hide, finish, capture };
}

for (const visit of ['foreground signal', 'multiple returns', 'lost old reply']) {
  test('a direct ping gets one fresh foreground read after ' + visit, async t => {
    const { link, status, reads, tick, hide, finish } = await pendingDirectPing(t);
    const before = link.getState();
    if (visit !== 'foreground signal') { hide(true); hide(false); hide(true); }
    hide(false);
    await tick(10);
    assert.equal(reads.length, 1, 'do not overlap status requests');
    await finish(visit === 'lost old reply');
    assert.equal(link.getState().readiness, status, 'discard the old reply');
    assert.equal(link.getState().missedPings, 0);
    await tick(1);
    assert.equal(link.getState().readiness.projectFingerprint, 'b'.repeat(16));
    assert.equal(link.getState().operationGeneration, before.operationGeneration);
    await tick(CARD_LINK_DIRECT_PING_INTERVAL_MS - 1);
    assert.deepEqual(reads, Array(2).fill(['http://' + before.host + '/api/status', 'GET']));
  });
}

for (const change of ['hidden', 'rechecked', 'restart', 'other host', 'selection', 'refusal', 'destroyed']) {
  test('a pending foreground read cannot outlive its direct ping context: ' + change, async t => {
    const { link, status, reads, tick, hide, finish, capture } = await pendingDirectPing(t, {
      afterRefusal: change === 'refusal' ? () => true : undefined,
    });
    const { host, card } = link.getState();
    hide(true);
    hide(false);
    if (change === 'hidden') hide(true);
    if (change === 'rechecked') assert.ok(capture()({ ...status, uptimeMs: 39000 }));
    if (change === 'restart') noteCardRestartPlanned({ link });
    if (change === 'other host' || change === 'selection') link.dispatch({
      type: 'direct-status', connected: true, host: change === 'other host' ? '192.168.18.99' : host,
      card, expectedCard: change === 'selection' ? { ...card, pickerSelectionId: 'new' } : card, readiness: { ...status },
    });
    if (change === 'destroyed') link.destroy();
    const current = link.getState();
    await finish();
    await tick(100);
    assert.equal(reads.length, 1);
    assert.equal(link.getState(), current);
  });
}

for (const change of ['manual recheck', 'other host', 'other card', 'new selection']) {
  test('a scheduled foreground read keeps the normal cadence after ' + change, async t => {
    const cardId = change === 'other card' ? 'lw-001122334455' : CARD_ID;
    const { link, status, reads, tick, hide, finish, capture } = await pendingDirectPing(t, { fresh: { cardId } });
    hide(false);
    await finish();
    // The old request has finished, but the queued foreground timer has not run.
    const host = change === 'other host' ? '192.168.18.99' : link.getState().host;
    if (change === 'manual recheck') assert.ok(capture()({ ...status, uptimeMs: 39000 }));
    else {
      const card = { ...link.getState().card, id: cardId };
      const expectedCard = change === 'new selection' ? { ...card, pickerSelectionId: 'next' } : card;
      link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard, readiness: { ...status, cardId } });
    }
    const updated = link.getState();
    await tick(0);
    assert.equal(reads.length, 1, 'the new link must not inherit the old visit');
    assert.equal(link.getState(), updated);
    await tick(CARD_LINK_DIRECT_PING_INTERVAL_MS - 1);
    assert.equal(reads.length, 1);
    await tick(1);
    assert.equal(reads.length, 2);
    assert.deepEqual(reads[1], ['http://' + host + '/api/status', 'GET']);
  });
}

for (const [change, reason] of [[{ cardId: 'lw-001122334455' }, 'wrong-card'], [{ bootId: 'boot-2' }, 'card-restarted']]) {
  test('a fresh foreground reply still checks for ' + reason, async t => {
    const { link, hide, finish, tick } = await pendingDirectPing(t, { fresh: change });
    hide(false);
    await finish();
    await tick(1);
    assert.equal(link.getState().reason, reason);
    assert.equal(link.getState().readiness, null);
  });
}

test('a pending legacy takeover brings forward one normal status read on the current link only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reads = [];
  const { link, status } = recoveringCard(t, { fetchImpl: async (url, init) => {
    reads.push([url, init.method || 'GET']);
    return { ok: true, json: async () => ({ ...status, projectRevision: 4 }) };
  } });
  const before = link.getState();
  link.dispatch({ type: 'direct-ping-ok', host: before.host, card: before.card, readiness: status, expectedCard: before.expectedCard });
  const current = link.getState();
  assert.equal(link.checkForController(before), false);
  assert.equal(link.checkForController(current), true);
  assert.equal(link.checkForController(current), true);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, [['http://192.168.18.70/api/status', 'GET']]);
  assert.equal(link.getState().readiness.projectRevision, 4);
  assert.equal(link.checkForController(current), false);
  t.mock.timers.tick(1000);
  assert.equal(reads.length, 1);
});

function slowCountingSave(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const host = 'lightweaver.local';
  const card = { id: CARD_ID };
  const status = readyEnvelope({ projectId: 'lightweaver-bench-discovery-v1', projectRevision: 1,
    projectFingerprint: 'a'.repeat(16), provisionalSetup: true, playbackReady: true });
  const reads = [];
  const fetchImpl = (url, init) => {
    assert.equal(url, 'http://lightweaver.local/api/status');
    assert.equal(init.method || 'GET', 'GET');
    reads.push(init.signal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ ok: true, json: async () => ({ ...status }) }), 13100);
      init.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal.reason);
      }, { once: true });
    });
  };
  const link = createCardLink({ host, fetchImpl });
  t.after(() => link.destroy());
  link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness: { ...status } });
  let current = true;
  noteCardCheckHold({ link, readTimeoutMs: 15000, isCurrent: () => current });
  const tick = async ms => {
    for (let step = 0; step < ms; step += 100) {
      t.mock.timers.tick(100);
      await new Promise(resolve => setImmediate(resolve));
    }
  };
  return { link, reads, status, tick, fetchImpl, revoke() { current = false; } };
}

test('the local Studio status poll and the link keepalive both hear a 13s counting card', async t => {
  const { link, status, tick, fetchImpl } = slowCountingSave(t);
  const { host, expectedCard, operationGeneration } = link.getState();
  let latest = { connected: true, host, status };
  // The local Studio poll starts shortly after Save and retries at 2.5s
  // after a miss. Its third miss would tear down the successful keepalive.
  const poll = async () => {
    const result = await discoverCardStatus({
      preferredHost: host, expectedCard, activeLink: link.getState(), pinLiveRoute: true,
      timeoutMs: link.probeTimeout(12000), persist: false, fetchImpl,
    });
    latest = reduceCardConnectionState(latest, result);
    if (!latest.connected) link.dispatch({ type: 'direct-status', connected: false, host });
    else setTimeout(poll, latest.reconnecting ? 2500 : 5000);
  };
  setTimeout(poll, 4500);
  await tick(66000);
  assert.equal(link.getState().state, 'connected-direct');
  assert.equal(link.getState().operationGeneration, operationGeneration);
  assert.equal(latest.missCount, 0);
});

test('a slow answer from another card still ends the local pairing immediately', async t => {
  const { link, status, tick, fetchImpl } = slowCountingSave(t);
  const { host, expectedCard } = link.getState();
  const read = discoverCardStatus({
    preferredHost: host, expectedCard, activeLink: link.getState(), pinLiveRoute: true,
    timeoutMs: link.probeTimeout(12000), persist: false, fetchImpl,
  });
  status.cardId = 'lw-112233445566';
  await tick(13200);
  const verdict = reduceCardConnectionState({ connected: true, host }, await read);
  assert.equal(verdict.reason, 'wrong-card');
  assert.equal(verdict.connected, false);
});

test('a slow counting save keeps the verified link through five 13s preflight replies', async t => {
  const { link, reads, tick } = slowCountingSave(t);
  const generation = link.getState().operationGeneration;
  await tick(66500);
  assert.equal(link.getState().state, 'connected-direct');
  assert.equal(link.getState().operationGeneration, generation);
  assert.equal(link.getState().missedPings, 0);
  assert.equal(reads.length, 2);
  assert.ok(reads.every(signal => !signal.aborted));
});

test('a changed boot in a slow status reply still invalidates the old save', async t => {
  const { link, tick, status } = slowCountingSave(t);
  const generation = link.getState().operationGeneration;
  status.bootId = 'boot-other';
  await tick(33200);
  assert.notEqual(link.getState().operationGeneration, generation);
  assert.equal(link.getState().state, 'revalidating');
  assert.equal(link.getState().candidateBootId, 'boot-other');
  assert.equal(link.getState().readiness, null);
});

for (const reason of ['released', 'invalidated']) {
  test(`a counting save that is ${reason} cannot extend the normal status deadline`, async t => {
    const { link, reads, tick, revoke } = slowCountingSave(t);
    if (reason === 'released') noteCardCheckRelease({ link });
    else revoke();
    assert.equal(link.probeTimeout(12000), 12000);
    await tick(26100);
    assert.equal(reads[0].aborted, true);
    await tick(20000);
    assert.equal(link.getState().state, 'reconnecting');
  });
}

test('a planned restart waits between repeated answers from the old boot and between fresh checks', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reads = [];
  const { link, status } = recoveringCard(t, {
    fetchImpl: async () => {
      reads.push(1);
      return { ok: true, json: async () => reads.length < 3 ? status : { ...status, bootId: 'candidate' } };
    },
  });
  noteCardRestartPlanned({ link });
  const tick = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  for (let n = 0; n < 4; n++) {
    await tick(499);
    assert.equal(reads.length, n);
    await tick(1);
    assert.equal(reads.length, n + 1);
  }
  assert.equal(link.getState().validatedBootId, 'candidate');
});

test('a returning direct card gets its confirming read before the deadline, then resumes its idle cadence', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  const { link, status } = recoveringCard(t, {
    directPingIntervalMs: 300, pingIntervalMs: 5, connectTimeoutMs: 100, missLimit: 1,
    fetchImpl: async () => {
      reads++;
      return { ok: true, json: async () => ({ ...status }) };
    },
  });
  const tick = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  const host = link.getState().host;
  link.dispatch({ type: 'direct-ping-missed', host });
  link.dispatch({ type: 'direct-status', connected: false, host, reason: 'no-answer' });
  assert.equal(link.getState().directCardMayReturn, true);
  await tick(5);
  assert.equal(link.getState().state, 'revalidating');
  await tick(4);
  assert.equal(reads, 1);
  await tick(1);
  assert.equal(link.getState().state, 'connected-direct');
  assert.equal(link.getState().directCardMayReturn, false);
  await tick(299);
  assert.equal(reads, 2);
  await tick(1);
  assert.equal(reads, 3);
});

test('a direct status reply that stalls after HTTP headers cannot stop the next healthy read', async t => {
  const calls = [];
  const { link, status } = recoveringCard(t, {
    directPingIntervalMs: 20, pingTimeoutMs: 40,
    fetchImpl: async (_, init) => {
      calls.push(init);
      return { ok: true, json: async () => calls.length === 1 ? new Promise(() => {}) : status };
    },
  });
  const until = Date.now() + 700;
  while (link.getState().readiness !== status && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(link.getState().readiness.commandReady, true);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls.every(call => !call.method || call.method === 'GET'), true);
});

test('Read this card again updates only a complete current answer for the same installation', t => {
  const { link, status, initial, capture } = recoveringCard(t);
  const original = link.getState();
  for (const fields of [
    { cardId: 'lw-112233445566' }, { bootId: 'different' }, { buildId: 'b'.repeat(40) },
    { firmwareVersion: 'old' }, { buildNumber: 1 }, { uptimeMs: 1000 }, { projectId: 'tree' },
    { projectRevision: 7 }, { projectHead: 'd'.repeat(64) }, { projectFingerprint: 'b'.repeat(16) },
    { outputReady: undefined }, { playbackReady: undefined }, { commandReady: undefined },
    { capabilities: {} }, { wifi: { transitionPending: true } }, { firmwareUpdate: { phase: 'verifying' } },
  ]) {
    assert.equal(capture()({ ...status, ...fields }), false, JSON.stringify(fields));
    assert.equal(link.getState(), original);
  }
  const older = capture();
  const newer = capture();
  assert.equal(older(status), false);
  assert.equal(newer({ ...initial, outputReady: false }), true);
  assert.equal(link.getState().readiness.outputReady, false);
  assert.equal(newer(status), false);
  assert.equal(capture()(status), true);
  assert.equal(link.getState().readiness, status);
  const late = capture();
  link.dispatch({ type: 'user-disconnect' });
  assert.equal(late({ ...initial, uptimeMs: 39000 }), false);
  assert.equal(link.getState().reason, 'disconnected-by-user');
});

test('an old direct poll cannot put a verified recheck back into recovery', async t => {
  let resolveReply;
  const { link, status, initial, capture } = recoveringCard(t, {
    directPingIntervalMs: 25, pingTimeoutMs: 600,
    fetchImpl: async () => ({ ok: true, json: () => new Promise(resolve => { resolveReply = resolve; }) }),
  });
  const until = Date.now() + 600;
  while (!resolveReply && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(capture()(status), true);
  resolveReply(initial);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(link.getState().readiness, status);
});

test('manual rechecks ignore cached answers, a changed legacy project, intervening work and a disposed link', t => {
  const { link, status, initial, capture } = recoveringCard(t);
  assert.equal(capture()(initial), false);
  const beforePoll = capture();
  const legacy = { ...initial, projectId: undefined, piece: { id: 'mandala' } };
  link.dispatch({ type: 'direct-ping-ok', host: link.getState().host, readiness: legacy });
  assert.equal(beforePoll(status), false);
  assert.equal(capture()({ ...status, projectId: undefined, piece: { id: 'tree' } }), false);
  const beforeOperation = capture();
  link.dispatch({ type: 'operation-started' });
  assert.equal(beforeOperation(status), false);
  assert.equal(capture()(status), false);
  link.dispatch({ type: 'operation-confirmed' });
  const afterClose = capture();
  link.destroy();
  assert.equal(afterClose({ ...legacy, commandReady: true }), false);
});

test('live card helper rejects transport-only state and accepts complete fresh readiness', () => {
  const transportOnly = {
    state: 'connected-direct',
    card: { id: CARD_ID },
  };
  assert.equal(isCardLinkConnected(transportOnly), false);
  assert.equal(isCardLinkConnected({
    ...transportOnly,
    readiness: readyEnvelope(),
  }), true);
});

test('live card reducer preserves unknown blank state instead of inventing configured', () => {
  const bridge = reduceCardLink(initialCardLinkState('lightweaver.local'), {
    type: 'card-verified',
    via: 'bridge',
    host: 'lightweaver.local',
    card: { id: CARD_ID },
  });
  assert.equal(bridge.cardBlank, null);
  assert.equal(isCardLinkConnected(bridge), false);

  const direct = reduceCardLink(initialCardLinkState('lightweaver.local'), {
    type: 'direct-status',
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    expectedCard: { id: CARD_ID },
  });
  assert.equal(direct.cardBlank, null);
  assert.equal(isCardLinkConnected(direct), false);
});

test('live reducer carries readiness evidence into the shared helper', () => {
  const direct = reduceCardLink(initialCardLinkState('lightweaver.local'), {
    type: 'direct-status',
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    expectedCard: { id: CARD_ID },
    blank: false,
    readiness: readyEnvelope(),
  });
  assert.equal(isCardLinkConnected(direct), true);
});

test('direct status reporting feeds the fresh envelope to live consumers', (t) => {
  t.after(() => getSharedCardLink().destroy());
  reportDirectCardStatus({
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    status: readyEnvelope(),
    allowAdopt: true,
  });
  assert.equal(isCardLinkConnected(getCardLinkState()), true);
  assert.equal(getCardLinkState().cardBlank, false);

  reportDirectCardStatus({
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    status: {
      app: 'Lightweaver', cardId: CARD_ID,
      firmwareVersion: '1.0.0', buildId: 'old-build',
    },
    allowAdopt: true,
  });
  assert.equal(getCardLinkState().cardBlank, null);
  assert.equal(isCardLinkConnected(getCardLinkState()), false);

  reportDirectCardStatus({
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    status: readyEnvelope({
      runtimePhase: 'factory', knownGoodProject: false,
      commandReady: false, mode: 'factory-flash', source: 'defaults',
    }),
    allowAdopt: true,
  });
  assert.equal(getCardLinkState().cardBlank, null, 'first complete recovery envelope only establishes its boot candidate');
  reportDirectCardStatus({
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID },
    status: readyEnvelope({
      runtimePhase: 'factory', knownGoodProject: false,
      commandReady: false, mode: 'factory-flash', source: 'defaults',
    }),
    allowAdopt: true,
  });
  assert.equal(getCardLinkState().cardBlank, true);
  assert.equal(isCardLinkConnected(getCardLinkState()), false);
});

test('an exact operation lease loss demotes only the lifecycle that failed', (t) => {
  const link = createCardLink({ host: '192.168.18.70', directPingIntervalMs: 0 });
  t.after(() => link.destroy());
  link.dispatch({
    type: 'direct-status', connected: true, host: '192.168.18.70',
    card: { id: CARD_ID }, expectedCard: { id: CARD_ID }, readiness: readyEnvelope(),
  });
  const current = link.getState();
  const lease = {
    expectedCardId: CARD_ID,
    host: current.host,
    transport: 'direct',
    bridgeLifecycle: null,
    operationGeneration: current.operationGeneration,
    validatedBootId: current.validatedBootId,
  };

  assert.equal(invalidateCardLinkOperationLease(lease, { link, reason: 'production-config-timeout' }), true);
  assert.equal(link.getState().state, 'revalidating');
  assert.equal(link.getState().reason, 'production-config-timeout');
  assert.equal(link.getState().cardBlank, null);
  assert.equal(link.getState().operationGeneration, lease.operationGeneration + 1);

  link.dispatch({
    type: 'direct-status', connected: true, host: '192.168.18.70',
    card: { id: CARD_ID }, expectedCard: { id: CARD_ID }, readiness: readyEnvelope({ bootId: 'boot-2' }),
  });
  link.dispatch({
    type: 'direct-status', connected: true, host: '192.168.18.70',
    card: { id: CARD_ID }, expectedCard: { id: CARD_ID }, readiness: readyEnvelope({ bootId: 'boot-2' }),
  });
  const revalidated = link.getState();
  assert.equal(revalidated.state, 'connected-direct');
  assert.equal(invalidateCardLinkOperationLease(lease, { link, reason: 'stale-operation' }), false);
  assert.equal(link.getState(), revalidated, 'an old operation cannot demote a newer card lifecycle');
});

// ---------------------------------------------------------------------------
// F13 — the readiness reducer is the gate that told Adrian "Not connected"
// about a card that was answering, healthy, on the build the official updater
// had just installed. `identity-mismatch` covers three findings and only one of
// them is a stranger; this reducer used to treat all three as one.
// ---------------------------------------------------------------------------

const PAIRED_ON_OLD_BUILD = {
  id: CARD_ID,
  firmwareVersion: '1.1.31',
  buildId: 'a'.repeat(40),
  buildNumber: 1524,
};

function updatedEnvelope(overrides = {}) {
  return readyEnvelope({
    firmwareVersion: '1.1.33',
    buildId: 'c'.repeat(40),
    buildNumber: 1548,
    bootId: 'boot-after-update',
    ...overrides,
  });
}

test('a card that came back on a newer build connects, and the link re-learns its firmware', () => {
  const state = reduceCardLink(initialCardLinkState('lightweaver.local'), {
    type: 'direct-status',
    connected: true,
    host: 'lightweaver.local',
    card: { id: CARD_ID, firmwareVersion: '1.1.33', buildId: 'c'.repeat(40), buildNumber: 1548 },
    expectedCard: PAIRED_ON_OLD_BUILD,
    readiness: updatedEnvelope(),
  });
  assert.equal(state.state, 'connected-direct');
  assert.equal(state.reason, '');
  // The link's own expectation must move with it, or every later reader of
  // `link.expectedCard` — the Patterns live-preview authority among them —
  // keeps comparing the card against a note already replaced, and refuses it.
  assert.equal(state.expectedCard.buildId, 'c'.repeat(40));
  assert.equal(state.expectedCard.firmwareVersion, '1.1.33');
  assert.equal(state.expectedCard.buildNumber, 1548);
  assert.equal(state.expectedCard.id, CARD_ID, 'the pairing itself is untouched');
});

test('a different card id at the same address is still refused as the wrong card', () => {
  const state = reduceCardLink(initialCardLinkState('lightweaver.local'), {
    type: 'direct-status',
    connected: true,
    host: 'lightweaver.local',
    card: { id: 'lw-someone-elses' },
    expectedCard: PAIRED_ON_OLD_BUILD,
    readiness: updatedEnvelope({ cardId: 'lw-someone-elses' }),
  });
  assert.equal(state.state, 'disconnected');
  assert.equal(state.reason, 'wrong-card');
  assert.equal(state.card, null);
  assert.equal(state.expectedCard.buildId, 'a'.repeat(40),
    'a stranger’s firmware must never be adopted as this card’s note');
});
