// Studio's half of the Timeline contract (docs/timeline.md, section 2). The
// worked cases live in timeline.golden.json, which the card firmware is tested
// against too; this file only READS it. To change a number: edit the case in
// scripts/timeline-golden.mjs, run `node scripts/timeline-golden.mjs`, and
// update the firmware in the same change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GOTO_FADE_MS, SHUFFLE_CONSTANTS, brightnessLevelAt, compPlayerLayers, ease8, gotoStateAt, layerTargetAt, lightAmount, momentLayerTimeline,
  momentState, passOrder, shuffleOrder, speedRateAt, timelineMoments, timelineStateAt, warpedMs,
} from './timeline.js';
import { activeGrouping, addLayer, normalizeGroupings, setLayerLook } from './groupings.js';

const golden = JSON.parse(readFileSync(new URL('./timeline.golden.json', import.meta.url), 'utf8'));

test('the golden file carries the constants the card repeats', () => {
  assert.deepEqual(golden.shuffleConstants, SHUFFLE_CONSTANTS);
  assert.ok(golden.states.length >= 40, 'the contract asks for at least 40 worked cases');
});

test('ease: every golden case', () => {
  for (const item of golden.ease) assert.equal(ease8(item.elapsedMs, item.fadeMs), item.expected, `${item.elapsedMs}/${item.fadeMs}`);
});

test('brightness line: every golden case', () => {
  for (const item of golden.brightness) assert.equal(brightnessLevelAt(item.points, item.tMs), item.expected, item.name);
});

test('per-light amounts: every golden case', () => {
  assert.ok(golden.lightAmounts.length > 300);
  for (const item of golden.lightAmounts) assert.equal(lightAmount(item), item.expected, JSON.stringify(item));
});

test('per-light amounts: blend is the eased amount, the ends are exact, a wipe travels', () => {
  assert.equal(lightAmount({ kind: 'blend', e: 77, i: 3, n: 9 }), 77);
  for (const kind of ['wipe', 'dissolve']) {
    for (const dir of ['forward', 'back', 'out', 'in']) {
      for (let i = 0; i < 41; i += 1) {
        assert.equal(lightAmount({ kind, dir, e: 0, i, n: 41 }), 0);
        assert.equal(lightAmount({ kind, dir, e: 255, i, n: 41 }), 255);
      }
    }
  }
  const forward = Array.from({ length: 41 }, (_, i) => lightAmount({ kind: 'wipe', dir: 'forward', e: 128, i, n: 41 }));
  for (let i = 1; i < 41; i += 1) assert.ok(forward[i] <= forward[i - 1], 'a forward wipe reaches the first lights first');
  assert.ok(forward[0] === 255 && forward[40] === 0);
});

test('speed line: every golden case', () => {
  for (const item of golden.speed) {
    assert.equal(speedRateAt(item.points, item.tMs), item.rate, item.name);
    assert.equal(warpedMs(item.points, item.tMs), item.clockMs, item.name);
  }
});

test('speed line: with no points time is not warped, and the clock never runs backwards', () => {
  assert.equal(warpedMs([], 12345), 12345);
  const points = [{ atMs: 0, rate: 400 }, { atMs: 3000, rate: 25 }, { atMs: 9000, rate: 300 }];
  let last = -1;
  for (let t = 0; t <= 12000; t += 250) {
    const now = warpedMs(points, t);
    assert.ok(now >= last);
    last = now;
  }
});

test('speed line: pattern time never goes back over every ms of a falling, a rising and a multi-point line', () => {
  const lines = [
    [{ atMs: 0, rate: 400 }, { atMs: 3000, rate: 25 }],
    [{ atMs: 0, rate: 25 }, { atMs: 3000, rate: 400 }],
    [{ atMs: 500, rate: 300 }, { atMs: 1700, rate: 40 }, { atMs: 2900, rate: 400 }, { atMs: 4100, rate: 25 }, { atMs: 5000, rate: 100 }],
  ];
  for (const points of lines) {
    let last = warpedMs(points, 0);
    const end = points[points.length - 1].atMs + 1000;
    for (let t = 1; t <= end; t += 1) {
      const now = warpedMs(points, t);
      assert.ok(now >= last, `${JSON.stringify(points)} at ${t}: ${now} < ${last}`);
      last = now;
    }
  }
});

test('speed line: an hour-long falling Moment needs more than 2^53 inside and still matches BigInt', () => {
  const points = [{ atMs: 0, rate: 400 }, { atMs: 3600000, rate: 25 }];
  const independent = (t) => {
    const x = BigInt(t);
    const L = 3600000n;
    return Number((x * (2n * 400n * L + (25n - 400n) * x)) / (200n * L));
  };
  for (const t of [1, 1800000, 3599998, 3599999]) assert.equal(warpedMs(points, t), independent(t), `t ${t}`);
  assert.equal(warpedMs(points, 3599999), 7649999);
  assert.equal(warpedMs(points, 3600000), 7650000);
});

test('shuffle: every golden order and walk', () => {
  for (const item of golden.shuffle) {
    assert.deepEqual(shuffleOrder(item.count, item.passIndex, item.seed, item.lastOfPreviousPass), item.expected, JSON.stringify(item));
  }
  for (const walk of golden.shuffleWalks) {
    walk.orders.forEach((order, pass) => assert.deepEqual(passOrder(walk.count, pass, { end: 'shuffle', seed: walk.seed }), order));
  }
});

