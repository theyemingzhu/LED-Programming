import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCKED_DEFAULT_H, DOCKED_MIN_H, DOCK_KEY, DOCK_KEY_V3, LEGACY_FOLD_KEYS, clampDivider, clampFloating, defaultDock, dockedOrder, dockPanel, fillerHost, floatPanel, frameHeight,
  groupOf, hostOf, insertionIndex, isFolded, joinGroup, migrateDock, moveDocked, neighbourBelow,
  normaliseDock, resetDock, setActiveTab, setFolded, setHeight, takeOut,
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

test('the dock is saved under the v4 key and starts with no groups and nothing folded', () => {
  assert.equal(DOCK_KEY, 'lw_layout_panel_dock_v4');
  assert.equal(DOCK_KEY_V3, 'lw_layout_panel_dock_v3');
  assert.deepEqual(defaultDock().groups, {});
  assert.deepEqual(defaultDock().folded, {});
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
  // Layers holds a height too now, so it can sit above the filler; Comps is only its tab row.
  assert.equal(frameHeight(defaultDock(), 'layers'), DOCKED_DEFAULT_H.layers);
  assert.equal(frameHeight(defaultDock(), 'comps'), null);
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

// ---- folds ----

test('setFolded and isFolded work on the frame, so a tab group folds as one', () => {
  let state = setFolded(defaultDock(), 'patterns', true);
  assert.equal(isFolded(state, 'patterns'), true);
  assert.equal(isFolded(state, 'advanced'), false);
  assert.equal(setFolded(state, 'patterns', true), state);
  assert.equal(setFolded(defaultDock(), 'bogus', true).folded.bogus, undefined);
  state = joinGroup(defaultDock(), 'advanced', 'patterns');
  state = setFolded(state, 'advanced', true);
  assert.deepEqual(state.folded, { patterns: true });
  assert.equal(isFolded(state, 'patterns'), true);
  assert.equal(isFolded(setFolded(state, 'patterns', false), 'advanced'), false);
  assert.deepEqual(setFolded(state, 'patterns', false).folded, {});
});

test('normalise keeps folds only for frame hosts and ignores garbage', () => {
  assert.deepEqual(normaliseDock({ folded: { comps: true, patterns: 1, nope: true, layers: true } }).folded, { comps: true, layers: true });
  assert.deepEqual(normaliseDock({ folded: 'x' }).folded, {});
  assert.deepEqual(normaliseDock({ folded: [true] }).folded, {});
  const grouped = normaliseDock({ groups: { patterns: { tabs: ['patterns', 'advanced'] } }, folded: { patterns: true, advanced: true } });
  assert.deepEqual(grouped.folded, { patterns: true });
});

test('fold, height and active tab survive float, redock and a move', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'patterns');
  state = setFolded(setHeight(setActiveTab(state, 'patterns'), 'patterns', 222), 'patterns', true);
  state = floatPanel(state, 'advanced', { x: 5, y: 5, w: 300, h: 200 });
  assert.equal(isFolded(state, 'advanced'), true);
  state = moveDocked(state, 'advanced', 0);
  assert.equal(isFolded(state, 'patterns'), true);
  assert.equal(frameHeight(state, 'patterns'), 222);
  assert.equal(groupOf(state, 'advanced').active, 'patterns');
});

test('takeOut keeps the fold with the frame and gives the leaver the same fold; joinGroup keeps the frame\'s own', () => {
  let state = setFolded(joinGroup(defaultDock(), 'advanced', 'patterns'), 'patterns', true);
  let out = takeOut(state, 'advanced');
  assert.equal(isFolded(out, 'patterns'), true);
  assert.equal(isFolded(out, 'advanced'), true);
  // The host leaves: the frame's fold goes to the tab that stays.
  out = takeOut(state, 'patterns');
  assert.equal(isFolded(out, 'advanced'), true);
  assert.equal(isFolded(out, 'patterns'), true);
  assert.deepEqual(Object.keys(out.folded).sort(), ['advanced', 'patterns']);
  // A folded panel joins an open frame: the frame stays open.
  const joined = joinGroup(setFolded(defaultDock(), 'advanced', true), 'advanced', 'patterns');
  assert.equal(isFolded(joined, 'patterns'), false);
  assert.deepEqual(joined.folded, {});
  // Joining a folded frame leaves it folded.
  assert.equal(isFolded(joinGroup(setFolded(defaultDock(), 'patterns', true), 'advanced', 'patterns'), 'advanced'), true);
});

