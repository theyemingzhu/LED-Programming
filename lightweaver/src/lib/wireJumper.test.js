import test from 'node:test';
import assert from 'node:assert/strict';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring, updateWiring } from './wiringModel.js';
import { connectJumper, jumperEnds, jumperLines, nearestJumperEnd, wireBarRows } from './wireJumper.js';

const mk = (id, x0, count) => ({ id, name: id, pixelCount: count, pixels: Array.from({ length: count }, (_, i) => ({ x: x0 + i, y: 0 })) });
const strips = [mk('a', 0, 4), mk('b', 10, 3), mk('c', 20, 5)];
const compile = wiring => compileWiring({ wiring, strips });
const edit = (wiring, args) => {
  const result = updateWiring(wiring, draft => connectJumper(draft, args), { strips, changeKind: 'route' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.wiring;
};

test('jumper ends sit at the first and last LED of each strip in wire order', () => {
  const ends = jumperEnds(compile(makeDefaultWiring(strips)));
  assert.equal(ends.length, 6);
  const b = ends.filter(end => end.stripId === 'b');
  assert.deepEqual(b.map(end => [end.which, end.x]), [['first', 10], ['last', 12]]);
});

test('dropping on the far end of another strip moves it next and makes that end LED 1', () => {
  const wiring = makeDefaultWiring(strips);
  const next = edit(wiring, { sourceRunId: 'run-a', targetRunId: 'run-c', targetEnd: 'last' });
  assert.deepEqual(next.outputs[0].runIds, ['run-a', 'run-c', 'run-b']);
  const c = next.runs.find(run => run.id === 'run-c');
  assert.equal(c.physicalDirection, 'source-reverse');
  const compiled = compile(next);
  const c0 = jumperEnds(compiled).find(end => end.runId === 'run-c' && end.which === 'first');
  assert.equal(c0.x, 24, 'the dropped end (far x) is now LED 1');
});

test('dropping on the start keeps the direction', () => {
  const next = edit(makeDefaultWiring(strips), { sourceRunId: 'run-c', targetRunId: 'run-a', targetEnd: 'first' });
  assert.deepEqual(next.outputs[0].runIds, ['run-b', 'run-c', 'run-a']);
  assert.equal(next.runs.find(run => run.id === 'run-a').physicalDirection, 'source-forward');
});

test('a strip on another output moves onto the source output and an emptied output goes', () => {
  const base = makeDefaultWiring(strips);
  const two = updateWiring(base, draft => {
    draft.outputs = [
      { ...draft.outputs[0], runIds: ['run-a', 'run-b'] },
      { id: 'out2', name: 'Output 2', pin: 17, runIds: ['run-c'] },
    ];
  }, { strips }).wiring;
  const next = edit(two, { sourceRunId: 'run-a', targetRunId: 'run-c', targetEnd: 'first' });
  assert.deepEqual(next.outputs.map(output => output.runIds), [['run-a', 'run-c', 'run-b']]);
});

test('refusals are plain sentences', () => {
  const wiring = makeDefaultWiring(strips);
  assert.throws(() => connectJumper(structuredClone(wiring), { sourceRunId: 'run-a', targetRunId: 'run-a', targetEnd: 'first' }), /itself/);
  const fixed = structuredClone(wiring);
  fixed.runs[2].directionPolicy = 'fixed';
  assert.throws(() => connectJumper(fixed, { sourceRunId: 'run-a', targetRunId: 'run-c', targetEnd: 'last' }), /fixed/);
});

test('jumper lines join each strip last LED to the next first LED; bar rows follow wire order', () => {
  const compiled = compile(makeDefaultWiring(strips));
  const lines = jumperLines(compiled);
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[0].x1, lines[0].x2, lines[0].length], [3, 10, 7]);
  const rows = wireBarRows(compiled, strips);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].total, 12);
  assert.deepEqual(rows[0].segments.map(item => item.name), ['a', 'b', 'c']);
  assert.ok(rows[0].segments[0].jumpAfter && !rows[0].segments[2].jumpAfter);
});

test('nearestJumperEnd respects the radius and skips a run', () => {
  const ends = jumperEnds(compile(makeDefaultWiring(strips)));
  assert.equal(nearestJumperEnd(ends, { x: 10.5, y: 0.2 }, 1)?.stripId, 'b');
  assert.equal(nearestJumperEnd(ends, { x: 10.5, y: 0.2 }, 1, 'run-b'), null);
  assert.equal(nearestJumperEnd(ends, { x: 50, y: 50 }, 1), null);
});
