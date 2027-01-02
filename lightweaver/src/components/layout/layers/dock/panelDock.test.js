import test from 'node:test';
import assert from 'node:assert/strict';
import { withRests,
  DOCKED_DEFAULT_H, DOCK_IDS, DOCKED_MIN_H, DOCK_KEY, DOCK_KEY_V3, DOCK_KEY_V4, LEGACY_FOLD_KEYS, NOT_GROUPABLE, PATTERN_TAB_KEY,
  clampDivider, clampFloating, closePanel, defaultDock, dockedOrder, dockPanel, fillerHost, floatPanel, floatRectOf, frameHeight, frameIds,
  groupOf, hostOf, insertionIndex, isClosed, isFloatingFrame, isFolded, isGroupable, joinGroup, leaveStack, migrateDock, moveDocked, neighbourBelow,
  SECOND_DEFAULT_W, SECOND_MAX_W, SECOND_MIN_W, columnOf, hasSecondColumn, iconicTop, isIconic, moveToSecond, secondOrder, setIconic, setSecondWidth, windowPanels,
  normaliseDock, openPanel, resetDock, setActiveTab, setFolded, letGoOnce, revealDelta, roomStyle, setHeight, setPanelOpen, shownIn, stackFrame, stackOf, takeOut, upgradeDock, visibleTabs,
} from './panelDock.js';

// Five panels, none grouped: the dock as it was before Swatches and Overlays shared a frame.
const alone = () => normaliseDock({ groups: {} });
const rect = (x = 5, y = 5, extra = {}) => ({ x, y, w: 300, h: null, ...extra });

test('the default order is layers, comps, swatches, overlays, advanced, with Swatches and Overlays as tabs of one frame', () => {
  assert.deepEqual(defaultDock().order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  assert.deepEqual(defaultDock().groups, { swatches: { tabs: ['swatches', 'overlays'], active: 'swatches' } });
  assert.deepEqual(resetDock(), defaultDock());
  assert.deepEqual(dockedOrder(defaultDock()), ['layers', 'comps', 'swatches', 'motion', 'advanced']);
  assert.equal(hostOf(defaultDock(), 'overlays'), 'swatches');
  // A fresh object each time: nobody shares the default group.
  assert.notEqual(defaultDock().groups, defaultDock().groups);
});

test('normalise drops unknown ids, repeats, and adds missing panels in their default place', () => {
  const state = normaliseDock({ order: ['advanced', 'bogus', 'layers', 'advanced'] });
  // advanced and layers keep the saved order; the missing ones go back after layers, tabs after their host.
  assert.deepEqual(state.order, ['advanced', 'layers', 'properties', 'comps', 'swatches', 'overlays', 'motion']);
  assert.deepEqual(normaliseDock({ order: ['swatches', 'layers', 'advanced'] }).order, ['swatches', 'overlays', 'motion', 'layers', 'properties', 'comps', 'advanced']);
  assert.deepEqual(normaliseDock({ order: ['layers', 'advanced'] }).order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
});

test('normalise survives garbage and clamps numbers', () => {
  assert.deepEqual(normaliseDock(null), defaultDock());
  assert.deepEqual(normaliseDock('x'), defaultDock());
  const state = normaliseDock({
    floating: { swatches: { x: 10, y: 20, w: 9999, h: 5 }, layers: { x: 'a', y: 1 }, nope: { x: 1, y: 1 } },
    heights: { advanced: 3, layers: -4, comps: 'x' },
  });
  assert.deepEqual(state.floating.swatches, { x: 10, y: 20, w: 560, h: 80 });
  assert.equal(state.floating.layers, undefined);
  assert.equal(state.floating.nope, undefined);
  assert.equal(state.heights.advanced, 60);
  assert.equal(state.heights.layers, undefined);
});

test('moveDocked reorders and un-floats', () => {
  let state = alone();
  state = moveDocked(state, 'layers', 2);
  assert.deepEqual(state.order, ['properties', 'comps', 'swatches', 'layers', 'overlays', 'motion', 'advanced']);
  state = floatPanel(state, 'comps', rect());
  assert.deepEqual(dockedOrder(state), ['swatches', 'layers', 'overlays', 'motion', 'advanced']);
  state = dockPanel(state, 'comps', 0);
  assert.deepEqual(dockedOrder(state), ['comps', 'swatches', 'layers', 'overlays', 'motion', 'advanced']);
  assert.equal(state.floating.comps, undefined);
  assert.deepEqual(moveDocked(state, 'bogus', 0), state);
});

test('moveDocked counts only docked panels for the index', () => {
  let state = floatPanel(alone(), 'comps', rect());
  state = moveDocked(state, 'advanced', 1);
  assert.deepEqual(dockedOrder(state), ['layers', 'advanced', 'swatches', 'overlays', 'motion']);
});

test('setHeight sets, clamps and clears', () => {
  let state = setHeight(defaultDock(), 'advanced', 200);
  assert.equal(state.heights.advanced, 200);
  assert.equal(setHeight(state, 'advanced', 10).heights.advanced, 60);
  assert.equal(setHeight(state, 'advanced', null).heights.advanced, undefined);
});

test('clampFloating keeps the title bar on screen and leaves a fine state alone', () => {
  const fine = floatPanel(defaultDock(), 'swatches', rect(100, 100));
  assert.equal(clampFloating(fine, { width: 1440, height: 900 }), fine);
  const off = floatPanel(defaultDock(), 'swatches', { x: 5000, y: 5000, w: 300, h: 400 });
  const clamped = clampFloating(off, { width: 1000, height: 700 });
  assert.ok(clamped.floating.swatches.x + 300 <= 1000);
  assert.ok(clamped.floating.swatches.y <= 700 - 26);
  assert.ok(clamped.floating.swatches.h >= 80);
});

test('insertionIndex compares the pointer with each midpoint', () => {
  assert.equal(insertionIndex(5, [30, 90, 200]), 0);
  assert.equal(insertionIndex(100, [30, 90, 200]), 2);
  assert.equal(insertionIndex(999, [30, 90, 200]), 3);
});

test('the dock is saved under the v5 key; older keys are still known for the one-time carry-over', () => {
  assert.equal(DOCK_KEY, 'lw_layout_panel_dock_v5');
  assert.equal(DOCK_KEY_V4, 'lw_layout_panel_dock_v4');
  assert.equal(DOCK_KEY_V3, 'lw_layout_panel_dock_v3');
  assert.deepEqual(defaultDock().folded, {});
  assert.deepEqual(defaultDock().stacks, {});
  assert.deepEqual(defaultDock().closed, { properties: true });
});

test('joinGroup puts a panel in another one\'s frame as its last tab and shows it', () => {
  const state = joinGroup(defaultDock(), 'advanced', 'swatches');
  assert.deepEqual(state.groups, { swatches: { tabs: ['swatches', 'overlays', 'advanced'], active: 'advanced' } });
  assert.deepEqual(state.order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'advanced', 'motion']);
  assert.equal(hostOf(state, 'advanced'), 'swatches');
  assert.deepEqual(groupOf(state, 'advanced'), { host: 'swatches', tabs: ['swatches', 'overlays', 'advanced'], active: 'advanced' });
  assert.equal(groupOf(state, 'layers'), null);
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'swatches', 'motion']);
  // Joining the same frame again changes nothing.
  assert.equal(joinGroup(state, 'swatches', 'advanced'), state);
});

