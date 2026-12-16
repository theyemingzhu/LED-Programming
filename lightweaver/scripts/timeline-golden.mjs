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
  SHUFFLE_CONSTANTS, brightnessLevelAt, ease8, gotoStateAt, passOrder, shuffleOrder, timelineMoments, timelineStateAt,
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
  layers: (o.layers || []).map(([layerId, swatchId]) => ({ layerId, swatchId })),
  changes: (o.changes || []).map(([atMs, layerId, swatchId, fadeMs], index) => ({ id: `c${index + 1}`, atMs, layerId, swatchId, fadeMs })),
  brightness: (o.brightness || []).map(([atMs, level]) => ({ atMs, level })),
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
].map(({ name, playlist, timing, hand }) => {
  const built = timelineMoments(playlist, timing);
  const expected = { lengthMs: built.lengthMs, end: built.end, moments: built.moments.map(({ id, startMs, lengthMs, fadeMs, fadeKind }) => ({ id, startMs, lengthMs, fadeMs, fadeKind })) };
  hand.forEach((wanted, i) => subset(expected.moments[i], wanted, name));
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

const evaluated = states.map(({ check, ...input }) => {
  const expected = input.goto ? gotoStateAt(input.moments, input.goto.to, input.goto.from, input.goto.elapsedMs) : timelineStateAt(input.moments, input.tMs, { end: input.end, seed: input.seed });
  if (check) subset(expected, check, input.name);
  return { ...input, expected };
});

const golden = {
  version: 1,
  about: 'Worked cases for docs/timeline.md section 2. Times are milliseconds. Written by scripts/timeline-golden.mjs; read by timeline.test.js and the firmware host test.',
  shuffleConstants: SHUFFLE_CONSTANTS,
  ease, brightness: brightnessCases, shuffle: shuffleCases, shuffleWalks, momentsFromPlaylist: momentCases, states: evaluated,
};
const text = `${JSON.stringify(golden, null, 2)}\n`;
if (process.argv.includes('--check')) {
  assert.equal(readFileSync(path, 'utf8'), text, 'timeline.golden.json is out of date: run node scripts/timeline-golden.mjs');
} else {
  writeFileSync(path, text);
  console.log(`wrote ${ease.length} ease, ${brightnessCases.length} brightness, ${shuffleCases.length} shuffle, ${momentCases.length} moments, ${evaluated.length} state cases`);
}
