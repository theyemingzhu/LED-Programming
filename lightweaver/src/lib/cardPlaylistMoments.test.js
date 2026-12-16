// The optional Moment fields a playlist entry gains for the Timeline
// (docs/timeline.md, section 1), and the edits the Timeline screen makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_MAX_PLAYLIST_FADE_MS, addMomentChange, buildCardPlaylistConfig, duplicateMoment, normalizeCardPlaylist,
  normalizePlaylistTiming, removeMomentChange, renameMoment, setMomentBrightnessPoints, setMomentFade, setMomentLength, setMomentSpeedPoints,
  splitMoment, updateMomentChange,
} from './cardPlaylist.js';

const comp = (extra = {}) => ({ id: 'comp-g1', type: 'comp', groupingId: 'g1', label: 'Rings', enabled: true, dwellSeconds: 60, createdAt: 0, ...extra });
const norm = list => normalizeCardPlaylist(list, { allowEmpty: true });

test('absent fields stay absent, so an old playlist is byte for byte what it was', () => {
  const list = norm([{ type: 'pattern', patternId: 'plasma' }, comp()]);
  for (const entry of list) for (const key of ['fade', 'changes', 'brightness', 'speed']) assert.equal(key in entry, false, key);
  assert.deepEqual(Object.keys(list[0]), ['id', 'type', 'patternId', 'label', 'enabled', 'dwellSeconds', 'createdAt']);
});

test('timing: end is stored only for shuffle or hold, and fades above 10 s need the card to hold them', () => {
  assert.deepEqual(normalizePlaylistTiming({ enabled: true, fadeMs: 1500 }), { enabled: true, fadeMs: 1500 });
  assert.deepEqual(normalizePlaylistTiming({ end: 'repeat' }), { enabled: false, fadeMs: 1500 });
  assert.deepEqual(normalizePlaylistTiming({ end: 'bogus' }), { enabled: false, fadeMs: 1500 });
  assert.equal(normalizePlaylistTiming({ end: 'shuffle' }).end, 'shuffle');
  assert.equal(normalizePlaylistTiming({ end: 'hold' }).end, 'hold');
  assert.equal(normalizePlaylistTiming({ fadeMs: 45000 }).fadeMs, LEGACY_MAX_PLAYLIST_FADE_MS);
  assert.equal(normalizePlaylistTiming({ fadeMs: 45000 }, { maxFadeMs: 60000 }).fadeMs, 45000);
  assert.equal(normalizePlaylistTiming({ fadeMs: 99999 }, { maxFadeMs: 60000 }).fadeMs, 60000);
});

test('a Moment fade keeps its kind, a cut is 0 ms, a bad one is dropped', () => {
  const list = norm([
    { type: 'pattern', patternId: 'plasma', fade: { ms: 20000, kind: 'dark' } },
    { type: 'pattern', patternId: 'ocean', fade: { ms: 5000, kind: 'cut' } },
    { type: 'pattern', patternId: 'fire', fade: { ms: 'x', kind: 'blend' } },
    { type: 'pattern', patternId: 'aurora', fade: { ms: 90000 } },
  ]);
  assert.deepEqual(list.map(e => e.fade), [{ ms: 20000, kind: 'dark' }, { ms: 0, kind: 'cut' }, undefined, { ms: 60000, kind: 'blend' }]);
});

test('changes: sorted, one per layer per time (later wins), ids unique, comp only, at most 24', () => {
  const [entry] = norm([comp({ changes: [
    { id: 'x', at: 50, layerId: 'a', swatchId: 'gold', fadeMs: 100 },
    { id: 'x', at: 10, layerId: 'b', swatchId: 'teal', fadeMs: 100 },
    { at: 50, layerId: 'a', swatchId: 'red', fadeMs: 200 },
    { at: 9999, layerId: 'a', swatchId: 'red', fadeMs: 90000 },
    { at: 5, layerId: '', swatchId: 'red' },
  ] })]);
  assert.deepEqual(entry.changes.map(c => [c.at, c.layerId, c.swatchId]), [[10, 'b', 'teal'], [50, 'a', 'red'], [600, 'a', 'red']]);
  assert.equal(entry.changes[2].fadeMs, 60000);
  assert.equal(new Set(entry.changes.map(c => c.id)).size, 3);
  const [plain] = norm([{ type: 'pattern', patternId: 'plasma', changes: [{ at: 1, layerId: 'a', swatchId: 'b', fadeMs: 1 }] }]);
  assert.equal('changes' in plain, false);
  const many = Array.from({ length: 40 }, (_, i) => ({ at: i, layerId: `l${i}`, swatchId: 'gold', fadeMs: 0 }));
  assert.equal(norm([comp({ changes: many })])[0].changes.length, 24);
});

