import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardController, observeCardController, requestCardControl } from './cardController.js';
import { getSharedCardLink } from './cardLink.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

import {
  BENCH_INSTALL_SLOW_CARD_MESSAGE,
  BENCH_PREFLIGHT_TIMEOUT_MS,
  BENCH_INSTALL_EXISTING_PROJECT_MESSAGE,
  BENCH_INSTALL_STAGED_MESSAGE,
  BENCH_INSTALL_STAGED_UNKNOWN_MESSAGE,
  BenchInstallError,
  benchConfigWasStaged,
  installBenchConfig,
  waitForBenchPlayback,
  waitForClearedCard,
} from './benchInstall.js';

const HOST = 'lightweaver.local';
const CONFIG = { piece: { id: 'lightweaver-bench-discovery-v1' } };

// The exact envelope a card returns once it is running a saved project. Every
// field classifyCardReadiness insists on is present, because a partial envelope
// classifies 'checking' and would make a passing test prove nothing.
function readyStatus(overrides = {}) {
  return {
    app: 'Lightweaver',
    provisioningContractVersion: 1,
    cardId: 'lw-bench-1',
    firmwareVersion: '1.4.0',
    buildId: 'build-412',
    bootId: 'boot-2',
    runtimePhase: 'ready',
    mode: 'website-flash',
    source: 'config',
    projectId: 'lightweaver-bench-discovery-v1',
    projectFingerprint: 'a1b2c3d4e5f60718',
    knownGoodProject: true,
    commandReady: true,
    playbackReady: true,
    outputReady: true,
    ...overrides,
  };
}

function blankStatus() {
  return readyStatus({
    runtimePhase: 'factory',
    mode: 'factory-flash',
    source: 'defaults',
    projectId: '',
    projectFingerprint: '',
    knownGoodProject: false,
    commandReady: false,
    playbackReady: false,
    outputReady: false,
  });
}

// A clock that advances only when the code under test waits, so a 40s timeout
// is exercised in microseconds without a real timer.
function fakeClock() {
  let current = 0;
  return {
    now: () => current,
    wait: async ms => { current += ms; },
  };
}

function recordingBridge(response) {
  const calls = [];
  return {
    calls,
    impl: async (type, payload, options) => {
      calls.push({ type, payload, options });
      return response;
    },
  };
}

test('benchConfigWasStaged recognizes the firmware envelope that means "nothing was applied"', () => {
  assert.equal(benchConfigWasStaged({ ok: true, state: 'staged', activationId: 'act-1', requiresConfirmation: true }), true);
  assert.equal(benchConfigWasStaged({ ok: true, requiresConfirmation: true }), true);
  assert.equal(benchConfigWasStaged({ ok: true, requiresReboot: true }), false);
  assert.equal(benchConfigWasStaged({ ok: true, state: 'known-good' }), false);
  assert.equal(benchConfigWasStaged(null), false);
});

test('a staged answer without any project knowledge fails with neutral advice', async () => {
  // ok:true is the whole trap: the old code checked only response.ok and
  // entered the probe phase against a card that had applied nothing.
  // Nobody checked whether the card already held a project, so the message
  // must not guess — and must never tell the owner to reflash (ui-repair B0).
  const bridge = recordingBridge({ ok: true, state: 'staged', activationId: 'act-1', requiresReboot: false, requiresConfirmation: true });
  let rebooted = 0;
  let waited = 0;

  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      flowId: 'discoveryabc',
      initial: true,
      direct: false,
      guardImpl: async () => { throw new Error('direct card unavailable'); },
      authorizeImpl: () => ({ ok: true }),
      bridgeRequestImpl: bridge.impl,
      rebootImpl: async () => { rebooted += 1; },
      waitForPlaybackImpl: async () => { waited += 1; },
    }),
    error => {
      assert.ok(error instanceof BenchInstallError);
      assert.equal(error.reason, 'staged-unknown');
      assert.equal(error.message, BENCH_INSTALL_STAGED_UNKNOWN_MESSAGE);
      assert.doesNotMatch(error.message, /firmware/i, 'no firmware advice when nobody checked');
      return true;
    },
  );

  assert.equal(bridge.calls.length, 1, 'exactly one config write is attempted');
  assert.equal(rebooted, 0, 'a staged config must not trigger a reboot');
  assert.equal(waited, 0, 'a staged config must never enter the ready wait');
});

