import test from 'node:test';
import assert from 'node:assert/strict';
import { DOCKED_DEFAULT_H, closePanel, defaultDock, floatPanel, joinGroup, setActiveTab, setPanelOpen, stackFrame } from './panelDock.js';
import {
  FLYOUT_MARGIN, SIDE_COLLAPSED_KEY, closesFlyout, flyoutRect, openFlyout, flyoutPanel, railItems, readCollapsed, writeCollapsed,
} from './sideRail.js';

test('Arrange shows the docked panels in the dock order, and skips floating ones', () => {
  assert.deepEqual(railItems('arrange', defaultDock()).map(item => item.id), ['layers', 'comps', 'swatches', 'overlays', 'motion', 'advanced']);
  const dock = { ...defaultDock(), order: ['swatches', 'overlays', 'layers', 'comps', 'advanced'], floating: { layers: { x: 1, y: 1, w: 300, h: null } } };
  assert.deepEqual(railItems('arrange', dock).map(item => item.id), ['swatches', 'overlays', 'comps', 'advanced']);
  assert.equal(railItems('arrange', dock)[0].title, 'Swatches');
  assert.equal(railItems('arrange', dock)[1].title, 'Overlays');
});

test('a closed panel, and one floating in a stack, have no rail icon', () => {
  assert.deepEqual(railItems('arrange', closePanel(defaultDock(), 'overlays')).map(item => item.id), ['layers', 'comps', 'swatches', 'motion', 'advanced']);
  const stacked = stackFrame(floatPanel(defaultDock(), 'layers', { x: 1, y: 1, w: 300, h: null }), 'advanced', 'layers', 'below');
  assert.deepEqual(railItems('arrange', stacked).map(item => item.id), ['comps', 'swatches', 'overlays', 'motion']);
});

test('Wiring shows one icon', () => {
  assert.deepEqual(railItems('wiring', defaultDock()), [{ id: 'wiring', title: 'Wiring' }]);
});

test('a pulled-out panel the rail no longer has is closed', () => {
  const items = railItems('arrange', defaultDock());
  assert.equal(openFlyout(items, 'swatches'), 'swatches');
  assert.equal(openFlyout(items, 'overlays'), 'overlays');
  assert.equal(openFlyout(items, 'wiring'), null);
  assert.equal(openFlyout(items, null), null);
});

test('the flyout touches the rail, lines up with its icon and stays on screen', () => {
  const viewport = { width: 1440, height: 900 };
  const dock = defaultDock();
  const near = flyoutRect({ id: 'swatches', iconTop: 120, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(near.left + near.width, 1400);
  assert.equal(near.top, 120);
  assert.equal(near.height, DOCKED_DEFAULT_H.swatches);
  const low = flyoutRect({ id: 'swatches', iconTop: 880, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(low.top + low.height, 900 - FLYOUT_MARGIN);
  const tall = flyoutRect({ id: 'layers', iconTop: 60, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(tall.height, null);
  assert.equal(tall.maxHeight, 900 - FLYOUT_MARGIN - 60);
  const tallLow = flyoutRect({ id: 'wiring', iconTop: 890, railLeft: 1400, viewport, width: 320, dock });
  assert.ok(tallLow.maxHeight >= 280);
});

test('the flyout keeps the owner height and never runs past the left edge', () => {
  const dock = { ...defaultDock(), heights: { swatches: 400 } };
  assert.equal(flyoutRect({ id: 'swatches', iconTop: 100, railLeft: 1400, viewport: { width: 1440, height: 900 }, dock }).height, 400);
  const narrow = flyoutRect({ id: 'layers', iconTop: 10, railLeft: 500, viewport: { width: 540, height: 700 }, width: 700 });
  assert.ok(narrow.left >= 0);
  const short = flyoutRect({ id: 'swatches', iconTop: 10, railLeft: 900, viewport: { width: 1000, height: 200 }, dock });
  assert.ok(short.height <= 200 - FLYOUT_MARGIN * 2);
});

test('only a pointer down on the canvas, outside the flyout, closes it', () => {
  assert.equal(closesFlyout({ inside: false, onCanvas: true }), true);
  assert.equal(closesFlyout({ inside: true, onCanvas: true }), false);
  assert.equal(closesFlyout({ inside: false, onCanvas: false }), false);
});

test('collapsed is remembered as 1 and absent', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  assert.equal(readCollapsed(storage), false);
  writeCollapsed(storage, true);
  assert.equal(store.get(SIDE_COLLAPSED_KEY), '1');
  assert.equal(readCollapsed(storage), true);
  writeCollapsed(storage, false);
  assert.equal(store.has(SIDE_COLLAPSED_KEY), false);
  assert.equal(readCollapsed({ getItem() { throw new Error('x'); } }), false);
});

test('a grouped panel keeps its rail icon, and the flyout shows its frame\'s active tab', () => {
  let dock = joinGroup(defaultDock(), 'advanced', 'swatches');
  assert.deepEqual(railItems('arrange', dock).map(item => item.id), ['layers', 'comps', 'swatches', 'overlays', 'advanced', 'motion']);
  assert.equal(flyoutPanel(dock, 'swatches'), 'advanced');
  dock = setActiveTab(dock, 'swatches');
  assert.equal(flyoutPanel(dock, 'advanced'), 'swatches');
  assert.equal(flyoutPanel(dock, 'layers'), 'layers');
  assert.equal(flyoutPanel(dock, null), null);
  // A floating frame takes all its icons off the rail.
  const floating = { ...dock, floating: { swatches: { x: 1, y: 1, w: 300, h: null } } };
  assert.deepEqual(railItems('arrange', floating).map(item => item.id), ['layers', 'comps', 'motion']);
});

test('Properties starts closed, so it has no rail icon until it is opened', () => {
  assert.equal(railItems('arrange', defaultDock()).some(item => item.id === 'properties'), false);
  const opened = railItems('arrange', setPanelOpen(defaultDock(), 'properties', true)).map(item => item.id);
  assert.deepEqual(opened.slice(0, 3), ['layers', 'properties', 'comps']);
});
