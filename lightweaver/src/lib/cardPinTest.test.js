import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPinTestFrame, pinTestEligibility, pinTestWorksText, runCardPinTest,
} from './cardPinTest.js';
import * as moduleExports from './cardPinTest.js';
import { visiblePinTest } from './pinTestStatus.js';

function harness({ answer = 'yes', failAt = '', leaseOk = true, rollbackFails = false } = {}) {
  const calls = [];
  const note = name => calls.push(name);
  const fail = name => { if (failAt === name) throw new Error(`${name} failed`); };
  const deps = {
    askLit: async () => { note('ask'); fail('ask'); return answer; },
    acquireLease: () => { note('lease'); return leaseOk ? { ok: true, release: () => note('release') } : { ok: false, message: 'busy' }; },
    clearDangling: async () => { note('blind rollback'); return false; },
    stage: async () => { note('stage'); fail('stage'); return { activationId: 'act-1', outputs: [{ id: 'out1', pin: 9, pixels: 3 }] }; },
    activate: async ({ activationId }) => { note(`activate:${activationId}`); fail('activate'); },
    stopPlayback: async () => { note('stop-playback'); },
    startProbe: async () => { note('probe'); fail('probe'); return { stop: async () => note('stop-probe') }; },
    rollback: async ({ activationId }) => { note(`rollback:${activationId}`); if (rollbackFails) throw new Error('card silent'); },
  };
  return { calls, deps };
}
const args = { host: 'lightweaver.local', transport: 'bridge', cardId: 'lw-1', targetPin: 9 };

test('only the verified temporary pin is shown, until the saved wiring returns', async () => {
  const { deps } = harness();
  const card = { id: args.cardId };
  const readiness = { cardId: card.id, projectId: 'tree', bootId: 'trial', wiringProbation: { active: true } };
  const link = { state: 'connected-bridge', card, expectedCard: card, readiness, validatedBootId: 'trial' };
  const visible = bad => visiblePinTest('tree', { ...link, ...bad });
  assert.equal(visible(), null);
  deps.activate = async () => ({
    checkWiringTarget(status) {
      if (status.bootId !== 'trial' || !status.wiringProbation.active) throw new Error('changed');
    },
  });
  deps.askLit = async () => {
    assert.deepEqual(visible(), { cardId: args.cardId, outputId: 'out1', pin: 9 });
    assert.equal(visiblePinTest('another', link), null);
    for (const wrong of [
      { card: { id: 'other' } }, { expectedCard: { id: 'other' } }, { missedPings: 1 },
      { state: 'reconnecting' }, { requiresStableRevalidation: true }, { validatedBootId: 'old' },
      { readiness: { ...readiness, wiringProbation: { active: false } } },
      { validatedBootId: 'new', readiness: { ...readiness, bootId: 'new' } },
    ]) assert.equal(visible(wrong), null);
    return 'yes';
  };
  await runCardPinTest({ ...args, outputId: 'out1' }, deps);
  assert.equal(visible(), null);
});

test('the wiring test uses the card’s probation lights with no Stop, no stream and only its own rollback', async () => {
  const { calls, deps } = harness();
  const result = await runCardPinTest(args, deps);
  assert.equal(result.answer, 'yes');
  assert.deepEqual(calls, ['lease', 'stage', 'activate:act-1', 'ask', 'rollback:act-1', 'release']);
});

test('No still rolls back', async () => {
  const { calls, deps } = harness({ answer: 'no' });
  assert.equal((await runCardPinTest(args, deps)).answer, 'no');
  assert.ok(calls.includes('rollback:act-1'));
});

test('leaving the screen rolls back', async () => {
  const { calls, deps } = harness({ answer: 'left' });
  assert.equal((await runCardPinTest(args, deps)).answer, 'left');
  assert.ok(calls.includes('rollback:act-1'));
});