test('a staged answer on a card positively seen as blank still blames the firmware', async () => {
  // The one case where old firmware really is the likely explanation: the
  // caller established the card was blank before the write (cardShowsProject:
  // false), so the ordinary "update the card" advice is the honest one.
  let rebooted = 0;
  let waited = 0;
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ ok: true, state: 'staged', activationId: 'act-2', requiresConfirmation: true }),
  });

  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      direct: true,
      cardShowsProject: false,
      fetchImpl,
      guardImpl: async () => ({ id: 'lw-bench-1' }),
      rebootImpl: async () => { rebooted += 1; },
      waitForPlaybackImpl: async () => { waited += 1; },
    }),
    error => {
      assert.equal(error.reason, 'staged');
      assert.equal(error.message, BENCH_INSTALL_STAGED_MESSAGE);
      return true;
    },
  );
  assert.equal(rebooted, 0);
  assert.equal(waited, 0);
});

test('an applied config over direct http reboots the card and waits for playback', async () => {
  // The direct branch used to skip /api/reboot entirely, so the card kept
  // running the old buffers and never reached the bench config at all.
  const posted = [];
  const fetchImpl = async url => {
    posted.push(url);
    return { ok: true, json: async () => ({ ok: true, requiresReboot: true }) };
  };
  const rebooted = [];
  const clock = fakeClock();
  const statuses = [blankStatus(), blankStatus(), readyStatus()];
  const observed = [];

  const response = await installBenchConfig({
    host: HOST,
    config: CONFIG,
    direct: true,
    fetchImpl,
    guardImpl: async () => ({ id: 'lw-bench-1' }),
    rebootImpl: async host => { rebooted.push(host); },
    expectedCard: null,
    statusImpl: async () => statuses.shift() ?? readyStatus(),
    onPlaybackReady: status => observed.push([status.cardId, status.bootId, status.playbackAccess]),
    waitImpl: clock.wait,
    now: clock.now,
  });

  assert.deepEqual(response, { ok: true, requiresReboot: true });
  assert.deepEqual(observed, [['lw-bench-1', 'boot-2', 'ready']]);
  assert.deepEqual(posted, [`http://${HOST}/api/config`]);
  assert.deepEqual(rebooted, [HOST], 'the direct path must POST /api/reboot itself');
  assert.equal(statuses.length, 0, 'the wait polls until the card actually reports ready');
});

test('the bridge path does not double-reboot a card the relay already restarted', async () => {
  // The card page's relay reboots for an applied config and reports it back as
  // rebooting:true (LightweaverWeb.cpp shouldReboot).
  const bridge = recordingBridge({ ok: true, requiresReboot: true, rebooting: true });
  let rebooted = 0;
  const clock = fakeClock();
  const statuses = [blankStatus(), readyStatus()];

  await installBenchConfig({
    host: HOST,
    config: CONFIG,
    flowId: 'discoveryabc',
    initial: true,
    direct: false,
    guardImpl: async () => { throw new Error('direct card unavailable'); },
    authorizeImpl: () => ({ ok: true }),
    bridgeRequestImpl: bridge.impl,
    rebootImpl: async () => { rebooted += 1; },
    expectedCard: null,
    statusImpl: async () => statuses.shift() ?? readyStatus(),
    waitImpl: clock.wait,
    now: clock.now,
  });

  assert.equal(rebooted, 0);
  assert.equal(bridge.calls[0].options.commissioningFlowId, 'discoveryabc', 'the one-shot authority is threaded');
  assert.equal(bridge.calls[0].options.reboot, true);
});

test('HTTPS discovery uses direct HTTP when exact-card preflight succeeds', async () => {
  const bridge = recordingBridge({ ok: true });
  const calls = [];
  let waitedTransport = '';

  const response = await installBenchConfig({
    host: HOST,
    config: CONFIG,
    flowId: 'discoveryabc',
    initial: true,
    transport: 'direct',
    guardImpl: async host => { calls.push(`guard:${host}`); return { id: 'lw-bench-1' }; },
    fetchImpl: async url => {
      calls.push(`post:${url}`);
      return { ok: true, json: async () => ({ ok: true }) };
    },
    bridgeRequestImpl: bridge.impl,
    waitForPlaybackImpl: async ({ transport }) => { waitedTransport = transport; },
  });

  assert.deepEqual(response, { ok: true });
  assert.deepEqual(calls, [`guard:${HOST}`, `post:http://${HOST}/api/config`]);
  assert.equal(bridge.calls.length, 0);
  assert.equal(waitedTransport, 'direct');
});

