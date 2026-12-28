import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as count from './applyLedCountToCard.js';
import { isBenchProjectEvidence } from './benchConfig.js';
import { cardConnectionOptionsFor, conflictsWithHeldRoute, discoverCardStatus } from './cardConnection.js';
import { waitForCardRestart } from './cardDeployment.js';
import { getSharedCardLink, initialCardLinkState, isCardLinkConnected, noteCardRestartPlanned, noteCardRestartSettled, reduceCardLink, reportCardStatusEnvelope } from './cardLink.js';
import { activateCardTransport, getActiveCardTransportAuthority, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { observeCardController, releaseCardControl } from './cardController.js';
import { recoverCardLights } from './cardLiveControl.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { beginStudioHardwareOperation, hasStudioHardwareOperation } from './studioHardwareOperation.js';

// A real link captures fetch when it is created, including for its own
// keepalive. Fence off all I/O before any test can construct that link.
const originalFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async () => { throw new Error('Unexpected network request in the count fixture.'); };
});
test.after(() => {
  getSharedCardLink().destroy();
  globalThis.fetch = originalFetch;
});

const status = {
  cardId: 'fixture-card-a', bootId: 'fixture-boot', buildNumber: 41,
  firmwareVersion: '1.0.0', buildId: '1'.repeat(40),
  provisionalSetup: true, projectId: 'lightweaver-bench-discovery-v1',
  projectFingerprint: '0123456789abcdef', projectRevision: 1, maxMilliamps: 2000,
  led: { pixels: 256, type: 'WS2812B', colorOrder: 'GRB', maxMilliamps: 2000 },
  outputs: [{
    id: 'bench-18', pin: 18, gpio: 18, pixels: 256, count: 256,
    segments: [{ id: 'bench-18-full', count: 256, direction: 'forward' }],
  }],
};

function fixture(reply = status) {
  const pushes = [];
  return {
    pushes,
    options: {
      host: 'fixture.invalid', transport: 'direct', pixels: 41, pin: 18,
      readStatus: async () => reply,
      readWiring: async () => ({ cardId: reply.cardId, state: 'known-good', hasCandidate: false }),
      readEvidence: async () => reply,
      readFirmwareInfo: async () => ({
        ...reply, ledType: 'WS2812B', outputColor: { colorOrder: 'GRB' },
        controls: {
          encoder: { a: 4, b: 5, press: 0, configuredAlternatePress: 6, rotateDirection: 'clockwise-brighter', brightnessStep: 18 },
          previous: 7, next: 8, blackout: 9, brightnessAnalog: -1, statusLed: 2,
        },
        led: { brightnessLimit: 0.65 },
      }),
      pushConfig: async (runtimePackage, options) => {
        pushes.push({ runtimePackage, options });
        return { ok: true, saved: true };
      },
    },
  };
}

function setup(overrides = {}) {
  const calls = [];
  const options = {
    host: 'fixture.invalid', pixels: 41, pin: 18, status, expectedSetup: status,
    stillCounting: () => true,
    applyCardParts: async (parts, next) => {
      calls.push('project');
      assert.equal(next.outputs[0].pixels, 41);
      assert.equal(parts.strips[0].pixelCount, 41);
      return { ok: true };
    },
    writeCount: async () => { calls.push('write'); return { applied: true }; },
    ...overrides,
  };
  return { calls, options };
}

test('a refused or unconfirmed project change stops before any card operation', async () => {
  for (const result of [{ ok: false, reason: 'invalid' }, { ok: false, reason: 'cancelled' }, undefined]) {
    const { calls, options } = setup({ applyCardParts: async () => result });
    const outcome = await count.applySetupLedCount(options);
    assert.equal(outcome.applied, false);
    assert.match(outcome.message, /couldn’t set the count.*Nothing was sent/i);
    assert.deepEqual(calls, []);
  }
});

test('a missing address or an old card snapshot cannot change Studio or write the card', async () => {
  for (const override of [{ host: '' }, { status: { ...status, cardId: 'other' } }, { stillCounting: () => false }]) {
    const { options, calls } = setup(override);
    const outcome = await count.applySetupLedCount(options);
    assert.equal(outcome.applied, false);
    assert.match(outcome.message, /Reconnect/);
    assert.deepEqual(calls, []);
  }
});

test('a card change while Studio applies the count leaves only the Studio edit', async () => {
  let current = true;
  const { options, calls } = setup({
    stillCounting: () => current,
    applyCardParts: async () => { current = false; return { ok: true }; },
  });
  const outcome = await count.applySetupLedCount(options);
  assert.equal(outcome.applied, false);
  assert.match(outcome.message, /41 lights in Studio.*Reconnect/);
  assert.deepEqual(calls, []);
});

