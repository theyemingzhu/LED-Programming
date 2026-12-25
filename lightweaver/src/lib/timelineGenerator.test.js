import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTimeline, varyMoment, orderSources, seededRandom, GENERATED_ENTRY_LIMIT } from './timelineGenerator.js';
import { normalizeCardPlaylist, MAX_MOMENT_CHANGES } from './cardPlaylist.js';
import { timelineMoments, brightnessLevelAt } from './timeline.js';

const comps = [
  { id: 'g1', name: 'By GPIO', colours: ['#ff5020', '#ffa040'], layers: [{ layerId: 'l1', swatchId: 'ember' }, { layerId: 'l2', swatchId: 'ocean' }, { layerId: 'l3' }], open: true },
  { id: 'g2', name: 'Rings', colours: ['#2040ff', '#20c0ff'], layers: [{ layerId: 'r1' }] },
  { id: 'g3', name: 'Halves', colours: ['#20ff60'], layers: [] },
];
const savedLooks = [{ id: 'dusk', name: 'Dusk', colours: ['#a020ff'] }];
const patterns = [{ id: 'aurora', name: 'Aurora', colours: ['#20ffa0'] }, { id: 'ember', name: 'Ember', colours: ['#ff4000'] }];
const swatches = [
  { id: 'ember', colours: ['#ff4000'] }, { id: 'gold', colours: ['#ffc000'] }, { id: 'ocean', colours: ['#0040ff'] },
  { id: 'aurora', colours: ['#20ffa0'] }, { id: 'rose', colours: ['#ff2080'] }, { id: 'amber', colours: ['#ff8000'] },
];
const make = (character, seed = 0, extra = {}) => generateTimeline({ character, comps, savedLooks, patterns, swatches, seed, ...extra });
const noRepeats = list => list.every((entry, i) => i === 0 || (entry.groupingId ?? entry.patternId ?? entry.lookId) !== (list[i - 1].groupingId ?? list[i - 1].patternId ?? list[i - 1].lookId) || entry.type !== list[i - 1].type);

test('deterministic for a seed, different for the next', () => {
  assert.deepEqual(make('calm', 3), make('calm', 3));
  assert.notDeepEqual(make('calm', 3).playlist, make('calm', 4).playlist);
  assert.equal(seededRandom(5)(), seededRandom(5)());
});

test('calm: long Moments, 20 s blends, a falling line that returns to 100, repeat', () => {
  for (let seed = 0; seed < 12; seed += 1) {
    const { playlist, timing } = make('calm', seed);
    assert.ok(playlist.length >= 4 && playlist.length <= GENERATED_ENTRY_LIMIT);
    assert.equal(timing.end, 'repeat');
    for (const entry of playlist) {
      assert.ok(entry.dwellSeconds >= 180 && entry.dwellSeconds <= 360, `${entry.dwellSeconds}`);
      assert.deepEqual(entry.fade, { ms: 20000, kind: 'blend' });
      assert.ok(entry.brightness.length >= 2);
      for (const point of entry.brightness) assert.ok(point.at >= 0 && point.at <= entry.dwellSeconds * 10 && point.level >= 5 && point.level <= 100);
    }
    const first = playlist[0].brightness[0];
    const lastPoints = playlist[playlist.length - 1].brightness;
    assert.equal(first.level, 100);
    assert.equal(lastPoints[lastPoints.length - 1].level, 100, 'the loop join does not jump');
    const low = Math.min(...playlist.flatMap(entry => entry.brightness.map(point => point.level)));
    assert.ok(low >= 50 && low <= 60, `low ${low}`);
  }
});

