import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECK_OFFLINE_SENTENCE, CHECK_UP_TO_DATE_SENTENCE, cardUpdateReady, checkResultSentence,
} from './versionCheck.js';

test('nothing new reads as up to date', () => {
  assert.equal(checkResultSentence({ reached: true }), CHECK_UP_TO_DATE_SENTENCE);
  assert.equal(CHECK_UP_TO_DATE_SENTENCE, 'This piece is up to date. Checked just now.');
});

test('a waiting version is named', () => {
  assert.equal(checkResultSentence({ reached: true, newVersion: 7 }), 'Version 7 is ready.');
});

test('a card update is named', () => {
  assert.equal(checkResultSentence({ reached: true, cardUpdate: true }), 'A card update is ready.');
});

test('both facts share one sentence', () => {
  assert.equal(checkResultSentence({ reached: true, newVersion: 3, cardUpdate: true }), 'Version 3 and a card update are ready.');
});

test('an unreachable website wins over everything else', () => {
  assert.equal(checkResultSentence({ reached: false, newVersion: 3, cardUpdate: true }), CHECK_OFFLINE_SENTENCE);
  assert.equal(checkResultSentence(), CHECK_OFFLINE_SENTENCE);
});

test('a version that is not a whole number is not announced', () => {
  assert.equal(checkResultSentence({ reached: true, newVersion: 0 }), CHECK_UP_TO_DATE_SENTENCE);
  assert.equal(checkResultSentence({ reached: true, newVersion: 2.5 }), CHECK_UP_TO_DATE_SENTENCE);
});

test('a card update is ready only for an actionable update state with a release build', () => {
  assert.equal(cardUpdateReady({ actionable: true, state: 'update-available', releaseBuildNumber: 12 }), true);
  assert.equal(cardUpdateReady({ actionable: true, state: 'legacy', releaseBuildNumber: 12 }), true);
  assert.equal(cardUpdateReady({ actionable: true, state: 'current', releaseBuildNumber: 12 }), false);
  assert.equal(cardUpdateReady({ actionable: false, state: 'update-available', releaseBuildNumber: 12 }), false);
  assert.equal(cardUpdateReady({ actionable: true, state: 'update-available', releaseBuildNumber: 0 }), false);
  assert.equal(cardUpdateReady(null), false);
});
