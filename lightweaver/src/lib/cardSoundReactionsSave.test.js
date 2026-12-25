import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { activeGrouping, addLayer, normalizeGroupings, setLayerLook, updateSwatch } from './groupings.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { makeDefaultWiring } from './wiringModel.js';
import { reactBytes } from './soundReaction.js';
import { normalizeCardRuntimeConfig } from './cardRuntimeContract.js';
import { compactCardStorageConfig } from './cardStoragePayload.js';
import { normalizeCardProjectEvidence } from './cardIdentity.js';

const strip = (id, pixelCount) => ({
  id, name: `Strip ${id}`, pixelCount,
  pixels: Array.from({ length: pixelCount }, (_, index) => ({ x: index, y: 0 })),
});
const strips = [strip('a', 6), strip('b', 6)];
const wiring = makeDefaultWiring(strips);
const patchBoard = createDefaultPatchBoard(strips);
const gid = state => activeGrouping(state).id;
const layerId = (state, name) => activeGrouping(state).layers.find(layer => layer.name === name).id;

function reacting() {
  let state = normalizeGroupings(null, strips);
  state = addLayer(state, gid(state), { name: 'Left', refs: ['strip:a'] }).state;
  state = addLayer(state, gid(state), { name: 'Right', refs: ['strip:b'] }).state;
  state = updateSwatch(state, 'aurora', { react: 'pulse' });
  state = setLayerLook(state, gid(state), layerId(state, 'Left'), 'aurora');
  state = setLayerLook(state, gid(state), layerId(state, 'Right'), 'ocean');
  return state;
}
const build = (groupings, cardCapabilities) => buildCardRuntimePackageFromProject({
  projectId: 'piece', strips, wiring, patchBoard, groupings, standaloneController: { playlist: [] }, cardCapabilities,
}).config;

test('a card that reports soundReactions gets the table and zone indexes', () => {
  const config = build(reacting(), { soundReactions: 1 });
  assert.deepEqual(config.reactions, [reactBytes('pulse').slice(0, 11)]);
  assert.deepEqual(build(reacting(), { soundReactions: 2 }).reactions, [reactBytes('pulse')], 'a card that moves sound itself is told how');
  const left = config.zones.find(zone => zone.label === 'Left');
  const right = config.zones.find(zone => zone.label === 'Right');
  assert.equal(left.react, 1);
  assert.equal('react' in right, false);
  const startup = config.looks.find(look => look.id === 'lightweaver-section-layout');
  assert.ok(startup, 'the arrangement plays from a startup look');
  assert.equal(startup.zones.find(zone => zone.label === 'Left').react, 1);
});

test('without the capability the config is byte-identical to one with no reactions', () => {
  const plain = JSON.stringify(build(updateSwatch(reacting(), 'aurora', { react: 'off' }), { soundReactions: 1 }));
  assert.equal(JSON.stringify(build(reacting(), {})), plain);
  assert.equal(JSON.stringify(build(reacting(), null)), plain);
  assert.equal(JSON.stringify(build(reacting(), { soundReactions: 0 })), plain);
  assert.equal(plain.includes('react'), false);
});

test('the table keeps at most 8 distinct recipes and the contract drops bad indexes', () => {
  const config = normalizeCardRuntimeConfig({
    led: { pixels: 10 },
    reactions: [reactBytes('pulse'), [1, 2, 3], ...Array.from({ length: 9 }, (_, i) => [i, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0])],
    zones: [{ id: 'z1', react: 1, ranges: [{ start: 0, count: 5 }] }, { id: 'z2', react: 9, ranges: [{ start: 5, count: 5 }] }],
  });
  assert.equal(config.reactions.length, 8);
  assert.equal(config.zones[0].react, 1);
  assert.equal('react' in config.zones[1], false, 'an index past the table is none');
  assert.equal('reactions' in normalizeCardRuntimeConfig({ led: { pixels: 4 } }), false);
});

test('the storage compaction keeps reactions and zone indexes', () => {
  const compact = compactCardStorageConfig(build(reacting(), { soundReactions: 1 }));
  assert.equal(compact.reactions.length, 1);
  assert.equal(compact.zones.find(zone => zone.label === 'Left').react, 1);
});

test('card evidence keeps the soundReactions capability', () => {
  assert.equal(normalizeCardProjectEvidence({ app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.5.0', buildId: 'dev', capabilities: { soundReactions: 1 } }).capabilities.soundReactions, 1);
});
