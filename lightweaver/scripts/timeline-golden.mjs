// Writes src/lib/timeline.golden.json, the worked cases shared by the Studio
// evaluator (src/lib/timeline.js) and the card firmware (docs/timeline.md).
//
//   node scripts/timeline-golden.mjs          rewrite the file
//   node scripts/timeline-golden.mjs --check  fail if the file is out of date
//
// The test (src/lib/timeline.test.js) only READS the file. Each case below that
// has a `check` also carries a value worked out by hand from the contract; this
// script refuses to write unless the evaluator agrees with it, so the file is
// never just the evaluator's own opinion of itself. Cases without `check`
// are regression cases for the shape of the answer.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  SHUFFLE_CONSTANTS, brightnessLevelAt, ease8, gotoStateAt, lightAmount, passOrder, speedRateAt, warpedMs, shuffleOrder, timelineMoments, timelineStateAt,
} from '../src/lib/timeline.js';

const path = new URL('../src/lib/timeline.golden.json', import.meta.url);

// A Moment as the evaluator reads it (times in ms, fade already clamped).
const moment = (id, o = {}) => ({
  id,
  type: o.type || 'pattern',
  ...(o.type === 'comp' ? { groupingId: o.groupingId || 'g1' } : {}),
  lengthMs: (o.seconds ?? 10) * 1000,
  fadeMs: o.kind === 'cut' ? 0 : (o.fadeMs ?? 1000),
  fadeKind: o.kind || 'blend',
  fadeDir: o.dir || 'forward',
  layers: (o.layers || []).map(([layerId, swatchId]) => ({ layerId, swatchId })),
  changes: (o.changes || []).map(([atMs, layerId, swatchId, fadeMs, kind, dir], index) => ({ id: `c${index + 1}`, atMs, layerId, swatchId, fadeMs, kind: kind || 'blend', dir: dir || 'forward' })),
  brightness: (o.brightness || []).map(([atMs, level]) => ({ atMs, level })),
  speed: (o.speed || []).map(([atMs, rate]) => ({ atMs, rate })),
});
const comp = (id, o = {}) => moment(id, { ...o, type: 'comp' });

const subset = (actual, wanted, where = 'state') => {
  for (const [key, value] of Object.entries(wanted)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) subset(actual[key], value, `${where}.${key}`);
    else assert.deepEqual(actual[key], value, `${where}.${key}`);
  }
};

// --- ease -------------------------------------------------------------------
const easeCases = [
  [0, 1000, 0], [250, 1000, 39], [500, 1000, 126], [750, 1000, 214], [1000, 1000, 255], [5000, 1000, 255],
  [-10, 1000, 0], [123, 0, 255], [0, 0, 255], [30000, 60000, 126], [1, 60000, 0], [3999, 4000, 255 - 0],
].map(([elapsedMs, fadeMs, hand]) => ({ elapsedMs, fadeMs, hand }));
// The last one is not hand-worked: 3999 of 4000 is progress 254.93 -> 254.
easeCases[easeCases.length - 1].hand = null;
const ease = easeCases.map(({ elapsedMs, fadeMs, hand }) => {
  const expected = ease8(elapsedMs, fadeMs);
  if (hand !== null) assert.equal(expected, hand, `ease ${elapsedMs}/${fadeMs}`);
  return { elapsedMs, fadeMs, expected };
});

// --- brightness -------------------------------------------------------------
const P = (...pairs) => pairs.map(([atMs, level]) => ({ atMs, level }));
const brightnessCases = [
  ['no points is full', [], 4000, 100],
  ['before the first point', P([2000, 60], [6000, 20]), 500, 60],
  ['after the last point', P([2000, 60], [6000, 20]), 9000, 20],
  ['on a point', P([2000, 60], [6000, 20]), 2000, 60],
  ['rising line', P([0, 50], [3000, 100]), 1000, 66],
  ['falling line, exact', P([0, 100], [10000, 40]), 5000, 70],
  ['falling line truncates toward zero', P([0, 100], [7000, 40]), 1000, 92],
  ['three points, second segment', P([0, 100], [4000, 40], [8000, 80]), 6000, 60],
  ['a single point holds everywhere', P([1000, 30]), 5000, 30],
  ['flat then falling, half a step truncates toward zero', P([0, 100], [2000, 100], [4000, 5]), 3000, 53],
].map(([name, points, tMs, hand]) => {
  const expected = brightnessLevelAt(points, tMs);
  assert.equal(expected, hand, name);
  return { name, points, tMs, expected };
});

