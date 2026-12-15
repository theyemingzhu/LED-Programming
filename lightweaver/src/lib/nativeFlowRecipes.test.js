// Flow and Explore patterns played natively on the card
// (docs/native-flow-and-recipes.md, "Studio writer"). A card that reports
// layerFlow / layerRecipes gets root flows[] and recipes[]; any other card gets
// exactly the config it always got.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { normalizeCardRuntimeConfig } from './cardRuntimeContract.js';
import { nativeLimitProblem } from './cardArrangement.js';
import { compsNeedingRecording } from './compOverlayCardSave.js';
import { compRecordingReason } from './compOverlayRecording.js';
import { prepareCardStoragePayload } from './cardStoragePayload.js';
import { assertCardSymmetrySupport } from './cardPushClient.js';
import { exploreWall } from './exploreGenerator.js';
import { flowIndexes } from './layerFlow.js';
import { makeCompPlaylistItem } from './cardPlaylist.js';
import { activeGrouping, addBlankGrouping, addBuiltSwatch, addLayer, normalizeGroupings, resolveGrouping, setLayerFlow, setLayerLook } from './groupings.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const line = (id, count, y = 0, dx = 1) => ({
  id, name: `Strip ${id}`, pixelCount: count,
  pixels: Array.from({ length: count }, (_, index) => ({ x: index * dx, y })),
});
const FLOW = { layerFlow: 1 };
const RECIPES = { layerRecipes: 1 };
const BOTH = { layerFlow: 1, layerRecipes: 1 };

const gid = state => activeGrouping(state).id;
const layerOf = (state, name) => {
  const find = layers => layers.flatMap(layer => [layer, ...find(layer.children.filter(node => !node.stripId))]);
  return find(activeGrouping(state).layers).find(layer => layer.name === name).id;
};
function stateOf(strips, layers) {
  let state = normalizeGroupings(null, strips);
  for (const [name, refs] of layers) state = addLayer(state, gid(state), { name, refs: refs.map(id => `strip:${id}`) }).state;
  return state;
}
function wire(strips, { reverse = [] } = {}) {
  const wiring = makeDefaultWiring(strips);
  for (const run of wiring.runs) if (reverse.includes(run.source?.stripId)) run.physicalDirection = 'source-reverse';
  return { wiring, compiled: compileWiring({ wiring, strips }) };
}
const compItem = groupingId => ({ ...makeCompPlaylistItem({ id: groupingId, name: 'Comp' }), createdAt: 0 });
const build = ({ strips, wiring, groupings, cardCapabilities, playlist }) => buildCardRuntimePackageFromProject({
  projectId: 'piece', strips, wiring, groupings, cardCapabilities, standaloneController: { playlist: playlist || [compItem(gid(groupings))] },
}).config;

const decode = text => Uint8Array.from(Buffer.from(text, 'base64'));

// One layer through strips a (forward) and b (wired reversed): the straight
// flow runs left to right along x.
function reversedProject() {
  const strips = [line('a', 6, 0), line('b', 6, 40)];
  let state = stateOf(strips, [['Both', ['a', 'b']]]);
  state = setLayerLook(state, gid(state), layerOf(state, 'Both'), 'ocean');
  state = setLayerFlow(state, gid(state), layerOf(state, 'Both'), { kind: 'straight', angle: 0 });
  return { strips, state, ...wire(strips, { reverse: ['b'] }) };
}

test('a card without the capabilities gets the config it always got', () => {
  const { strips, state, wiring } = reversedProject();
  const [{ recipe }] = exploreWall({ seed: 3, count: 1 });
  const made = addBuiltSwatch(state, recipe, 'Ember');
  const withBuilt = setLayerLook(made.state, gid(made.state), layerOf(made.state, 'Both'), { swatchId: made.swatchId });
  const plain = build({ strips, wiring, groupings: withBuilt });
  for (const caps of [undefined, {}, { lookZoneSets: 1 }, { layerFlow: 0, layerRecipes: 0 }]) {
    const config = build({ strips, wiring, groupings: withBuilt, cardCapabilities: caps });
    assert.equal(JSON.stringify(config), JSON.stringify(plain));
  }
  assert.equal('flows' in plain, false);
  assert.equal('recipes' in plain, false);
  assert.equal(plain.zones.some(zone => 'flow' in zone), false);
  assert.ok(plain.zones.every(zone => !String(zone.patternId).startsWith('built')), 'the stand-in is still used');
});

