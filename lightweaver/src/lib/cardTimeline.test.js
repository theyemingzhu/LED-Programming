// What the card is sent for the Timeline (docs/timeline.md, sections 4 and 5).
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { normalizeCardRuntimeConfig } from './cardRuntimeContract.js';
import { buildCardTimelineConfig, cardPlaysTimeline, timelineCardSentences } from './cardTimeline.js';
import { makeCompPlaylistItem, normalizeCardPlaylist } from './cardPlaylist.js';
import { readCardTableLimits } from './cardHardwareContract.js';
import { activeGrouping, addBlankGrouping, addLayer, normalizeGroupings, setLayerLook, setLayerMirror } from './groupings.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { normalizeOverlay } from './overlays.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

const strip = (id, pixelCount) => ({ id, name: `Strip ${id}`, pixelCount, pixels: Array.from({ length: pixelCount }, (_, index) => ({ x: index, y: 0 })) });
const strips = [strip('a', 6), strip('b', 6), strip('c', 4)];
const wiring = makeDefaultWiring(strips);
const patchBoard = createDefaultPatchBoard(strips);
const gid = state => activeGrouping(state).id;
const layerId = (state, name) => {
  const find = layers => layers.flatMap(layer => [layer, ...find(layer.children.filter(node => !node.stripId))]);
  return find(activeGrouping(state).layers).find(layer => layer.name === name).id;
};
const TIMELINE = { timeline: 1, lookZoneSets: 1, largeTables: 1 };

function arrangement() {
  let state = normalizeGroupings(null, strips);
  state = addLayer(state, gid(state), { name: 'Left', refs: ['strip:a'] }).state;
  state = addLayer(state, gid(state), { name: 'Right', refs: ['strip:b'] }).state;
  state = setLayerMirror(state, gid(state), layerId(state, 'Right'), layerId(state, 'Left'), { flip: true });
  const one = gid(state);
  const left = layerId(state, 'Left');
  state = setLayerLook(state, one, left, 'aurora');
  state = addBlankGrouping(state, 'Two');
  const two = gid(state);
  state = addLayer(state, two, { name: 'Line', refs: ['strip:c', 'strip:a'] }).state;
  return { state, one, two, left };
}
const comp = (groupingId, extra = {}) => ({ ...makeCompPlaylistItem({ id: groupingId, name: `Comp ${groupingId}` }), createdAt: 0, ...extra });
const build = (groupings, playlist, { timing = { enabled: true, fadeMs: 2000 }, ...extra } = {}) => buildCardRuntimePackageFromProject({
  projectId: 'piece', strips, wiring, patchBoard, groupings,
  standaloneController: { playlist, controls: { playlist: timing } }, ...extra,
}).config;
const evidence = { capabilities: TIMELINE, limits: {} };

test('only a card that advertises timeline is sent a timeline', () => {
  assert.equal(cardPlaysTimeline({ timeline: 1 }), true);
  assert.equal(cardPlaysTimeline({ timeline: 0 }), false);
  assert.equal(cardPlaysTimeline(null), false);
});

test('a layer change becomes a cue on that layer’s zone, with the new swatch’s look', () => {
  const { state, one, left } = arrangement();
  const playlist = [comp(one, { dwellSeconds: 120, changes: [{ at: 900, layerId: left, swatchId: 'ocean', fadeMs: 4000 }] })];
  const config = build(state, playlist, { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence) });
  assert.deepEqual(config.timeline.cues.length, 1);
  const [cue] = config.timeline.cues;
  assert.equal(cue.id, `comp-${one}`);
  assert.equal(cue.at, 90000);
  assert.equal(cue.fadeMs, 4000);
  assert.equal(cue.zone, `layer-${left}`);
  assert.equal(cue.look.patternId, 'ocean');
  assert.equal('id' in cue.look, false);
  assert.equal('label' in cue.look, false);
  const look = config.looks.find(item => item.id === `comp-${one}`);
  assert.ok(look.zones.some(zone => zone.id === cue.zone), 'the cue names a zone the Moment has');
  assert.equal(config.playlist.entries[0].patternId, cue.id, 'cues are keyed by the playlist entry id');
  assert.equal(config.timeline.v, 1);
  assert.equal(config.timeline.end, 'repeat');
});

test('per-Moment fades, brightness points and the end choice ride in the timeline', () => {
  const { state, one } = arrangement();
  const playlist = [comp(one, { dwellSeconds: 60, fade: { ms: 20000, kind: 'dark' }, brightness: [{ at: 0, level: 100 }, { at: 600, level: 40 }] })];
  const config = build(state, playlist, { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence), timing: { enabled: true, fadeMs: 30000, end: 'shuffle' } });
  assert.deepEqual(config.timeline, {
    v: 1, end: 'shuffle',
    fades: [{ id: `comp-${one}`, ms: 20000, kind: 'dark' }],
    bright: [{ id: `comp-${one}`, at: 0, level: 100 }, { id: `comp-${one}`, at: 60000, level: 40 }],
  });
  assert.equal(config.playlist.fadeMs, 30000, 'a card with the Timeline keeps a fade above 10 s');
});

