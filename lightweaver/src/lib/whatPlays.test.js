import test from 'node:test';
import assert from 'node:assert/strict';
import { activeGrouping, normalizeGroupings, playLayerLook, playStripLook, playWholeLook } from './groupings.js';
import { addColumn, selectColumn } from './compColumns.js';
import { setColumnLocked } from './compLock.js';
import { addOverlay } from './overlays.js';
import { playOrder, adjustPlayOrder, compSource, groupTimelinePlan, reportedSource } from './whatPlays.js';
import { makeCompPlaylistItem } from './cardPlaylist.js';
import { publishTimelineFrame, readTimelineEngagement } from '../components/layout/timeline/timelineEngagement.js';

const strips = ['a', 'b', 'c', 'd'].map(id => ({ id, name: 'Branch ' + id, pixelCount: 20 }));
const look = swatchId => ({ swatchId });
const tree = () => normalizeGroupings({ version: 3, activeId: 'g1', swatches: {}, groupings: [{
  id: 'g1', name: 'TEST', seeded: true, stripLooks: {}, layers: [
    { id: 'p16', name: 'GPIO 16', children: [{ stripId: 'a' }, { id: 'tip', name: 'Tip', children: [{ stripId: 'b' }] }] },
    { id: 'p18', name: 'GPIO 18', mirrorOf: 'p16', children: [{ stripId: 'c' }] },
    { id: 'p15', name: 'GPIO 15', children: [{ stripId: 'd' }] },
  ],
}] }, strips);
const row = (s, ref) => playOrder(s, strips).rows.find(item => item.ref === ref);
const adjust = (s, ref, action) => adjustPlayOrder(s, playOrder(s, strips), ref, action);

const report = (options = {}) => {
  const card = { cardId: 'one', bootId: 'boot', projectId: 'tree', projectRevision: 5 };
  const controller = { state: 'other', label: 'Workbench', screen: 'Patterns', source: 'By GPIO · Forge',
    generation: 4, lastActionAt: 100, ...options.controller };
  const row = { ...controller, id: card.cardId, owned: controller.state === 'owned', revision: 5, stale: false, ...options.row };
  return reportedSource({ card, verified: true, projectId: 'tree', ...options, controller, row });
};

test('a project with plain sections has no By GPIO comp playing just because Layout opened', () => {
  assert.equal(compSource(normalizeGroupings(null, strips), strips, () => ''), 'Project sections');
});

test('a viewer sees only the fresh controller report, independent of draft choices', () => {
  assert.equal(report(), 'Last reported · Patterns · By GPIO · Forge');
  assert.equal(report({ controller: { state: 'view', source: 'Ocean' } }), 'Last reported · Patterns · Ocean');
  const long = 'Moonlight on the rocks '.repeat(3) + '🌊';
  assert.equal(report({ controller: { source: long } }), 'Last reported · Patterns · ' + long);
  for (const stale of [
    { verified: false }, { switching: true }, { projectId: 'other' }, { row: { id: 'two' } },
    { row: { stale: true } }, { row: { revision: 4 } }, { row: { source: 'Fire' } },
    { row: { label: 'Another owner' } }, { row: { screen: 'Layout' } },
    { controller: { source: '' } }, { controller: { state: 'checking' } },
    { controller: { state: 'free' } }, { controller: { state: 'owned' }, row: { owned: false } },
  ]) assert.equal(report(stale), '');
});

test('our accepted source follows the current receipt or installed look, never an older frame or the draft', () => {
  const controller = { state: 'owned' };
  const receipt = { cardId: 'one', bootId: 'boot', projectId: 'tree', level: 'screen', screen: 'pattern',
    source: 'By GPIO · Forge', ackAt: 150 };
  const frame = { controller, receipt, sending: true, live: true };
  assert.equal(report(frame), 'Accepted · By GPIO · Forge');
  for (const change of [
    { cardId: 'two' }, { bootId: 'older' }, { projectId: 'previous' }, { ackAt: 99 },
    { source: 'By GPIO · Ocean' }, { screen: 'layout' },
  ]) assert.equal(report({ ...frame, receipt: { ...receipt, ...change } }), '');
  assert.equal(report({ ...frame, row: { generation: 3 } }), '');
  assert.equal(report({ ...frame, sending: false }), '');
  assert.equal(report({ ...frame, timeline: true }), '');
  for (const screen of ['All together', 'Card']) {
    assert.equal(report({ controller: { ...controller, screen, source: 'Aurora' } }), 'Accepted · ' + screen + ' · Aurora');
  }
  const test = { ...controller, screen: 'Test lights', source: 'Check colors', busy: true };
  assert.equal(report({ controller: test }), '');
  assert.equal(report({ controller: test, receipt: { ...receipt, level: 'test', screen: 'layout', source: 'Check colors' }, sending: true }),
    'Accepted · Check colors');
});

