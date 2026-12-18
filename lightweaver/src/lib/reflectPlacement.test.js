import test from 'node:test';
import assert from 'node:assert/strict';
import { placeMembersAfterSources, placeRunsAfterSources, uniqueReflectedName } from './reflectPlacement.js';

const wiring = () => ({
  runs: [
    { id: 'r1', type: 'strip', source: { stripId: 'a', from: 0, to: 9 }, directionPolicy: 'strict', physicalDirection: 'source-reverse' },
    { id: 'r2', type: 'strip', source: { stripId: 'b', from: 0, to: 9 } },
    { id: 'r3', type: 'strip', source: { stripId: 'c', from: 0, to: 9 } },
  ],
  outputs: [{ id: 'o1', runIds: ['r1'] }, { id: 'o2', runIds: ['r2', 'r3'] }],
});

test('the new run lands right after its source on the source output', () => {
  const draft = placeRunsAfterSources(wiring(), [{ sourceId: 'b', newId: 'n', pixelCount: 4 }]);
  assert.deepEqual(draft.outputs[0].runIds, ['r1']);
  assert.deepEqual(draft.outputs[1].runIds, ['r2', 'run-n', 'r3']);
  assert.deepEqual(draft.runs.at(-1).source, { stripId: 'n', from: 0, to: 3 });
});

test('the new run copies the source direction', () => {
  const draft = placeRunsAfterSources(wiring(), [{ sourceId: 'a', newId: 'n', pixelCount: 2 }]);
  assert.deepEqual(draft.outputs[0].runIds, ['r1', 'run-n']);
  assert.equal(draft.runs.at(-1).physicalDirection, 'source-reverse');
});

test('two sources each get their own neighbour', () => {
  const draft = placeRunsAfterSources(wiring(), [
    { sourceId: 'a', newId: 'x', pixelCount: 1 }, { sourceId: 'b', newId: 'y', pixelCount: 1 },
  ]);
  assert.deepEqual(draft.outputs[0].runIds, ['r1', 'run-x']);
  assert.deepEqual(draft.outputs[1].runIds, ['r2', 'run-y', 'r3']);
});

test('a source with no run sends the new run to the first output', () => {
  const draft = placeRunsAfterSources(wiring(), [{ sourceId: 'zz', newId: 'n', pixelCount: 1 }]);
  assert.deepEqual(draft.outputs[0].runIds, ['r1', 'run-n']);
});

test('members: the new strip follows its source', () => {
  const groups = [{ groupId: 'g', members: [{ stripId: 'a' }, { stripId: 'b' }] }, { groupId: 'h', members: [{ stripId: 'c' }] }];
  const next = placeMembersAfterSources(groups, [{ sourceId: 'a', newId: 'n' }]);
  assert.deepEqual(next[0].members.map(m => m.stripId), ['a', 'n', 'b']);
  assert.equal(next[1], groups[1]);
});

test('names stay unique', () => {
  assert.equal(uniqueReflectedName('Strip 2', []), 'Strip 2 reflected');
  assert.equal(uniqueReflectedName('Strip 2', ['Strip 2 reflected']), 'Strip 2 reflected 2');
});