test('HTTPS discovery falls back to the bridge only when direct preflight fails before mutation', async () => {
  const bridge = recordingBridge({ ok: true, rebooting: true });
  let directPosts = 0;
  let waitedTransport = '';

  await installBenchConfig({
    host: HOST,
    config: CONFIG,
    flowId: 'discoveryabc',
    initial: true,
    transport: 'direct',
    guardImpl: async () => { throw new Error('private network preflight blocked'); },
    fetchImpl: async () => { directPosts += 1; throw new Error('must not POST'); },
    authorizeImpl: () => ({ ok: true }),
    bridgeRequestImpl: bridge.impl,
    waitForPlaybackImpl: async ({ transport }) => { waitedTransport = transport; },
  });

  assert.equal(directPosts, 0);
  assert.equal(bridge.calls.length, 1);
  assert.equal(waitedTransport, 'bridge');
});

test('a direct config refusal never falls back to a second ambiguous bridge mutation', async () => {
  const bridge = recordingBridge({ ok: true });
  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      flowId: 'discoveryabc',
      initial: true,
      transport: 'direct',
      guardImpl: async () => ({ id: 'lw-bench-1' }),
      fetchImpl: async () => ({ ok: false, json: async () => ({ ok: false, error: 'config too large' }) }),
      authorizeImpl: () => ({ ok: true }),
      bridgeRequestImpl: bridge.impl,
    }),
    error => error.reason === 'refused',
  );
  assert.equal(bridge.calls.length, 0);
});

test('a re-size never asks for the one-shot blank-card authority again', async () => {
  const bridge = recordingBridge({ ok: true, requiresReboot: true, rebooting: true });
  let authorized = 0;
  const clock = fakeClock();

  await installBenchConfig({
    host: HOST,
    config: CONFIG,
    flowId: 'discoveryabc',
    initial: false,
    direct: false,
    authorizeImpl: () => { authorized += 1; return { ok: true }; },
    bridgeRequestImpl: bridge.impl,
    expectedCard: null,
    statusImpl: async () => readyStatus(),
    waitImpl: clock.wait,
    now: clock.now,
  });

  assert.equal(authorized, 0, 'the authority is spent by design');
  assert.equal(bridge.calls[0].options.commissioningFlowId, undefined);
});

test('a card that never comes back fails with a bounded, plain-language error', async () => {
  const clock = fakeClock();
  let polls = 0;

  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      direct: true,
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, requiresReboot: true }) }),
      guardImpl: async () => ({ id: 'lw-bench-1' }),
      rebootImpl: async () => {},
      expectedCard: null,
      // The card is unreachable while it restarts; a throwing read must not end
      // the wait early, and must not hang it either.
      statusImpl: async () => { polls += 1; throw new Error('offline'); },
      waitImpl: clock.wait,
      now: clock.now,
      pollIntervalMs: 750,
      timeoutMs: 3000,
    }),
    error => {
      assert.equal(error.reason, 'not-ready');
      assert.match(error.message, /did not come back ready/);
      return true;
    },
  );
  assert.equal(polls, 4, '3000ms / 750ms of polling, then a bounded failure');
});

test('counting accepts a slow status after restart without extending its 40 second budget', async () => {
  // The real timing profile has a 14.2 s restart and replies as slow as
  // 9.7 s for the following 45 s. The card is ready before our deadline.
  for (const transport of ['direct', 'bridge']) {
    const clock = fakeClock();
    const reads = [];
    const readiness = await waitForBenchPlayback({
      host: HOST, transport, expectedCard: { id: 'lw-bench-1' },
      statusImpl: async ({ timeoutMs }) => {
        reads.push(timeoutMs);
        const delay = Math.max(0, 14_200 - clock.now()) + 9_700;
        await clock.wait(Math.min(timeoutMs, delay));
        if (delay >= timeoutMs) throw new Error('timed out');
        return readyStatus();
      },
      waitImpl: clock.wait, now: clock.now,
    });
    assert.equal(readiness.cardId, 'lw-bench-1');
    assert.equal(readiness.playbackAccess, 'ready');
    assert.ok(clock.now() < 40_000);
    assert.ok(reads.length >= 2);
  }
});

test('a silent counting setup spends only the remaining budget on the last status read', async () => {
  const clock = fakeClock();
  await assert.rejects(waitForBenchPlayback({
    host: HOST, transport: 'direct', expectedCard: { id: 'lw-bench-1' },
    statusImpl: async ({ timeoutMs }) => {
      await clock.wait(timeoutMs);
      throw new Error('timed out');
    },
    waitImpl: clock.wait, now: clock.now,
  }), error => error.reason === 'not-ready');
  assert.equal(clock.now(), 40_000);
});