test('nothing to say means no timeline key at all', () => {
  const { state, one } = arrangement();
  const config = build(state, [comp(one)], { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence) });
  assert.equal('timeline' in config, false);
});

test('a card without the Timeline gets exactly today’s config, whatever the Moments hold', () => {
  const { state, one, left } = arrangement();
  const plain = build(state, [comp(one)]);
  const rich = build(state, [comp(one, {
    fade: { ms: 40000, kind: 'dark' }, brightness: [{ at: 0, level: 50 }],
    changes: [{ at: 10, layerId: left, swatchId: 'ocean', fadeMs: 100 }],
  })], { timing: { enabled: true, fadeMs: 2000, end: 'hold' } });
  assert.equal('timeline' in rich, false);
  assert.deepEqual(rich.playlist, { enabled: true, fadeMs: 10000, entries: plain.playlist.entries });
  assert.deepEqual({ ...rich, playlist: null }, { ...plain, playlist: null });
});

test('a Moment with no timing change leaves the card config byte for byte as before', () => {
  const { state, one } = arrangement();
  const before = JSON.stringify(build(state, [comp(one)], { cardCapabilities: { lookZoneSets: 1 } }));
  const capable = JSON.stringify(build(state, [comp(one)], { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence) }));
  assert.equal(capable, before);
});

test('too many layer changes or brightness points stops the save with a sentence', () => {
  const { state, one, left } = arrangement();
  const many = Array.from({ length: 24 }, (_, i) => ({ at: i, layerId: left, swatchId: i % 2 ? 'ocean' : 'fire', fadeMs: 0 }));
  const entries = Array.from({ length: 5 }, (_, i) => comp(one, { id: `c${i}`, changes: many }));
  const limits = readCardTableLimits({ capabilities: TIMELINE, limits: { timelineCues: 96, timelinePoints: 64 } });
  assert.throws(() => build(state, entries, { cardCapabilities: TIMELINE, cardTableLimits: limits }),
    error => error instanceof RangeError && /This project uses 120 layer changes\. This card holds 96 right now\./.test(error.message) && error.delivery === 'not-sent');
  const points = Array.from({ length: 16 }, (_, i) => ({ at: i * 5, level: 50 }));
  const wide = Array.from({ length: 5 }, (_, i) => comp(one, { id: `p${i}`, brightness: points }));
  assert.throws(() => build(state, wide, { cardCapabilities: TIMELINE, cardTableLimits: limits }), /This project uses 80 brightness points\. This card holds 64 right now\./);
  const small = readCardTableLimits({ capabilities: TIMELINE, limits: { timelineCues: 2, timelinePoints: 64 } });
  assert.throws(() => build(state, [comp(one, { changes: many.slice(0, 3) })], { cardCapabilities: TIMELINE, cardTableLimits: small }), /holds 2 right now/);
});

test('the card limits come from what the card reports, 96 and 64 when it says nothing', () => {
  assert.equal(readCardTableLimits({ capabilities: TIMELINE }).timelineCues, 96);
  assert.equal(readCardTableLimits({ capabilities: TIMELINE, limits: { timelineCues: 40, timelinePoints: 20 } }).timelinePoints, 20);
  assert.equal('timelineCues' in readCardTableLimits({ capabilities: { largeTables: 1 } }), false);
});

test('a comp that plays as a recording gets no cues', () => {
  const { state, one, left } = arrangement();
  const overlay = normalizeOverlay({ id: 'o1', name: 'Ember', picture: { mode: 'sweep', speed: 0, width: 0.9, softness: 0, repeat: 1, colours: [[255, 0, 0], [255, 0, 0]], frame: { x: 3, y: 0, halfWidth: 5, halfHeight: 5 } } });
  const withOverlay = { ...state, groupings: state.groupings.map(grouping => (grouping.id === one ? { ...grouping, overlays: [overlay] } : grouping)) };
  const playlist = [comp(one, { changes: [{ at: 10, layerId: left, swatchId: 'ocean', fadeMs: 100 }], brightness: [{ at: 0, level: 60 }] })];
  const config = build(withOverlay, playlist, { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence) });
  assert.equal(config.timeline.cues, undefined);
  assert.equal(config.timeline.bright.length, 1, 'the brightness line still plays');
  const sentences = timelineCardSentences({ playlist: normalizeCardPlaylist(playlist, { allowEmpty: true }), capabilities: TIMELINE, recorded: [`comp-${one}`] });
  assert.deepEqual(sentences, ['The layer changes in Comp g1 cannot play, because it plays as a recording.']);
});