// --- shuffle ----------------------------------------------------------------
const shuffleCases = [
  [1, 0, 1, -1], [2, 0, 1, -1], [2, 1, 1, 0], [3, 0, 1, -1], [4, 0, 1, -1], [4, 1, 1, 2], [4, 2, 1, 0], [5, 0, 7, -1], [5, 3, 7, 4],
  [6, 0, 123456789, -1], [8, 5, 4000000000, 3],
].map(([count, passIndex, seed, lastOfPreviousPass]) => {
  const expected = shuffleOrder(count, passIndex, seed, lastOfPreviousPass);
  assert.deepEqual([...expected].sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i), 'a permutation');
  if (count > 1 && lastOfPreviousPass >= 0) assert.notEqual(expected[0], lastOfPreviousPass, 'never repeats the last Moment');
  return { count, passIndex, seed, lastOfPreviousPass, expected };
});
const shuffleWalks = [{ count: 4, seed: 1, passes: 6 }, { count: 3, seed: 99, passes: 6 }].map(({ count, seed, passes }) => ({
  count, seed, orders: Array.from({ length: passes }, (_, pass) => passOrder(count, pass, { end: 'shuffle', seed })),
}));
for (const walk of shuffleWalks) {
  walk.orders.slice(1).forEach((order, i) => assert.notEqual(order[0], walk.orders[i][walk.count - 1]));
}

// --- per-light amounts (Wipe and Dissolve) ----------------------------------
// Hand-worked rows, front = floor(e * 319 / 255).
const lightHand = {
  // e 128: front 160. n 41, i 20: u = 127, k = 127, 33 * 255 / 64 = 131.
  'wipe forward e128 i20 n41': 131,
  'wipe forward e0 i0 n41': 0,
  'wipe forward e255 i40 n41': 255,
  // n 1: u 0, k 0 forward, front 160 clears S: 255.
  'wipe forward e128 i0 n1': 255,
  // n 2, i 1 is u 255: forward k 255 > front 160 so 0; back k 0 so 255.
  'wipe forward e128 i1 n2': 0,
  'wipe back e128 i1 n2': 255,
  // out (from the middle): middle u 127 gives k 1, so 255; the end u 255 gives k 255, so 0.
  'wipe out e128 i20 n41': 255,
  'wipe out e128 i40 n41': 0,
  // in (from the ends): the end k 0, so 255; the middle k 254, so 0.
  'wipe in e128 i40 n41': 255,
  'wipe in e128 i20 n41': 0,
};
const lightCases = [];
for (const [kind, dir] of [['wipe', 'forward'], ['wipe', 'back'], ['wipe', 'out'], ['wipe', 'in'], ['dissolve', 'forward']]) {
  for (const n of [1, 2, 41]) {
    for (const e of [0, 1, 64, 128, 200, 254, 255]) {
      for (const i of n === 41 ? [0, 1, 10, 20, 21, 39, 40] : Array.from({ length: n }, (_, index) => index)) {
        const expected = lightAmount({ kind, dir, e, i, n });
        const hand = lightHand[`${kind} ${dir} e${e} i${i} n${n}`];
        if (hand !== undefined) assert.equal(expected, hand, `${kind} ${dir} e${e} i${i} n${n}`);
        if (e === 0) assert.equal(expected, 0, 'e 0 shows nothing of the new picture');
        if (e === 255) assert.equal(expected, 255, 'e 255 shows all of it');
        lightCases.push({ kind, dir, e, i, n, expected });
      }
    }
  }
}
// The dissolve key, worked with BigInt: k = ((i + 1) * 2654435761 mod 2^32) >>> 24.
for (let i = 0; i < 41; i += 1) {
  const k = Number((((BigInt(i) + 1n) * 2654435761n) % 4294967296n) >> 24n);
  const front = Math.floor((128 * 319) / 255);
  assert.equal(lightAmount({ kind: 'dissolve', e: 128, i, n: 41 }), Math.floor((Math.max(0, Math.min(64, front - k)) * 255) / 64), `dissolve key ${i}`);
}
assert.equal(Number(((1n * 2654435761n) % 4294967296n) >> 24n), 158);