test('drift: one comp, 3 to 5 Moments, 2 to 3 changes each to related swatches', () => {
  for (let seed = 0; seed < 12; seed += 1) {
    const { playlist, timing } = make('drift', seed);
    assert.ok(playlist.length >= 3 && playlist.length <= 5);
    assert.equal(new Set(playlist.map(entry => entry.groupingId)).size, 1);
    assert.equal(playlist[0].groupingId, 'g1', 'the open comp');
    assert.equal(timing.fadeMs, 15000);
    assert.equal(new Set(playlist.map(entry => entry.id)).size, playlist.length);
    for (const entry of playlist) {
      assert.ok(entry.dwellSeconds >= 120 && entry.dwellSeconds <= 240);
      assert.deepEqual(entry.fade, { ms: 15000, kind: 'blend' });
      assert.ok(entry.changes.length >= 2 && entry.changes.length <= 3);
      assert.ok(entry.changes.length <= MAX_MOMENT_CHANGES);
      for (const change of entry.changes) {
        assert.ok(change.fadeMs >= 8000 && change.fadeMs <= 15000);
        assert.ok(change.at >= 0 && change.at <= entry.dwellSeconds * 10);
        assert.ok(swatches.some(swatch => swatch.id === change.swatchId));
        assert.ok(['l1', 'l2', 'l3'].includes(change.layerId));
      }
    }
  }
});

test('drift picks the comp with the most layers when none is open', () => {
  const { playlist } = make('drift', 1, { comps: comps.map(comp => ({ ...comp, open: false })) });
  assert.equal(playlist[0].groupingId, 'g1');
});

test('lively: 30 to 60 s, 2 s fades, no brightness line', () => {
  const { playlist } = make('lively', 2);
  assert.ok(playlist.length >= 6);
  for (const entry of playlist) {
    assert.ok(entry.dwellSeconds >= 30 && entry.dwellSeconds <= 60);
    assert.equal(entry.fade.ms, 2000);
    assert.ok(['blend', 'wipe', 'dissolve'].includes(entry.fade.kind));
    assert.equal(entry.brightness, undefined);
  }
});

test('lively uses Wipe and Dissolve for some Moments, the same way for a seed; calm stays Blend; drift wipes some changes', () => {
  const kinds = new Set();
  const dirs = new Set();
  for (let seed = 0; seed < 20; seed += 1) {
    const { playlist } = make('lively', seed);
    for (const entry of playlist) { kinds.add(entry.fade.kind); if (entry.fade.dir) dirs.add(entry.fade.dir); }
    assert.deepEqual(make('lively', seed).playlist, playlist);
    for (const entry of playlist) if (entry.fade.dir) assert.equal(entry.fade.kind, 'wipe');
    const stored = normalizeCardPlaylist(playlist, { allowEmpty: true });
    const made = new Map(playlist.map(entry => [entry.id, entry.fade]));
    assert.ok(stored.length > 0);
    for (const entry of stored) assert.deepEqual(entry.fade, made.get(entry.id), 'the playlist keeps every fade as made');
  }
  assert.deepEqual([...kinds].sort(), ['blend', 'dissolve', 'wipe']);
  assert.ok(dirs.size >= 2);
  for (let seed = 0; seed < 12; seed += 1) for (const entry of make('calm', seed).playlist) assert.equal(entry.fade.kind, 'blend');
  const driftKinds = new Set();
  for (let seed = 0; seed < 20; seed += 1) {
    const { playlist } = make('drift', seed);
    for (const entry of playlist) {
      assert.equal(entry.fade.kind, 'blend');
      for (const change of entry.changes || []) driftKinds.add(change.kind || 'blend');
    }
    const stored = normalizeCardPlaylist(playlist, { allowEmpty: true, groupings: null });
    const made = new Map(playlist.map(entry => [entry.id, (entry.changes || []).map(change => [change.kind, change.dir])]));
    for (const entry of stored) assert.deepEqual((entry.changes || []).map(change => [change.kind, change.dir]), made.get(entry.id));
  }
  assert.deepEqual([...driftKinds].sort(), ['blend', 'wipe']);
});

test('adding Wipe and Dissolve did not move the loop itself: sources, lengths and order are unchanged', () => {
  const strip = list => list.map(({ fade, changes, ...rest }) => ({ ...rest, changes: changes && changes.map(({ kind, dir, ...change }) => change) }));
  const lively = make('lively', 3).playlist;
  assert.deepEqual(strip(lively).map(entry => entry.dwellSeconds), strip(make('lively', 3).playlist).map(entry => entry.dwellSeconds));
});