test('a flow becomes flows[] with one byte per light, in the order the card writes them, reversed strip included', () => {
  const { strips, state, wiring, compiled } = reversedProject();
  const config = build({ strips, wiring, groupings: state, cardCapabilities: FLOW });
  assert.equal(config.flows.length, 1);
  const zone = config.zones.find(item => item.flow === 0);
  assert.ok(zone, 'the layer zone names flow 0');
  assert.equal(zone.ranges.reduce((sum, range) => sum + range.count, 0), 12);
  const flow = config.flows[0];
  assert.equal(flow.samples, 12);
  const map = decode(flow.map);
  assert.equal(map.length, 12);

  // The card, simulated from its own config: it writes logical LED j of the
  // zone, then each output segment (a reversed one runs backwards) carries the
  // logical frame to the physical slots, and the light in a slot is the strip
  // LED the compiler put there.
  const logical = new Array(compiled.totalPixels).fill(-1);
  let at = 0;
  for (const range of zone.ranges) for (let k = 0; k < range.count; k += 1) logical[range.start + k] = map[at++];
  const physical = new Array(compiled.totalPixels).fill(-1);
  for (const output of compiled.outputs) {
    let start = output.start;
    for (const segment of output.segments) {
      for (let k = 0; k < segment.count; k += 1) {
        physical[start + k] = logical[segment.direction === 'reverse' ? start + segment.count - 1 - k : start + k];
      }
      start += segment.count;
    }
  }
  assert.ok(compiled.outputs.some(output => output.segments.some(segment => segment.direction === 'reverse')), 'the test wiring really has a reversed run');
  // What the sample of each light should be: from the light's own artwork spot.
  const spots = compiled.pixels.map(pixel => strips.find(item => item.id === pixel.stripId).pixels[pixel.sourceLed]);
  const expected = flowIndexes({ kind: 'straight', angle: 0 }, spots, flow.samples);
  assert.deepEqual(physical, expected);
  // And the reversed strip really differs from a forward reading of the map.
  const naive = [...map.slice(0, 6), ...map.slice(6)];
  assert.notDeepEqual(naive.slice(6), expected.slice(6), 'a map written in strip order would be wrong on the reversed strip');
});

test('identical flows are listed once', () => {
  const strips = [line('a', 6, 0), line('b', 6, 40)];
  let state = stateOf(strips, [['One', ['a']], ['Two', ['b']]]);
  for (const name of ['One', 'Two']) {
    state = setLayerLook(state, gid(state), layerOf(state, name), 'ocean');
    state = setLayerFlow(state, gid(state), layerOf(state, name), { kind: 'straight', angle: 0 });
  }
  const { wiring } = wire(strips);
  const config = build({ strips, wiring, groupings: state, cardCapabilities: FLOW });
  assert.equal(config.flows.length, 1);
  assert.deepEqual(config.zones.filter(zone => 'flow' in zone).map(zone => zone.flow), [0, 0]);
});

test('an Explore pattern is sent as a recipe and the zone names it', () => {
  const strips = [line('a', 6, 0), line('b', 6, 40)];
  const [{ recipe }] = exploreWall({ seed: 7, count: 1 });
  let state = stateOf(strips, [['Top', ['a']], ['Bottom', ['b']]]);
  const made = addBuiltSwatch(state, recipe, 'Ember tide');
  state = setLayerLook(made.state, gid(made.state), layerOf(made.state, 'Bottom'), { swatchId: made.swatchId });
  const { wiring } = wire(strips);
  const config = build({ strips, wiring, groupings: state, cardCapabilities: RECIPES });
  assert.equal(config.recipes.length, 1);
  const [entry] = config.recipes;
  assert.match(entry.id, /^built:[a-z0-9]+$/);
  assert.equal(entry.recipe.version, 1);
  const zone = config.zones.find(item => item.label === 'Bottom');
  assert.equal(zone.patternId, entry.id);
  assert.ok(config.looks.some(look => (look.zones || []).some(item => item.patternId === entry.id)), 'the comp look names the recipe too');
  assert.equal('flows' in config, false);
  // The recipe survives the byte count the pre-save check uses.
  const payload = prepareCardStoragePayload(config);
  assert.ok(payload.json.includes(entry.id));
  // Without a flow capability the same project still plays along the wire.
  assert.equal('flows' in build({ strips, wiring, groupings: state, cardCapabilities: BOTH }), false);
});