test('any panel can join any frame and host one: Layers and Comps are no longer left out', () => {
  assert.deepEqual(NOT_GROUPABLE, []);
  assert.equal(isGroupable('layers'), true);
  assert.equal(isGroupable('comps'), true);
  assert.equal(isGroupable('bogus'), false);
  const state = alone();
  const layersIn = joinGroup(state, 'layers', 'advanced');
  assert.deepEqual(layersIn.groups, { advanced: { tabs: ['advanced', 'layers'], active: 'layers' } });
  assert.deepEqual(layersIn.order, ['properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced', 'layers']);
  const compsHost = joinGroup(state, 'advanced', 'comps');
  assert.deepEqual(compsHost.groups.comps.tabs, ['comps', 'advanced']);
  // Layers hosting a frame, with Comps as a tab.
  const both = joinGroup(state, 'comps', 'layers');
  assert.deepEqual(both.groups.layers, { tabs: ['layers', 'comps'], active: 'comps' });
  assert.deepEqual(both.order, ['layers', 'comps', 'properties', 'swatches', 'overlays', 'motion', 'advanced']);
  assert.equal(joinGroup(state, 'swatches', 'swatches'), state);
});

test('a joiner that was floating docks into the frame, and a floating frame keeps floating', () => {
  let state = floatPanel(alone(), 'advanced', rect());
  state = joinGroup(state, 'advanced', 'swatches');
  assert.equal(state.floating.advanced, undefined);
  state = floatPanel(state, 'swatches', rect(9, 9));
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'overlays', 'motion']);
  assert.equal(state.floating.swatches.x, 9);
});

test('setActiveTab shows one tab of a frame and ignores a panel that is alone', () => {
  let state = defaultDock();
  state = setActiveTab(state, 'overlays');
  assert.equal(groupOf(state, 'swatches').active, 'overlays');
  assert.equal(setActiveTab(state, 'overlays'), state);
  const single = defaultDock();
  assert.equal(setActiveTab(single, 'layers'), single);
});