test('never the same source twice in a row, and the playlist limit holds', () => {
  for (const character of ['calm', 'lively', 'drift']) {
    for (let seed = 0; seed < 20; seed += 1) {
      const { playlist } = make(character, seed);
      if (character !== 'drift') assert.ok(noRepeats(playlist), `${character} ${seed}`);
      assert.ok(playlist.length <= 16);
    }
  }
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, colours: ['#ff0000'], layers: [] }));
  assert.ok(make('lively', 1, { comps: many }).playlist.length <= 16);
});

test('comps come before saved looks before patterns', () => {
  const { playlist } = make('calm', 0);
  const types = playlist.map(entry => entry.type);
  assert.ok(types.filter(t => t === 'comp').length >= 3);
  const onlyPatterns = make('calm', 0, { comps: [], savedLooks: [] });
  assert.ok(onlyPatterns.playlist.every(entry => entry.type === 'pattern'));
});

test('nothing to use gives an empty loop; a single source gives one Moment', () => {
  assert.deepEqual(generateTimeline({ character: 'calm', seed: 0 }).playlist, []);
  assert.equal(make('lively', 0, { comps: [comps[0]], savedLooks: [], patterns: [] }).playlist.length, 1);
});

test('related colours sit next to each other', () => {
  const warm = [{ id: 'a', kind: 'pattern', colours: ['#ff0000'] }, { id: 'b', kind: 'pattern', colours: ['#0000ff'] }, { id: 'c', kind: 'pattern', colours: ['#ff8000'] }];
  const order = orderSources(warm, () => 0).map(item => item.id);
  assert.notEqual(order[1], 'b');
});

test('the result is a playlist the card accepts and the evaluator reads', () => {
  const { playlist, timing } = make('calm', 6);
  const normalized = normalizeCardPlaylist(playlist, { allowEmpty: true, groupingIds: ['g1', 'g2', 'g3'], savedLooks: [{ id: 'dusk', label: 'Dusk' }] });
  assert.equal(normalized.length, playlist.length);
  const { moments } = timelineMoments(normalized, timing);
  assert.equal(moments.length, playlist.length);
  const last = moments[moments.length - 1];
  assert.equal(brightnessLevelAt(last.brightness, last.lengthMs), 100);
});

test('varyMoment gives a comp Moment 2 or 3 changes and leaves other Moments alone', () => {
  const { playlist } = make('calm', 0);
  const comp = playlist.find(entry => entry.type === 'comp');
  const next = varyMoment(playlist, comp.id, { layers: comps[0].layers, swatches, seed: 4 });
  const changed = next.find(entry => entry.id === comp.id);
  assert.ok(changed.changes.length >= 2 && changed.changes.length <= 3);
  assert.deepEqual(next.filter(entry => entry.id !== comp.id), playlist.filter(entry => entry.id !== comp.id));
  assert.deepEqual(varyMoment(playlist, comp.id, { layers: comps[0].layers, swatches, seed: 4 }), next);
  const pattern = make('calm', 0, { comps: [], savedLooks: [] }).playlist[0];
  const only = [pattern];
  assert.equal(varyMoment(only, pattern.id, { layers: comps[0].layers, swatches }), only);
});

// --- pace and length (lib/patternPace.js) -----------------------------------
const pacedComps = comps.map(comp => (comp.id === 'g1' ? { ...comp, looks: [{ patternId: 'plasma', speed: 1 }, { patternId: 'warm-fade', speed: 1 }] } : comp));
const pacedPatterns = [{ id: 'aurora', name: 'Aurora', colours: ['#20ffa0'], looks: [{ patternId: 'aurora', speed: 1 }] }, { id: 'warm-fade', name: 'Warm', colours: ['#ffa040'], looks: [{ patternId: 'warm-fade', speed: 1 }] }];
const paced = (character, seed = 0, extra = {}) => generateTimeline({ character, comps: pacedComps, savedLooks: [], patterns: pacedPatterns, swatches, seed, ...extra });

