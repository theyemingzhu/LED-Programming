import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightCheckState, selectedTestTarget, testGrantMatches, testGrantLoss, testTarget } from './lightTestSession.js';
import { publishFollow, getFollow, clearFollow } from './followState.js';

const link = {
  card: { id: 'card-a' }, validatedBootId: 'boot-a',
  readiness: { cardId: 'card-a', bootId: 'boot-a', projectId: 'piece-a' },
};
const control = { state: 'owned', generation: 8, busy: true };
const target = testTarget('card-a', 'boot-a', 'piece-a', 'layout');
const grant = { target, generation: 8, current: () => true };
const restarted = { ...link, validatedBootId: 'boot-b', readiness: { ...link.readiness, bootId: 'boot-b' } };

test('a stalled Wiring test stays protected while the header reports the interruption', () => {
  const args = { link, projectId: 'piece-a', control };
  const header = extra => lightCheckState({ ...args, follow: getFollow(), ...extra });
  publishFollow('wiring', 'light-test', '', grant);
  assert.equal(getFollow().state, 'light-test');
  assert.equal(header(), 'reconnecting');
  assert.equal(header({ pinTest: true }), 'light-test');
  assert.equal(header({ checking: true }), 'light-test');
  assert.equal(header({ link: restarted }), 'light-test');
  assert.equal(header({ projectId: 'piece-b' }), 'light-test');
  assert.equal(header({ control: { ...control, generation: 9 } }), 'light-test');
  assert.equal(header({ control: { ...control, state: 'other' } }), '');
  publishFollow('wiring', 'light-test');
  assert.equal(header(), 'light-test');
  clearFollow('wiring');
});

test('a gap suspends delivery, but a verified return on the same boot still matches this press', () => {
  const missing = selectedTestTarget({ ...link, readiness: null });
  assert.equal(missing, '');
  assert.equal(testGrantLoss(grant, missing, control), '');
  assert.equal(testGrantMatches(grant, target, missing, control), false);
  assert.equal(testGrantMatches(grant, target, selectedTestTarget({ ...link, host: 'other-address' }), control), true);
  assert.equal(selectedTestTarget({ ...link, readiness: restarted.readiness }), '');
  assert.equal(selectedTestTarget({ ...link, requiresStableRevalidation: true }), '');
});

test('confirmation of another boot, project or card retires the press even with a still-current controller', () => {
  for (const changed of [
    restarted, { ...link, readiness: { ...link.readiness, projectId: 'piece-b' } },
    { ...link, cardBlank: true, readiness: { ...link.readiness, projectId: '' } },
    { ...link, card: { id: 'card-b' }, readiness: { ...link.readiness, cardId: 'card-b' } },
  ]) {
    const selected = selectedTestTarget(changed);
    assert.equal(testGrantLoss(grant, selected, control), 'changed');
    assert.equal(testGrantMatches(grant, target, selected, control), false);
    assert.equal(testGrantMatches(grant, selected, selected, control), false);
  }
  const next = selectedTestTarget(restarted);
  assert.equal(testGrantMatches({ ...grant, target: next }, next, next, control), true);
});

test('the same boot cannot inherit another controller, test, or screen', () => {
  for (const current of [{ ...control, generation: 9 }, { ...control, busy: false }, { ...control, state: 'other' }]) {
    assert.equal(testGrantLoss(grant, target, current), 'lost');
    assert.equal(testGrantMatches(grant, target, target, current), false);
  }
  assert.equal(testGrantLoss({ ...grant, current: () => false }, target, control), 'lost');
  assert.equal(testGrantMatches(grant, target, selectedTestTarget(link, 'pattern'), control), false);
});