test('the group guide describes only the project Timeline, including custom labels and enabled entries', () => {
  const state = addColumn(tree(), 'g1', { name: 'Dusk' }).state;
  const grouping = activeGrouping(state);
  const entry = makeCompPlaylistItem(grouping, 'c2');
  const playlist = [
    { ...entry, label: 'Afterglow' }, { ...entry, label: ' afterglow ' },
    { label: 'Fire', enabled: false }, { label: 'Ocean' },
  ];
  const saved = JSON.stringify(state);
  const store = { playlist, timing: { enabled: true }, implicit: false };
  assert.deepEqual(groupTimelinePlan(grouping, store), {
    names: ['Afterglow', 'Ocean'], onTimeline: true, compLabel: 'Afterglow', autoplay: true,
  });
  assert.deepEqual(groupTimelinePlan(grouping, { ...store, implicit: true, timing: {} }), {
    names: [], onTimeline: false, compLabel: 'TEST Dusk', autoplay: false,
  });
  assert.equal(JSON.stringify(state), saved);
});

test('base counts include inherited and mixed mirror strips, each exactly once', () => {
  let state = playWholeLook(tree(), 'g1', look('forge'));
  state = playLayerLook(state, 'g1', 'p16', look('ocean'));
  const counts = () => playOrder(state, strips).coverage;
  assert.deepEqual(counts(), [{ looks: ['ocean'], count: 3 }, { looks: ['forge'], count: 1 }]);
  state = playStripLook(state, 'g1', 'b', look('fire'));
  assert.deepEqual(counts().find(entry => entry.looks.length > 1), { looks: ['ocean', 'fire'], count: 1 });
  assert.equal(counts().reduce((sum, item) => sum + item.count, 0), 4);
  state = adjust(state, 'layer:whole', 'front');
  assert.deepEqual(counts(), [{ looks: ['forge'], count: 4 }]);
  assert.deepEqual(playOrder(tree(), strips).coverage, [{ looks: [], count: 4 }]);
});

test('a kaleidoscope inherits the nearest active ancestor, including after a whole-piece override', () => {
  const one = strips.slice(0, 1);
  const tree = normalizeGroupings({ version: 3, activeId: 'g1', groupings: [{
    id: 'g1', name: 'Test', layers: [{ id: 'p16', name: 'GPIO 16', look: look('ocean'), children: [
      { id: 'star', name: 'Star', effect: 'kaleidoscope', sides: 2, look: look('ocean'), lookOn: false, children: [{ stripId: 'a' }] },
    ] }],
  }] }, one);
  const strip = s => playOrder(s, one).rows.find(row => row.ref === 'strip:a');
  assert.deepEqual(strip(tree).sources, ['layer:p16']);
  assert.deepEqual(playOrder(tree, one).coverage, [{ looks: ['ocean'], count: 1 }]);
  const whole = playWholeLook(tree, 'g1', look('ocean'));
  assert.deepEqual(strip(whole).sources, ['layer:whole']);
  const hidden = adjustPlayOrder(whole, playOrder(whole, one), 'layer:whole', 'hide');
  assert.deepEqual(strip(hidden).sources, ['layer:p16']);
});

test('the playhead updates its source even when the picture stays still and clears it on release', () => {
  const frame = new Map();
  const publish = label => publishTimelineFrame({ engaged: true, frame, label });
  try {
    publish('Aurora');
    publish('Fire');
    assert.equal(readTimelineEngagement().label, 'Fire');
  } finally {
    publishTimelineFrame({ engaged: false });
  }
  assert.equal(readTimelineEngagement().label, '');
});

test('the controller source names the front row and its base, omitting covered choices', () => {
  const label = (_, swatch) => swatch.toUpperCase();
  let s = playWholeLook(tree(), 'g1', look('forge'));
  s = playLayerLook(s, 'g1', 'p16', look('ocean'));
  assert.match(compSource(s, strips, label), /GPIO 16 OCEAN over FORGE/);
  s = adjust(s, 'layer:whole', 'front');
  assert.match(compSource(s, strips, label), /FORGE/);
  assert.doesNotMatch(compSource(s, strips, label), /OCEAN/);
});