// --- speed line --------------------------------------------------------------
const SP = (...pairs) => pairs.map(([atMs, rate]) => ({ atMs, rate }));
const speedCases = [
  // [name, points, tMs, hand rate, hand clock]
  ['no points is 100', [], 4000, 100, 4000],
  ['one point holds everywhere', SP([2000, 200]), 5000, 200, 10000],
  ['one point, before it', SP([2000, 200]), 500, 200, 1000],
  ['two points, a line between', SP([0, 100], [10000, 200]), 5000, 150, 6250],
  ['two points, the whole way', SP([0, 100], [10000, 200]), 10000, 200, 15000],
  ['after the last point', SP([0, 100], [10000, 200]), 14000, 200, 23000],
  ['before the first point', SP([2000, 50], [6000, 400]), 1000, 50, 500],
  // [0,2000] 100..50: 1500; [2000,4000] 50..400: 4500; [4000,6000] 400..250: 6500.
  ['several points', SP([0, 100], [2000, 50], [4000, 400], [8000, 100]), 6000, 250, 12500],
  ['rate truncates toward zero', SP([0, 100], [3000, 25]), 1000, 75, 875],
  ['a long Moment', SP([0, 25], [3600000, 400]), 3600000, 400, 7650000],
  ['a point at the end of the Moment', SP([1000, 400]), 1000, 400, 4000],
  ['t of 0', SP([0, 300], [5000, 25]), 0, 300, 0],
  // A falling line at consecutive ms: the old rule (a trapezoid to the
  // truncated rate at t) gave 2728 then 2727 here, so pattern time stepped
  // back. The exact integral, floored: 775 * (2*400*3000 - 375*775) / 600000
  // = 2724.6 and 776 * (2*400*3000 - 375*776) / 600000 = 2727.6.
  ['a falling line at one ms', SP([0, 400], [3000, 25]), 775, 304, 2724],
  ['a falling line at the next ms', SP([0, 400], [3000, 25]), 776, 303, 2727],
  // 3599999 * (2*400*3600000 - 375*3599999) / (200*3600000), past 2^53 inside.
  ['a long falling Moment, one ms before the end', SP([0, 400], [3600000, 25]), 3599999, 26, 7649999],
].map(([name, points, tMs, handRate, handClock]) => {
  const rate = speedRateAt(points, tMs);
  const clockMs = warpedMs(points, tMs);
  assert.equal(rate, handRate, `${name}: rate`);
  assert.equal(clockMs, handClock, `${name}: clock`);
  return { name, points, tMs, rate, clockMs };
});

// --- Moments from a playlist ------------------------------------------------
const entry = (id, o = {}) => ({ id, label: id, type: o.type || 'pattern', enabled: o.enabled !== false, dwellSeconds: o.seconds ?? 10, ...(o.fade ? { fade: o.fade } : {}), ...o.extra });
const momentCases = [
  { name: 'a fade longer than its Moment is clamped when played',
    playlist: [entry('a', { seconds: 5, fade: { ms: 20000, kind: 'blend' } })], timing: { fadeMs: 1500 },
    hand: [{ id: 'a', fadeMs: 5000, fadeKind: 'blend' }] },
  { name: 'no fade of its own uses the playlist fade, as a blend',
    playlist: [entry('a', { seconds: 30 })], timing: { fadeMs: 2200 },
    hand: [{ id: 'a', fadeMs: 2200, fadeKind: 'blend' }] },
  { name: 'a cut plays as 0 ms and a disabled entry is not a Moment',
    playlist: [entry('a', { fade: { ms: 3000, kind: 'cut' } }), entry('off', { enabled: false }), entry('b', { seconds: 20 })], timing: { fadeMs: 1000, end: 'hold' },
    hand: [{ id: 'a', fadeMs: 0, fadeKind: 'cut', startMs: 0 }, { id: 'b', fadeMs: 1000, startMs: 10000 }] },
  { name: 'wipe and dissolve keep their kind, a wipe its direction; other kinds drop a direction',
    playlist: [entry('a', { fade: { ms: 2000, kind: 'wipe', dir: 'out' } }), entry('b', { fade: { ms: 2000, kind: 'dissolve', dir: 'back' } }), entry('c', { fade: { ms: 2000, kind: 'blend', dir: 'in' } })], timing: { fadeMs: 1000 },
    hand: [{ id: 'a', fadeKind: 'wipe', fadeDir: 'out' }, { id: 'b', fadeKind: 'dissolve', fadeDir: 'forward' }, { id: 'c', fadeKind: 'blend', fadeDir: 'forward' }] },
  { name: 'speed points become milliseconds and changes keep their kind',
    playlist: [entry('a', { type: 'comp', extra: { speed: [{ at: 20, rate: 50 }, { at: 100, rate: 200 }], changes: [{ id: 'c1', at: 10, layerId: 'top', swatchId: 'gold', fadeMs: 1000, kind: 'wipe', dir: 'in' }, { id: 'c2', at: 30, layerId: 'top', swatchId: 'red', fadeMs: 1000, kind: 'dissolve', dir: 'in' }] } })], timing: { fadeMs: 1000 },
    hand: [{ id: 'a', speed: [{ atMs: 2000, rate: 50 }, { atMs: 10000, rate: 200 }]}] },
].map(({ name, playlist, timing, hand }) => {
  const built = timelineMoments(playlist, timing);
  const expected = { lengthMs: built.lengthMs, end: built.end, moments: built.moments.map(({ id, startMs, lengthMs, fadeMs, fadeKind, fadeDir, speed, changes }) => ({
    id, startMs, lengthMs, fadeMs, fadeKind, fadeDir, speed, changes: changes.map(({ id: changeId, atMs, layerId, swatchId, fadeMs: changeFade, kind, dir }) => ({ id: changeId, atMs, layerId, swatchId, fadeMs: changeFade, kind, dir })),
  })) };
  hand.forEach((wanted, i) => subset(expected.moments[i], wanted, name));
  if (name.startsWith('speed points')) assert.deepEqual(expected.moments[0].changes.map(({ kind, dir }) => ({ kind, dir })), [{ kind: 'wipe', dir: 'in' }, { kind: 'dissolve', dir: 'forward' }]);
  return { name, playlist, timing, expected };
});

