import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCompPlaylistItem } from './cardPlaylist.js';
import {
  TAKE_LIMITS, applyTake, nextTakeFadeMs, takeCountLabel, takeCounts, takeFadeLabel, tidyTake,
} from './performTake.js';

const grouping = { id: 'g1', name: 'Rings', columns: [{ id: 'c1', name: 'Dawn' }, { id: 'c2', name: 'Ocean' }, { id: 'c3', name: 'Fire' }] };
const item = columnId => makeCompPlaylistItem(grouping, columnId);
const click = (t, columnId, ms = 4000) => ({ type: 'comp', t, item: item(columnId), fade: { ms, kind: 'blend' } });
const cell = (t, layerId, swatchId, fadeMs = 4000) => ({ type: 'cell', t, layerId, swatchId, fadeMs });
const moment = (columnId, dwellSeconds, extra = {}) => ({ ...item(columnId), id: `m-${columnId}-${dwellSeconds}-${Object.keys(extra).length}`, dwellSeconds, ...extra });
const starts = list => { let at = 0; return list.map(entry => { const s = at; at += entry.dwellSeconds; return [entry.columnId, s, entry.dwellSeconds]; }); };

test('a take on an empty Timeline starts at the first click', () => {
  const r = applyTake([], { punchMs: 0, stopMs: 9000, events: [click(0, 'c1'), click(4000, 'c2')] });
  assert.deepEqual(starts(r.playlist), [['c1', 0, 4], ['c2', 4, 5]]);
  assert.equal(r.playlist[1].fade.ms, 4000);
  assert.equal(r.playlist[1].fade.kind, 'blend');
  assert.equal(r.playlist[0].columnId, 'c1');
  assert.equal(r.takeIds.length, 2);
});

test('comp clicks replace from the punch-in until Stop; the cut Moments keep their outer parts', () => {
  const base = [moment('c1', 60), moment('c2', 60), moment('c3', 60)];
  const r = applyTake(base, { punchMs: 70000, stopMs: 100000, events: [click(70000, 'c3'), click(85000, 'c1')] }, { fade: { ms: 3000, kind: 'blend' } });
  assert.deepEqual(starts(r.playlist), [['c1', 0, 60], ['c2', 60, 10], ['c3', 70, 15], ['c1', 85, 15], ['c2', 100, 20], ['c3', 120, 60]]);
  assert.equal(r.playlist[4].fade.ms, 3000, 'the Moment cut by Stop keeps its last part with the default join');
  assert.equal(r.playlist[1].dwellSeconds, 10, 'the Moment cut by the punch-in keeps its first part');
  assert.deepEqual(r.span, { startSec: 70, endSec: 100 });
  assert.equal(r.playlist.reduce((n, e) => n + e.dwellSeconds, 0), 180, 'nothing after Stop moves');
});

test('a take that runs past the end adds on and the show gets longer', () => {
  const base = [moment('c1', 10)];
  const r = applyTake(base, { punchMs: 5000, stopMs: 30000, events: [click(5000, 'c2')] });
  assert.deepEqual(starts(r.playlist), [['c1', 0, 5], ['c2', 5, 25]]);
});

test('boundaries round to the second counted from the punch-in, without drift', () => {
  const r = applyTake([], { punchMs: 400, stopMs: 3400, events: [click(400, 'c1'), click(1349, 'c2'), click(2350, 'c3')] });
  assert.deepEqual(starts(r.playlist), [['c1', 0, 1], ['c2', 1, 1], ['c3', 2, 1]]);
});

test('two comp clicks inside one second: the later one wins', () => {
  const r = applyTake([], { punchMs: 0, stopMs: 6000, events: [click(0, 'c1'), click(3100, 'c2'), click(3400, 'c3')] });
  assert.deepEqual(r.playlist.map(entry => entry.columnId), ['c1', 'c3']);
  assert.equal(r.dropped.sameSecond, 1);
});

test('a cell click inside a take lays a change at tenths of a second in the current Moment', () => {
  const r = applyTake([], { punchMs: 0, stopMs: 20000, events: [click(0, 'c1'), cell(6340, 'layer-a', 'sw1', 2000), click(10000, 'c2')] });
  assert.deepEqual(r.playlist[0].changes, [{ at: 63, layerId: 'layer-a', swatchId: 'sw1', fadeMs: 2000, id: '' }]);
  assert.equal(r.playlist[1].changes, undefined);
  assert.equal(r.counts.changes, 1);
});

test('a cell asking for the swatch the layer already took is dropped', () => {
  const r = applyTake([], { punchMs: 0, stopMs: 9000, events: [click(0, 'c1'), cell(1000, 'a', 's'), cell(2000, 'a', 's'), cell(3000, 'a', 't')] });
  assert.equal(r.playlist[0].changes.length, 2);
  assert.equal(r.dropped.repeated, 1);
});