test('the wait stops immediately when a different card answers', async () => {
  const clock = fakeClock();
  await assert.rejects(
    () => waitForBenchPlayback({
      host: HOST,
      transport: 'direct',
      expectedCard: { id: 'lw-owner-9' },
      statusImpl: async () => readyStatus(),
      waitImpl: clock.wait,
      now: clock.now,
      timeoutMs: 30_000,
    }),
    error => error.reason === 'wrong-card',
  );
});

// The reported failure, from a real card: Studio's note said an older firmware
// than the card was running, and discovery stopped with "A different Lightweaver
// card answered at this address" — about the card in front of the owner, on the
// newest firmware there is. `identity-mismatch` covers three findings and only
// one of them is a different card; the other two are the ordinary state after
// an update. This card id is the SAME, so the note is what is wrong.
test('a same-card firmware difference re-learns instead of stopping discovery', async () => {
  const clock = fakeClock();
  const readiness = await waitForBenchPlayback({
    host: HOST,
    transport: 'direct',
    expectedCard: { id: 'lw-bench-1', firmwareVersion: '1.3.0', buildId: 'build-300' },
    statusImpl: async () => readyStatus(),
    waitImpl: clock.wait,
    now: clock.now,
    timeoutMs: 30_000,
  });
  assert.equal(readiness.playbackAccess, 'ready');
  assert.equal(readiness.cardId, 'lw-bench-1');
});

test('a same-card BUILD difference also re-learns instead of stopping discovery', async () => {
  const clock = fakeClock();
  const readiness = await waitForBenchPlayback({
    host: HOST,
    transport: 'direct',
    expectedCard: { id: 'lw-bench-1', firmwareVersion: '1.4.0', buildId: 'build-300' },
    statusImpl: async () => readyStatus(),
    waitImpl: clock.wait,
    now: clock.now,
    timeoutMs: 30_000,
  });
  assert.equal(readiness.playbackAccess, 'ready');
});

test('a card reporting playback while the command gate is still shut is ready enough for frames', async () => {
  // playbackAccess is exactly what cardBridge.js gates 'frame' messages on, so
  // waiting for the narrower 'connected' state would stall a card that is lit
  // and healthy while its radio reassociates.
  const clock = fakeClock();
  const readiness = await waitForBenchPlayback({
    host: HOST,
    transport: 'direct',
    expectedCard: null,
    statusImpl: async () => readyStatus({ runtimePhase: 'recovering', commandReady: false }),
    waitImpl: clock.wait,
    now: clock.now,
  });
  assert.equal(readiness.playbackAccess, 'ready');
});

test('there is nothing to install when the builder could not provision a port', async () => {
  await assert.rejects(
    () => installBenchConfig({ host: HOST, config: null, direct: true }),
    error => {
      assert.equal(error.reason, 'no-config');
      assert.match(error.message, /nothing to install/);
      return true;
    },
  );
});

function installedDuringRebootPreflight(options = {}) {
  const clock = fakeClock();
  const cardId = 'lw-aabbccddeeff';
  const before = { ...blankStatus(), ok: true, cardId, bootId: 'old', buildNumber: 42 };
  const applied = readyStatus({ ok: true, cardId, buildNumber: 42, provisionalSetup: true, projectRevision: 1 });
  const config = { ...CONFIG, provisional: true, projectRevision: 1, projectFingerprint: applied.projectFingerprint };
  const calls = [];
  const run = () => installBenchConfig({
    host: HOST, config, initial: true, transport: 'direct', beforeInstall: before,
    selectionCurrent: () => true, expectedCard: { id: cardId },
    guardImpl: async () => ({ id: cardId }),
    fetchImpl: async () => {
      calls.push('install');
      return { ok: true, json: async () => ({ ok: true, requiresReboot: true }) };
    },
    rebootImpl: async () => {
      calls.push('blocked before reboot');
      throw Object.assign(new Error('binding changed'), { reason: 'binding-changed', requestSent: false });
    },
    now: clock.now, waitImpl: clock.wait, timeoutMs: 3000,
    statusImpl: async () => {
      calls.push('read');
      return { ...applied, bootId: calls.length === 3 ? 'old' : 'new' };
    },
    onPlaybackReady: ready => calls.push('ready ' + ready.bootId),
    ...options,
  });
  return { calls, run, applied };
}