// --- states -----------------------------------------------------------------
const rings = [['top', 'red'], ['bottom', 'blue']];
const states = [];
const at = (name, moments, tMs, options = {}, check = null) => states.push({ name, moments, end: options.end || 'repeat', seed: options.seed ?? 1, tMs, check });
const jump = (name, moments, to, from, elapsedMs, check = null) => states.push({ name, moments, goto: { to, from, elapsedMs }, check });

const pa = moment('a', { seconds: 10, fadeMs: 1000 });
const pb = moment('b', { seconds: 10, fadeMs: 1000 });
const pc = moment('c', { seconds: 8, fadeMs: 2000 });
at('first Moment starts with nothing to fade from', [pa, pb], 0, {}, { mode: 'steady', outgoingIndex: -1, pictureAmount: 255, brightnessLevel: 100 });
at('held mix starts at nothing of the new picture', [pa, pb], 10000, {}, { index: 1, mode: 'held', pictureAmount: 0, outgoingIndex: 0, outgoingLocalMs: 10000 });
at('held mix a quarter in', [pa, pb], 10250, {}, { mode: 'held', pictureAmount: 39 });
at('held mix half way', [pa, pb], 10500, {}, { mode: 'held', pictureAmount: 126 });
at('held mix three quarters in', [pa, pb], 10750, {}, { mode: 'held', pictureAmount: 214 });
at('held mix done', [pa, pb], 11000, {}, { mode: 'steady', pictureAmount: 255 });
at('held mix, fade clamped to a short Moment', [pa, moment('short', { seconds: 4, fadeMs: 4000 })], 12000, {}, { mode: 'held', pictureAmount: 126 });
at('a recording is held under the next look', [moment('rec', { type: 'sequence' }), comp('c1', { layers: rings })], 10500, {}, { mode: 'held', pictureAmount: 126, sameComp: false });
at('two different comps are a held mix', [comp('c1', { groupingId: 'g1', layers: rings }), comp('c2', { groupingId: 'g2', layers: rings })], 10500, {}, { mode: 'held', sameComp: false });
at('a held mix starts the incoming layers with nothing to mix from', [comp('c1', { groupingId: 'g1', layers: rings }), comp('c2', { groupingId: 'g2', layers: [['top', 'gold']] })], 10500, {}, { layers: { top: { swatchId: 'gold', fromSwatchId: null, amount: 255 } } });

const same1 = comp('s1', { layers: rings });
const same2 = comp('s2', { layers: [['top', 'red'], ['bottom', 'green']] });
at('same comp: an unchanged layer is left alone, a differing layer mixes', [same1, same2], 10500, {},
  { mode: 'layers', sameComp: true, layers: { top: { swatchId: 'red', fromSwatchId: null, amount: 255 }, bottom: { swatchId: 'green', fromSwatchId: 'blue', amount: 126 } } });
