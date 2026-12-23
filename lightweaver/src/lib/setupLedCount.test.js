import assert from 'node:assert/strict';
import test from 'node:test';
import * as count from './applyLedCountToCard.js';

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