test('a reset clears every fold', () => {
  assert.deepEqual(resetDock().folded, {});
});

test('the filler is the last open resizable docked frame; folded and floating ones do not count', () => {
  let state = defaultDock();
  assert.equal(fillerHost(state), 'advanced');
  state = setFolded(state, 'advanced', true);
  assert.equal(fillerHost(state), 'patterns');
  state = floatPanel(state, 'patterns', { x: 5, y: 5, w: 300, h: null });
  assert.equal(fillerHost(state), 'layers');
  state = setFolded(state, 'layers', true);
  assert.equal(fillerHost(state), null);
  // Comps is never the filler, even last.
  assert.equal(fillerHost(moveDocked(defaultDock(), 'comps', 3)), 'advanced');
  assert.equal(fillerHost(setFolded(moveDocked(defaultDock(), 'comps', 3), 'advanced', true)), 'patterns');
});

test('a divider trades with the next open resizable frame, skipping Comps and folded ones', () => {
  let state = defaultDock();
  assert.equal(neighbourBelow(state, 'layers'), 'patterns');
  assert.equal(neighbourBelow(state, 'patterns'), 'advanced');
  assert.equal(neighbourBelow(state, 'advanced'), null);
  state = setFolded(state, 'patterns', true);
  assert.equal(neighbourBelow(state, 'layers'), 'advanced');
  const grouped = joinGroup(defaultDock(), 'advanced', 'patterns');
  assert.equal(neighbourBelow(grouped, 'layers'), 'patterns');
  assert.equal(neighbourBelow(grouped, 'advanced'), null);
});

test('clampDivider keeps both sides at the minimum and the frame under its maximum', () => {
  assert.equal(clampDivider({ above: 200, below: 300, delta: 40 }), 40);
  assert.equal(clampDivider({ above: 200, below: 300, delta: -40 }), -40);
  assert.equal(clampDivider({ above: 200, below: 300, delta: 999 }), 300 - DOCKED_MIN_H);
  assert.equal(clampDivider({ above: 200, below: 300, delta: -999 }), DOCKED_MIN_H - 200);
  assert.equal(clampDivider({ above: 200, below: 300, delta: 100, max: 250 }), 50);
  // Already over the maximum: it may still shrink, and does not grow.
  assert.equal(clampDivider({ above: 300, below: 300, delta: 10, max: 250 }), 0);
  assert.equal(clampDivider({ above: 300, below: 300, delta: -10, max: 250 }), -10);
});

test('an arrangement from v3 and the old per-panel fold keys is carried over', () => {
  const store = new Map();
  const storage = { getItem: key => (store.has(key) ? store.get(key) : null) };
  store.set(DOCK_KEY_V3, JSON.stringify({
    order: ['patterns', 'layers', 'comps', 'advanced'], floating: { advanced: { x: 1, y: 2, w: 300, h: null } }, heights: { patterns: 250 },
  }));
  store.set(LEGACY_FOLD_KEYS.comps, '1');
  store.set(LEGACY_FOLD_KEYS.patterns, '1');
  store.set(LEGACY_FOLD_KEYS.layers, '0');
  const state = migrateDock(storage);
  assert.deepEqual(state.order, ['patterns', 'layers', 'comps', 'advanced']);
  assert.equal(state.floating.advanced.x, 1);
  assert.equal(state.heights.patterns, 250);
  assert.deepEqual(state.folded, { patterns: true, comps: true });
  // With nothing saved at all, nothing is folded and the default arrangement stands.
  assert.deepEqual(migrateDock({ getItem: () => null }), defaultDock());
  // A group takes the fold of the tab it shows.
  store.set(DOCK_KEY_V3, JSON.stringify({ groups: { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } } }));
  store.set(LEGACY_FOLD_KEYS.advanced, '1');
  store.set(LEGACY_FOLD_KEYS.patterns, '0');
  assert.deepEqual(migrateDock(storage).folded, { comps: true, patterns: true });
});