at('same comp: the mix is finished after the fade', [same1, same2], 11000, {}, { mode: 'steady', layers: { bottom: { swatchId: 'green', fromSwatchId: null, amount: 255 } } });
at('same comp: the mix starts at the old swatch', [same1, same2], 10000, {}, { layers: { bottom: { swatchId: 'green', fromSwatchId: 'blue', amount: 0 } } });
at('same comp: a change at 0 is part of the start', [same1, comp('s3', { layers: rings, changes: [[0, 'top', 'gold', 9999]] })], 10500, {},
  { layers: { top: { swatchId: 'gold', fromSwatchId: 'red', amount: 126 } } });
at('same comp: a change during the Moment fade takes over from the fade', [same1, comp('s4', { fadeMs: 4000, layers: [['top', 'teal'], ['bottom', 'blue']], changes: [[500, 'top', 'gold', 2000]] })], 11000, {},
  { mode: 'layers', layers: { top: { swatchId: 'gold', fromSwatchId: 'teal', amount: 39 } } });
at('two changes: the older one finishes at once when the newer starts', [comp('s5', { layers: rings, changes: [[1000, 'top', 'gold', 5000], [2000, 'top', 'teal', 1000]] })], 2500, {},
  { layers: { top: { swatchId: 'teal', fromSwatchId: 'gold', amount: 126 } } });
at('a change before it starts changes nothing yet', [comp('s6', { layers: rings, changes: [[3000, 'top', 'gold', 1000]] })], 2999, {}, { layers: { top: { swatchId: 'red', fromSwatchId: null, amount: 255 } } });
at('a change half way through its own fade', [comp('s6', { layers: rings, changes: [[3000, 'top', 'gold', 1000]] })], 3500, {}, { layers: { top: { swatchId: 'gold', fromSwatchId: 'red', amount: 126 } } });
at('a change with no fade is at once', [comp('s7', { layers: rings, changes: [[3000, 'top', 'gold', 0]] })], 3000, {}, { layers: { top: { swatchId: 'gold', fromSwatchId: null, amount: 255 } } });
at('a change to the swatch already showing mixes nothing', [comp('s8', { layers: rings, changes: [[3000, 'top', 'red', 1000]] })], 3500, {}, { layers: { top: { swatchId: 'red', fromSwatchId: null, amount: 255 } } });
at('a change finished is simply the swatch', [comp('s6', { layers: rings, changes: [[3000, 'top', 'gold', 1000]] })], 9000, {}, { layers: { top: { swatchId: 'gold', fromSwatchId: null, amount: 255 } } });
at('layers change independently', [comp('s9', { layers: rings, changes: [[1000, 'top', 'gold', 2000], [2000, 'bottom', 'teal', 2000]] })], 3000, {}, { layers: { top: { swatchId: 'gold', fromSwatchId: null, amount: 255 }, bottom: { swatchId: 'teal', fromSwatchId: 'blue', amount: 126 } } });
at('same comp: the next Moment mixes from where the layer ended up', [comp('s10', { layers: rings, changes: [[1000, 'top', 'gold', 500]] }), comp('s11', { layers: rings })], 10500, {},
  { layers: { top: { swatchId: 'red', fromSwatchId: 'gold', amount: 126 } } });

const dkA = comp('dkA', { groupingId: 'g1', layers: rings });
const dkB = comp('dkB', { groupingId: 'g2', layers: rings, fadeMs: 4000, kind: 'dark' });
at('through dark: first quarter the outgoing look keeps playing and dims', [dkA, dkB], 11000, {}, { mode: 'dark', showing: 'out', darkScale: 129, outgoingLocalMs: 11000 });
at('through dark: at the half the look swaps', [dkA, dkB], 12000, {}, { mode: 'dark', showing: 'in', darkScale: 0 });
at('through dark: second half comes up', [dkA, dkB], 13000, {}, { showing: 'in', darkScale: 126 });
at('through dark: nearly done', [dkA, dkB], 13999, {}, { mode: 'dark', showing: 'in' });
at('through dark: done', [dkA, dkB], 14000, {}, { mode: 'steady', darkScale: 255 });
at('through dark: the very start is the outgoing look in full', [dkA, dkB], 10000, {}, { mode: 'dark', showing: 'out', darkScale: 255 });
at('through dark on the same comp does not mix layers', [dkA, comp('dkC', { groupingId: 'g1', layers: [['top', 'gold'], ['bottom', 'blue']], fadeMs: 4000, kind: 'dark' })], 13000, {},
  { mode: 'dark', sameComp: true, layers: { top: { swatchId: 'gold', fromSwatchId: null, amount: 255 } } });
