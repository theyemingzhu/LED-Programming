import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedPickerRoutes, startPickerRequest, wifiChoiceFor } from './cardPickerRoutes.js';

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

test('one fresh exact result can replace its own sweep and nothing can interrupt that selection', () => {
  const request = { current: null };
  const search = startPickerRequest(request, 'search');
  const reachable = checkedPickerRoutes(new Map(), first, sky);
  const card = { id: sky, host: first, exactWrites: true, checked: { id: sky, host: first, binding: 'fresh', scan: search.signal } };
  const choice = wifiChoiceFor(card, reachable);
  assert.ok(choice);
  for (const change of [{ id: spirit }, { host: other }, { exactWrites: false }, { wifiPending: true }, { incompatible: true }, { checked: null }]) {
    assert.equal(wifiChoiceFor({ ...card, ...change }, reachable), null);
  }
  assert.equal(wifiChoiceFor(card, new Map()), null);
  assert.equal(startPickerRequest(request, 'address'), null);
  assert.equal(startPickerRequest(request, sky, { ...choice, scan: new AbortController().signal }), null);
  assert.equal(startPickerRequest(request, spirit, choice), null);
  assert.equal(search.signal.aborted, false);
  let reentrant;
  search.signal.addEventListener('abort', () => { reentrant = startPickerRequest(request, spirit); });
  const selected = startPickerRequest(request, sky, choice);
  assert.equal(search.signal.aborted, true);
  assert.equal(reentrant, null);
  assert.equal(startPickerRequest(request, sky, choice), null);
  assert.equal(startPickerRequest(request, 'search'), null);
  assert.equal(request.current, selected);
  assert.equal(selected.signal.aborted, false);
});