test('What plays reads actual strip winners, inherited groups and mirrors from the active comp', () => {
  let s = playWholeLook(tree(), 'g1', look('forge'));
  s = playLayerLook(s, 'g1', 'p16', look('ocean'));
  const saved = JSON.stringify(s);
  assert.deepEqual(row(s, 'layer:p16').sources, ['layer:p16']);
  assert.deepEqual(row(s, 'strip:b').sources, ['layer:p16']);
  assert.equal(row(s, 'layer:p18').mirror, 'GPIO 16');
  assert.deepEqual(row(s, 'strip:c').sources, ['layer:p16']);
  assert.deepEqual(row(s, 'strip:d').sources, ['layer:whole']);
  assert.ok(row(s, 'layer:whole').actions.includes('front'));
  assert.equal(JSON.stringify(s), saved);
  s = adjust(s, 'layer:p16', 'hide');
  assert.deepEqual(row(s, 'strip:a').sources, ['layer:whole']);
  assert.equal(row(s, 'layer:p16').look, 'ocean');
  s = adjust(s, 'layer:p16', 'front');
  assert.deepEqual(row(s, 'strip:a').sources, ['layer:p16']);
  s = adjust(s, 'layer:whole', 'front');
  assert.deepEqual(row(s, 'strip:a').sources, ['layer:whole']);
  assert.equal(row(s, 'layer:p16').state, 'waiting');
});

test('a later child, covering group and strip keep each other available without removing allocations', () => {
  let s = playLayerLook(tree(), 'g1', 'p16', look('ocean'));
  s = playStripLook(s, 'g1', 'b', look('fire'));
  assert.deepEqual(row(s, 'strip:b').sources, ['strip:b']);
  assert.deepEqual(row(s, 'layer:p16').sources, ['layer:p16', 'strip:b']);
  s = adjust(s, 'layer:p16', 'front');
  assert.deepEqual(row(s, 'layer:tip').sources, ['layer:p16']);
  assert.equal(row(s, 'strip:b').state, 'waiting');
  s = adjust(s, 'strip:b', 'front');
  assert.deepEqual(row(s, 'layer:tip').sources, ['strip:b']);
  assert.equal(row(s, 'strip:a').look, '');
  s = adjust(s, 'layer:p16', 'hide');
  assert.equal(row(s, 'layer:p16').state, 'hidden');
  s = adjust(s, 'layer:p16', 'show');
  assert.deepEqual(row(s, 'strip:b').sources, ['layer:p16']);
});

test('a locked or changed comp never accepts a stale row action', () => {
  let s = playWholeLook(tree(), 'g1', look('forge'));
  const before = playOrder(s, strips);
  const changed = playWholeLook(s, 'g1', look('plasma'));
  assert.equal(adjustPlayOrder(changed, before, 'layer:whole', 'hide'), changed);
  s = addColumn(s, 'g1', { name: 'Other' }).state;
  assert.equal(adjustPlayOrder(s, before, 'layer:whole', 'hide'), s);
  s = setColumnLocked(selectColumn(s, 'g1', 'c1'), 'g1', 'c1', true);
  assert.equal(playOrder(s, strips).locked, true);
  assert.equal(adjust(s, 'layer:whole', 'hide'), s);
});

test('overlays disclose target, mix and opacity, move top-first, and cannot reorder another comp', () => {
  let s = addOverlay(tree(), 'g1', { name: 'Cloud', blend: 'add', amount: 0.4, targets: ['layer:p16'] }).state;
  s = addOverlay(s, 'g1', { name: 'Mask', blend: 'shape' }).state;
  const list = playOrder(s, strips).overlays;
  assert.deepEqual(list.map(item => item.name), ['Mask', 'Cloud']);
  assert.deepEqual(list[1].targets, ['GPIO 16']);
  assert.equal(list[1].blend, 'Add light');
  assert.equal(list[1].amount, 40);
  s = adjust(s, list[1].ref, 'up');
  assert.equal(playOrder(s, strips).overlays[0].name, 'Cloud');
  s = addColumn(s, 'g1', { name: 'B' }).state;
  assert.equal(adjust(s, list[1].ref, 'down'), s);
  s = adjust(s, list[1].ref, 'hide');
  assert.equal(playOrder(s, strips).overlays[0].state, 'hidden');
  assert.equal(playOrder(selectColumn(s, 'g1', 'c1'), strips).overlays[0].state, 'playing');
});