test('takeOut ends a two-tab group, keeps the panel docked after the frame, and passes the frame on when the host leaves', () => {
  let state = defaultDock();
  const out = takeOut(state, 'overlays');
  assert.deepEqual(out.groups, {});
  assert.deepEqual(out.order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  assert.deepEqual(dockedOrder(out), ['layers', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  // The host leaves a floating frame: the other tab keeps floating at the same place.
  state = floatPanel(setHeight(state, 'swatches', 300), 'swatches', rect(9, 9));
  const left = takeOut(state, 'swatches');
  assert.deepEqual(left.groups, {});
  assert.equal(left.floating.overlays.x, 9);
  assert.equal(left.floating.swatches, undefined);
  assert.equal(left.heights.overlays, 300);
  assert.equal(takeOut(alone(), 'layers').groups && Object.keys(takeOut(alone(), 'layers').groups).length, 0);
});

test('moving a frame moves its tabs together, and takeOut then move sends one tab alone', () => {
  let state = moveDocked(defaultDock(), 'swatches', 0);
  assert.deepEqual(state.order, ['swatches', 'overlays', 'layers', 'properties', 'comps', 'motion', 'advanced']);
  assert.deepEqual(dockedOrder(state), ['swatches', 'layers', 'comps', 'motion', 'advanced']);
  state = moveDocked(takeOut(state, 'overlays'), 'overlays', 4);
  assert.deepEqual(state.order, ['swatches', 'layers', 'properties', 'comps', 'motion', 'overlays', 'advanced']);
  assert.deepEqual(state.groups, {});
});

test('a frame has one height, under its host, defaulting to the tallest tab it shows', () => {
  let state = joinGroup(defaultDock(), 'advanced', 'swatches');
  assert.equal(frameHeight(state, 'advanced'), DOCKED_DEFAULT_H.swatches);
  state = setHeight(state, 'advanced', 150);
  assert.equal(state.heights.swatches, 150);
  assert.equal(frameHeight(state, 'swatches'), 150);
  // Layers holds a height too, so it can sit above the filler; Comps is only its tab row.
  assert.equal(frameHeight(defaultDock(), 'layers'), DOCKED_DEFAULT_H.layers);
  assert.equal(frameHeight(defaultDock(), 'comps'), null);
  // A frame showing Comps is only that row, whatever height it was given; Layers in the same frame is a full panel again.
  const withComps = setHeight(joinGroup(alone(), 'comps', 'layers'), 'layers', 400);
  assert.equal(frameHeight(withComps, 'layers'), null);
  assert.equal(frameHeight(setActiveTab(withComps, 'layers'), 'comps'), 400);
});

test('normalise repairs saved groups', () => {
  const good = normaliseDock({ groups: { swatches: { tabs: ['swatches', 'advanced'], active: 'advanced' } } });
  assert.deepEqual(good.groups, { swatches: { tabs: ['swatches', 'advanced'], active: 'advanced' } });
  // Layers and Comps may be tabs too. Unknown ids and repeats are dropped; fewer than two tabs is no group.
  assert.deepEqual(normaliseDock({ groups: { swatches: { tabs: ['swatches', 'layers'] } } }).groups, { swatches: { tabs: ['swatches', 'layers'], active: 'swatches' } });
  assert.deepEqual(normaliseDock({ groups: { swatches: { tabs: ['swatches', 'bogus', 'swatches'] } } }).groups, {});
  assert.deepEqual(normaliseDock({ groups: { layers: { tabs: ['layers', 'comps'] } } }).groups, { layers: { tabs: ['layers', 'comps'], active: 'layers' } });
  // A bad active falls back to the host; a panel is in one group only.
  const twice = normaliseDock({ groups: { advanced: { tabs: ['advanced', 'swatches'], active: 'zzz' }, swatches: { tabs: ['swatches', 'advanced'] } } });
  // The group whose host comes first in the dock order wins.
  assert.deepEqual(Object.keys(twice.groups), ['swatches']);
  assert.equal(twice.groups.swatches.active, 'swatches');
  // The tabs sit together after their host in order, and a tab never floats on its own.
  const apart = normaliseDock({ order: ['swatches', 'layers', 'comps', 'advanced'], groups: { swatches: { tabs: ['swatches', 'advanced'] } },
    floating: { advanced: rect(1, 1), swatches: rect(2, 2) } });
  // Overlays, missing from the saved order, comes back right after Swatches, the default panel before it.
  assert.deepEqual(apart.order, ['swatches', 'advanced', 'overlays', 'motion', 'layers', 'properties', 'comps']);
  assert.equal(apart.floating.advanced, undefined);
  assert.equal(apart.floating.swatches.x, 2);
  // Garbage in the groups field is the default (Swatches and Overlays together); an empty object is no groups at all.
  assert.deepEqual(normaliseDock({ groups: 'x' }).groups, defaultDock().groups);
  assert.deepEqual(normaliseDock({ groups: [1, 2] }).groups, defaultDock().groups);
  assert.deepEqual(normaliseDock({}).groups, defaultDock().groups);
  assert.deepEqual(normaliseDock({ groups: {} }).groups, {});
  assert.deepEqual(normaliseDock({ groups: { swatches: 7 } }).groups, {});
});

// ---- folds ----

test('setFolded and isFolded work on the frame, so a tab group folds as one', () => {
  let state = setFolded(alone(), 'swatches', true);
  assert.equal(isFolded(state, 'swatches'), true);
  assert.equal(isFolded(state, 'advanced'), false);
  assert.equal(setFolded(state, 'swatches', true), state);
  assert.equal(setFolded(defaultDock(), 'bogus', true).folded.bogus, undefined);
  state = setFolded(defaultDock(), 'overlays', true);
  assert.deepEqual(state.folded, { swatches: true });
  assert.equal(isFolded(state, 'swatches'), true);
  assert.equal(isFolded(setFolded(state, 'swatches', false), 'overlays'), false);
  assert.deepEqual(setFolded(state, 'swatches', false).folded, {});
});

test('normalise keeps folds only for frame hosts and ignores garbage', () => {
  assert.deepEqual(normaliseDock({ folded: { comps: true, swatches: 1, nope: true, layers: true } }).folded, { comps: true, layers: true });
  assert.deepEqual(normaliseDock({ folded: 'x' }).folded, {});
  assert.deepEqual(normaliseDock({ folded: [true] }).folded, {});
  const grouped = normaliseDock({ folded: { swatches: true, overlays: true } });
  assert.deepEqual(grouped.folded, { swatches: true });
});

test('fold, height and active tab survive float, redock and a move', () => {
  let state = defaultDock();
  state = setFolded(setHeight(setActiveTab(state, 'overlays'), 'swatches', 222), 'swatches', true);
  state = floatPanel(state, 'overlays', { x: 5, y: 5, w: 300, h: 200 });
  assert.equal(isFolded(state, 'overlays'), true);
  state = moveDocked(state, 'overlays', 0);
  assert.equal(isFolded(state, 'swatches'), true);
  assert.equal(frameHeight(state, 'swatches'), 222);
  assert.equal(groupOf(state, 'swatches').active, 'overlays');
});

test('takeOut keeps the fold with the frame and gives the leaver the same fold; joinGroup keeps the frame\'s own', () => {
  const state = setFolded(defaultDock(), 'swatches', true);
  let out = takeOut(state, 'overlays');
  assert.equal(isFolded(out, 'swatches'), true);
  assert.equal(isFolded(out, 'overlays'), true);
  // The host leaves: the frame's fold goes to the tab that stays.
  out = takeOut(state, 'swatches');
  assert.equal(isFolded(out, 'overlays'), true);
  assert.equal(isFolded(out, 'swatches'), true);
  assert.deepEqual(Object.keys(out.folded).sort(), ['overlays', 'swatches']);
  // A folded panel joins an open frame: the frame stays open.
  const joined = joinGroup(setFolded(defaultDock(), 'advanced', true), 'advanced', 'swatches');
  assert.equal(isFolded(joined, 'swatches'), false);
  assert.deepEqual(joined.folded, {});
  // Joining a folded frame leaves it folded.
  assert.equal(isFolded(joinGroup(setFolded(defaultDock(), 'swatches', true), 'advanced', 'swatches'), 'advanced'), true);
});

test('a reset clears every fold, stack and closed panel', () => {
  assert.deepEqual(resetDock().folded, {});
  assert.deepEqual(resetDock().closed, { properties: true });
});

test('the filler is the last open resizable docked frame; folded and floating ones do not count', () => {
  let state = defaultDock();
  assert.equal(fillerHost(state), 'advanced');
  state = setFolded(state, 'advanced', true);
  assert.equal(fillerHost(state), 'motion');
  state = setFolded(state, 'motion', true);
  assert.equal(fillerHost(state), 'swatches');
  state = floatPanel(state, 'swatches', rect());
  assert.equal(fillerHost(state), 'layers');
  state = setFolded(state, 'layers', true);
  assert.equal(fillerHost(state), null);
  // Comps is never the filler, even last.
  assert.equal(fillerHost(moveDocked(defaultDock(), 'comps', 4)), 'advanced');
  assert.equal(fillerHost(setFolded(moveDocked(defaultDock(), 'comps', 4), 'advanced', true)), 'motion');
  // A frame that shows Comps has no height to trade either; showing Layers in it makes it a filler again.
  const tabbed = moveDocked(joinGroup(alone(), 'comps', 'advanced'), 'advanced', 4);
  assert.equal(fillerHost(tabbed), 'motion');
  assert.equal(fillerHost(setActiveTab(tabbed, 'advanced')), 'advanced');
});

test('a divider trades with the next open resizable frame, skipping Comps and folded ones', () => {
  let state = defaultDock();
  assert.equal(neighbourBelow(state, 'layers'), 'swatches');
  assert.equal(neighbourBelow(state, 'swatches'), 'motion');
  assert.equal(neighbourBelow(state, 'motion'), 'advanced');
  assert.equal(neighbourBelow(state, 'advanced'), null);
  state = setFolded(state, 'swatches', true);
  assert.equal(neighbourBelow(state, 'layers'), 'motion');
  const grouped = joinGroup(defaultDock(), 'advanced', 'swatches');
  assert.equal(neighbourBelow(grouped, 'layers'), 'swatches');
  assert.equal(neighbourBelow(grouped, 'advanced'), 'motion');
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

// ---- v4 to v5 ----

const memoryStorage = entries => {
  const store = new Map(Object.entries(entries));
  return { getItem: key => (store.has(key) ? store.get(key) : null) };
};

test('a v4 arrangement keeps the old Pattern panel\'s place, float rectangle, height and fold, as the Swatches and Overlays frame', () => {
  const v4 = { order: ['patterns', 'layers', 'comps', 'advanced'], floating: { patterns: rect(1, 2), advanced: rect(7, 8) }, heights: { patterns: 250 }, folded: { patterns: true, comps: true } };
  const state = migrateDock(memoryStorage({ [DOCK_KEY_V4]: JSON.stringify(v4) }));
  assert.deepEqual(state.order, ['swatches', 'overlays', 'motion', 'layers', 'properties', 'comps', 'advanced']);
  assert.deepEqual(state.groups, { swatches: { tabs: ['swatches', 'overlays'], active: 'swatches' } });
  assert.deepEqual(state.floating.swatches, rect(1, 2));
  assert.equal(state.floating.advanced.x, 7);
  assert.equal(state.heights.swatches, 250);
  assert.deepEqual(state.folded, { swatches: true, comps: true });
  assert.equal(state.floating.patterns, undefined);
});

test('the inner tab that was open becomes the tab shown', () => {
  const v4 = JSON.stringify({ order: ['layers', 'comps', 'patterns', 'advanced'] });
  assert.equal(groupOf(migrateDock(memoryStorage({ [DOCK_KEY_V4]: v4, [PATTERN_TAB_KEY]: 'overlays' })), 'swatches').active, 'overlays');
  assert.equal(groupOf(migrateDock(memoryStorage({ [DOCK_KEY_V4]: v4, [PATTERN_TAB_KEY]: 'swatches' })), 'swatches').active, 'swatches');
  assert.equal(groupOf(migrateDock(memoryStorage({ [DOCK_KEY_V4]: v4, [PATTERN_TAB_KEY]: 'junk' })), 'swatches').active, 'swatches');
  assert.equal(groupOf(upgradeDock(JSON.parse(v4), 'overlays'), 'swatches').active, 'overlays');
});

test('a v4 frame that held the Pattern panel with another keeps both of its tabs, and the Pattern panel becomes two', () => {
  const v4 = { groups: { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } }, floating: { patterns: rect(3, 3) }, folded: { patterns: true } };
  const asHost = migrateDock(memoryStorage({ [DOCK_KEY_V4]: JSON.stringify(v4) }));
  assert.deepEqual(asHost.groups, { swatches: { tabs: ['swatches', 'overlays', 'advanced'], active: 'advanced' } });
  assert.equal(asHost.floating.swatches.x, 3);
  assert.deepEqual(asHost.folded, { swatches: true });
  // The Pattern panel only joined another frame: the frame keeps its host, and the tab shown inside it is the one that was open.
  const asTab = upgradeDock({ groups: { advanced: { tabs: ['advanced', 'patterns'], active: 'patterns' } }, floating: { advanced: rect(4, 4) } }, 'overlays');
  assert.deepEqual(asTab.groups, { advanced: { tabs: ['advanced', 'swatches', 'overlays'], active: 'overlays' } });
  assert.equal(asTab.floating.advanced.x, 4);
  assert.deepEqual(asTab.order.slice(0, 7).sort(), ['advanced', 'comps', 'layers', 'motion', 'overlays', 'properties', 'swatches']);
});

test('a v4 state with Swatches or Overlays-free garbage still reads, and the v5 key wins over older ones', () => {
  assert.deepEqual(upgradeDock(null), defaultDock());
  assert.deepEqual(upgradeDock({ groups: 'x', order: 'y' }).groups, defaultDock().groups);
  assert.deepEqual(migrateDock({ getItem: () => null }), defaultDock());
  assert.deepEqual(migrateDock({ getItem() { throw new Error('x'); } }), defaultDock());
});

test('an arrangement from v3 and the old per-panel fold keys is carried over', () => {
  const store = new Map();
  const storage = { getItem: key => (store.has(key) ? store.get(key) : null) };
  store.set(DOCK_KEY_V3, JSON.stringify({
    order: ['patterns', 'layers', 'comps', 'advanced'], floating: { advanced: rect(1, 2) }, heights: { patterns: 250 },
  }));
  store.set(LEGACY_FOLD_KEYS.comps, '1');
  store.set(LEGACY_FOLD_KEYS.patterns, '1');
  store.set(LEGACY_FOLD_KEYS.layers, '0');
  const state = migrateDock(storage);
  assert.deepEqual(state.order, ['swatches', 'overlays', 'motion', 'layers', 'properties', 'comps', 'advanced']);
  assert.equal(state.floating.advanced.x, 1);
  assert.equal(state.heights.swatches, 250);
  assert.deepEqual(state.folded, { swatches: true, comps: true });
  // With nothing saved at all, nothing is folded and the default arrangement stands.
  assert.deepEqual(migrateDock({ getItem: () => null }), defaultDock());
  // A group takes the fold of the tab it shows.
  store.set(DOCK_KEY_V3, JSON.stringify({ groups: { patterns: { tabs: ['patterns', 'advanced'], active: 'advanced' } } }));
  store.set(LEGACY_FOLD_KEYS.advanced, '1');
  store.set(LEGACY_FOLD_KEYS.patterns, '0');
  assert.deepEqual(migrateDock(storage).folded, { comps: true, swatches: true });
});

// ---- closed panels ----

test('closing a panel keeps its place and group; opening it again puts it back', () => {
  let state = closePanel(defaultDock(), 'overlays');
  assert.equal(isClosed(state, 'overlays'), true);
  assert.deepEqual(state.closed, { overlays: true, properties: true });
  // It stays in the order and in its group, but the frame shows only what is open.
  assert.deepEqual(state.order, defaultDock().order);
  assert.deepEqual(frameIds(state, 'swatches'), ['swatches', 'overlays']);
  assert.deepEqual(visibleTabs(state, 'swatches'), ['swatches']);
  assert.equal(groupOf(state, 'swatches'), null);
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'swatches', 'motion', 'advanced']);
  assert.equal(closePanel(state, 'overlays'), state);
  state = openPanel(state, 'overlays');
  assert.deepEqual(state.closed, { properties: true });
  assert.deepEqual(groupOf(state, 'swatches'), { host: 'swatches', tabs: ['swatches', 'overlays'], active: 'overlays' });
  assert.equal(openPanel(state, 'overlays'), state);
  assert.equal(setPanelOpen(state, 'layers', false).closed.layers, true);
  assert.equal(setPanelOpen(closePanel(state, 'layers'), 'layers', true).closed.layers, undefined);
  assert.equal(closePanel(state, 'bogus'), state);
});

test('a frame whose panels are all closed leaves the column, and the others close ranks', () => {
  let state = closePanel(closePanel(defaultDock(), 'swatches'), 'overlays');
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'motion', 'advanced']);
  assert.equal(fillerHost(state), 'advanced');
  state = closePanel(state, 'advanced');
  assert.equal(fillerHost(state), 'motion');
  assert.equal(fillerHost(closePanel(state, 'motion')), 'layers');
  // Closing the active tab shows the one that is left; the host closed leaves the others on the same frame.
  const hostClosed = closePanel(defaultDock(), 'swatches');
  assert.equal(shownIn(hostClosed, 'overlays'), 'overlays');
  assert.equal(shownIn(hostClosed, 'swatches'), 'overlays');
  assert.equal(hostOf(hostClosed, 'overlays'), 'swatches');
});

