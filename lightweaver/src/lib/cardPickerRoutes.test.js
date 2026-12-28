import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedPickerRoutes } from './cardPickerRoutes.js';

const sky = 'lw-40402bad4f7c', spirit = 'lw-283e4e8fee68';
const first = '192.168.18.50', other = '192.168.18.51';

test('silence and reassignment retire only the observation for that address', () => {
  const both = checkedPickerRoutes(checkedPickerRoutes(new Map(), first, sky), other, spirit);
  const offline = checkedPickerRoutes(both, first);
  assert.equal(offline.has(sky), false);
  assert.deepEqual(offline.get(spirit), [other]);
  const moved = checkedPickerRoutes(both, first, spirit);
  assert.equal(moved.has(sky), false);
  assert.deepEqual(moved.get(spirit), [first, other]);
  // A failed Connect on the old Sky row must not invalidate Spirit.
  assert.deepEqual(checkedPickerRoutes(moved, first, '', sky), moved);
  assert.deepEqual(checkedPickerRoutes(moved, first, '', spirit).get(spirit), [other]);
  assert.deepEqual(both.get(sky), [first]);
});

test('losing a hostname leaves only an independently checked route to the same card', () => {
  const local = 'sky.local';
  const firstReply = checkedPickerRoutes(new Map(), local, sky);
  assert.equal(checkedPickerRoutes(firstReply, local).has(sky), false);
  const ipReply = checkedPickerRoutes(firstReply, first, sky);
  const latest = checkedPickerRoutes(ipReply, local, sky);
  assert.deepEqual(latest.get(sky), [local, first]);
  assert.deepEqual(checkedPickerRoutes(latest, local).get(sky), [first]);
});