test('brightness points: sorted, later wins at one time, 5..100, at most 16, past the end moves to the end', () => {
  const [entry] = norm([comp({ dwellSeconds: 10, brightness: [{ at: 50, level: 3 }, { at: 0, level: 100 }, { at: 50, level: 200 }, { at: 500, level: 60 }, { at: 20, level: 'x' }] })]);
  assert.deepEqual(entry.brightness, [{ at: 0, level: 100 }, { at: 50, level: 100 }, { at: 100, level: 60 }]);
  assert.equal(norm([comp({ brightness: Array.from({ length: 30 }, (_, i) => ({ at: i, level: 50 })) })])[0].brightness.length, 16);
});

test('when the arrangements are known, unknown layers and swatches are dropped', async () => {
  const { normalizeGroupings, activeGrouping, addLayer } = await import('./groupings.js');
  let state = normalizeGroupings(null, [{ id: 'a', pixelCount: 3 }]);
  const gid = activeGrouping(state).id;
  state = addLayer(state, gid, { name: 'Top', refs: ['strip:a'] }).state;
  const layer = activeGrouping(state).layers[0].id;
  const changes = [
    { at: 1, layerId: layer, swatchId: 'aurora', fadeMs: 0 },
    { at: 2, layerId: 'gone', swatchId: 'aurora', fadeMs: 0 },
    { at: 3, layerId: layer, swatchId: 's99', fadeMs: 0 },
  ];
  const known = normalizeCardPlaylist([comp({ groupingId: gid, changes })], { allowEmpty: true, groupings: state });
  assert.deepEqual(known[0].changes.map(c => c.at), [1]);
  assert.equal(norm([comp({ changes })])[0].changes.length, 3, 'without arrangements they are kept');
});

test('a card without the Timeline gets the first Moment fade, never above 10 s; one with it keeps the playlist fade', () => {
  const list = norm([{ type: 'pattern', patternId: 'plasma', fade: { ms: 45000, kind: 'blend' } }, { type: 'pattern', patternId: 'ocean' }]);
  assert.deepEqual(buildCardPlaylistConfig(list, [], { enabled: true, fadeMs: 2000 }).fadeMs, 10000);
  assert.deepEqual(buildCardPlaylistConfig(list, [], { enabled: true, fadeMs: 2000 }, [], null, { timeline: true }).fadeMs, 2000);
  assert.equal(buildCardPlaylistConfig(list, [], { enabled: true, fadeMs: 45000 }, [], null, { timeline: true }).fadeMs, 45000);
  assert.equal(buildCardPlaylistConfig(list, [], { enabled: true, fadeMs: 45000 }).fadeMs, 10000);
  const cut = norm([{ type: 'pattern', patternId: 'plasma', fade: { ms: 0, kind: 'cut' } }]);
  assert.equal(buildCardPlaylistConfig(cut, [], { enabled: true, fadeMs: 2000 }).fadeMs, 0);
  const plain = norm([{ type: 'pattern', patternId: 'plasma' }]);
  assert.deepEqual(buildCardPlaylistConfig(plain, [], { enabled: true, fadeMs: 2000, end: 'hold' }), { enabled: true, fadeMs: 2000, entries: [{ patternId: 'plasma', dwellSeconds: 30 }] });
});

// --- edits ------------------------------------------------------------------

test('edits return a new array and leave the old one alone', () => {
  const list = norm([comp()]);
  const frozen = structuredClone(list);
  const next = setMomentFade(list, 'comp-g1', { ms: 8000, kind: 'dark' });
  assert.deepEqual(list, frozen);
  assert.notEqual(next, list);
  assert.deepEqual(next[0].fade, { ms: 8000, kind: 'dark' });
  assert.equal('fade' in setMomentFade(next, 'comp-g1', null)[0], false);
  assert.equal(setMomentFade(list, 'nope', { ms: 1, kind: 'blend' }), list, 'an unknown Moment is the same array');
});

test('length, rename and brightness points', () => {
  let list = norm([comp({ dwellSeconds: 60, brightness: [{ at: 0, level: 100 }, { at: 600, level: 30 }], changes: [{ at: 500, layerId: 'a', swatchId: 'gold', fadeMs: 0 }] })]);
  list = setMomentLength(list, 'comp-g1', 20);
  assert.equal(list[0].dwellSeconds, 20);
  assert.deepEqual(list[0].brightness.map(p => p.at), [0, 200], 'a point past the new end moves to it');
  assert.equal(list[0].changes[0].at, 200);
  assert.equal(setMomentLength(list, 'comp-g1', 99999)[0].dwellSeconds, 3600);
  assert.equal(renameMoment(list, 'comp-g1', '  Dusk  ')[0].label, 'Dusk');
  assert.equal(renameMoment(list, 'comp-g1', '   '), list);
  assert.deepEqual(setMomentBrightnessPoints(list, 'comp-g1', [{ at: 30, level: 1 }, { at: 0, level: 80 }])[0].brightness, [{ at: 0, level: 80 }, { at: 30, level: 5 }]);
  assert.equal('brightness' in setMomentBrightnessPoints(list, 'comp-g1', [])[0], false);
});

