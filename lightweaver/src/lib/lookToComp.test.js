import test from 'node:test';
import assert from 'node:assert/strict';
import { columnView, columnsOf } from './compColumns.js';
import { groupingsForProject, normalizeGroupings, resolveGrouping, setLayerLook, patternStateOf } from './groupings.js';
import { compOfLook, earlierLooks, lookToComp } from './lookToComp.js';
import { normalizeSavedLooks } from './sectionLookModel.js';

const STRIPS = [{ id: 'a', pixelCount: 4 }, { id: 'b', pixelCount: 4 }];
const context = { stripIds: ['a', 'b'], patchBoard: { patches: [{ id: 'p-b', source: { type: 'strip', stripId: 'b' } }] } };
const fresh = () => setLayerLook(normalizeGroupings({ groupings: [{ id: 'g1', name: 'Tree', layers: [{ id: 'l1', name: 'Top', children: [{ stripId: 'a' }, { stripId: 'b' }] }] }] }, STRIPS), 'g1', 'l1', { swatchId: 'plasma' });
const [evening] = normalizeSavedLooks([{ id: 'evening', label: 'Evening', defaultLook: { patternId: 'fire', speed: 0.5, brightness: 1 }, sectionLooks: { 'p-b': { patternId: 'ocean', speed: 1, brightness: 1 } } }]);

test('a saved look opens as a locked comp with its patterns, speeds and sections', () => {
  const state = fresh();
  const made = lookToComp(state, 'g1', evening, context);
  const view = resolveGrouping(made.state, columnView(made.state, 'g1', made.columnId));
  assert.equal(view.whole.look.swatchId in made.state.swatches, true);
  assert.equal(made.state.swatches[view.whole.look.swatchId].patternId, 'fire');
  assert.equal(made.state.swatches[view.whole.look.swatchId].speed, 0.5);
  assert.equal(view.stripLooks.b.patternId, 'ocean');
  assert.equal(patternStateOf(view, 'strip:b'), 'playing');
  assert.deepEqual(columnsOf(made.state.groupings[0]).at(-1), { id: made.columnId, name: 'Evening', locked: true, lookId: 'evening' });
  assert.equal(columnView(made.state, 'g1', 'c1').layers[0].look.swatchId, 'plasma', 'the comp that was open is as it was');
  const read = normalizeGroupings(JSON.parse(JSON.stringify(groupingsForProject(made.state, STRIPS))), STRIPS);
  assert.deepEqual(compOfLook(read, 'evening'), { groupingId: 'g1', columnId: made.columnId });
  assert.deepEqual(earlierLooks(read, [evening]), []);
  assert.equal(lookToComp(read, 'g1', evening, context).state, read, 'a second opening finds the same comp');
});

test('a look a comp cannot hold is left as it is', () => {
  assert.equal(lookToComp(fresh(), 'g1', { ...evening, projectOnly: true }, context), null);
  assert.equal(lookToComp(fresh(), 'g1', { ...evening, defaultLook: { patternId: 'nothing-like-this' } }, context), null);
});