test('a refused or missing count receipt cannot authorize lighting or announce a card save', async () => {
  for (const receipt of [{ applied: false, reason: 'not-a-length-change' }, { applied: false, reason: 'unreachable' }, undefined]) {
    const { options } = setup({ writeCount: async () => receipt });
    const outcome = await count.applySetupLedCount(options);
    assert.equal(outcome.applied, false);
    assert.match(outcome.message, /41 lights in Studio/);
    assert.doesNotMatch(outcome.message, /lights are set|saved on the card/);
  }
});

test('a confirmed count keeps the original card and the save receipt', async () => {
  const { pushes, options: transport } = fixture();
  const { options, calls } = setup({
    writeCount: async options => {
      calls.push('write');
      return count.applyLedCountOnCard({ ...transport, ...options });
    },
  });
  const result = await count.applySetupLedCount(options);
  assert.equal(result.applied, true);
  assert.equal(result.result.saved, true);
  assert.deepEqual(calls, ['project', 'write']);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].options.expectedCardId, status.cardId);
  assert.equal(pushes[0].runtimePackage.config.led.outputs[0].pixels, 41);
  assert.equal(status.outputs[0].pixels, 256);
});

test('mutually consistent reads of a different card, boot, project or permanent install cannot redirect a count write', async () => {
  for (const change of [{ cardId: 'other' }, { bootId: 'other' }, { projectFingerprint: 'a'.repeat(16) },
    { projectId: 'other', provisionalSetup: false }]) {
    const { pushes, options } = fixture({ ...status, ...change });
    const result = await count.applyLedCountOnCard({ ...options, expectedSetup: status });
    assert.equal(result.applied, false, JSON.stringify(change));
    assert.deepEqual(pushes, []);
  }
});

test('losing the selected connection during the final status read stops the write', async () => {
  const { options, pushes } = fixture();
  let current = true;
  const result = await count.applyLedCountOnCard({
    ...options, expectedSetup: status, stillCounting: () => current,
    readEvidence: async () => { current = false; return status; },
  });
  assert.equal(result.applied, false);
  assert.deepEqual(pushes, []);
});

test('a refused or empty config reply cannot confirm a setup count', async () => {
  for (const receipt of [undefined, {}, { ok: false }, { ok: true, saved: false }, { ok: true, accepted: false }]) {
    const { options } = fixture();
    const outcome = await count.applyLedCountOnCard({
      ...options, expectedSetup: status, pushConfig: async () => receipt,
    });
    assert.equal(outcome.applied, false);
  }
});

test('a bare OK needs a matching readback without replaying the save', async () => {
  for (const response of ['changed', 'missing', 'different-card', 'confirmed']) {
    const { options } = fixture();
    let saved;
    let pushes = 0;
    const outcome = await count.applyLedCountOnCard({
      ...options, expectedSetup: status,
      pushConfig: async pkg => {
        pushes++;
        saved = pkg.config;
        return { ok: true };
      },
      readEvidence: async () => {
        if (!saved || response === 'changed') return status;
        if (response === 'missing') throw new Error('lost reply');
        return {
          ...status, cardId: response === 'different-card' ? 'other' : status.cardId,
          outputs: saved.led.outputs, outputReady: true, projectFingerprint: saved.projectFingerprint,
        };
      },
    });
    assert.equal(outcome.applied, response === 'confirmed', response);
    assert.equal(pushes, 1);
  }
});

test('a repeat needs matching output evidence before lighting without a rewrite', async () => {
  const first = fixture();
  const installed = await count.applyLedCountOnCard({ ...first.options, expectedSetup: status });
  const config = installed.runtimePackage.config;
  const current = {
    ...status, outputs: config.led.outputs, led: { ...status.led, pixels: 41 },
    projectFingerprint: config.projectFingerprint, outputReady: true,
  };
  for (const reply of [current, { ...current, outputReady: false }, { ...current, projectFingerprint: 'a'.repeat(16) }]) {
    const { options: transport, pushes } = fixture(reply);
    const { options } = setup({
      status: reply, expectedSetup: reply,
      writeCount: request => count.applyLedCountOnCard({ ...transport, ...request }),
    });
    const outcome = await count.applySetupLedCount(options);
    assert.equal(outcome.applied, false);
    assert.equal(outcome.confirmed === true, reply === current);
    assert.deepEqual(pushes, []);
  }
});

test('the temporary 256-light limit cannot replace a counted project with an empty layout', async () => {
  const { options, calls } = setup({ pixels: 256 });
  const outcome = await count.applySetupLedCount(options);
  assert.equal(outcome.applied, false);
  assert.match(outcome.message, /256.*Layout/);
  assert.deepEqual(calls, []);
});