test('add, update and remove a layer change', () => {
  let list = norm([comp()]);
  list = addMomentChange(list, 'comp-g1', { at: 100, layerId: 'a', swatchId: 'gold', fadeMs: 4000 });
  list = addMomentChange(list, 'comp-g1', { at: 50, layerId: 'b', swatchId: 'teal', fadeMs: 0 });
  assert.deepEqual(list[0].changes.map(c => [c.id, c.at]), [['c2', 50], ['c1', 100]], 'sorted by time, ids in the order they were made');
  const id = list[0].changes.find(c => c.at === 100).id;
  list = updateMomentChange(list, 'comp-g1', id, { at: 10, swatchId: 'red' });
  assert.deepEqual(list[0].changes.map(c => [c.at, c.swatchId]), [[10, 'red'], [50, 'teal']]);
  assert.equal(updateMomentChange(list, 'comp-g1', 'nope', { at: 1 }), list);
  list = removeMomentChange(list, 'comp-g1', id);
  assert.equal(list[0].changes.length, 1);
  list = removeMomentChange(list, 'comp-g1', list[0].changes[0].id);
  assert.equal('changes' in list[0], false);
  const pattern = norm([{ type: 'pattern', patternId: 'plasma' }]);
  assert.equal(addMomentChange(pattern, 'plasma', { at: 1, layerId: 'a', swatchId: 'b', fadeMs: 0 }), pattern, 'only a comp takes changes');
});

test('duplicate puts a copy right after, with its own id', () => {
  const list = norm([comp({ changes: [{ at: 10, layerId: 'a', swatchId: 'gold', fadeMs: 0 }] }), { type: 'pattern', patternId: 'plasma' }]);
  const next = duplicateMoment(list, 'comp-g1');
  assert.deepEqual(next.map(e => e.id), ['comp-g1', 'comp-g1-2', 'plasma']);
  assert.deepEqual(next[1].changes, next[0].changes);
  assert.notEqual(next[1].changes, next[0].changes);
  assert.deepEqual(duplicateMoment(next, 'comp-g1').map(e => e.id), ['comp-g1', 'comp-g1-3', 'comp-g1-2', 'plasma']);
  assert.equal(duplicateMoment(list, 'nope'), list);
});

test('split: two Moments of one source, state carried over, brightness joined without a jump', () => {
  const list = norm([comp({
    id: 'c', dwellSeconds: 60, fade: { ms: 4000, kind: 'dark' },
    changes: [
      { id: 'k1', at: 100, layerId: 'a', swatchId: 'gold', fadeMs: 2000 },
      { id: 'k2', at: 250, layerId: 'a', swatchId: 'teal', fadeMs: 1000 },
      { id: 'k3', at: 400, layerId: 'b', swatchId: 'red', fadeMs: 500 },
    ],
    brightness: [{ at: 0, level: 100 }, { at: 600, level: 40 }],
  })]);
  const [first, second] = splitMoment(list, 'c', 30);
  assert.equal(first.dwellSeconds, 30);
  assert.equal(second.dwellSeconds, 30);
  assert.equal(second.groupingId, 'g1');
  assert.equal(second.id, 'c-2');
  assert.deepEqual(first.fade, { ms: 4000, kind: 'dark' });
  assert.deepEqual(second.fade, { ms: 0, kind: 'cut' });
  assert.deepEqual(first.changes.map(c => [c.at, c.swatchId]), [[100, 'gold'], [250, 'teal']]);
  assert.deepEqual(second.changes.map(c => [c.at, c.layerId, c.swatchId]), [[0, 'a', 'teal'], [100, 'b', 'red']]);
  assert.deepEqual(first.brightness, [{ at: 0, level: 100 }, { at: 300, level: 70 }]);
  assert.deepEqual(second.brightness, [{ at: 0, level: 70 }, { at: 300, level: 40 }]);
});

test('split refuses a point that is not inside the Moment', () => {
  const list = norm([comp({ dwellSeconds: 10 })]);
  for (const at of [0, 10, 11, -3, NaN]) assert.equal(splitMoment(list, 'comp-g1', at), list, String(at));
  assert.equal(splitMoment(list, 'nope', 5), list);
});

