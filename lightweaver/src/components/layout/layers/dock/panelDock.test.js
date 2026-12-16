import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCKED_DEFAULT_H, DOCK_KEY, clampFloating, defaultDock, dockedOrder, dockPanel, floatPanel, frameHeight, groupOf, hostOf, insertionIndex, joinGroup, moveDocked,
  normaliseDock, resetDock, setActiveTab, setHeight, takeOut,
} from './panelDock.js';

test('the default order is layers, comps, patterns, advanced', () => {
  assert.deepEqual(defaultDock().order, ['layers', 'comps', 'patterns', 'advanced']);
  assert.deepEqual(resetDock(), defaultDock());
});

test('normalise drops unknown ids, repeats, and adds missing panels in their default place', () => {
  const state = normaliseDock({ order: ['advanced', 'bogus', 'layers', 'advanced'] });
  // advanced and layers keep the saved order; the missing two go back after layers.
  assert.deepEqual(state.order, ['advanced', 'layers', 'comps', 'patterns']);
  // comps follows layers when layers is present
  assert.deepEqual(normaliseDock({ order: ['patterns', 'layers', 'advanced'] }).order, ['patterns', 'layers', 'comps', 'advanced']);
  assert.deepEqual(normaliseDock({ order: ['layers', 'advanced'] }).order, ['layers', 'comps', 'patterns', 'advanced']);
});

test('normalise survives garbage and clamps numbers', () => {
  assert.deepEqual(normaliseDock(null), defaultDock());
  assert.deepEqual(normaliseDock('x'), defaultDock());
  const state = normaliseDock({
    floating: { patterns: { x: 10, y: 20, w: 9999, h: 5 }, layers: { x: 'a', y: 1 }, nope: { x: 1, y: 1 } },
    heights: { advanced: 3, layers: -4, comps: 'x' },
  });
  assert.deepEqual(state.floating.patterns, { x: 10, y: 20, w: 560, h: 80 });
  assert.equal(state.floating.layers, undefined);
  assert.equal(state.floating.nope, undefined);
  assert.equal(state.heights.advanced, 60);
  assert.equal(state.heights.layers, undefined);
});

test('moveDocked reorders and un-floats', () => {
  let state = defaultDock();
  state = moveDocked(state, 'layers', 2);
  assert.deepEqual(state.order, ['comps', 'patterns', 'layers', 'advanced']);
  state = floatPanel(state, 'comps', { x: 5, y: 5, w: 300, h: null });
  assert.deepEqual(dockedOrder(state), ['patterns', 'layers', 'advanced']);
  state = dockPanel(state, 'comps', 0);
  assert.deepEqual(dockedOrder(state), ['comps', 'patterns', 'layers', 'advanced']);
  assert.equal(state.floating.comps, undefined);
  assert.deepEqual(moveDocked(state, 'bogus', 0), state);
});

test('moveDocked counts only docked panels for the index', () => {
  let state = floatPanel(defaultDock(), 'comps', { x: 5, y: 5, w: 300, h: null });
  state = moveDocked(state, 'advanced', 1);
  assert.deepEqual(dockedOrder(state), ['layers', 'advanced', 'patterns']);
});

test('setHeight sets, clamps and clears', () => {
  let state = setHeight(defaultDock(), 'advanced', 200);
  assert.equal(state.heights.advanced, 200);
  assert.equal(setHeight(state, 'advanced', 10).heights.advanced, 60);
  assert.equal(setHeight(state, 'advanced', null).heights.advanced, undefined);
});

test('clampFloating keeps the title bar on screen and leaves a fine state alone', () => {
  const fine = floatPanel(defaultDock(), 'patterns', { x: 100, y: 100, w: 300, h: null });
  assert.equal(clampFloating(fine, { width: 1440, height: 900 }), fine);
  const off = floatPanel(defaultDock(), 'patterns', { x: 5000, y: 5000, w: 300, h: 400 });
  const clamped = clampFloating(off, { width: 1000, height: 700 });
  assert.ok(clamped.floating.patterns.x + 300 <= 1000);
  assert.ok(clamped.floating.patterns.y <= 700 - 26);
  assert.ok(clamped.floating.patterns.h >= 80);
});

test('insertionIndex compares the pointer with each midpoint', () => {
  assert.equal(insertionIndex(5, [30, 90, 200]), 0);
  assert.equal(insertionIndex(100, [30, 90, 200]), 2);
  assert.equal(insertionIndex(999, [30, 90, 200]), 3);
});

test('the dock is saved under the v3 key and starts with no groups', () => {
  assert.equal(DOCK_KEY, 'lw_layout_panel_dock_v3');
  assert.deepEqual(defaultDock().groups, {});
});

test('joinGroup puts a panel in another one\'s frame as its last tab and shows it', () => {
  const state = joinGroup(defaultDock(), 'advanced', 'patterns');
  assert.deepEqual(state.groups, { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } });
  assert.deepEqual(state.order, ['layers', 'comps', 'patterns', 'advanced']);
  assert.equal(hostOf(state, 'advanced'), 'patterns');
  assert.deepEqual(groupOf(state, 'advanced'), { host: 'patterns', tabs: ['patterns', 'advanced'], active: 'advanced' });
  assert.equal(groupOf(state, 'layers'), null);
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'patterns']);
  // Joining the same frame again changes nothing.
  assert.equal(joinGroup(state, 'patterns', 'advanced'), state);
});