test('only the original card returning with the new count can be asked to turn on the strip', async () => {
  const { options } = fixture();
  const { runtimePackage } = await count.applyLedCountOnCard({ ...options, expectedSetup: status });
  const returned = {
    ...status, bootId: 'restarted', outputReady: true,
    outputs: runtimePackage.config.led.outputs,
    projectFingerprint: runtimePackage.config.projectFingerprint,
  };
  assert.equal(count.setupCountMatchesRestart(returned, status, runtimePackage), true);
  for (const drift of [{ cardId: 'other' }, { bootId: status.bootId }, { outputs: status.outputs },
    { projectFingerprint: 'a'.repeat(16) }, { outputReady: false }, { outputInitialization: { ok: false } }]) {
    assert.equal(count.setupCountMatchesRestart({ ...returned, ...drift }, status, runtimePackage), false);
  }
});

// Run Setup's click handler against the real discovery and restart logic. A
// status read on the selected name can advertise another route to this chip.
async function runCountInSetup(change = '', integration) {
  const source = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const action = source.slice(source.indexOf('const applyLedCount = async'), source.indexOf('// Preserve the direct Save'));
  const host = '127.0.0.10';
  const card = { id: 'lw-11111111a123' };
  const before = { ...status, app: 'Lightweaver', provisioningContractVersion: 1, cardId: card.id,
    runtimePhase: 'ready', knownGoodProject: true, outputReady: true, commandReady: true, playbackReady: true,
    wifi: { transport: 'station', transition: 'station', transitionPending: false, stationIp: '127.0.0.41' } };
  let live = initialCardLinkState(host);
  const link = integration ? getSharedCardLink() : { dispatch: event => { live = reduceCardLink(live, event); } };
  if (integration) integration.after(link.subscribe(() => {
    live = link.getState();
    observeCardController(live);
  }));
  const observe = (host, readiness) => link.dispatch({ type: 'direct-status', connected: true,
    host, card, expectedCard: card, readiness });
  observe(host, before);
  const held = [], recovery = [], { pushes, options } = fixture(before);
  let message, after, reads = 0, elapsed = 0, storedHost = host, failure;
  const sent = [];
  if (integration) {
    integration.mock.method(globalThis, 'fetch', async (url, init = {}) => {
      const { hostname, pathname } = new URL(url);
      if (init.method === 'POST') sent.push([hostname, pathname]);
      if (pathname === '/api/firmware-info' || pathname === '/api/status') return Response.json(after || before);
      if (pathname === '/api/wiring/status') return Response.json({ ok: true, cardId: card.id, state: 'known-good' });
      if (pathname === '/api/recover-lights') return Response.json({ ok: true, recovered: true,
        diagnostics: { rendered: true, frameSubmitted: true, nonBlackPixels: 41, brightnessByte: 140 } });
      throw new Error('Unexpected test request ' + pathname);
    });
    const initial = activateCardTransport({ connected: true, host, card, readiness: before }, { expectedCardId: card.id });
    assert.equal(initial.connected, true);
    integration.after(() => revokeActiveCardTransportAuthority());
  }
  const poll = async reply => {
    const found = await discoverCardStatus({
      preferredHost: storedHost, expectedCard: card, activeLink: live, persist: false,
      pinLiveRoute: change !== 'already running' && hasStudioHardwareOperation(),
      fetchImpl: async () => ({ ok: true, json: async () => reply }),
    });
    if (hasStudioHardwareOperation() && conflictsWithHeldRoute(found, live, card, storedHost)) return;
    // reportDirectCardStatus remembers the route before the reducer can
    // discard the old boot. Simulate online then visible during the restart.
    storedHost = found.host;
    observe(found.host, found.status);
  };
  const deps = {
    ledCountState: {}, countPin: 18, cardTakesCount: true, cardLink: live, cardState: { status: before },
    setLedCountState: state => { message = state.message; }, setLedCountDraft() {}, setRecheckTick() {},
    isCardLinkConnected, isBenchProjectEvidence, cardConnectionOptionsFor, getCardLinkState: () => live,
    reportCardStatusEnvelope: integration ? reportCardStatusEnvelope : ({ host, status }) => { observe(host, status); return live; },
    readPersistedCardIdentity: integration ? readPersistedCardIdentity
      : () => change === 'selection' && reads > 1 ? { ...card, pickerSelectionId: 'later-selection' } : card,
    cardSwitchPending: () => change === 'switch' && reads > 1,
    activateCardTransport, getActiveCardTransportAuthority,
    beginStudioHardwareOperation, setupCountMatchesRestart: count.setupCountMatchesRestart,
    noteCardRestartPlanned: () => noteCardRestartPlanned({ link }),
    noteCardRestartSettled: () => noteCardRestartSettled({ link }),
    applyCardParts: async () => ({ ok: change !== 'refused' }),
    applySetupLedCount: input => {
      held.push(hasStudioHardwareOperation());
      return count.applySetupLedCount({ ...input, writeCount: async request => {
        const saved = await count.applyLedCountOnCard({ ...options, ...request });
        const { config } = saved.runtimePackage;
        after = { ...before, bootId: 'restarted', outputs: config.led.outputs, projectFingerprint: config.projectFingerprint };
        return { ...saved, result: { ...saved.result, requiresReboot: true } };
      } });
    },
    waitForCardRestart: opts => waitForCardRestart({ ...opts, now: () => elapsed, sleep: async ms => { elapsed += ms; } }),
    readCardStatusEnvelope: async () => {
      if (!reads++) { await poll(before); return before; }
      if (change === 'old boot') return before;
      if (reads === 2) held.push(hasStudioHardwareOperation());
      if (!integration && reads === 2 && change !== 'second boot') await poll(after);
      if (change === 'second boot' && reads > 2) return { ...after, bootId: 'restarted-again' };
      if (change === 'disconnect') live = { ...live, disconnectGeneration: live.disconnectGeneration + 1 };
      if (change === 'new restart') noteCardRestartPlanned({ link });
      if (change === 'route') live = { ...live, host: before.wifi.stationIp };
      if (change === 'card') return { ...after, cardId: 'lw-99999999a123' };
      if (change === 'outputs') return { ...after, outputs: before.outputs };
      return after;
    },
    recoverCardLights: async (look, target) => {
      recovery.push(target);
      held.push(hasStudioHardwareOperation());
      if (integration) {
        try { return await recoverCardLights(look, { ...target, reclaimFrameStreams: async () => {} }); }
        catch (error) { failure = error; throw error; }
      }
      await poll(after);
      if (change === 'recovery refused') throw new Error('refused');
    },
  };
  await new Function(...Object.keys(deps), action + '\nreturn applyLedCount(41);')(...Object.values(deps));
  return { live, storedHost, message, held, recovery, writes: pushes.length, failure, sent };
}

