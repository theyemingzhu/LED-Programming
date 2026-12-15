import test from 'node:test';
import assert from 'node:assert/strict';
import { liveArrangementSentences, compsNeedingRecording } from './compOverlayCardSave.js';
import { compRecordingReason } from './compOverlayRecording.js';
import { addBuiltSwatch, layerCanFlow, normalizeGroupings, resolveGrouping, setKaleidoscope, setLayerFlow, setLayerLook, updateSwatch } from './groupings.js';
import { exploreWall } from './exploreGenerator.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const strips = [
  { id: 'a', name: 'a', pixelCount: 6, pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 0 })) },
  { id: 'b', name: 'b', pixelCount: 6, pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 40 })) },
];
const compiledWiring = compileWiring({ wiring: makeDefaultWiring(strips), strips });
const base = () => normalizeGroupings({
  activeId: 'g1',
  groupings: [{ id: 'g1', name: 'Fence', layers: [
    { id: 'l1', name: 'Top', look: { patternId: 'aurora' }, children: [{ stripId: 'a' }] },
    { id: 'l2', name: 'Bottom', look: { patternId: 'aurora' }, children: [{ stripId: 'b' }] },
  ] }],
}, strips);
const sdCard = { sequenceMedia: { version: 2, maxBytes: 16 * 1024 * 1024, chunkBytes: 2048 }, recordedMediaStore: 'sd' };
const say = (state, capabilities, controller = { playlist: [] }) =>
  liveArrangementSentences({ controller, groupings: state, strips, compiledWiring, capabilities });
const withBuilt = () => {
  const [{ recipe }] = exploreWall({ seed: 7, count: 1 });
  const made = addBuiltSwatch(base(), recipe, 'Ember tide');
  return setLayerLook(made.state, 'g1', 'l2', { swatchId: made.swatchId });
};

test('a plain live arrangement says nothing', () => {
  assert.deepEqual(say(base(), sdCard), []);
  assert.deepEqual(say(base(), null), []);
});

test('an Explore pattern on the live arrangement names itself and the stand-in', () => {
  const [sentence, ...rest] = say(withBuilt(), sdCard);
  assert.equal(rest.length, 0);
  assert.match(sentence, /^Ember tide plays as Aurora on this card, until the card update\./);
  assert.match(sentence, /Add Fence to the playlist to play it exactly as a recording\.$/);
  assert.equal(sentence.includes('—'), false);
});

test('a flow on the live arrangement plays along the wire, and both are said once', () => {
  const state = setLayerFlow(withBuilt(), 'g1', 'l1', { kind: 'straight' });
  const [sentence] = say(state, sdCard);
  assert.match(sentence, /^Ember tide plays as Aurora on this card, and the flow of Top plays along the wire, until the card update\./);
  assert.equal(say(setLayerFlow(base(), 'g1', 'l1', { kind: 'centre' }), null)[0],
    'The flow of Top plays along the wire, until the card update.');
});

test('a card that cannot play recordings gets no playlist advice', () => {
  const [sentence] = say(withBuilt(), null);
  assert.equal(sentence, 'Ember tide plays as Aurora on this card, until the card update.');
});

test('a card with layerFlow and layerRecipes gets no sentence', () => {
  const state = setLayerFlow(withBuilt(), 'g1', 'l1', { kind: 'straight' });
  assert.deepEqual(say(state, { ...sdCard, layerFlow: 1, layerRecipes: 1 }), []);
});

test('a comp entry that is recorded already says it, so the live note stays quiet', () => {
  const state = setLayerFlow(base(), 'g1', 'l1', { kind: 'straight' });
  const controller = { playlist: [{ id: 'c1', type: 'comp', groupingId: 'g1', enabled: true }] };
  assert.equal(compsNeedingRecording(controller, state, strips, { capabilities: sdCard, compiledWiring }).length, 1);
  assert.deepEqual(say(state, sdCard, controller), []);
});

test('a flow inside a Kaleidoscope needs a recording even on a card that plays flows', () => {
  const flowed = setLayerFlow(base(), 'g1', 'l1', { kind: 'straight' });
  const kaleido = setKaleidoscope(flowed, 'g1', 'l1', { sides: 2 });
  assert.equal(layerCanFlow(kaleido.groupings[0], 'l1'), true);
  const grouping = resolveGrouping(kaleido, kaleido.groupings[0]);
  assert.equal(compRecordingReason(grouping, { flow: true, recipes: true }), 'a flow inside a Kaleidoscope');
  assert.equal(compRecordingReason(grouping), 'a flow inside a Kaleidoscope');
  assert.equal(compRecordingReason(resolveGrouping(flowed, flowed.groupings[0]), { flow: true, recipes: true }), '');
  const [sentence] = say(kaleido, { ...sdCard, layerFlow: 1, layerRecipes: 1 });
  assert.match(sentence, /he flow of Top plays along the wire/);
});
