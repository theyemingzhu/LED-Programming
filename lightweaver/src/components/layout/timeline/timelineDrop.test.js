import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_COMP_SENTENCE, blockZone, momentsUsingSwatch, previewNoteFor, resolveDrop, swatchAsMoment,
} from './timelineDrop.js';

test('the middle half of a block is the middle, the outer quarters are not', () => {
  assert.equal(blockZone(10, 100), 'outer');
  assert.equal(blockZone(50, 100), 'middle');
  assert.equal(blockZone(90, 100), 'outer');
  assert.equal(blockZone(5, 0), 'outer');
});

test('a swatch becomes a Moment with its settings and name; built ones are refused with a sentence', () => {
  const made = swatchAsMoment({ id: 's1', patternId: 'ocean', name: 'Slow ocean', speed: 0.5, hueShift: 30, brightness: 0.8 });
  assert.deepEqual(made.source, { kind: 'pattern', id: 'ocean', tuning: { speed: 0.5, hueShift: 30, brightness: 0.8 }, label: 'Slow ocean' });
  assert.deepEqual(swatchAsMoment({ id: 'ocean', patternId: 'ocean', name: '', speed: 1, hueShift: 0, brightness: 1 }).source, { kind: 'pattern', id: 'ocean' });
  assert.equal(swatchAsMoment({ id: 's2', patternId: 'ocean', speed: 1, hueShift: 0, brightness: 1, feel: 'sway' }).refused, BUILT_IN_COMP_SENTENCE);
  assert.equal(swatchAsMoment({ id: 's3', patternId: 'ocean', speed: 1, hueShift: 0, brightness: 1, react: { band: 'bass' } }).refused, BUILT_IN_COMP_SENTENCE);
  assert.equal(swatchAsMoment({ id: 'b', patternId: 'built:abc123' }).refused, BUILT_IN_COMP_SENTENCE);
  assert.equal(swatchAsMoment(null).refused, BUILT_IN_COMP_SENTENCE);
});

test('which Moments play a swatch', () => {
  const moments = [
    { id: 'a', type: 'comp', changes: [{ swatchId: 's1' }], layers: [{ swatchId: null }] },
    { id: 'b', type: 'comp', changes: [], layers: [{ swatchId: 's1' }] },
    { id: 'c', type: 'pattern', entry: { patternId: 'ocean' }, changes: [], layers: [] },
    { id: 'd', type: 'comp', changes: [], layers: [{ swatchId: 's2' }] },
  ];
  assert.deepEqual(momentsUsingSwatch(moments, 's1'), ['a', 'b']);
  assert.deepEqual(momentsUsingSwatch(moments, 'ocean'), ['c']);
  assert.deepEqual(momentsUsingSwatch(moments, null), []);
});

test('the preview sentences', () => {
  assert.match(previewNoteFor({ type: 'combo' }), /saved look/);
  assert.match(previewNoteFor({ type: 'sequence' }), /recording/);
  assert.equal(previewNoteFor({ type: 'comp' }), '');
});

const target = (dataset, box) => ({ closest: () => ({ dataset, getBoundingClientRect: () => box }) });
const moments = [
  { id: 'm1', type: 'comp', groupingId: 'g', startMs: 0, lengthMs: 10000, seconds: 10, layers: [{ layerId: 'l1', swatchId: null }] },
  { id: 'm2', type: 'comp', groupingId: 'g', startMs: 10000, lengthMs: 10000, seconds: 10, layers: [{ layerId: 'l1' }, { layerId: 'l2' }] },
];
const base = { moments, pxPerSecond: 10, arrangements: { groupings: [] }, trackLeft: 100 };

test('a swatch over the middle of a one-layer comp block is a change at that time', () => {
  const hit = resolveDrop({ ...base, kind: 'swatch', x: 100 + 50, y: 0, element: target({ timelineDrop: 'moments' }, {}) });
  assert.equal(hit.action, 'change');
  assert.equal(hit.layerId, 'l1');
  assert.match(hit.reply, /^Change at 0:05 on /);
});
test('over the middle of a comp with several layers it tells you to use a layer row; the outer quarter inserts', () => {
  const middle = resolveDrop({ ...base, kind: 'swatch', x: 100 + 150, y: 0, element: target({ timelineDrop: 'moments' }, {}) });
  assert.equal(middle.action, 'select');
  assert.equal(middle.reply, 'Drop on a layer row');
  const outer = resolveDrop({ ...base, kind: 'swatch', x: 100 + 105, y: 0, element: target({ timelineDrop: 'moments' }, {}) });
  assert.deepEqual([outer.action, outer.index, outer.reply], ['insert', 1, 'New Moment']);
});
test('a comp always inserts, the closed bar adds at the end, an empty box at 0', () => {
  assert.equal(resolveDrop({ ...base, kind: 'comp', x: 150, y: 0, element: target({ timelineDrop: 'moments' }, {}) }).action, 'insert');
  assert.equal(resolveDrop({ ...base, kind: 'swatch', x: 0, y: 0, element: target({ timelineDrop: 'bar' }, {}) }).index, 2);
  assert.equal(resolveDrop({ ...base, moments: [], kind: 'comp', x: 0, y: 0, element: target({ timelineDrop: 'moments' }, {}) }).index, 0);
  assert.equal(resolveDrop({ ...base, kind: 'comp', x: 0, y: 0, element: target({ timelineDrop: 'layer', momentId: 'm1', layerId: 'l1' }, { left: 0 }) }), null);
  assert.equal(resolveDrop({ ...base, kind: 'overlay', x: 0, y: 0, element: target({ timelineDrop: 'moments' }, {}) }), null);
});
test('a comp that plays as a recording takes no layer change in the middle', () => {
  const hit = resolveDrop({ ...base, layersBlocked: () => true, kind: 'swatch', x: 150, y: 0, element: target({ timelineDrop: 'moments' }, {}) });
  assert.equal(hit.action, 'insert');
});