test('typed count keeps its selected route during the save, checked restart and recovery', async t => {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  for (const phase of ['new poll', 'already running']) {
    const result = await runCountInSetup(phase);
    assert.match(result.message, /41 lights are set\. Look at the strip/);
    assert.deepEqual(result.held, [true, true, true]);
    assert.deepEqual(result.recovery, [{ host: '127.0.0.10', transport: 'direct',
      expectedCardId: result.live.card.id, autoDiscover: false }]);
    assert.equal(result.storedHost, '127.0.0.10');
    assert.equal(result.live.host, '127.0.0.10');
    assert.equal(result.writes, 1);
    assert.equal(hasStudioHardwareOperation(), false);
  }
});

test('typed count releases its route on every failure without retrying or recovering a changed target', async t => {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  for (const change of ['refused', 'disconnect', 'route', 'card', 'old boot', 'outputs', 'new restart',
    'second boot', 'selection', 'switch', 'recovery refused']) {
    const result = await runCountInSetup(change);
    assert.equal(result.writes, change === 'refused' ? 0 : 1, change);
    assert.equal(result.recovery.length, change === 'recovery refused' ? 1 : 0, change);
    if (change === 'recovery refused') assert.equal(result.recovery[0].autoDiscover, false);
    assert.doesNotMatch(result.message, /Look at the strip/);
    assert.equal(hasStudioHardwareOperation(), false);
    assert.equal(Boolean(result.live.plannedRestartUntil), change === 'new restart', change);
  }
});

test('typed count can recover on the same host when only Setup has heard the new boot', async t => {
  const previous = globalThis.window;
  const store = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-11111111a123' })]]);
  globalThis.window = Object.assign(new EventTarget(), { localStorage: {
    getItem: key => store.get(key) || null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key),
  } });
  t.after(async () => {
    await releaseCardControl(getSharedCardLink().getState());
    resetCardWriteLeaseRegistryForTests();
    if (previous === undefined) delete globalThis.window; else globalThis.window = previous;
  });
  const result = await runCountInSetup('quiet link', t);
  assert.ifError(result.failure);
  assert.match(result.message, /41 lights are set\. Look at the strip/);
  assert.equal(result.live.state, 'connected-direct');
  assert.equal(result.live.validatedBootId, 'restarted');
  assert.deepEqual(result.sent, [['127.0.0.10', '/api/recover-lights']]);
});