test('a closed panel keeps the float rectangle and fold of its frame, and a panel taken out of a group opens as its own frame', () => {
  let state = floatPanel(defaultDock(), 'swatches', rect(40, 50));
  state = closePanel(state, 'swatches');
  assert.equal(isFloatingFrame(state, 'overlays'), true);
  assert.deepEqual(floatRectOf(state, 'overlays'), rect(40, 50));
  // The group is gone (Overlays was taken out) before Swatches opens again: it comes back as its own docked frame at its place.
  let gone = closePanel(defaultDock(), 'overlays');
  gone = takeOut(gone, 'swatches');
  assert.deepEqual(gone.groups, {});
  gone = openPanel(gone, 'overlays');
  assert.equal(groupOf(gone, 'overlays'), null);
  // Swatches was taken out after the frame, so Overlays keeps its own earlier place in the order.
  assert.deepEqual(dockedOrder(gone), ['layers', 'comps', 'overlays', 'swatches', 'motion', 'advanced']);
});

test('normalise keeps closed only for known panels and ignores garbage', () => {
  assert.deepEqual(normaliseDock({ closed: { layers: true, bogus: true, comps: 1 } }).closed, { layers: true, properties: true });
  assert.deepEqual(normaliseDock({ closed: 'x' }).closed, { properties: true });
  assert.deepEqual(normaliseDock({ closed: [true] }).closed, { properties: true });
  // An arrangement that already lists Properties decides for itself: open stays open, closed stays closed.
  assert.deepEqual(normaliseDock({ order: [...DOCK_IDS], closed: {} }).closed, {});
  assert.deepEqual(normaliseDock({ order: [...DOCK_IDS], closed: { properties: true } }).closed, { properties: true });
  // One saved before Properties existed gets it closed, so its layout does not change.
  assert.deepEqual(normaliseDock({ order: ['layers', 'comps', 'swatches', 'overlays', 'motion', 'advanced'] }).closed, { properties: true });
});