test('Layers and Comps can neither join nor host a group', () => {
  const state = defaultDock();
  assert.equal(joinGroup(state, 'layers', 'patterns'), state);
  assert.equal(joinGroup(state, 'patterns', 'layers'), state);
  assert.equal(joinGroup(state, 'comps', 'advanced'), state);
  assert.equal(joinGroup(state, 'advanced', 'comps'), state);
  assert.equal(joinGroup(state, 'patterns', 'patterns'), state);
});

test('a joiner that was floating docks into the frame, and a floating frame keeps floating', () => {
  let state = floatPanel(defaultDock(), 'advanced', { x: 5, y: 5, w: 300, h: null });
  state = joinGroup(state, 'advanced', 'patterns');
  assert.equal(state.floating.advanced, undefined);
  state = floatPanel(state, 'patterns', { x: 9, y: 9, w: 300, h: null });
  assert.deepEqual(dockedOrder(state), ['layers', 'comps']);
  assert.equal(state.floating.patterns.x, 9);
});

test('setActiveTab shows one tab of a frame and ignores a panel that is alone', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'patterns');
  state = setActiveTab(state, 'patterns');
  assert.equal(groupOf(state, 'advanced').active, 'patterns');
  assert.equal(setActiveTab(state, 'patterns'), state);
  const alone = defaultDock();
  assert.equal(setActiveTab(alone, 'layers'), alone);
});

test('takeOut ends a two-tab group, keeps the panel docked after the frame, and passes the frame on when the host leaves', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'patterns');
  const out = takeOut(state, 'advanced');
  assert.deepEqual(out.groups, {});
  assert.deepEqual(out.order, ['layers', 'comps', 'patterns', 'advanced']);
  // The host leaves a floating frame: the other tab keeps floating at the same place.
  state = floatPanel(setHeight(state, 'patterns', 300), 'patterns', { x: 9, y: 9, w: 300, h: null });
  const left = takeOut(state, 'patterns');
  assert.deepEqual(left.groups, {});
  assert.equal(left.floating.advanced.x, 9);
  assert.equal(left.floating.patterns, undefined);
  assert.equal(left.heights.advanced, 300);
  assert.equal(takeOut(defaultDock(), 'patterns').groups && Object.keys(takeOut(defaultDock(), 'patterns').groups).length, 0);
});

test('moving a frame moves its tabs together, and takeOut then move sends one tab alone', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'patterns');
  state = moveDocked(state, 'patterns', 0);
  assert.deepEqual(state.order, ['patterns', 'advanced', 'layers', 'comps']);
  assert.deepEqual(dockedOrder(state), ['patterns', 'layers', 'comps']);
  state = moveDocked(takeOut(state, 'advanced'), 'advanced', 3);
  assert.deepEqual(state.order, ['patterns', 'layers', 'comps', 'advanced']);
  assert.deepEqual(state.groups, {});
});

test('a frame has one height, under its host, defaulting to the tallest tab', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'patterns');
  assert.equal(frameHeight(state, 'advanced'), DOCKED_DEFAULT_H.patterns);
  state = setHeight(state, 'advanced', 150);
  assert.equal(state.heights.patterns, 150);
  assert.equal(frameHeight(state, 'patterns'), 150);
  assert.equal(frameHeight(defaultDock(), 'layers'), null);
});

test('normalise repairs saved groups', () => {
  const good = normaliseDock({ groups: { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } } });
  assert.deepEqual(good.groups, { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } });
  // Unknown ids, Layers, Comps and repeats are dropped; fewer than two tabs is no group.
  assert.deepEqual(normaliseDock({ groups: { patterns: { tabs: ['patterns', 'layers'] } } }).groups, {});
  assert.deepEqual(normaliseDock({ groups: { patterns: { tabs: ['patterns', 'bogus', 'comps', 'patterns'] } } }).groups, {});
  assert.deepEqual(normaliseDock({ groups: { layers: { tabs: ['layers', 'advanced'] } } }).groups, {});
  // A bad active falls back to the host; a panel is in one group only.
  const twice = normaliseDock({ groups: { advanced: { tabs: ['advanced', 'patterns'], active: 'zzz' }, patterns: { tabs: ['patterns', 'advanced'] } } });
  // The group whose host comes first in the dock order wins.
  assert.deepEqual(Object.keys(twice.groups), ['patterns']);
  assert.equal(twice.groups.patterns.active, 'patterns');
  // The tabs sit together after their host in order, and a tab never floats on its own.
  const apart = normaliseDock({ order: ['patterns', 'layers', 'comps', 'advanced'], groups: { patterns: { tabs: ['patterns', 'advanced'] } },
    floating: { advanced: { x: 1, y: 1, w: 300, h: null }, patterns: { x: 2, y: 2, w: 300, h: null } } });
  assert.deepEqual(apart.order, ['patterns', 'advanced', 'layers', 'comps']);
  assert.equal(apart.floating.advanced, undefined);
  assert.equal(apart.floating.patterns.x, 2);
  // Garbage in the groups field is ignored.
  assert.deepEqual(normaliseDock({ groups: 'x' }).groups, {});
  assert.deepEqual(normaliseDock({ groups: [1, 2] }).groups, {});
  assert.deepEqual(normaliseDock({ groups: { patterns: 7 } }).groups, {});
});
