import test from 'node:test';
import assert from 'node:assert/strict';
import { joinedName, joinMeets, joinProblem, joinRuns, makeJoinedStrip, reversePathData } from './joinStrips.js';

const bar = (id, name, y, extra = {}) => ({
  id, name, pathData: `M 0,${y} L 10,${y}`, pixelCount: 3, pixels: [0, 5, 10].map(x => ({ x, y })), ...extra,
});
const wiringOf = (...directions) => ({
  locked: true, verified: true,
  runs: directions.map((physicalDirection, index) => ({
    id: `r${index + 1}`, type: 'strip', source: { stripId: `s${index + 1}`, from: 0, to: 2 }, physicalDirection, directionPolicy: 'flexible', verified: true,
  })),
  outputs: directions.map((_, index) => ({ id: `o${index + 1}`, pin: 16 + index, runIds: [`r${index + 1}`] })),
});
// The test paths are straight lines, so tracing one is the path itself.
const tools = { translate: path => path, measure: () => 20, segment: path => path };
const xs = strip => strip.pixels.map(pixel => pixel.x);

test('the second strip starts at the end nearest the first one\'s last LED', () => {
  const wiring = wiringOf('source-forward', 'source-forward');
  const [a, b] = [bar('s1', 'A', 0), bar('s2', 'B', 4)];
  assert.equal(joinMeets(a, b, wiring).turned, true);
  const joined = makeJoinedStrip(a, b, wiring, { name: 'A', ...tools });
  assert.deepEqual(xs(joined), [0, 5, 10, 10, 5, 0]);
  assert.equal(joined.pathData, 'M 0,0 L 10,0 M 10,4 L 0,4');
  assert.equal(joined.id, 's1');
  assert.equal(joined.pixelCount, 6);
});

test('a strip already driven from its far end keeps its LED 1', () => {
  const joined = makeJoinedStrip(bar('s1', 'A', 0), bar('s2', 'B', 4), wiringOf('source-reverse', 'source-forward'), { name: 'A', ...tools });
  assert.deepEqual(xs(joined), [10, 5, 0, 0, 5, 10]);
  assert.equal(joined.pathData, 'M 10,0 L 0,0 M 0,4 L 10,4');
});

test('a strip whose LEDs run against its drawing is stored in LED order', () => {
  const a = bar('s1', 'A', 0, { reversed: true, pixels: [10, 5, 0].map(x => ({ x, y: 0 })) });
  const joined = makeJoinedStrip(a, bar('s2', 'B', 4), wiringOf('source-forward', 'source-forward'), { name: 'A', ...tools });
  assert.deepEqual(xs(joined), [10, 5, 0, 0, 5, 10]);
  assert.equal(joined.pathData, 'M 10,0 L 0,0 M 0,4 L 10,4');
  assert.equal(joined.reversed, false);
});

test('a fixed direction is not turned', () => {
  const wiring = wiringOf('source-forward', 'source-forward');
  wiring.runs[1].directionPolicy = 'fixed';
  assert.equal(joinMeets(bar('s1', 'A', 0), bar('s2', 'B', 4), wiring).turned, false);
});

test('the joined strip has one run on the first output, and the emptied output goes', () => {
  const draft = wiringOf('source-reverse', 'source-forward');
  joinRuns(draft, 's1', 's2', 6);
  assert.deepEqual(draft.outputs.map(output => output.runIds), [['r1']]);
  assert.deepEqual(draft.runs.map(run => [run.id, run.source.to, run.physicalDirection, run.verified]), [['r1', 5, 'source-forward', false]]);
  assert.equal(draft.locked, false);
});

test('reversing a path keeps its gaps', () => {
  assert.equal(reversePathData('M 0,0 L 5,0 M 9,0 L 12,0', path => path), 'M 12,0 L 9,0 M 5,0 L 0,0');
});

test('joining the halves of a cut gives the name back', () => {
  assert.equal(joinedName('Strip 2A', 'Strip 2B'), 'Strip 2');
  assert.equal(joinedName('Strip 2A1', 'Strip 2A2'), 'Strip 2A');
  assert.equal(joinedName('Ring A', 'Ring B'), 'Ring');
  assert.equal(joinedName('Strip 2A', 'Strip 2B', ['Strip 2']), 'Strip 2A');
  assert.equal(joinedName('Left', 'Right'), 'Left');
  assert.equal(joinedName('Bar 1', 'Bar 2'), 'Bar 1');
});

test('what cannot be joined says why', () => {
  const wiring = wiringOf('source-forward', 'source-forward');
  const [a, b] = [bar('s1', 'A', 0), bar('s2', 'B', 4)];
  assert.equal(joinProblem([a, b], wiring, 's1', 's2'), '');
  assert.match(joinProblem([a, b], wiring, 's1', 's1'), /two different/);
  assert.match(joinProblem([a, b, { ...b, id: 's3', twinOf: 's2' }], wiring, 's1', 's2'), /B has a twin/);
  wiring.runs.push({ ...wiring.runs[1], id: 'r3' });
  assert.match(joinProblem([a, b], wiring, 's1', 's2'), /B is split across runs/);
});