test('an applied discovery config changing the binding during reboot preflight only waits for its exact new boot', async () => {
  const { run, calls } = installedDuringRebootPreflight();
  await run();
  assert.deepEqual(calls, ['install', 'blocked before reboot', 'read', 'read', 'ready new']);
});

test('a guarded discovery reboot never accepts a stale boot, changed selection or different project, card or release', async () => {
  const { applied } = installedDuringRebootPreflight();
  for (const change of [{ bootId: 'old' }, { bootId: '' }, { cardId: 'lw-112233445566' },
    { buildNumber: 43 }, { buildId: 'new-build' }, { firmwareVersion: '1.4.1' },
    { provisionalSetup: false }, { projectId: 'saved-artwork' }, { projectRevision: 2 }, { projectFingerprint: 'different' },
    { wifi: { transitionPending: true } }, { knownGoodProject: false }, { safeMode: true }, { outputReady: false }]) {
    const { run, calls } = installedDuringRebootPreflight({ statusImpl: async () => ({ ...applied, ...change }) });
    await assert.rejects(run());
    assert.deepEqual(calls, ['install', 'blocked before reboot']);
  }
  for (const options of [{ selectionCurrent: () => false }, { beforeInstall: null },
    { expectedCard: { id: 'lw-112233445566' } }]) {
    const { run, calls } = installedDuringRebootPreflight(options);
    await assert.rejects(run());
    assert.equal(calls.some(c => c.startsWith('ready ')), false);
  }
});

test('the selected card cannot change during discovery preflight, even before the guarded reboot', async () => {
  for (const fails of [true, false]) {
    let current = true;
    const { run, calls } = installedDuringRebootPreflight({ selectionCurrent: () => current,
      guardImpl: async () => { current = false; if (fails) throw new Error('no answer'); },
      authorizeImpl: () => { calls.push('bridge'); return { ok: false }; } });
    await assert.rejects(run());
    assert.deepEqual(calls, []);
  }
});

test('a refused config surfaces the card’s own error', async () => {
  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      direct: true,
      fetchImpl: async () => ({ ok: false, json: async () => ({ ok: false, error: 'config too large' }) }),
      guardImpl: async () => ({ id: 'lw-bench-1' }),
      waitForPlaybackImpl: async () => { throw new Error('must not wait on a refused config'); },
    }),
    error => {
      assert.equal(error.reason, 'refused');
      assert.equal(error.message, 'config too large');
      return true;
    },
  );
});

test('a blank card that cannot prove itself over the bridge is refused before any write', async () => {
  const bridge = recordingBridge({ ok: true });
  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      flowId: 'discoveryabc',
      initial: true,
      direct: false,
      guardImpl: async () => { throw new Error('direct card unavailable'); },
      authorizeImpl: () => ({ ok: false, reason: 'card-not-blank' }),
      bridgeRequestImpl: bridge.impl,
    }),
    error => error.reason === 'authority',
  );
  assert.equal(bridge.calls.length, 0);
});

test('bridge authority failures preserve the actionable reason', async () => {
  const expected = {
    'bridge-missing': /local card page is not connected/i,
    'identity-missing': /identity/i,
    'stale-host': /different card address/i,
    'handoff-active': /Wi-Fi setup is already in progress/i,
    'authority-spent': /setup write was already used/i,
    'card-not-blank': /already has a project/i,
  };
  for (const [reason, message] of Object.entries(expected)) {
    await assert.rejects(
      () => installBenchConfig({
        host: HOST,
        config: CONFIG,
        flowId: 'discoveryabc',
        initial: true,
        direct: false,
        guardImpl: async () => { throw new Error('direct unavailable'); },
        authorizeImpl: () => ({ ok: false, reason }),
      }),
      error => error.reason === 'authority' && message.test(error.message),
      reason,
    );
  }
});

test('verified direct transport is allowed from HTTPS and falls back to the bridge only when its preflight fails', async () => {
  const bridge = recordingBridge({ ok: true, requiresReboot: true, rebooting: true });
  let directPosts = 0;
  await installBenchConfig({
    host: HOST, config: CONFIG, flowId: 'discoveryabc', initial: true, transport: 'direct',
    guardImpl: async () => { throw new Error('direct card HTTP blocked'); },
    fetchImpl: async () => { directPosts += 1; throw new Error('must not POST after failed preflight'); },
    authorizeImpl: () => ({ ok: true }), bridgeRequestImpl: bridge.impl,
    waitForPlaybackImpl: async ({ transport }) => assert.equal(transport, 'bridge'),
  });
  assert.equal(directPosts, 0);
  assert.equal(bridge.calls.length, 1);
});

