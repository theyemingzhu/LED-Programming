import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveFirstRunGuide, markFirstRunGuideDone, readFirstRunGuideDone, startStepWords,
  MAX_HEADLINE_WORDS, MAX_LINE_WORDS, MAX_START_WORDS, START_SUCCESS,
} from './firstRunGuide.js';

function memoryStorage() {
  const data = {};
  return { getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); } };
}

test('three steps in order, and only the first not-done one is current', () => {
  const none = deriveFirstRunGuide({ starterPending: true });
  assert.deepEqual(none.steps.map(step => [step.id, step.done, step.current]), [['card', false, true], ['project', false, false], ['lights', false, false]]);
  const connected = deriveFirstRunGuide({ starterPending: true, cardAnswering: true });
  assert.deepEqual(connected.steps.map(step => [step.id, step.done, step.current]), [['card', true, false], ['project', false, true], ['lights', false, false]]);
  const opened = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'matches', canPlay: true });
  assert.equal(opened.currentId, 'lights');
});

test('a connected card that can already play skips the optional library step', () => {
  const input = { starterPending: true, cardAnswering: true, projectState: 'other', projectDoor: 'open' };
  assert.equal(deriveFirstRunGuide({ ...input, canPlay: true }).currentId, 'lights');
  assert.equal(deriveFirstRunGuide({ ...input, canPlay: false }).currentId, 'project');
  assert.equal(deriveFirstRunGuide({ ...input, projectState: 'blank', canPlay: true }).currentId, 'project');
  assert.equal(deriveFirstRunGuide({ ...input, cardAnswering: false, canPlay: true }).currentId, 'card');
});

test('sign-in is a quiet row, never a numbered step, and only while signed out', () => {
  assert.equal(deriveFirstRunGuide({ starterPending: true }).steps.some(step => step.id === 'sign-in'), false);
  assert.equal(deriveFirstRunGuide({ starterPending: true, signedIn: false }).showSignIn, true);
  assert.equal(deriveFirstRunGuide({ starterPending: true, signedIn: true }).showSignIn, false);
});

test('a blank card gets the setup door instead of a dead end; a card with nothing to open skips the step', () => {
  const blank = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'blank', projectDoor: 'setup' });
  assert.equal(blank.steps[1].door, 'Set it up');
  assert.equal(blank.steps[1].done, false);
  const nothing = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectDoor: 'none', canPlay: true });
  assert.equal(nothing.steps[1].done, true);
  assert.equal(nothing.currentId, 'lights');
  // With no card answering, "nothing to open" is not known yet.
  assert.equal(deriveFirstRunGuide({ starterPending: true, projectDoor: 'none' }).steps[1].done, false);
});

test('stays away from a browser that holds the owner’s own work', () => {
  assert.equal(deriveFirstRunGuide({ starterPending: false }).visible, false);
});

test('finishing does not hide it; only putting it away does', () => {
  const all = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'matches', canPlay: true, lightsOn: true });
  assert.equal(all.complete, true);
  assert.equal(all.visible, true);
  assert.equal(deriveFirstRunGuide({ starterPending: true, done: true }).visible, false);
});

test('every headline is at most 4 words, every line at most 8, and each pair under 14', () => {
  for (const input of [{}, { cardAnswering: true, projectState: 'blank', projectDoor: 'setup' }, { cardAnswering: true, canPlay: true }]) {
    for (const step of deriveFirstRunGuide({ starterPending: true, ...input }).steps) {
      assert.ok(step.headline.split(/\s+/).length <= MAX_HEADLINE_WORDS, step.headline);
      assert.ok(step.line.split(/\s+/).length <= MAX_LINE_WORDS, step.line);
      assert.ok(startStepWords(step) < MAX_START_WORDS, `${step.headline} ${step.line}`);
      assert.ok(!/[\u2014\u2013]/.test(step.headline + step.line + step.door), 'no dashes in copy');
    }
  }
  assert.ok(Object.values(START_SUCCESS).every(text => !/[\u2014\u2013]/.test(text)));
});

test('remembers being done, and survives storage that throws', () => {
  const storage = memoryStorage();
  assert.equal(readFirstRunGuideDone(storage), false);
  markFirstRunGuideDone(storage);
  assert.equal(readFirstRunGuideDone(storage), true);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readFirstRunGuideDone(broken), false);
  assert.doesNotThrow(() => markFirstRunGuideDone(broken));
});