test('a tab dragged out of a frame whose other tab is closed leaves a closed panel alone, and the rest still work', () => {
  const state = takeOut(closePanel(defaultDock(), 'overlays'), 'swatches');
  assert.deepEqual(state.groups, {});
  assert.equal(isClosed(state, 'overlays'), true);
  assert.deepEqual(dockedOrder(state), ['layers', 'comps', 'swatches', 'motion', 'advanced']);
});

// ---- floating stacks ----

const floating = (id, x = 20, y = 30) => floatPanel(alone(), id, rect(x, y));

test('dropping a frame above or below a floating frame makes a stack in that frame\'s window', () => {
  const start = floating('layers');
  const below = stackFrame(start, 'advanced', 'layers', 'below');
  assert.deepEqual(below.stacks, { layers: ['layers', 'advanced'] });
  assert.deepEqual(below.floating, { layers: rect(20, 30) });
  assert.deepEqual(stackOf(below, 'advanced'), { top: 'layers', hosts: ['layers', 'advanced'] });
  assert.equal(isFloatingFrame(below, 'advanced'), true);
  assert.deepEqual(floatRectOf(below, 'advanced'), rect(20, 30));
  assert.deepEqual(dockedOrder(below), ['comps', 'swatches', 'overlays', 'motion']);
  // Above puts it first, and the window's rectangle passes to the new top frame.
  const above = stackFrame(start, 'advanced', 'layers', 'above');
  assert.deepEqual(above.stacks, { advanced: ['advanced', 'layers'] });
  assert.deepEqual(above.floating, { advanced: rect(20, 30) });
  // A third frame goes between the two.
  const three = stackFrame(below, 'comps', 'layers', 'below');
  assert.deepEqual(three.stacks.layers, ['layers', 'comps', 'advanced']);
  // A frame that floated alone with a height of its own keeps it; one that was docked is just stacked.
  const sized = stackFrame(floatPanel(start, 'advanced', { x: 1, y: 1, w: 300, h: 240 }), 'advanced', 'layers', 'below');
  assert.equal(sized.heights.advanced, 240);
  assert.equal(sized.floating.advanced, undefined);
});

test('stackFrame refuses a docked target, the same frame, and unknown panels', () => {
  const state = alone();
  assert.equal(stackFrame(state, 'advanced', 'layers', 'below'), state);
  const one = floating('layers');
  assert.equal(stackFrame(one, 'layers', 'layers', 'below'), one);
  assert.equal(stackFrame(one, 'bogus', 'layers', 'below'), one);
  assert.equal(stackFrame(one, 'advanced', 'bogus', 'below'), one);
});