test('a direct config POST with an uncertain outcome is never retried over the bridge', async () => {
  const bridge = recordingBridge({ ok: true });
  let directPosts = 0;
  await assert.rejects(() => installBenchConfig({
    host: HOST, config: CONFIG, flowId: 'discoveryabc', initial: true, transport: 'direct',
    guardImpl: async () => ({ id: 'lw-bench-1' }),
    fetchImpl: async () => { directPosts += 1; throw new Error('connection closed after send'); },
    authorizeImpl: () => ({ ok: true }), bridgeRequestImpl: bridge.impl,
  }), /connection closed after send/);
  assert.equal(directPosts, 1);
  assert.equal(bridge.calls.length, 0);
});

test('blank-card authority refusals explain their distinct causes', async () => {
  const cases = [
    ['card-not-blank', /already has a project/], ['bridge-missing', /card page is not connected/],
    ['identity-missing', /identity/], ['stale-host', /different card address/],
    ['authority-spent', /already used/], ['handoff-active', /Wi-Fi setup/], ['invalid-flow', /discovery session/],
  ];
  for (const [reason, pattern] of cases) {
    await assert.rejects(() => installBenchConfig({
      host: HOST, config: CONFIG, flowId: 'discoveryabc', initial: true, direct: false,
      guardImpl: async () => { throw new Error('direct card unavailable'); },
      authorizeImpl: () => ({ ok: false, reason }), bridgeRequestImpl: async () => { throw new Error('must not write'); },
    }), error => error.reason === 'authority' && pattern.test(error.message), reason);
  }
});

test('a staged answer on a card that showed a project blames the project, not the firmware', async () => {
  // ui-repair B0: the observed misdiagnosis. The card held the bench project
  // from an earlier run, staged the new config as a wiring change, and Studio
  // told the owner to reflash — which cannot help.
  const bridge = recordingBridge({ ok: true, state: 'staged', activationId: 'act-3', requiresReboot: false, requiresConfirmation: true });
  let rebooted = 0;
  let waited = 0;
  await assert.rejects(
    () => installBenchConfig({
      host: HOST,
      config: CONFIG,
      flowId: 'discoveryabc',
      initial: true,
      direct: false,
      guardImpl: async () => { throw new Error('direct card unavailable'); },
      cardShowsProject: true,
      authorizeImpl: () => ({ ok: true }),
      bridgeRequestImpl: bridge.impl,
      rebootImpl: async () => { rebooted += 1; },
      waitForPlaybackImpl: async () => { waited += 1; },
    }),
    error => {
      assert.ok(error instanceof BenchInstallError);
      assert.equal(error.reason, 'staged-existing-project');
      assert.equal(error.activationId, 'act-3');
      assert.equal(error.message, BENCH_INSTALL_EXISTING_PROJECT_MESSAGE);
      assert.doesNotMatch(error.message, /firmware/i, 'the wrong diagnosis was the bug: no firmware advice here');
      return true;
    },
  );
  assert.equal(rebooted, 0);
  assert.equal(waited, 0);
});

test('waitForClearedCard resolves once the card itself answers as blank', async () => {
  const clock = fakeClock();
  let calls = 0;
  const readiness = await waitForClearedCard({
    host: HOST,
    transport: 'direct',
    expectedCard: null,
    statusImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('rebooting');
      if (calls === 2) return readyStatus();
      return blankStatus();
    },
    waitImpl: clock.wait,
    now: clock.now,
  });
  assert.equal(readiness.state, 'blank');
  assert.equal(calls, 3, 'a throwing read and a still-project read both keep waiting');
});

test('waitForClearedCard is bounded and honest when the card never comes back blank', async () => {
  const clock = fakeClock();
  await assert.rejects(
    () => waitForClearedCard({
      host: HOST,
      transport: 'direct',
      expectedCard: null,
      statusImpl: async () => readyStatus(),
      waitImpl: clock.wait,
      now: clock.now,
      pollIntervalMs: 750,
      timeoutMs: 3000,
    }),
    error => error.reason === 'not-cleared',
  );
});

test('waitForClearedCard stops immediately when a different card answers', async () => {
  const clock = fakeClock();
  await assert.rejects(
    () => waitForClearedCard({
      host: HOST,
      transport: 'direct',
      expectedCard: { id: 'lw-owner-9' },
      statusImpl: async () => blankStatus(),
      waitImpl: clock.wait,
      now: clock.now,
    }),
    error => error.reason === 'wrong-card',
  );
});