at('cut: the new look is there at once', [pa, moment('cutB', { kind: 'cut', brightness: [[0, 50]] })], 10000, {}, { mode: 'steady', showing: 'in', darkScale: 255, pictureAmount: 255, brightnessLevel: 50 });
at('cut on the same comp starts the layers fresh', [same1, comp('cutC', { kind: 'cut', layers: [['top', 'red'], ['bottom', 'green']] })], 10000, {}, { layers: { bottom: { swatchId: 'green', fromSwatchId: null, amount: 255 } } });

const levelA = moment('la', { brightness: [[0, 100], [10000, 40]] });
const levelB = moment('lb', { brightness: [[0, 100]] });
at('brightness line inside a Moment', [levelA, levelB], 5000, {}, { brightnessLevel: 70 });
at('brightness across the join falls to the new level', [levelB, moment('lc', { brightness: [[0, 40]] })], 10500, {}, { brightnessLevel: 71 });
at('brightness across the join rises to the new level', [levelA, levelB], 10500, {}, { brightnessLevel: 69 });
at('brightness settles after the fade', [levelA, levelB], 11000, {}, { brightnessLevel: 100 });
at('brightness steps with a dark fade at the half', [levelA, moment('ld', { kind: 'dark', fadeMs: 4000, brightness: [[0, 100]] })], 11000, {}, { brightnessLevel: 40 });
at('brightness through dark: second half uses the new level', [levelA, moment('ld', { kind: 'dark', fadeMs: 4000, brightness: [[0, 100]] })], 12500, {}, { brightnessLevel: 100 });

const wrapA = moment('wa', { seconds: 6, fadeMs: 3000, layers: [] });
const wrapB = moment('wb', { seconds: 4, fadeMs: 500 });
at('repeat: the loop wraps and the first Moment fades in with its own fade', [wrapA, wrapB], 11500, {}, { index: 0, pass: 1, outgoingIndex: 1, mode: 'held', pictureAmount: 126 });
at('repeat: a later pass', [wrapA, wrapB], 40000, {}, { pass: 4, index: 0, localMs: 0 });
at('repeat: the second Moment keeps its own fade', [wrapA, wrapB], 6250, {}, { index: 1, pictureAmount: 126 });
at('repeat of one comp Moment fades from itself', [comp('only', { layers: rings, changes: [[1000, 'top', 'gold', 500]], seconds: 5, fadeMs: 1000 })], 5500, {},
  { index: 0, pass: 1, mode: 'layers', layers: { top: { swatchId: 'red', fromSwatchId: 'gold', amount: 126 } } });
at('hold: before the end it plays as usual', [pa, pb], 15000, { end: 'hold' }, { index: 1, localMs: 5000, mode: 'steady' });
at('hold: at the end the last Moment stays with its timer stopped', [pa, pb], 20000, { end: 'hold' }, { index: 1, localMs: 10000, pass: 0 });
at('hold: long after the end', [pa, pb], 9999999, { end: 'hold' }, { index: 1, localMs: 10000, pass: 0, mode: 'steady' });
at('hold: the first start has nothing to fade from', [pa, pb], 0, { end: 'hold' }, { outgoingIndex: -1 });

const sh = ['m0', 'm1', 'm2', 'm3'].map((id, i) => moment(id, { seconds: 5 + i, fadeMs: 1000 }));
at('shuffle: the first pass is a shuffled order', sh, 0, { end: 'shuffle', seed: 1 });
at('shuffle: second Moment of the first pass', sh, 5500, { end: 'shuffle', seed: 1 });
at('shuffle: start of the second pass fades from the last of the first', sh, 26000, { end: 'shuffle', seed: 1 });
at('shuffle: a different seed', sh, 6500, { end: 'shuffle', seed: 42 });
at('shuffle: pass 4', sh, 5 * 26000 + 7000, { end: 'shuffle', seed: 1 });

