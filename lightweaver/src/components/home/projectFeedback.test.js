import test from 'node:test';
import assert from 'node:assert/strict';
import { openProblem, copyProblem } from './projectFeedback.js';

test('Closing a picker or superseding an open never reports a failed save or open', () => {
  for (const reason of ['cancelled', 'superseded', 'busy']) {
    assert.equal(openProblem('file', { ok: false, reason }), '');
  }
  assert.equal(openProblem('online', { ok: true }), '');
  assert.equal(copyProblem(undefined), '');
  assert.equal(copyProblem(true), '');
});

test('A failed open gives a next step for the affected source', () => {
  const problem = reason => openProblem('file', { ok: false, reason });
  assert.match(problem('denied'), /allow access/);
  assert.match(problem('missing'), /Open file/);
  assert.match(problem('invalid'), /Lightweaver project/);
  assert.match(openProblem('device', { ok: false }), /copy to computer/);
  assert.equal(openProblem('online', { ok: false, error: { message: 'Offline' } }), 'Offline');
});

test('A failed download gives a way to protect the original without retrying automatically', () => {
  assert.match(copyProblem(false), /Save project/);
  assert.match(copyProblem(false, true), /try again/i);
  assert.doesNotMatch(copyProblem(false, true), /Save project/);
});
