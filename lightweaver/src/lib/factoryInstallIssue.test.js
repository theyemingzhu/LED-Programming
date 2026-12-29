import assert from 'node:assert/strict';
import test from 'node:test';
import { factoryInstallIssue } from './factoryInstallIssue.js';

const releaseError = new Error('USB release could not be confirmed after firmware installation. Close and reopen the Studio tab, then select the exact card again.');

test('a verified write and failed USB close report separate results and only ask for a check', () => {
  const issue = factoryInstallIssue({ writeStarted: true, writeFinished: true, released: false, error: releaseError });
  assert.equal(issue.message, 'The firmware write finished. USB release could not be confirmed. Reload this tab and check the same card’s firmware. Do not erase it again.');
  assert.equal(issue.detail, '');
});

test('a dropped final reply cannot prove a completed write, even at 100 percent', () => {
  const issue = factoryInstallIssue({ writeStarted: true, progress: 1, released: true, error: new Error('The device has been lost.') });
  assert.match(issue.message, /could not confirm the firmware write.*may have changed.*USB was released\./);
  assert.doesNotMatch(issue.message, /not installed|write finished|try again/i);
  assert.equal(issue.detail, 'The device has been lost.');
});

test('a rejected firmware check remains visible alongside an unconfirmed release', () => {
  for (const reason of ['MD5 of file does not match data in flash!', 'Failed to write compressed data to flash after seq 15 failed with status 1,2']) {
    const issue = factoryInstallIssue({ writeStarted: true, error: new Error(reason), released: false });
    assert.match(issue.message, /failed.*USB release could not be confirmed/);
    assert.doesNotMatch(issue.message, /USB was released|not installed|write finished/);
    assert.equal(issue.detail, reason);
  }
});

test('a setup or identity refusal keeps its safety reason and only confirms an observed release', () => {
  const reason = 'Studio could not save the card setup recovery step. Make browser storage available, then find this exact card and retry. Nothing was written';
  const issue = factoryInstallIssue({ error: new Error(reason), released: true });
  assert.match(issue.message, /could not save the card setup recovery step.*Nothing was written\. USB was released\./);
  const identity = 'The USB connection changed. Select the card again. Nothing was erased.';
  const refused = factoryInstallIssue({ error: new Error(identity), released: false });
  assert.ok(refused.message.includes(identity));
  assert.doesNotMatch(refused.message, /USB was released|\.\./);
});

test('a later setup error or arbitrary serial data cannot leak into the report', () => {
  for (const [writeStarted, writeFinished] of [[false, false], [true, false], [true, true]]) {
    const issue = factoryInstallIssue({ writeStarted, writeFinished, released: true,
      error: new Error('The device has been lost. private-password USB was released.') });
    assert.doesNotMatch(JSON.stringify(issue), /private-password/);
    assert.equal(issue.detail, '');
    if (writeFinished) assert.match(issue.message, /write finished.*could not confirm setup/);
  }
});