test('a tab dragged out and stacked brings its frame\'s other tabs along only if they were the frame', () => {
  const start = floatPanel(defaultDock(), 'swatches', rect(20, 30));
  // The whole Swatches and Overlays frame stacked above Layers, floating alone.
  const withLayers = stackFrame(floatPanel(start, 'layers', rect(300, 30)), 'layers', 'swatches', 'below');
  assert.deepEqual(withLayers.stacks, { swatches: ['swatches', 'layers'] });
  // One tab taken out first becomes its own frame in the stack.
  const tabOut = stackFrame(takeOut(start, 'overlays'), 'overlays', 'swatches', 'above');
  assert.deepEqual(tabOut.stacks, { overlays: ['overlays', 'swatches'] });
  assert.deepEqual(tabOut.floating, { overlays: rect(20, 30) });
  assert.deepEqual(tabOut.groups, {});
});

test('a stack moves as one, and its window stays on screen', () => {
  const stacked = stackFrame(floating('layers', 100, 100), 'advanced', 'layers', 'below');
  const moved = floatPanel(stacked, 'layers', rect(400, 200));
  assert.deepEqual(moved.stacks, { layers: ['layers', 'advanced'] });
  assert.deepEqual(floatRectOf(moved, 'advanced'), rect(400, 200));
  const off = floatPanel(stacked, 'layers', { x: 5000, y: 5000, w: 300, h: null });
  const clamped = clampFloating(off, { width: 1000, height: 700 });
  assert.ok(clamped.floating.layers.x + 300 <= 1000);
  assert.ok(clamped.floating.layers.y <= 700 - 26);
  assert.deepEqual(clamped.stacks, { layers: ['layers', 'advanced'] });
  assert.equal(clampFloating(stacked, { width: 1440, height: 900 }), stacked);
});

test('a frame floated from the middle of a stack leaves it; a stack left with one frame is just that frame floating', () => {
  const three = stackFrame(stackFrame(floating('layers', 100, 100), 'advanced', 'layers', 'below'), 'comps', 'advanced', 'below');
  assert.deepEqual(three.stacks.layers, ['layers', 'advanced', 'comps']);
  const out = floatPanel(three, 'advanced', rect(600, 50));
  assert.deepEqual(out.stacks, { layers: ['layers', 'comps'] });
  assert.deepEqual(out.floating, { layers: rect(100, 100), advanced: rect(600, 50) });
  const topOut = leaveStack(three, 'layers');
  assert.deepEqual(topOut.stacks, { advanced: ['advanced', 'comps'] });
  assert.deepEqual(topOut.floating, { advanced: rect(100, 100) });
  assert.equal(isFloatingFrame(topOut, 'layers'), false);
  const two = leaveStack(stackFrame(floating('layers', 100, 100), 'advanced', 'layers', 'below'), 'advanced');
  assert.deepEqual(two.stacks, {});
  assert.deepEqual(two.floating, { layers: rect(100, 100) });
  assert.equal(leaveStack(two, 'layers'), two);
});

test('docking the top frame docks the whole stack in order; docking another frame takes only it', () => {
  const stacked = stackFrame(stackFrame(floating('advanced', 100, 100), 'layers', 'advanced', 'above'), 'comps', 'layers', 'below');
  assert.deepEqual(stacked.stacks.layers, ['layers', 'comps', 'advanced']);
  const docked = moveDocked(stacked, 'layers', 1);
  assert.deepEqual(docked.stacks, {});
  assert.deepEqual(docked.floating, {});
  assert.deepEqual(dockedOrder(docked), ['swatches', 'layers', 'comps', 'advanced', 'overlays', 'motion']);
  // The menu's Dock panel on a lower frame: just that frame leaves, the window stays.
  const one = moveDocked(stacked, 'comps', 0);
  assert.deepEqual(dockedOrder(one).slice(0, 1), ['comps']);
  assert.deepEqual(one.stacks, { layers: ['layers', 'advanced'] });
  assert.deepEqual(one.floating, { layers: rect(100, 100) });
});

test('a frame dragged out of a stack and onto a bar joins that frame as a tab', () => {
  const stacked = stackFrame(floating('layers', 100, 100), 'advanced', 'layers', 'below');
  const joined = joinGroup(stacked, 'advanced', 'swatches');
  assert.deepEqual(joined.stacks, {});
  assert.deepEqual(joined.floating, { layers: rect(100, 100) });
  assert.deepEqual(groupOf(joined, 'advanced').tabs, ['swatches', 'advanced']);
  // The top frame can join too: the window passes to the next frame.
  const topJoined = joinGroup(stacked, 'layers', 'swatches');
  assert.deepEqual(topJoined.floating, { advanced: rect(100, 100) });
  assert.deepEqual(topJoined.stacks, {});
});

test('a tab can join a frame that floats in a stack, and takeOut of a stacked frame\'s host renames it in the stack', () => {
  const stacked = stackFrame(floating('layers', 100, 100), 'swatches', 'layers', 'below');
  assert.deepEqual(frameIds(stacked, 'swatches'), ['swatches']);
  const joined = joinGroup(stacked, 'overlays', 'swatches');
  assert.deepEqual(groupOf(joined, 'overlays').tabs, ['swatches', 'overlays']);
  assert.deepEqual(joined.stacks, { layers: ['layers', 'swatches'] });
  // The host leaves the frame: the tab that stays takes the host's place in the stack.
  const left = takeOut(joined, 'swatches');
  assert.deepEqual(left.stacks, { layers: ['layers', 'overlays'] });
  assert.equal(isFloatingFrame(left, 'swatches'), false);
  assert.equal(isFloatingFrame(left, 'overlays'), true);
});

test('normalise repairs saved stacks', () => {
  const good = normaliseDock({ groups: {}, floating: { layers: rect(10, 20) }, stacks: { layers: ['layers', 'advanced'] } });
  assert.deepEqual(good.stacks, { layers: ['layers', 'advanced'] });
  assert.deepEqual(good.floating, { layers: rect(10, 20) });
  // The window is the first rectangle found in the stack, and moves to the top frame.
  const moved = normaliseDock({ groups: {}, floating: { advanced: rect(7, 8) }, stacks: { layers: ['layers', 'advanced'] } });
  assert.deepEqual(moved.floating, { layers: rect(7, 8) });
  // No rectangle, one frame, unknown ids, repeats, a tab (not a host) and a frame in two stacks are all repaired.
  assert.deepEqual(normaliseDock({ groups: {}, stacks: { layers: ['layers', 'advanced'] } }).stacks, {});
  assert.deepEqual(normaliseDock({ groups: {}, floating: { layers: rect() }, stacks: { layers: ['layers'] } }).stacks, {});
  assert.deepEqual(normaliseDock({ groups: {}, floating: { layers: rect() }, stacks: { layers: ['layers', 'bogus', 'layers'] } }).stacks, {});
  assert.deepEqual(normaliseDock({ floating: { swatches: rect() }, stacks: { swatches: ['swatches', 'overlays'] } }).stacks, {});
  const twice = normaliseDock({ groups: {}, floating: { layers: rect(), comps: rect() }, stacks: { layers: ['layers', 'advanced'], comps: ['comps', 'advanced'] } });
  assert.deepEqual(twice.stacks, { layers: ['layers', 'advanced'] });
  assert.equal(twice.floating.comps?.x, 5);
  // Garbage.
  assert.deepEqual(normaliseDock({ stacks: 'x' }).stacks, {});
  assert.deepEqual(normaliseDock({ stacks: [1] }).stacks, {});
  assert.deepEqual(normaliseDock({ stacks: { layers: 7 } }).stacks, {});
  // A state read back is a state written: nothing changes.
  const stacked = stackFrame(floating('layers', 100, 100), 'advanced', 'layers', 'below');
  assert.deepEqual(normaliseDock(JSON.parse(JSON.stringify(stacked))), stacked);
});

