import assert from 'node:assert/strict';
import test from 'node:test';
import { assignmentOptions, onlineProjectLabels } from './onlineProjectLabels.js';

const entries = [
  { id: 'alpha-1782', title: 'Bloom', revision: 4, createdBy: 'Ada (a)' },
  { id: 'beta-1782', title: 'Bloom', revision: 4, createdBy: 'Ada (b)' },
  { id: 'third', title: 'Bloom', revision: 6, lastEditor: 'pat@example.test' },
  { id: 'fourth', title: 'Garden', revision: 8, createdBy: 'Ada (a)' },
];

test('the same creator and version stay distinguishable across list order and matching ID tails', () => {
  const labels = onlineProjectLabels(entries);
  assert.deepEqual(labels, onlineProjectLabels([...entries].reverse()));
  assert.equal(new Set(labels.values()).size, entries.length);
  assert.match(labels.get('alpha-1782'), /^Bloom · v4 · by Ada · #/);
  assert.equal(labels.get('third'), 'Bloom · v6 · edited by pat@example.test');
  assert.equal(labels.get('fourth'), 'Garden');
});

test('the original project outranks the assignment draft and missing creator data still distinguishes copies', () => {
  const labels = onlineProjectLabels([
    ...entries, { id: 'third', title: 'Draft' },
    { id: 'north-9876', title: 'North', revision: 1 }, { id: 'north-1234', title: 'North', revision: 1 },
  ]);
  assert.equal(labels.get('third'), 'Bloom · v6 · edited by pat@example.test');
  assert.equal(labels.get('north-9876'), 'North · v1 · #9876');
  assert.equal(labels.get('north-1234'), 'North · v1 · #1234');
});

test('a hidden selection cannot assign again or silently substitute a different same-name project', () => {
  const projectId = entries[0].id;
  assert.equal(assignmentOptions(entries, [], projectId).selectedId, projectId);
  const refresh = assignmentOptions(entries, [{ projectId }], projectId);
  assert.equal(refresh.selectedId, '');
  assert.deepEqual(refresh.available, entries.slice(1));
  assert.equal(assignmentOptions(entries.slice(1), [], projectId).selectedId, '');
  assert.equal(assignmentOptions(entries, [{ projectId }], entries[1].id).selectedId, entries[1].id);
});
