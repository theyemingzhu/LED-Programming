import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureToolPress, beginToolPlayback, toolProjectProblem } from './layoutToolPress.js';
import { testGrantMatches } from '../../../lib/lightTestSession.js';

const event = { isTrusted: true, type: 'click' };
const initial = { target: 'card-boot-project', binding: 'card-revision', generation: 3, state: 'free', busy: false };

test('a placed look points out the wrong project before a checkbox can hang on Starting', () => {
  assert.match(toolProjectProblem({ otherPiece: true }), /different project/);
  assert.match(toolProjectProblem({ emptyCard: true }), /no project/);
  assert.equal(toolProjectProblem({ otherPiece: false, emptyCard: false }), '');
  const press = captureToolPress({ ...event, type: 'change' }, 'id', 'piece', () => initial);
  assert.equal(press('unrelated-project'), false);
  assert.equal(press(initial.target), false);
});

test('a deliberate portal press can be spent once without arming the editor', () => {
  const press = captureToolPress(event, 'id', 'piece', () => initial);
  assert.equal(press(initial.target), true);
  assert.equal(press(initial.target), false);
  for (const other of [undefined, { ...event, isTrusted: false }, { ...event, type: 'focus' }]) {
    assert.equal(captureToolPress(other, 'id', 'piece', () => initial), null);
  }
  for (const invalid of [null, { ...initial, state: 'other' }, { ...initial, state: 'view' }, { ...initial, busy: true }]) {
    assert.equal(captureToolPress(event, 'id', 'piece', () => invalid), null);
  }
});

test('a delayed Start cannot inherit a new selection, project, controller or foreground', () => {
  for (const next of [null, { target: 'other' }, { binding: 'changed' }, { generation: 4 }, { state: 'owned' }, { busy: true }]) {
    let current = initial;
    const press = captureToolPress(event, 'id', 'piece', () => current);
    current = next && { ...initial, ...next };
    assert.equal(press(initial.target), false);
    current = initial;
    assert.equal(press(initial.target), false);
  }
});

test('Breathe asks for a temporary screen grant without takeover and cannot preempt a busy test', async () => {
  const calls = [];
  const link = { card: { id: 'id' } };
  let state = initial;
  const request = async (card, options) => {
    calls.push([card, options]);
    state = { ...initial, generation: 4, state: 'owned' };
    return { ok: true };
  };
  const result = await beginToolPlayback(link, 'Breathe', request, () => true, () => state);
  assert.deepEqual(calls, [[link, { screen: 'Breathe', test: true }]]);
  const grant = { ...result, target: initial.target, generation: 4 };
  const owned = { ...initial, generation: 4, state: 'owned' };
  assert.equal(testGrantMatches(grant, initial.target, initial.target, owned), true);
  assert.equal(testGrantMatches(grant, initial.target, initial.target, { ...owned, busy: true }), false);
  assert.equal(testGrantMatches(grant, initial.target, initial.target, { ...owned, generation: 5 }), false);
  state = { ...owned, generation: 6 };
  assert.equal(result.current(), false);
  const refusal = { ok: false, reason: 'controller-held' };
  assert.equal(await beginToolPlayback(link, 'Breathe', async () => refusal, () => false, () => state), refusal);
});