test('an unanswered question times out and rolls back', async () => {
  const { calls, deps } = harness();
  deps.askLit = () => new Promise(() => {});
  const result = await runCardPinTest(args, { ...deps, answerTimeoutMs: 5 });
  assert.equal(result.answer, 'timeout');
  assert.ok(calls.includes('rollback:act-1'));
  assert.equal(calls.at(-1), 'release');
});

for (const failAt of ['activate', 'ask']) {
  test(`an error at ${failAt} rolls back, releases the lease and rethrows`, async () => {
    const { calls, deps } = harness({ failAt });
    await assert.rejects(runCardPinTest(args, deps), new RegExp(`${failAt} failed`));
    assert.ok(calls.includes('rollback:act-1'));
    assert.equal(calls.at(-1), 'release');
  });
}

test('an error while staging never rolls back an unidentified wiring transaction', async () => {
  const { calls, deps } = harness({ failAt: 'stage' });
  await assert.rejects(runCardPinTest(args, deps), /stage failed/);
  assert.deepEqual(calls, ['lease', 'stage', 'release']);
  assert.ok(!calls.some(call => call.startsWith('rollback')));
  assert.equal(calls.at(-1), 'release');
});

test('a rollback that fails is reported as such and still releases', async () => {
  const { calls, deps } = harness({ rollbackFails: true });
  await assert.rejects(runCardPinTest(args, deps), error => error.rollbackFailed === true && /saved setup/.test(error.message));
  assert.equal(calls.at(-1), 'release');
});

test('a busy card refuses before touching it', async () => {
  const { calls, deps } = harness({ leaseOk: false });
  await assert.rejects(runCardPinTest(args, deps), /busy/);
  assert.deepEqual(calls, ['lease']);
});

test('the module never offers a way to confirm', () => {
  assert.ok(!Object.keys(moduleExports).some(name => /confirm/i.test(name)));
});

test('a missing activation id never permits a rollback or false pin success', async () => {
  const { calls, deps } = harness();
  deps.stage = async () => ({ activationId: '' });
  await assert.rejects(runCardPinTest(args, deps), /activation|candidate/i);
  assert.deepEqual(calls, ['lease', 'release']);
});

test('the original claim stays held until a yes is checked against the active candidate', async () => {
  const { calls, deps } = harness();
  deps.rollback = async (_, { requireTest } = {}) => {
    calls.push('verify active candidate');
    assert.equal(requireTest, true);
    throw Error('test ended');
  };
  await assert.rejects(runCardPinTest(args, deps), /test ended/);
  assert.deepEqual(calls.slice(-2), ['verify active candidate', 'release']);
});
test('the probe frame lights only the tested strip', () => {
  const frame = buildPinTestFrame([{ pin: 4, pixels: 2 }, { pin: 9, pixels: 3 }], 9);
  assert.equal(frame.length, 5);
  assert.deepEqual(frame.map(color => color !== '000000'), [false, false, true, true, true]);
});

test('eligibility needs a saved project on the card, on another pin', () => {
  const readiness = { knownGoodProject: true, projectId: 'p1', outputs: [{ id: 'out1', pin: 4, pixels: 10 }] };
  const base = { connected: true, readiness, projectId: 'p1', outputId: 'out1', chosenPin: 9 };
  assert.equal(pinTestEligibility(base).ok, true);
  assert.equal(pinTestEligibility({ ...base, chosenPin: 4 }).reason, 'same-pin');
  assert.equal(pinTestEligibility({ ...base, readiness: { ...readiness, knownGoodProject: false } }).reason, 'blank');
  assert.equal(pinTestEligibility({ ...base, projectId: 'p2' }).reason, 'other-project');
  assert.equal(pinTestEligibility({ ...base, connected: false }).reason, 'no-card');
  assert.equal(pinTestEligibility({ ...base, outputId: 'out9' }).reason, 'not-on-card');
});

test('success wording', () => {
  assert.equal(pinTestWorksText(9), 'Pin 9 works. Press Save to card to keep it.');
});