test('a take of only cell clicks overdubs and leaves the Moments as they were', () => {
  const base = [moment('c1', 30), moment('c2', 30)];
  const r = applyTake(base, { punchMs: 35000, stopMs: 50000, events: [cell(35000, 'a', 's1'), cell(45500, 'b', 's2')] });
  assert.deepEqual(starts(r.playlist), [['c1', 0, 30], ['c2', 30, 30]]);
  assert.deepEqual(r.playlist[1].changes.map(change => [change.at, change.layerId]), [[50, 'a'], [155, 'b']]);
  assert.deepEqual(r.takeIds, []);
});

test('a cell click before the first comp click goes into the Moment that was playing', () => {
  const base = [moment('c1', 30)];
  const r = applyTake(base, { punchMs: 0, stopMs: 20000, events: [cell(5000, 'a', 's'), click(10000, 'c2')] });
  assert.equal(r.playlist[0].changes.length, 1);
  assert.deepEqual(starts(r.playlist).map(row => row[0]), ['c1', 'c2', 'c1']);
});

test('at 32 Moments the take stops writing and says one sentence', () => {
  const events = Array.from({ length: 40 }, (_, i) => click(i * 2000, i % 2 ? 'c2' : 'c1'));
  const r = applyTake([], { punchMs: 0, stopMs: 80000, events });
  assert.equal(r.playlist.length, 32);
  assert.equal(r.limit, 'moments');
  assert.equal(r.accepted.length, 32);
  assert.match(r.sentence, /32 Moments/);
  assert.ok(!r.sentence.includes('\u2014'));
});

test('the 25th change in one Moment stops the take', () => {
  const events = [click(0, 'c1'), ...Array.from({ length: 26 }, (_, i) => cell(1000 + i * 1000, `l${i}`, 's'))];
  const r = applyTake([], { punchMs: 0, stopMs: 40000, events });
  assert.equal(r.limit, 'momentChanges');
  assert.equal(r.playlist[0].changes.length, 24);
});

test('96 changes in the whole show stops the take', () => {
  const base = Array.from({ length: 5 }, (_, i) => moment('c1', 100, { id: `b${i}`, changes: Array.from({ length: 20 }, (__, j) => ({ at: j, layerId: `l${j}`, swatchId: 's', fadeMs: 0, id: `c${j + 1}` })) }));
  const r = applyTake(base, { punchMs: 0, stopMs: 9000, events: [cell(1000, 'x', 's')] });
  assert.equal(r.limit, 'changes');
  assert.equal(r.counts.changes, 100);
});

test('the amber count appears at 28 of 32 Moments or 84 of 96 changes', () => {
  assert.equal(takeCountLabel({ moments: 27, changes: 0 }), '');
  assert.equal(takeCountLabel({ moments: 28, changes: 0 }), '28/32');
  assert.equal(takeCountLabel({ moments: 3, changes: 84 }), '84/96');
  assert.equal(takeCounts([{ dwellSeconds: 4, changes: [{}, {}] }, { enabled: false, changes: [{}] }]).changes, 2);
  assert.equal(TAKE_LIMITS.moments, 32);
});

test('tidy snaps the take starts to 5 s and leaves fades alone', () => {
  const r = applyTake([], { punchMs: 0, stopMs: 20000, events: [click(0, 'c1', 3000), click(4000, 'c2', 2000), click(11000, 'c3', 1000)] });
  const tidy = tidyTake(r.playlist, r.takeIds);
  assert.deepEqual(starts(tidy).map(row => row[1]), [0, 5, 10]);
  assert.equal(tidy.reduce((n, e) => n + e.dwellSeconds, 0), 20);
  assert.deepEqual(tidy.map(entry => entry.fade.ms), [3000, 2000, 1000]);
  assert.equal(tidyTake(tidy, r.takeIds), tidy, 'already tidy changes nothing');
});

test('tidy skips a snap that would leave a Moment under a second', () => {
  const list = [moment('c1', 1), moment('c2', 1), moment('c3', 5)];
  const tidy = tidyTake(list, [list[1].id]);
  assert.deepEqual(starts(tidy).map(row => row[2]), [1, 1, 5]);
});

test('the fade chip steps and reads plainly', () => {
  assert.equal(nextTakeFadeMs(4000), 6000);
  assert.equal(nextTakeFadeMs(30000), 0);
  assert.equal(nextTakeFadeMs(1500), 2000);
  assert.equal(takeFadeLabel(4000), '4 s');
  assert.equal(takeFadeLabel(1500), '1.5 s');
  assert.equal(takeFadeLabel(0), 'Cut');
});