test('Moments from a playlist: every golden case', () => {
  for (const item of golden.momentsFromPlaylist) {
    const built = timelineMoments(item.playlist, item.timing);
    assert.deepEqual({
      lengthMs: built.lengthMs, end: built.end,
      moments: built.moments.map(({ id, startMs, lengthMs, fadeMs, fadeKind, fadeDir, speed, changes }) => ({
        id, startMs, lengthMs, fadeMs, fadeKind, fadeDir, speed,
        changes: changes.map(({ id: changeId, atMs, layerId, swatchId, fadeMs: changeFade, kind, dir }) => ({ id: changeId, atMs, layerId, swatchId, fadeMs: changeFade, kind, dir })),
      })),
    }, item.expected, item.name);
  }
});

test('timeline state: every golden case', () => {
  for (const item of golden.states) {
    const actual = item.goto
      ? gotoStateAt(item.moments, item.goto.to, item.goto.from, item.goto.elapsedMs)
      : timelineStateAt(item.moments, item.tMs, { end: item.end, seed: item.seed });
    assert.deepEqual(actual, item.expected, item.name);
  }
});

test('every golden case name is its own', () => {
  const names = golden.states.map(item => item.name);
  assert.equal(new Set(names).size, names.length);
});

// --- things the golden file cannot say in one line --------------------------

test('a playlist becomes Moments in play order, in seconds, with converted tenths', () => {
  const built = timelineMoments([
    { id: 'a', label: 'A', type: 'pattern', enabled: true, dwellSeconds: 20, brightness: [{ at: 0, level: 100 }, { at: 100, level: 40 }] },
    { id: 'off', type: 'pattern', enabled: false, dwellSeconds: 5 },
    { id: 'b', label: 'B', type: 'comp', groupingId: 'g1', enabled: true, dwellSeconds: 15, changes: [{ id: 'c1', at: 25, layerId: 'l1', swatchId: 'gold', fadeMs: 800 }] },
  ], { fadeMs: 3000 });
  assert.deepEqual(built.moments.map(m => [m.id, m.startSeconds, m.seconds]), [['a', 0, 20], ['b', 20, 15]]);
  assert.equal(built.lengthSeconds, 35);
  assert.deepEqual(built.moments[0].brightness, [{ atMs: 0, level: 100 }, { atMs: 10000, level: 40 }]);
  assert.deepEqual(built.moments[1].changes, [{ id: 'c1', atMs: 2500, layerId: 'l1', swatchId: 'gold', fadeMs: 800, kind: 'blend', dir: 'forward' }]);
  assert.deepEqual(built.moments[0].speed, []);
  assert.equal(built.moments[1].fadeMs, 3000);
  assert.equal(built.end, 'repeat');
  assert.equal(timelineMoments([], {}).lengthMs, 0);
  assert.equal(timelineStateAt([], 5), null);
});

test('a comp Moment learns its player layers from the arrangement', () => {
  let state = normalizeGroupings(null, [{ id: 'a', pixelCount: 3 }, { id: 'b', pixelCount: 3 }]);
  const gid = activeGrouping(state).id;
  state = addLayer(state, gid, { name: 'Top', refs: ['strip:a'] }).state;
  state = addLayer(state, gid, { name: 'Bottom', refs: ['strip:b'] }).state;
  const [top] = activeGrouping(state).layers;
  state = setLayerLook(state, gid, top.id, 'aurora');
  const layers = compPlayerLayers(state, gid);
  assert.deepEqual(layers.map(l => l.swatchId), ['aurora', null]);
  assert.deepEqual(compPlayerLayers(null, gid), []);
});

test('layer timelines: a change at 0 replaces the start target, later ones follow on', () => {
  const m = { layers: [{ layerId: 'l', swatchId: 'red' }], fadeMs: 2000, type: 'comp', groupingId: 'g', changes: [
    { atMs: 0, layerId: 'l', swatchId: 'gold', fadeMs: 1 }, { atMs: 1000, layerId: 'l', swatchId: 'teal', fadeMs: 500 }], lengthMs: 5000, brightness: [] };
  assert.deepEqual(momentLayerTimeline(m).l, [
    { atMs: 0, fadeMs: 2000, kind: 'blend', dir: 'forward', from: null, target: 'gold' },
    { atMs: 1000, fadeMs: 500, kind: 'blend', dir: 'forward', from: 'gold', target: 'teal' }]);
  assert.equal(layerTargetAt(m, 'l', 999), 'gold');
  assert.equal(layerTargetAt(m, 'l', 1000), 'teal');
  assert.equal(layerTargetAt(m, 'nope', 0), null);
});

test('the Moment fade is the contract smoothstep, never above its Moment, 255 at the end', () => {
  for (const fade of [1, 7, 1000, 60000]) {
    let last = -1;
    for (let t = 0; t <= fade; t += Math.max(1, Math.floor(fade / 50))) {
      const e = ease8(t, fade);
      assert.ok(e >= last && e <= 255);
      last = e;
    }
    assert.equal(ease8(fade, fade), 255);
  }
  assert.equal(GOTO_FADE_MS, 1000);
});

test('evaluating is repeatable and does not touch its input', () => {
  const moments = golden.states[0].moments;
  const before = JSON.stringify(moments);
  const a = timelineStateAt(moments, 12345);
  const b = timelineStateAt(moments, 12345);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(moments), before);
  assert.deepEqual(momentState(moments, 0, 0), momentState(moments, 0, 0));
});
