import test from 'node:test';
import assert from 'node:assert/strict';
import { pinGroups } from './pinGroups.js';

test('discovery keeps each eligible pin once, prioritizes the existing suggestion and labels unmatched pins honestly', () => {
  const board = {groups: [
    {name: 'J1', pins: [{gpio: 0}, {gpio: 17}, {gpio: 21}]},
    {name: 'J3', pins: [{gpio: 18}, {gpio: 16}, {gpio: 17}]},
  ]};
  assert.deepEqual(pinGroups([16, 17, 18, 0, 41], board), [
    { label: 'J3', pins: [16, 18] },
    { label: 'J1', pins: [17, 0] },
    { label: 'Other pins', pins: [41] },
  ]);
  assert.deepEqual(pinGroups([16, 17], null), [{label: '', pins: [16, 17]}]);
  assert.deepEqual(pinGroups([], board), []);
});