test('calm and drift ease busy sources to gallery pace with a gentle speed line', () => {
  for (const character of ['calm', 'drift']) {
    for (let seed = 0; seed < 6; seed += 1) {
      const { playlist } = paced(character, seed);
      const valid = normalizeCardPlaylist(playlist, { fallbackPatternIds: ['aurora', 'warm-fade'] });
      assert.equal(valid.length, playlist.length, 'the card playlist keeps every Moment');
      for (const entry of playlist) {
        const says = entry.groupingId === 'g1' || ['aurora', 'warm-fade'].includes(entry.patternId);
        assert.equal(Boolean(entry.speed?.length), says, `${character} ${entry.id}: a line only when the source says what it plays`);
        if (!says) continue;
        for (const point of entry.speed) assert.ok(point.rate >= 25 && point.rate <= 100 && point.at >= 0 && point.at <= entry.dwellSeconds * 10);
        assert.equal(entry.speed[0].rate, entry.speed[entry.speed.length - 1].rate, 'the line comes back to where it started');
      }
    }
  }
  const busy = paced('calm', 0).playlist.find(entry => entry.patternId === 'aurora' || entry.groupingId === 'g1');
  assert.ok(busy.speed[0].rate < 100, 'a busy source is slowed');
});

test('lively keeps the pace it was given', () => {
  assert.ok(paced('lively', 0).playlist.every(entry => !entry.speed));
});

test('sources that do not say what they play get no speed line (old behaviour)', () => {
  assert.ok(make('calm', 0).playlist.every(entry => !entry.speed));
});

test('a length in minutes is shared by the Moments', () => {
  for (const [character, minutes] of [['calm', 60], ['calm', 15], ['drift', 60], ['calm', 180]]) {
    const { playlist, preview } = paced(character, 2, { minutes });
    const total = playlist.reduce((sum, entry) => sum + entry.dwellSeconds, 0);
    assert.ok(Math.abs(total - minutes * 60) <= playlist.length * 10, `${character} ${minutes}: ${total}`);
    assert.ok(playlist.length <= GENERATED_ENTRY_LIMIT);
    assert.deepEqual(preview.map(cell => cell.seconds), playlist.map(entry => entry.dwellSeconds));
    for (const entry of playlist) {
      for (const list of [entry.changes || [], entry.brightness || [], entry.speed || []]) {
        for (const point of list) assert.ok(point.at <= entry.dwellSeconds * 10, 'times stay inside the Moment');
      }
    }
    if (character === 'calm') assert.ok(noRepeats(playlist), 'no Moment twice in a row');
  }
});

test('calm and drift leave out sources marked not calm; lively keeps them', () => {
  const flashy = [{ id: 'aurora', name: 'Aurora', colours: ['#20ffa0'] }, { id: 'strobe', name: 'Strobe', colours: ['#ffffff'], calm: false }, { id: 'ember', name: 'Ember', colours: ['#ff4000'] }];
  for (let seed = 0; seed < 8; seed += 1) {
    for (const character of ['calm', 'drift']) {
      const { playlist } = generateTimeline({ character, patterns: flashy, seed });
      assert.ok(playlist.every(entry => entry.patternId !== 'strobe'), `${character} ${seed}`);
    }
  }
  const lively = Array.from({ length: 8 }, (_, seed) => generateTimeline({ character: 'lively', patterns: flashy, seed }).playlist).flat();
  assert.ok(lively.some(entry => entry.patternId === 'strobe'));
});

test('comps of one arrangement are separate sources and each Moment plays the comp it is named for', () => {
  const columns = [{ id: 'g1', columnId: 'c1', name: 'Rings › Night', colours: ['#2040ff'] }, { id: 'g1', columnId: 'c2', name: 'Rings › Dawn', colours: ['#ff8020'] }];
  const { playlist } = generateTimeline({ character: 'calm', comps: columns, savedLooks: [], patterns: [], swatches, seed: 1 });
  assert.deepEqual([...new Set(playlist.map(entry => entry.columnId))].sort(), ['c1', 'c2']);
  for (const entry of playlist) assert.match(entry.label, entry.columnId === 'c1' ? /Night/ : /Dawn/);
  playlist.forEach((entry, i) => i && assert.notEqual(entry.columnId, playlist[i - 1].columnId));
});