const gotoMoments = [comp('g0', { layers: rings, changes: [[2000, 'top', 'gold', 500]], seconds: 10 }), moment('g1', { seconds: 10, fadeMs: 4000, kind: 'dark' }), comp('g2', { layers: [['top', 'teal'], ['bottom', 'blue']], seconds: 10, fadeMs: 9000 })];
jump('goto: a different look blends over 1000 ms whatever its own fade', gotoMoments, 1, { index: 0, localMs: 7000 }, 500, { mode: 'held', pictureAmount: 126, outgoingLocalMs: 7000 });
jump('goto: from its own beginning', gotoMoments, 1, { index: 0, localMs: 7000 }, 0, { mode: 'held', pictureAmount: 0, localMs: 0 });
jump('goto: done after 1000 ms', gotoMoments, 1, { index: 0, localMs: 7000 }, 1000, { mode: 'steady', pictureAmount: 255 });
jump('goto: the same comp mixes layers from what each layer had reached', gotoMoments.slice(0, 1).concat([comp('g3', { layers: [['top', 'red'], ['bottom', 'blue']], fadeMs: 9000 })]), 1, { index: 0, localMs: 7000 }, 500,
  { mode: 'layers', layers: { top: { swatchId: 'red', fromSwatchId: 'gold', amount: 126 } } });
jump('goto: a layer that had not changed yet is not mixed', gotoMoments.slice(0, 1).concat([comp('g3', { layers: [['top', 'red'], ['bottom', 'blue']], fadeMs: 9000 })]), 1, { index: 0, localMs: 1000 }, 500,
  { layers: { top: { swatchId: 'red', fromSwatchId: null, amount: 255 } } });
jump('goto: brightness mixes from the level it was at', [moment('b0', { brightness: [[0, 100], [10000, 40]] }), moment('b1', { brightness: [[0, 100]] })], 1, { index: 0, localMs: 10000 }, 500, { brightnessLevel: 69 });
// A second skip while the first fade still runs: the lights were at 70 (half
// way from b0's 40 to b1's 100), so the next fade moves on from 70, not from
// b1's own 100. 70 + trunc((40 - 70) * e(0) / 255) = 70 at the press.
const skipTwice = [moment('b0', { brightness: [[0, 100], [10000, 40]] }), moment('b1', { brightness: [[0, 100]] }), moment('b2', { brightness: [[0, 40]] })];
jump('goto: a second skip during a fade starts from the level the lights were at', skipTwice, 2, { index: 1, localMs: 400, level: 70 }, 0, { brightnessLevel: 70 });
jump('goto: a second skip during a fade reaches the new level', skipTwice, 2, { index: 1, localMs: 400, level: 70 }, 500, { brightnessLevel: 70 + Math.trunc(((40 - 70) * 126) / 255) });

// Wipe and Dissolve are Blend with a per-light amount, so the state carries the
// same eased amount (126 at half) and the kind and direction the card needs.
const wA = moment('wA', { seconds: 10 });
const wB = moment('wB', { seconds: 10, fadeMs: 1000, kind: 'wipe', dir: 'out' });
at('wipe: a held picture mixes by the eased amount and names the wipe', [wA, wB], 10500, {}, { mode: 'held', pictureAmount: 126, kind: 'wipe', dir: 'out' });
at('wipe: forward by default', [wA, moment('wC', { kind: 'wipe' })], 10250, {}, { mode: 'held', pictureAmount: 39, kind: 'wipe', dir: 'forward' });
at('wipe: backward and from the ends', [wA, moment('wD', { kind: 'wipe', dir: 'back' })], 10750, {}, { pictureAmount: 214, kind: 'wipe', dir: 'back' });
at('wipe: from the ends', [wA, moment('wE', { kind: 'wipe', dir: 'in' })], 10750, {}, { pictureAmount: 214, dir: 'in' });
at('wipe: done after the fade', [wA, wB], 11000, {}, { mode: 'steady', pictureAmount: 255, kind: 'wipe', dir: 'out' });
at('dissolve: a held picture', [wA, moment('dB', { kind: 'dissolve' })], 10500, {}, { mode: 'held', pictureAmount: 126, kind: 'dissolve', dir: 'forward' });
at('dissolve: the very start shows nothing of the new picture', [wA, moment('dB', { kind: 'dissolve' })], 10000, {}, { mode: 'held', pictureAmount: 0, kind: 'dissolve' });
const wipeRings = comp('wr0', { layers: rings });
at('wipe on the same comp mixes each layer and names the wipe on the layer', [wipeRings, comp('wr1', { layers: [['top', 'red'], ['bottom', 'green']], kind: 'wipe', dir: 'back' })], 10500, {},
  { mode: 'layers', kind: 'wipe', dir: 'back', layers: { top: { swatchId: 'red', fromSwatchId: null, amount: 255, kind: 'wipe', dir: 'back' }, bottom: { swatchId: 'green', fromSwatchId: 'blue', amount: 126, kind: 'wipe', dir: 'back' } } });