test('split with a change exactly at the split starts the second half with it', () => {
  const list = norm([comp({ id: 'c', dwellSeconds: 20, changes: [{ at: 100, layerId: 'a', swatchId: 'gold', fadeMs: 700 }] })]);
  const [first, second] = splitMoment(list, 'c', 10);
  assert.equal('changes' in first, false);
  assert.deepEqual(second.changes.map(c => [c.at, c.swatchId, c.fadeMs]), [[0, 'gold', 700]]);
});

test('wipe and dissolve fades keep their kind, a wipe keeps a direction unless it is forward', () => {
  const list = norm([
    { type: 'pattern', patternId: 'plasma', fade: { ms: 2000, kind: 'wipe', dir: 'out' } },
    { type: 'pattern', patternId: 'ocean', fade: { ms: 2000, kind: 'wipe', dir: 'forward' } },
    { type: 'pattern', patternId: 'fire', fade: { ms: 2000, kind: 'dissolve', dir: 'in' } },
    { type: 'pattern', patternId: 'aurora', fade: { ms: 2000, kind: 'blend', dir: 'back' } },
  ]);
  assert.deepEqual(list.map(e => e.fade), [
    { ms: 2000, kind: 'wipe', dir: 'out' }, { ms: 2000, kind: 'wipe' }, { ms: 2000, kind: 'dissolve' }, { ms: 2000, kind: 'blend' },
  ]);
  assert.deepEqual(setMomentFade(list, list[0].id, { ms: 2000, kind: 'wipe', dir: 'sideways' })[0].fade, { ms: 2000, kind: 'wipe' });
  assert.deepEqual(setMomentFade(list, list[1].id, { ms: 1000, kind: 'wipe', dir: 'back' })[1].fade, { ms: 1000, kind: 'wipe', dir: 'back' });
});

test('a layer change keeps a wipe or dissolve and a wipe direction, and drops them when plain', () => {
  const [entry] = norm([comp({ changes: [
    { at: 10, layerId: 'a', swatchId: 'gold', fadeMs: 100, kind: 'wipe', dir: 'in' },
    { at: 20, layerId: 'a', swatchId: 'red', fadeMs: 100, kind: 'dissolve', dir: 'in' },
    { at: 30, layerId: 'a', swatchId: 'teal', fadeMs: 100, kind: 'blend', dir: 'in' },
    { at: 40, layerId: 'a', swatchId: 'gold', fadeMs: 100, kind: 'wipe' },
  ] })]);
  assert.deepEqual(entry.changes.map(c => [c.kind, c.dir]), [['wipe', 'in'], ['dissolve', undefined], [undefined, undefined], ['wipe', undefined]]);
  const next = updateMomentChange([entry], entry.id, entry.changes[0].id, { kind: 'blend', dir: undefined })[0];
  assert.equal('kind' in next.changes[0], false);
  assert.equal('dir' in next.changes[0], false);
});

test('speed points: sorted, later wins at one time, 25..400, at most 16, past the end moves to the end', () => {
  const [entry] = norm([comp({ dwellSeconds: 10, speed: [{ at: 50, rate: 3 }, { at: 0, rate: 100 }, { at: 50, rate: 900 }, { at: 500, rate: 60 }, { at: 20, rate: 'x' }] })]);
  assert.deepEqual(entry.speed, [{ at: 0, rate: 100 }, { at: 50, rate: 400 }, { at: 100, rate: 60 }]);
  const many = Array.from({ length: 30 }, (_, i) => ({ at: i, rate: 100 + i }));
  assert.equal(norm([comp({ speed: many })])[0].speed.length, 16);
  assert.equal('speed' in norm([comp({ speed: [] })])[0], false);
  const set = setMomentSpeedPoints([entry], entry.id, [{ at: 5, rate: 200 }]);
  assert.deepEqual(set[0].speed, [{ at: 5, rate: 200 }]);
  assert.equal('speed' in setMomentSpeedPoints(set, entry.id, [])[0], false);
});

test('duplicating and splitting a Moment keep the speed line and cut it where the pace is the same', () => {
  const [entry] = norm([comp({ dwellSeconds: 20, speed: [{ at: 0, rate: 100 }, { at: 200, rate: 200 }] })]);
  const copy = duplicateMoment([entry], entry.id)[1];
  assert.deepEqual(copy.speed, entry.speed);
  const [first, second] = splitMoment([entry], entry.id, 10);
  assert.deepEqual(first.speed, [{ at: 0, rate: 100 }, { at: 100, rate: 150 }]);
  assert.deepEqual(second.speed, [{ at: 0, rate: 150 }, { at: 100, rate: 200 }]);
});
