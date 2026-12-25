import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRING_MARKER_MAX_LEVEL } from './wiringMarker.js';
import { FAULTS, answerSearch, backSearch, drawnSlots, faultAdvice, faultFrame, faultMarks, looksLeft, startSearch, testRange, wireStrips } from './faultFinder.js';

// Answers the questions as a person would, with light `bad` dark (null: none).
function find(count, bad) {
  let search = startSearch(count);
  let looks = 0;
  while (!search.result) {
    const promised = looksLeft(search);
    const { from, to } = testRange(search);
    search = answerSearch(search, !(bad !== null && bad >= from && bad <= to));
    looks++;
    assert.ok(looksLeft(search) < promised, 'every look brings the end closer');
    assert.ok(looks <= 40);
  }
  return search.result.found;
}

test('every dead light is found, on strips of any length', () => {
  for (const count of [1, 2, 3, 7, 44, 100]) for (let bad = 0; bad < count; bad++) assert.equal(find(count, bad), bad);
  assert.equal(find(1500, 1499), 1499);
});

test('a strip that works says so instead of blaming its last light', () => {
  for (const count of [1, 2, 9, 64]) assert.equal(find(count, null), null);
});

test('Back undoes one answer, also after the result', () => {
  const start = startSearch(8);
  const once = answerSearch(start, false);
  assert.deepEqual(testRange(backSearch(once)), testRange(start));
  let search = start;
  while (!search.result) search = answerSearch(search, false);
  assert.equal(backSearch(search).result, null);
});

const pixels = Array.from({ length: 5 }, (_, index) => ({ x: index, y: 0, inactive: false }));
const wiring = {
  ok: true, pixels, outputs: [{ id: 'a', pin: 16, start: 0 }, { id: 'b', pin: 17, start: 4 }],
  runs: [
    { id: '1', type: 'strip', outputId: 'a', source: { stripId: 'one' }, start: 0, count: 2, reversed: false },
    { id: '2', type: 'strip', outputId: 'a', source: { stripId: 'two' }, start: 2, count: 2, reversed: false, playbackReversed: true },
    { id: '3', type: 'strip', outputId: 'b', source: { stripId: 'three' }, start: 4, count: 1, reversed: true },
  ],
};
const strips = [{ id: 'one', name: 'Halo' }, { id: 'two', name: 'Moon' }, { id: 'three', name: 'Star' }];

test('strips are listed along the wire with the one that feeds them', () => {
  const list = wireStrips(wiring, strips);
  assert.deepEqual(list.map(item => [item.name, item.output, item.slots, item.before?.name ?? null]), [['Halo', 1, [0, 1], null], ['Moon', 1, [2, 3], 'Halo'], ['Star', 2, [4], null]]);
  assert.deepEqual(wireStrips({ ok: false }), []);
});

test('only a drawing that was turned round moves a light in the picture', () => {
  assert.deepEqual(drawnSlots(wiring), [0, 1, 3, 2, 4]);
});

test('the frame lights the question, on the picked strip only, and stays dim', () => {
  const marks = faultMarks(5, [2, 3], { test: { from: 0, to: 0 }, rest: { from: 0, to: 1 } });
  assert.deepEqual(marks, ['dim', 'dim', 'white', 'blue', 'dim']);
  assert.deepEqual(faultMarks(2), ['white', 'white']);
  for (const hex of faultFrame([...marks, 'white'])) for (const at of [0, 2, 4]) assert.ok(parseInt(hex.slice(at, at + 2), 16) <= WIRING_MARKER_MAX_LEVEL);
});

test('every fault ends in something to do, and names the place', () => {
  const [halo, moon] = wireStrips(wiring, strips);
  for (const fault of FAULTS) for (const place of [0, 1, null]) {
    const advice = faultAdvice({ fault: fault.id, strip: moon, place });
    assert.ok(advice.title && advice.where && advice.steps.length >= 2);
  }
  assert.match(faultAdvice({ fault: 'after', strip: moon, place: 0 }).where, /between the last light of Halo and light 1/);
  assert.match(faultAdvice({ fault: 'after', strip: halo, place: 0 }).where, /between the wire from the card and light 1/);
  assert.match(faultAdvice({ fault: 'strip', strip: moon }).title, /between Halo and Moon/);
});