at('dissolve on the same comp', [wipeRings, comp('wr2', { layers: [['top', 'red'], ['bottom', 'green']], kind: 'dissolve' })], 10250, {},
  { mode: 'layers', layers: { bottom: { swatchId: 'green', fromSwatchId: 'blue', amount: 39, kind: 'dissolve', dir: 'forward' } } });
at('a layer change that wipes names its own kind', [comp('wr3', { layers: rings, changes: [[3000, 'top', 'gold', 1000, 'wipe', 'in']] })], 3500, {},
  { layers: { top: { swatchId: 'gold', fromSwatchId: 'red', amount: 126, kind: 'wipe', dir: 'in' } } });
at('a layer change that dissolves', [comp('wr4', { layers: rings, changes: [[3000, 'top', 'gold', 1000, 'dissolve']] })], 3250, {},
  { layers: { top: { swatchId: 'gold', fromSwatchId: 'red', amount: 39, kind: 'dissolve', dir: 'forward' } } });
at('a plain change after a wiping start is a blend again', [comp('wr5', { layers: rings, kind: 'wipe', dir: 'out', changes: [[5000, 'top', 'gold', 1000]] })], 5500, {},
  { layers: { top: { swatchId: 'gold', fromSwatchId: 'red', amount: 126, kind: 'blend', dir: 'forward' } } });
at('a cut ignores a wipe direction', [wA, moment('wF', { kind: 'cut', dir: 'out' })], 10000, {}, { mode: 'steady', kind: 'cut' });

// The speed line: pattern time is warped, wall time is not.
const sa = moment('sa', { seconds: 10, speed: [[0, 100], [10000, 200]] });
const sb = moment('sb', { seconds: 10, speed: [[0, 400]] });
at('speed: no line is 100 and the clock is wall time', [pa], 5000, {}, { rate: 100, clockMs: 5000 });
at('speed: half way up a line', [sa], 5000, {}, { rate: 150, clockMs: 6250 });
at('speed: the clock runs on after the last point', [moment('sc', { speed: [[0, 100], [4000, 200]] })], 8000, {}, { rate: 200, clockMs: 4000 * 150 / 100 + 4000 * 2 });
at('speed: the next Moment starts its own clock at 0', [sa, sb], 10500, {}, { index: 1, rate: 400, clockMs: 2000, outgoingClockMs: 15000 });
at('speed: a dark fade lets the outgoing Moment run on at its last rate', [sa, moment('sd', { kind: 'dark', fadeMs: 4000 })], 11000, {}, { mode: 'dark', showing: 'out', outgoingClockMs: 15000 + 2000 });
at('speed: a dark fade second half holds the outgoing clock', [sa, moment('sd', { kind: 'dark', fadeMs: 4000 })], 13000, {}, { showing: 'in', outgoingClockMs: 15000 });

const evaluated = states.map(({ check, ...input }) => {
  const expected = input.goto ? gotoStateAt(input.moments, input.goto.to, input.goto.from, input.goto.elapsedMs) : timelineStateAt(input.moments, input.tMs, { end: input.end, seed: input.seed });
  if (check) subset(expected, check, input.name);
  return { ...input, expected };
});

const golden = {
  version: 1,
  about: 'Worked cases for docs/timeline.md section 2. Times are milliseconds. Written by scripts/timeline-golden.mjs; read by timeline.test.js and the firmware host test.',
  shuffleConstants: SHUFFLE_CONSTANTS,
  ease, brightness: brightnessCases, lightAmounts: lightCases, speed: speedCases, shuffle: shuffleCases, shuffleWalks, momentsFromPlaylist: momentCases, states: evaluated,
};
const text = `${JSON.stringify(golden, null, 2)}\n`;
if (process.argv.includes('--check')) {
  assert.equal(readFileSync(path, 'utf8'), text, 'timeline.golden.json is out of date: run node scripts/timeline-golden.mjs');
} else {
  writeFileSync(path, text);
  console.log(`wrote ${ease.length} ease, ${brightnessCases.length} brightness, ${lightCases.length} light amounts, ${speedCases.length} speed, ${shuffleCases.length} shuffle, ${momentCases.length} moments, ${evaluated.length} state cases`);
}