test('flows and recipes count toward the size the save checks', () => {
  const { strips, state, wiring } = reversedProject();
  const plain = prepareCardStoragePayload(build({ strips, wiring, groupings: state })).bytes;
  const native = prepareCardStoragePayload(build({ strips, wiring, groupings: state, cardCapabilities: FLOW })).bytes;
  assert.ok(native > plain + 12, `${native} should exceed ${plain} by the map`);
});

test('the contract keeps flows, flow indexes and recipe ids, and refuses a bad one', () => {
  const { strips, state, wiring } = reversedProject();
  const config = build({ strips, wiring, groupings: state, cardCapabilities: FLOW });
  const again = normalizeCardRuntimeConfig(config);
  assert.deepEqual(again.flows, config.flows);
  assert.equal(again.zones.find(zone => zone.flow !== undefined).flow, 0);
  const lights = (config.zones.find(zone => zone.flow === 0).ranges).reduce((sum, range) => sum + range.count, 0);
  assert.throws(() => normalizeCardRuntimeConfig({ ...config, flows: [{ samples: 12, map: Buffer.from(new Uint8Array(lights - 1)).toString('base64') }] }), /maps/);
  assert.throws(() => normalizeCardRuntimeConfig({ ...config, flows: [{ samples: 4, map: Buffer.from(new Uint8Array(lights).fill(9)).toString('base64') }] }), /past its/);
  assert.throws(() => normalizeCardRuntimeConfig({ ...config, flows: [] }), /names a flow/);
});

test('a project that uses flows or recipes is refused by a card that does not say it plays them', () => {
  const { strips, state, wiring } = reversedProject();
  const config = build({ strips, wiring, groupings: state, cardCapabilities: FLOW });
  assert.throws(() => assertCardSymmetrySupport({ config }, { capabilities: {} }), /play flows/);
  assert.equal(assertCardSymmetrySupport({ config }, { capabilities: FLOW }), true);
});

test('a comp is recorded only for what the card cannot play', () => {
  const { strips, state, wiring, compiled } = reversedProject();
  const [{ recipe }] = exploreWall({ seed: 5, count: 1 });
  const made = addBuiltSwatch(state, recipe, 'Ember');
  const both = setLayerLook(made.state, gid(made.state), layerOf(made.state, 'Both'), { swatchId: made.swatchId });
  const controller = { playlist: [compItem(gid(both))] };
  const need = capabilities => compsNeedingRecording(controller, both, strips, { capabilities, compiledWiring: compiled });
  assert.equal(need(undefined).length, 1, 'no capabilities: recorded as before');
  assert.equal(need(BOTH).length, 0, 'flow and Explore play natively');
  assert.equal(need(FLOW)[0].reason, 'a pattern from Explore');
  assert.equal(need(RECIPES)[0].reason, 'a flow');
  assert.equal(compsNeedingRecording(controller, both, strips).length, 1, 'with no card evidence it records, as before');
  // An overlay still records, whatever the card plays.
  const resolved = resolveGrouping(both, both.groupings[0]);
  assert.equal(compRecordingReason(resolved, { flow: true, recipes: true }), '');
});

