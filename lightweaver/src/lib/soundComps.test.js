import test from 'node:test';
import assert from 'node:assert/strict';

import { runtimePackageFromSnapshot } from './commissioningRuntimePackage.js';
import { activeGrouping, addLayer, normalizeGroupings, resolveGrouping, setLayerFlow, setLayerLook, setStripLook, updateSwatch } from './groupings.js';
import { groupingReactsToSound } from './soundSpread.js';
import { compNeedsRecording, compRecordingReason } from './compOverlayRecording.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { makeDefaultWiring } from './wiringModel.js';
import { reactBytes, reactionCapabilityOnly } from './soundReaction.js';
import { claimCardSoundPump, cardSoundPumpClaimed } from './soundPumpClaim.js';
import { createSoundSourceControl } from './soundSourceControl.js';
import { mapLayoutPatternFrame } from '../components/layout/hooks/layoutFrameMapping.js';
import { applyPatternPreviewSegmentLooks } from './patternPiecePreview.js';
import { createSoundState } from './soundReaction.js';

// A sound state whose source is on and quiet: reactions are present (full presence), levels zero.
function presentSound() {
  const state = createSoundState();
  let last = null;
  for (let at = 0; at <= 3000; at += 30) last = state.tick(at, { bass: 0, mid: 0, hi: 0 }, true);
  return last;
}

const strip = (id, pixelCount) => ({
  id, name: `Strip ${id}`, pixelCount,
  pixels: Array.from({ length: pixelCount }, (_, index) => ({ x: index, y: 0 })),
});
const strips = [strip('a', 6), strip('b', 6)];
const gid = state => activeGrouping(state).id;
const layerId = (state, name) => activeGrouping(state).layers.find(layer => layer.name === name).id;

function comp(react) {
  let state = normalizeGroupings(null, strips);
  state = addLayer(state, gid(state), { name: 'Left', refs: ['strip:a'] }).state;
  state = addLayer(state, gid(state), { name: 'Right', refs: ['strip:b'] }).state;
  state = updateSwatch(state, 'aurora', { react });
  state = setLayerLook(state, gid(state), layerId(state, 'Left'), 'aurora');
  state = setLayerLook(state, gid(state), layerId(state, 'Right'), 'ocean');
  return state;
}
const resolved = state => resolveGrouping(state, activeGrouping(state));

test('groupingReactsToSound sees a layer swatch and a single strip look', () => {
  assert.equal(groupingReactsToSound(comp('pulse')), true);
  assert.equal(groupingReactsToSound(comp('off')), false);
  assert.equal(groupingReactsToSound(comp('off'), 'missing'), false);
  let state = comp('off');
  state = updateSwatch(state, 'ocean', { react: 'sparkle' });
  state = setStripLook(state, gid(state), 'a', 'ocean');
  assert.equal(groupingReactsToSound(state), true);
});

test('a reaction never makes a comp need a recording', () => {
  const plain = resolved(comp('off'));
  const reacting = resolved(comp('pulse'));
  assert.equal(compNeedsRecording(reacting), false);
  assert.equal(compRecordingReason(reacting), '');
  assert.equal(compRecordingReason(reacting, { flow: true, recipes: true }), '');
  assert.equal(compNeedsRecording(plain), compNeedsRecording(reacting));
  // A comp recorded for another reason keeps that reason, and a reaction adds none.
  let flowing = comp('pulse');
  flowing = setLayerFlow(flowing, gid(flowing), layerId(flowing, 'Left'), { kind: 'centre' });
  assert.equal(compRecordingReason(resolved(flowing)), 'a flow');
  assert.equal(compRecordingReason(resolved(updateSwatch(flowing, 'aurora', { react: 'off' }))), 'a flow');
});

test('a recording render passes no sound, so the bytes carry no reaction', () => {
  const leds = () => [{ r: 200, g: 100, b: 50 }, { r: 10, g: 200, b: 30 }];
  const segment = { id: 'a', pixels: [{ stripId: 'a', sourceLed: 0 }, { stripId: 'a', sourceLed: 1 }], visualLook: { react: reactBytes('pulse') } };
  const frame = { stripFrames: [{ id: 'a', leds: leds() }] };
  const inputs = { strips: [{ id: 'a', pixelCount: 2 }], renderSegments: [segment], previewTime: 1, hidden: {} };
  const silentRender = mapLayoutPatternFrame({ stripFrames: [{ id: 'a', leds: leds() }] }, inputs).get('a').leds;
  assert.deepEqual(silentRender, leds(), 'with no sound the frame is the pattern as it is');
  // The same frame with a live, quiet-but-present sound state is different, so the check above means something.
  const sound = presentSound();
  const reacted = mapLayoutPatternFrame(frame, { ...inputs, sound }).get('a').leds;
  assert.notDeepEqual(reacted, leds());
});

test('the live piece preview hears sound only when it is given', () => {
  const sound = presentSound();
  const segments = [{ id: 'a', pixels: [{}, {}], visualLook: { react: reactBytes('pulse') } }];
  const pixels = () => [{ r: 200, g: 100, b: 50 }, { r: 10, g: 200, b: 30 }];
  const without = pixels();
  applyPatternPreviewSegmentLooks(without, segments, 0);
  assert.deepEqual(without, pixels());
  const withSound = pixels();
  applyPatternPreviewSegmentLooks(withSound, segments, 0, { sound });
  assert.notDeepEqual(withSound, pixels());
});

// Part B: a restore keeps the reactions a card plays.
const snapshot = state => {
  const wiring = makeDefaultWiring(strips);
  return {
    id: 'piece', name: 'Piece',
    layout: { strips, wiring, patchBoard: createDefaultPatchBoard(strips), groupings: state },
    devices: { standaloneController: { playlist: [] } },
  };
};