// Interruption test D7 (todo/plans/practice-card-interruptions.md): on a local
// Studio a slow card's exact-card check ran out at 1.5 s and the blank-card
// write fell back to the card page, which a local Studio does not have — so
// the owner read "The local card page is not connected". The check now gets
// 6 s, and a timed-out check on a local Studio says the card was slow.
test('a local Studio blames a slow card, not a card page, when the preflight times out', async () => {
  let guardOptions = null;
  let bridged = 0;
  await assert.rejects(
    installBenchConfig({
      host: 'lightweaver.local',
      config: { led: { pixels: 256 } },
      initial: true,
      direct: true,
      guardImpl: async (_host, options) => {
        guardOptions = options;
        const error = new Error('signal is aborted without reason');
        error.name = 'AbortError';
        throw error;
      },
      authorizeImpl: () => { bridged += 1; return { ok: false, reason: 'bridge-missing' }; },
      bridgeRequestImpl: async () => { bridged += 1; return {}; },
      waitForPlaybackImpl: async () => {},
    }),
    error => {
      assert.ok(error instanceof BenchInstallError);
      assert.equal(error.reason, 'no-answer');
      assert.equal(error.message, BENCH_INSTALL_SLOW_CARD_MESSAGE);
      assert.doesNotMatch(error.message, /card page|abort/i);
      return true;
    },
  );
  assert.equal(guardOptions.timeoutMs, BENCH_PREFLIGHT_TIMEOUT_MS);
  assert.ok(BENCH_PREFLIGHT_TIMEOUT_MS >= 6000);
  assert.equal(bridged, 0, 'no card-page attempt from a local Studio');
});

test('an accepted setup whose reboot request times out still waits for the card, not "could not be set up" (D7)', async () => {
  let waited = 0;
  await installBenchConfig({
    host: 'lightweaver.local',
    config: { led: { pixels: 256 } },
    initial: true,
    direct: true,
    guardImpl: async () => ({ id: 'lw-aabbccddeeff' }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, requiresReboot: true }) }),
    rebootImpl: async () => { const error = new Error('signal is aborted without reason'); error.name = 'AbortError'; throw error; },
    waitForPlaybackImpl: async () => { waited += 1; },
  });
  assert.equal(waited, 1);
  await assert.rejects(installBenchConfig({
    host: 'lightweaver.local',
    config: { led: { pixels: 256 } },
    initial: true,
    direct: true,
    guardImpl: async () => ({ id: 'lw-aabbccddeeff' }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, requiresReboot: true }) }),
    rebootImpl: async () => { const error = new Error('card returned 403: reboot was rejected'); error.status = 403; throw error; },
    waitForPlaybackImpl: async () => {},
  }), /reboot was rejected/);
});