test('a flow larger than the card holds falls back to the recording with a reason', () => {
  const strips = [line('big', 4200, 0, 0.1)];
  let state = stateOf(strips, [['Long', ['big']]]);
  state = setLayerLook(state, gid(state), layerOf(state, 'Long'), 'ocean');
  state = setLayerFlow(state, gid(state), layerOf(state, 'Long'), { kind: 'straight', angle: 0 });
  const { compiled } = wire(strips);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.errors));
  const found = compsNeedingRecording({ playlist: [compItem(gid(state))] }, state, strips, { capabilities: FLOW, compiledWiring: compiled });
  assert.equal(found.length, 1);
  assert.match(found[0].reason, /more flow detail than the card holds/);
});

test('more than sixteen Explore patterns across the comps fall back to the recording with a reason', () => {
  const strips = Array.from({ length: 9 }, (_, index) => line(`s${index}`, 3, index * 10));
  const recipes = exploreWall({ seed: 11, count: 18 }).map(item => item.recipe);
  let state = stateOf(strips, strips.map(item => [item.id.toUpperCase(), [item.id]]));
  const first = gid(state);
  const paint = (groupId, from) => strips.forEach((_, index) => {
    const made = addBuiltSwatch(state, recipes[from + index], `Pattern ${from + index}`);
    state = setLayerLook(made.state, groupId, layerOf(made.state, `S${index}`), { swatchId: made.swatchId });
  });
  paint(first, 0);
  state = addBlankGrouping(state, 'Second');
  const second = gid(state);
  for (const item of strips) state = addLayer(state, second, { name: item.id.toUpperCase(), refs: [`strip:${item.id}`] }).state;
  paint(second, 9);
  const { compiled } = wire(strips);
  assert.equal(compiled.ok, true);
  const controller = { playlist: [compItem(first), { ...compItem(second), id: 'second-entry' }] };
  const found = compsNeedingRecording(controller, state, strips, { capabilities: RECIPES, compiledWiring: compiled });
  assert.equal(found.length, 1, 'the first nine fit, the next nine do not');
  assert.equal(found[0].entry.id, 'second-entry');
  assert.match(found[0].reason, /more Explore patterns than the card holds/);
  assert.equal(nativeLimitProblem({ recipes: Array.from({ length: 17 }, (_, i) => ({ id: `built:${i}` })) }), 'more Explore patterns than the card holds');
  assert.equal(nativeLimitProblem({ recipes: Array.from({ length: 16 }, (_, i) => ({ id: `built:${i}` })) }), '');
});

test('a flow on a zone of another arrangement rides in its zone set', () => {
  const strips = [line('a', 6, 0), line('b', 4, 40)];
  let state = stateOf(strips, [['One', ['a']], ['Other', ['b']]]);
  const first = gid(state);
  state = setLayerLook(state, first, layerOf(state, 'One'), 'ocean');
  state = setLayerFlow(state, first, layerOf(state, 'One'), { kind: 'centre' });
  state = addBlankGrouping(state, 'Two');
  const second = gid(state);
  state = addLayer(state, second, { name: 'Line', refs: ['strip:b', 'strip:a'] }).state;
  state = setLayerLook(state, second, layerOf(state, 'Line'), 'aurora');
  state = setLayerFlow(state, second, layerOf(state, 'Line'), { kind: 'around' });
  const { wiring } = wire(strips);
  const playlist = [compItem(first), { ...compItem(second), id: 'second-entry' }];
  const config = build({ strips, wiring, groupings: state, playlist, cardCapabilities: { lookZoneSets: 1, layerFlow: 1 } });
  assert.equal(config.flows.length, 2);
  assert.equal(config.zoneSets.length, 1);
  const live = config.zones.find(zone => 'flow' in zone);
  const set = config.zoneSets[0].find(zone => 'flow' in zone);
  assert.equal(live.flow, 0);
  assert.equal(set.flow, 1);
  assert.equal(decode(config.flows[1].map).length, 10);
  assert.equal(JSON.stringify(normalizeCardRuntimeConfig(config).zoneSets), JSON.stringify(config.zoneSets));
  assert.equal(config.looks.some(look => look.zones?.some(zone => 'flow' in zone || 'flowDef' in zone)), false, 'a look never carries geometry');
  assert.equal(JSON.stringify(config).includes('flowDef'), false);
});