test('reactionCapabilityOnly keeps nothing but the sound-reaction part', () => {
  assert.equal(reactionCapabilityOnly(null), null);
  assert.equal(reactionCapabilityOnly({}), null);
  assert.equal(reactionCapabilityOnly({ soundReactions: 0, lookZoneSets: 1 }), null);
  assert.deepEqual(reactionCapabilityOnly({ soundReactions: 1, lookZoneSets: 1, layerFlow: 1, layerRecipes: 1 }), { soundReactions: 1 });
});

test('a restore on a card that plays reactions writes them back; other cards get exactly what they got', () => {
  const state = comp('pulse');
  const full = { soundReactions: 1, lookZoneSets: 1, layerFlow: 1, layerRecipes: 1, layerArrangements: 1, sideReflections: 1 };
  const kept = runtimePackageFromSnapshot(snapshot(state), {}, full).config;
  assert.deepEqual(kept.reactions, [reactBytes('pulse').slice(0, 11)]);
  assert.equal(kept.zones.find(zone => zone.label === 'Left').react, 1);
  // Only the reaction part is passed: the rebuilt config equals one made with just that capability.
  const justReactions = runtimePackageFromSnapshot(snapshot(state), {}, { soundReactions: 1 }).config;
  assert.equal(JSON.stringify(kept), JSON.stringify(justReactions));
  // A card without the capability, or with none reported, is byte-identical to today's restore.
  const today = JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}).config);
  assert.equal(JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}, null).config), today);
  assert.equal(JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}, {}).config), today);
  assert.equal(JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}, { soundReactions: 0, lookZoneSets: 1, layerFlow: 1 }).config), today);
  assert.equal(today.includes('react'), false);
});

test('a project with no reactions restores byte-identically whatever the card reports', () => {
  const state = comp('off');
  const full = { soundReactions: 1, lookZoneSets: 1, layerFlow: 1, layerRecipes: 1 };
  assert.equal(
    JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}, full).config),
    JSON.stringify(runtimePackageFromSnapshot(snapshot(state), {}).config),
  );
});

// The one microphone and the one sender.
test('one sender per card: a second claim waits for the first to let go', () => {
  const release = claimCardSoundPump('lightweaver.local');
  assert.equal(typeof release, 'function');
  assert.equal(cardSoundPumpClaimed('lightweaver.local'), true);
  assert.equal(claimCardSoundPump('lightweaver.local'), null);
  assert.equal(typeof claimCardSoundPump('192.168.4.1'), 'function');
  release();
  release();
  assert.equal(cardSoundPumpClaimed('lightweaver.local'), false);
  const again = claimCardSoundPump('lightweaver.local');
  assert.equal(typeof again, 'function');
  again();
});

test('Listen and the Sound row share one microphone and the bands reach a subscriber', async () => {
  const engines = [];
  const control = createSoundSourceControl({
    applySource: () => {}, applyLevels: () => {},
    createEngine: options => { const engine = { options, stopped: 0, start: async () => ({ ok: true }), stop() { this.stopped += 1; } }; engines.push(engine); return engine; },
  });
  const seen = [];
  const off = control.subscribeBands(bands => seen.push(bands));
  await control.startMic();
  await control.startMic(); // a second press from the other screen opens nothing new
  assert.equal(engines.length, 1);
  engines[0].options.onBands({ bass: 0.5, mid: 0.2, hi: 0.1, energy: 0.7 });
  assert.deepEqual(seen.at(-1), { bass: 0.5, mid: 0.2, hi: 0.1, energy: 0.7 });
  control.stopMic();
  assert.equal(engines[0].stopped, 1);
  assert.deepEqual(seen.at(-1), { bass: 0, mid: 0, hi: 0, energy: 0 });
  off();
  const count = seen.length;
  await control.startMic();
  engines[1].options.onBands({ bass: 1, mid: 1, hi: 1, energy: 1 });
  assert.equal(seen.length, count, 'an unsubscribed listener hears nothing');
});

// Part C: every preview and every card write path hears the reactions.
test('segmentsReactToSound is true only when a segment look reacts', async () => {
  const { segmentsReactToSound } = await import('./patternPiecePreview.js');
  assert.equal(segmentsReactToSound([]), false);
  assert.equal(segmentsReactToSound(null), false);
  assert.equal(segmentsReactToSound([{ visualLook: {} }, { visualLook: { react: 'off' } }]), false);
  assert.equal(segmentsReactToSound([{ visualLook: {} }, { visualLook: { react: 'pulse' } }]), true);
});

test('an LED count save keeps the reactions when the project carries its arrangements', async () => {
  const { projectForTypedLedCount } = await import('./applyLedCountToCard.js');
  const { buildCardRuntimePackageFromProject } = await import('./cardRuntimeProject.js');
  const state = comp('pulse');
  const base = snapshot(state);
  const project = {
    projectId: base.id, projectName: base.name, strips, patchBoard: base.layout.patchBoard,
    wiring: base.layout.wiring, standaloneController: base.devices.standaloneController,
    cardCapabilities: { soundReactions: 1 },
  };
  const withArrangements = buildCardRuntimePackageFromProject(projectForTypedLedCount({ ...project, groupings: state })).config;
  assert.deepEqual(withArrangements.reactions, [reactBytes('pulse').slice(0, 11)]);
  const without = buildCardRuntimePackageFromProject(projectForTypedLedCount(project)).config;
  assert.equal(JSON.stringify(without).includes('react'), false);
});