test('timelineCardSentences: one plain sentence for each thing a card without the Timeline cannot play', () => {
  const list = normalizeCardPlaylist([
    comp('g1', { id: 'rings', label: 'Rings', fade: { ms: 20000, kind: 'blend' }, changes: [{ at: 10, layerId: 'a', swatchId: 'gold', fadeMs: 0 }], brightness: [{ at: 0, level: 80 }] }),
    comp('g2', { id: 'dusk', label: 'Dusk', brightness: [{ at: 0, level: 50 }] }),
  ], { allowEmpty: true });
  const sentences = timelineCardSentences({ playlist: list, timing: { fadeMs: 1500, end: 'shuffle' }, capabilities: {} });
  assert.deepEqual(sentences, [
    'The layer changes in Rings wait for the card update.',
    'The brightness line in Rings and Dusk waits for the card update.',
    'Each Moment\'s own fade waits for the card update. Until then every Moment uses the fade of the first one, up to 10 seconds.',
    'Choosing to shuffle at the end waits for the card update. Until then the Timeline repeats.',
  ]);
  for (const sentence of sentences) assert.equal(/[—–]/.test(sentence), false, 'no dashes');
});

test('timelineCardSentences: a plain playlist and a capable card say nothing', () => {
  const plain = normalizeCardPlaylist([comp('g1'), comp('g2', { id: 'x' })], { allowEmpty: true });
  assert.deepEqual(timelineCardSentences({ playlist: plain, timing: { fadeMs: 1500 }, capabilities: {} }), []);
  const rich = normalizeCardPlaylist([comp('g1', { fade: { ms: 3000, kind: 'dark' }, brightness: [{ at: 0, level: 80 }] })], { allowEmpty: true });
  assert.deepEqual(timelineCardSentences({ playlist: rich, timing: { end: 'hold' }, capabilities: TIMELINE }), []);
  const hold = timelineCardSentences({ playlist: plain, timing: { end: 'hold' }, capabilities: {} });
  assert.deepEqual(hold, ['Choosing to hold on the last Moment at the end waits for the card update. Until then the Timeline repeats.']);
  const sameFade = normalizeCardPlaylist([comp('g1', { fade: { ms: 3000, kind: 'blend' } }), comp('g2', { id: 'x', fade: { ms: 3000, kind: 'blend' } })], { allowEmpty: true });
  assert.deepEqual(timelineCardSentences({ playlist: sameFade, timing: {}, capabilities: {} }), [], 'one fade for all is exactly what an older card plays');
  const cutFirst = normalizeCardPlaylist([comp('g1', { fade: { ms: 0, kind: 'cut' } })], { allowEmpty: true });
  assert.equal(timelineCardSentences({ playlist: cutFirst, timing: {}, capabilities: {} }).length, 1, 'a cut is not something an older card plays');
});

test('the card validator refuses a timeline that names what is not there', () => {
  const { state, one, left } = arrangement();
  const good = build(state, [comp(one, { changes: [{ at: 10, layerId: left, swatchId: 'ocean', fadeMs: 100 }] })], { cardCapabilities: TIMELINE, cardTableLimits: readCardTableLimits(evidence) });
  const retry = timeline => normalizeCardRuntimeConfig({ ...good, timelineCapable: true, timeline }, { tableLimits: readCardTableLimits(evidence) });
  assert.deepEqual(retry(good.timeline).timeline, good.timeline, 'a good one round-trips');
  const cue = good.timeline.cues[0];
  const bad = [
    [{ ...good.timeline, end: 'loop' }, /repeat, shuffle or hold/],
    [{ ...good.timeline, v: 2 }, /version 1/],
    [{ ...good.timeline, fades: [{ id: 'nope', ms: 1, kind: 'blend' }] }, /not a Moment in the playlist/],
    [{ ...good.timeline, fades: [{ id: cue.id, ms: 1, kind: 'wipe' }] }, /blend, dark or cut/],
    [{ ...good.timeline, fades: [{ id: cue.id, ms: 70000, kind: 'blend' }] }, /0 to 60000/],
    [{ ...good.timeline, cues: [{ ...cue, zone: 'ghost' }] }, /does not have/],
    [{ ...good.timeline, cues: [{ ...cue, at: 99999999 }] }, /past the end/],
    [{ ...good.timeline, cues: [{ ...cue, fadeMs: -1 }] }, /must fade over/],
    [{ ...good.timeline, bright: [{ id: cue.id, at: 0, level: 4 }] }, /5 to 100/],
    [{ ...good.timeline, bright: [{ id: cue.id, at: 99999999, level: 50 }] }, /past the end/],
  ];
  for (const [timeline, pattern] of bad) assert.throws(() => retry(timeline), pattern);
  assert.throws(() => normalizeCardRuntimeConfig({ ...good, playlist: undefined, timeline: good.timeline }), /needs the timed playlist/);
});

test('buildCardTimelineConfig is undefined for a card without the capability or with the playlist off', () => {
  const list = normalizeCardPlaylist([comp('g1', { brightness: [{ at: 0, level: 50 }] })], { allowEmpty: true });
  assert.equal(buildCardTimelineConfig({ playlist: list, timing: { enabled: true }, capabilities: {} }), undefined);
  assert.equal(buildCardTimelineConfig({ playlist: list, timing: { enabled: false }, capabilities: TIMELINE }), undefined);
  assert.deepEqual(buildCardTimelineConfig({ playlist: list, timing: { enabled: true }, capabilities: TIMELINE }).bright, [{ id: 'comp-g1', at: 0, level: 50 }]);
});