test('Motion is a panel of its own: after Overlays by default, and a saved arrangement without it gains it there', () => {
  assert.deepEqual(defaultDock().order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  assert.equal(DOCKED_DEFAULT_H.motion > 0, true);
  const saved = normaliseDock({ order: ['layers', 'comps', 'swatches', 'overlays', 'advanced'], groups: { swatches: { tabs: ['swatches', 'overlays'], active: 'swatches' } } });
  assert.deepEqual(saved.order, ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  // Not a tab of the Swatches frame.
  assert.deepEqual(saved.groups.swatches.tabs, ['swatches', 'overlays']);
  assert.deepEqual(dockedOrder(saved), ['layers', 'comps', 'swatches', 'motion', 'advanced']);
});

// ---- icons ----

test('a floating frame shrinks to icons and opens out again; a docked one cannot', () => {
  const docked = alone();
  assert.equal(setIconic(docked, 'layers', true), docked);
  const floated = floatPanel(docked, 'layers', rect());
  const iconic = setIconic(floated, 'layers', true);
  assert.equal(isIconic(iconic, 'layers'), true);
  assert.equal(iconicTop(iconic, 'layers'), 'layers');
  assert.equal(setIconic(iconic, 'layers', true), iconic);
  assert.equal(isIconic(setIconic(iconic, 'layers', false), 'layers'), false);
});

test('a stack shrinks as one window, and its icons are every panel of every frame', () => {
  let state = floatPanel(floatPanel(normaliseDock({}), 'layers', rect(5, 5)), 'advanced', rect(400, 5));
  state = stackFrame(state, 'advanced', 'layers', 'below');
  assert.deepEqual(windowPanels(state, 'layers'), ['layers', 'advanced']);
  const iconic = setIconic(state, 'advanced', true);
  assert.equal(iconicTop(iconic, 'advanced'), 'layers');
  assert.equal(iconicTop(iconic, 'layers'), 'layers');
  // The window's top leaves: the strip follows the window to the next frame.
  const left = leaveStack(iconic, 'layers');
  assert.equal(isIconic(left, 'advanced'), true);
  assert.equal(isIconic(left, 'layers'), false);
});

test('a frame in a tab group lists every tab as an icon', () => {
  const floated = floatPanel(normaliseDock({}), 'swatches', rect());
  assert.deepEqual(windowPanels(floated, 'swatches'), ['swatches', 'overlays']);
});

test('docking an iconic window drops the icons', () => {
  const iconic = setIconic(floatPanel(alone(), 'layers', rect()), 'layers', true);
  const docked = moveDocked(iconic, 'layers', 0);
  assert.deepEqual(docked.iconic, {});
  // Floated again later it is a full frame.
  assert.equal(isIconic(floatPanel(docked, 'layers', rect()), 'layers'), false);
});

test('normalise keeps icons only for a window that floats, and old saves without them stay valid', () => {
  const state = normaliseDock({ groups: {}, floating: { layers: rect() }, iconic: { layers: true, advanced: true, bogus: true } });
  assert.deepEqual(state.iconic, { layers: true });
  assert.deepEqual(normaliseDock({ groups: {} }).iconic, {});
  assert.deepEqual(normaliseDock({ groups: {}, iconic: 'x' }).iconic, {});
});

// ---- the second column ----

test('a second column starts empty, comes with the first panel docked into it, and goes with the last', () => {
  const state = defaultDock();
  assert.equal(hasSecondColumn(state), false);
  assert.deepEqual(state.columns, { second: [], secondW: SECOND_DEFAULT_W });
  const one = moveToSecond(state, 'motion', 0);
  assert.equal(hasSecondColumn(one), true);
  assert.deepEqual(secondOrder(one), ['motion']);
  assert.equal(columnOf(one, 'motion'), 'second');
  assert.equal(dockedOrder(one).includes('motion'), false);
  const two = moveToSecond(one, 'advanced', 0);
  assert.deepEqual(secondOrder(two), ['advanced', 'motion']);
  assert.deepEqual(secondOrder(moveToSecond(two, 'layers', 5)), ['advanced', 'motion', 'layers']);
  // Out again, to the main column, one at a time.
  const back = moveDocked(two, 'advanced', 0);
  assert.deepEqual(secondOrder(back), ['motion']);
  assert.equal(dockedOrder(back)[0], 'advanced');
  const gone = moveDocked(back, 'motion', 1);
  assert.equal(hasSecondColumn(gone), false);
  assert.deepEqual(gone.columns.second, []);
});

test('a frame docked in the second column moves with its tabs, and a tab taken out stays in the column', () => {
  let state = moveToSecond(defaultDock(), 'swatches', 0);
  assert.deepEqual(secondOrder(state), ['swatches']);
  assert.equal(dockedOrder(state).includes('overlays'), false);
  state = takeOut(state, 'overlays');
  assert.deepEqual(secondOrder(state), ['swatches', 'overlays']);
  const rejoined = joinGroup(state, 'overlays', 'swatches');
  assert.deepEqual(secondOrder(rejoined), ['swatches']);
  // Taking out the host: the next tab leads and holds the place.
  const host = takeOut(moveToSecond(defaultDock(), 'swatches', 0), 'swatches');
  assert.deepEqual(secondOrder(host), ['overlays', 'swatches']);
});

test('a frame that floats leaves the second column, and a closed one keeps its place there', () => {
  const two = moveToSecond(moveToSecond(defaultDock(), 'motion', 0), 'advanced', 1);
  const floated = floatPanel(two, 'motion', rect());
  assert.deepEqual(secondOrder(floated), ['advanced']);
  assert.deepEqual(floated.columns.second, ['advanced']);
  const closed = closePanel(two, 'advanced');
  assert.deepEqual(secondOrder(closed), ['motion']);
  assert.deepEqual(openPanel(closed, 'advanced').columns.second, ['motion', 'advanced']);
  assert.deepEqual(secondOrder(openPanel(closed, 'advanced')), ['motion', 'advanced']);
  // Closing the only panel leaves no column to draw; opening it brings it back where it was.
  const lone = closePanel(moveToSecond(defaultDock(), 'motion', 0), 'motion');
  assert.equal(hasSecondColumn(lone), false);
  assert.equal(hasSecondColumn(openPanel(lone, 'motion')), true);
});

test('each column has its own filler and its own neighbour below', () => {
  const state = moveToSecond(moveToSecond(defaultDock(), 'motion', 0), 'advanced', 1);
  assert.equal(fillerHost(state, 'second'), 'advanced');
  assert.equal(fillerHost(state), 'swatches');
  assert.equal(neighbourBelow(state, 'motion'), 'advanced');
  assert.equal(neighbourBelow(state, 'advanced'), null);
  assert.equal(neighbourBelow(state, 'swatches'), null);
  assert.equal(neighbourBelow(state, 'layers'), 'swatches');
});

test('the second column width is clamped and normalise drops what cannot be there', () => {
  const state = moveToSecond(defaultDock(), 'motion', 0);
  assert.equal(setSecondWidth(state, 10).columns.secondW, SECOND_MIN_W);
  assert.equal(setSecondWidth(state, 9999).columns.secondW, SECOND_MAX_W);
  assert.equal(setSecondWidth(state, 300).columns.secondW, 300);
  assert.equal(setSecondWidth(state, SECOND_DEFAULT_W), state);
  const raw = { groups: {}, floating: { advanced: rect() }, columns: { second: ['motion', 'bogus', 'motion', 'advanced', 'overlays'], secondW: 5000 } };
  const clean = normaliseDock(raw);
  assert.deepEqual(clean.columns, { second: ['motion', 'overlays'], secondW: SECOND_MAX_W });
  // Old saves without columns stay valid.
  assert.deepEqual(normaliseDock({ groups: {} }).columns, { second: [], secondW: SECOND_DEFAULT_W });
  assert.deepEqual(normaliseDock({ groups: {}, columns: 'x' }).columns, { second: [], secondW: SECOND_DEFAULT_W });
  // A tab of a group is not a host, so it cannot lead the column.
  assert.deepEqual(normaliseDock({ columns: { second: ['overlays'] } }).columns.second, []);
});

test('Layers and Adjust make room for what is going on, and a height set by hand wins', () => {
  const state = defaultDock();
  assert.equal(roomStyle(state, 'layers', 'none').flex, '0 0 auto', 'folding a lower frame must not stretch Layers above it');
  assert.match(roomStyle(state, 'motion', 'none').flex, /^0 0 /);
  assert.equal(roomStyle(state, 'motion', 'part').flex, '0 0 auto', 'Adjust fits its controls');
  assert.equal(roomStyle(state, 'layers', 'off'), null);
  assert.equal(roomStyle(state, 'layers', null), null);
  assert.equal(roomStyle(setHeight(state, 'motion', 200), 'motion', 'part'), null, 'kept');
});

test('Arrange fits controls to their contents, leaving long lists and saved sizes bounded', () => {
  const state = openPanel(defaultDock(), 'properties');
  for (const id of ['motion', 'properties', 'advanced']) {
    for (const room of ['none', 'part', 'strip']) {
      assert.deepEqual(roomStyle(state, id, room), { flex: '0 0 auto' });
      assert.deepEqual(roomStyle(state, id, room, true), { flex: '1 0 auto' });
      assert.equal(roomStyle(setHeight(state, id, 173), id, room), null);
    }
    assert.equal(roomStyle(state, id, null), null);
    assert.equal(roomStyle(state, id, 'off'), null);
  }
  const overlays = setActiveTab(state, 'overlays');
  assert.deepEqual(roomStyle(state, 'swatches', 'part'), roomStyle(overlays, 'overlays', 'part'));
  assert.doesNotMatch(roomStyle(state, 'swatches', 'part').flex, /auto/);
  assert.equal(roomStyle(state, 'layers', 'part').flex, '0 0 auto');
  assert.match(roomStyle(state, 'layers', 'part').maxHeight, /clamp/);
  assert.equal(roomStyle(state, 'layers', 'none', true), null, 'only the last open frame gets the remaining space');
});

test('folding Adjust keeps the selected library at its previous height even as the last open frame', () => {
  const state = defaultDock();
  for (const room of ['part', 'strip']) {
    for (const id of ['swatches', 'overlays']) {
      const active = setActiveTab(state, id);
      assert.deepEqual(roomStyle(active, id, room, true), { flex: '0 0 206px' });
      assert.deepEqual(roomStyle(active, id, room, true), roomStyle(active, id, room));
    }
  }
});

test('opening a frame reveals only the clipped part and keeps a tall frame’s title visible', () => {
  assert.equal(revealDelta(100, 600, 112, 580), 0);
  assert.equal(revealDelta(100, 600, 510, 680), 80);
  assert.equal(revealDelta(100, 600, 410, 1100), 310);
  assert.equal(revealDelta(100, 600, 80, 230), -20);
});

test('heights from before panels made room are let go of once, and later ones stay', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const old = setHeight(setHeight(defaultDock(), 'layers', 420), 'swatches', 210);
  const first = letGoOnce(old, storage);
  assert.equal(first.heights.layers, undefined);
  assert.equal(first.heights.swatches, 210);
  assert.equal(letGoOnce(old, storage).heights.layers, 420);
});

test('a panel with nothing to show rests as its bar, and nothing of that is kept', () => {
  const state = defaultDock();
  assert.equal(withRests(state, {}), state);
  assert.equal(withRests(state, { motion: 'woken' }), state, 'opened by hand: it stays open');
  const drawn = withRests(state, { motion: 'resting' });
  assert.equal(isFolded(drawn, 'motion'), true);
  assert.equal(isFolded(state, 'motion'), false, 'the saved state is untouched');
  assert.equal(withRests(state, { swatches: 'resting' }), state, 'a tab group shows another panel too');
});