test('after clearing a temporary count, install and restart use the same window and the same verified blank boot', async t => {
  const values = new Map();
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const previous = globalThis.window;
  globalThis.window = { localStorage };
  const other = createCardController({ storage: localStorage, schedule: false });
  t.after(() => {
    other.close();
    resetCardWriteLeaseRegistryForTests();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  let link;
  t.mock.method(getSharedCardLink(), 'getState', () => link);
  const exactRestart = ['/api/controller', '/api/exact/v1/config', '/api/exact/v1/reboot'];
  const restarted = { ok: false, reason: 'card-restarted' };
  const cases = [
    ['free', ['/api/config', '/api/reboot']],
    ['owned', ['/api/config', '/api/reboot']],
    ['card lease', exactRestart],
    ['other window', [], 'controller-held'],
    ['changed before claim', [], 'controller-changed'],
    ['changed before reboot', ['/api/config'], 'wrong-card'],
    ['lost during install', ['/api/controller', '/api/exact/v1/config'], 'controller-changed'],
    ['transport changed during install', ['/api/controller', '/api/exact/v1/config'], 'transport-revoked'],
    ['firmware restarted before the exact reboot arrived', exactRestart, null, restarted],
    ['practice card restarted before the exact reboot arrived', exactRestart, null, { ok: false, error: 'card-restarted' }],
    ['wrong project after restart', exactRestart, 'not-ready', restarted],
    ['wrong card on reboot', exactRestart, 'http', { ok: false, reason: 'wrong-card' }],
    ['unexplained reboot refusal', exactRestart, 'http', { ok: false }],
    ['reboot refusal text is not evidence', exactRestart, 'http', { ok: false, error: 'card-restarted, timed out' }],
    ['reboot refusal lacks negative acknowledgement', exactRestart, 'http', { reason: 'card-restarted' }],
    ['contradictory reboot refusal', exactRestart, 'http', { ...restarted, error: 'wrong-card' }],
    ['conflicting identity on reboot', exactRestart, 'http', { ...restarted, cardId: 'lw-abcdef012345' }],
    ['different preflight boot', exactRestart, 'http', restarted],
    ['ordinary refusal mentions restart', exactRestart, 'http', restarted, 403],
    ['unverified reboot route', ['/api/config', '/api/reboot'], 'http', restarted],
  ];
  for (const [i, [scenario, expected, refusal, rejectedReboot, status = 409]] of cases.entries()) {
    await t.test(scenario, async () => {
      const id = 'lw-d15c0ae000' + i.toString(16).padStart(2, '0');
      const exact = expected.includes('/api/exact/v1/config');
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, address: HOST, exactWritesRequired: exact }));
      const before = { ...blankStatus(), ok: true, cardId: id, bootId: 'cleared-1', buildNumber: 42 };
      if (exact) {
        before.capabilities = { exactWrites: { version: 1 }, controllerLease: 1 };
        before.controller = { active: false, busy: false, generation: 0 };
      }
      link = { host: HOST, state: 'connected-direct', transport: 'direct', card: { id },
        readiness: before, validatedBootId: before.bootId, operationGeneration: 2 };
      observeCardController(link);
      if (scenario === 'owned') assert.equal((await requestCardControl(link)).ok, true);
      if (scenario === 'other window') assert.equal((await other.request(link)).ok, true);
      const writes = [];
      const clock = fakeClock();
      const reads = [];
      const run = () => installBenchConfig({
        host: HOST, initial: true, direct: true, transport: 'direct',
        beforeInstall: scenario === 'different preflight boot' ? { ...before, bootId: 'earlier' } : before,
        selectionCurrent: () => true, expectedCard: { id },
        config: { ...CONFIG, provisional: true, projectRevision: 1, projectFingerprint: 'a1b2c3d4e5f60718' },
        fetchImpl: async (url, init) => {
          const path = new URL(url).pathname;
          if (init.method !== 'POST') {
            if (scenario === 'changed before claim') assert.equal((await requestCardControl(link)).ok, true);
            if (scenario === 'changed before reboot' && writes.length) {
              return Response.json({ ...before, cardId: 'lw-abcdef012345' });
            }
            return Response.json(before);
          }
          writes.push(path);
          if (path === '/api/controller') {
            assert.equal(JSON.parse(init.body).action, 'claim');
            return Response.json({ ok: true, cardId: id, bootId: before.bootId,
              controller: { active: true, busy: false, generation: 1, expiresInMs: 15000 } });
          }
          if (exact) {
            const headers = new Headers(init.headers);
            assert.equal(headers.get('X-Lightweaver-Controller-Generation'), '1');
            assert.equal(headers.get('X-Lightweaver-Card-Id'), id);
            assert.equal(headers.get('X-Lightweaver-Boot-Id'), before.bootId);
          }
          if (scenario === 'lost during install') {
            observeCardController({ ...link, readiness: { ...before,
              controller: { active: true, busy: false, generation: 2, expiresInMs: 15000, label: 'Other' } } });
          }
          if (scenario === 'transport changed during install') link = { ...link, operationGeneration: 3 };
          if (rejectedReboot && path.endsWith('/reboot')) return Response.json(rejectedReboot, { status });
          return Response.json({ ok: true, requiresReboot: path.endsWith('/config') });
        },
        waitForPlaybackImpl: rejectedReboot ? undefined : async () => readyStatus({ cardId: id, bootId: 'discovery-2' }),
        now: clock.now, waitImpl: clock.wait, timeoutMs: 3000,
        statusImpl: async () => {
          const bootId = reads.length ? 'discovery-2' : before.bootId;
          reads.push(bootId);
          return readyStatus({ ok: true, cardId: id, bootId, buildNumber: 42, provisionalSetup: true,
            projectRevision: scenario === 'wrong project after restart' ? 2 : 1 });
        },
        onPlaybackReady: ready => reads.push('ready ' + ready.bootId),
      });
      if (refusal) await assert.rejects(run, { reason: refusal });
      else await run();
      assert.deepEqual(writes, expected);
      if (rejectedReboot) assert.deepEqual(reads, refusal === 'http' ? []
        : ['cleared-1', 'discovery-2', ...(!refusal ? ['ready discovery-2'] : [])]);
    });
  }
});
