import test from 'node:test';
import assert from 'node:assert/strict';
import { compNeedsRecording, compRecordingReason, compRecordingSentence, compOverlaySource } from './compOverlayRecording.js';
import { compNoRecordingsSentence } from './compOverlayCardSave.js';
import { addBuiltSwatch, normalizeGroupings, resolveGrouping, setLayerFlow, setLayerLook } from './groupings.js';
import { exploreWall } from './exploreGenerator.js';
import { arrangementCardZones, BUILT_PATTERN_CARD_STAND_IN } from './cardArrangement.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const strips = [
  { id: 'a', pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 0 })) },
  { id: 'b', pixels: Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 40 })) },
];
const base = () => normalizeGroupings({
  activeId: 'g1',
  groupings: [{ id: 'g1', name: 'Fence', layers: [
    { id: 'l1', name: 'Top', look: { patternId: 'aurora' }, children: [{ stripId: 'a' }] },
    { id: 'l2', name: 'Bottom', look: { patternId: 'aurora' }, children: [{ stripId: 'b' }] },
  ] }],
}, strips);
const resolved = state => resolveGrouping(state, state.groupings[0]);

test('a plain comp needs no recording', () => {
  assert.equal(compRecordingReason(resolved(base())), '');
  assert.equal(compNeedsRecording(resolved(base())), false);
});

test('a flow makes the comp a recording, and changes what the recording was made from', () => {
  const plain = base();
  const flowing = setLayerFlow(plain, 'g1', 'l1', { kind: 'centre' });
  assert.equal(compRecordingReason(resolved(flowing)), 'a flow');
  assert.equal(compNeedsRecording(resolved(flowing)), true);
  const source = state => JSON.stringify(compOverlaySource({ grouping: resolved(state), strips }));
  assert.notEqual(source(flowing), source(plain));
  assert.notEqual(source(setLayerFlow(plain, 'g1', 'l1', { kind: 'around' })), source(flowing));
  assert.equal(source(plain).includes('flow'), false, 'a comp with no flow keeps its old fingerprint');
});

test('a pattern kept from Explore makes the comp a recording', () => {
  const [{ recipe }] = exploreWall({ seed: 7, count: 1 });
  const made = addBuiltSwatch(base(), recipe, 'Ember tide');
  assert.ok(made.swatchId, 'the swatch was made');
  const state = setLayerLook(made.state, 'g1', 'l2', { swatchId: made.swatchId });
  assert.equal(compRecordingReason(resolved(state)), 'a pattern from Explore');
});

test('the sentences name the reason', () => {
  assert.equal(compRecordingSentence('Fence', 20, 'a flow'), 'Fence is saved as a 20 second recording because it has a flow.');
  assert.equal(compRecordingSentence('Fence', 20), 'Fence is saved as a 20 second recording because it has an overlay.');
  assert.match(compNoRecordingsSentence('Fence', 'a flow'), /saved without its flow/);
  assert.match(compNoRecordingsSentence('Fence', 'a pattern from Explore'), /saved without its Explore pattern/);
});

test('a card zone never carries an Explore pattern id', () => {
  const [{ recipe }] = exploreWall({ seed: 7, count: 1 });
  const made = addBuiltSwatch(base(), recipe, 'Ember tide');
  const state = setLayerLook(made.state, 'g1', 'l2', { swatchId: made.swatchId });
  const wired = strips.map(strip => ({ ...strip, name: strip.id, pixelCount: strip.pixels.length }));
  const compiled = compileWiring({ wiring: makeDefaultWiring(wired), strips: wired });
  assert.equal(compiled.ok, true);
  const made2 = arrangementCardZones({ groupings: state, zones: [], compiled });
  const zones = made2?.zones || [];
  assert.ok(zones.length >= 2, 'the comp compiled to zones');
  const ids = zones.map(zone => zone.patternId);
  assert.equal(ids.some(id => String(id).startsWith('built:')), false, ids.join(','));
  assert.ok(ids.includes(BUILT_PATTERN_CARD_STAND_IN));
});
