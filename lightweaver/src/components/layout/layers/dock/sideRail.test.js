import test from 'node:test';
import assert from 'node:assert/strict';
import { DOCKED_DEFAULT_H, defaultDock, joinGroup, setActiveTab } from './panelDock.js';
import {
  FLYOUT_MARGIN, SIDE_COLLAPSED_KEY, closesFlyout, flyoutRect, openFlyout, flyoutPanel, railItems, readCollapsed, writeCollapsed,
} from './sideRail.js';

test('Arrange shows the docked panels in the dock order, and skips floating ones', () => {
  assert.deepEqual(railItems('arrange', defaultDock()).map(item => item.id), ['layers', 'comps', 'patterns', 'advanced']);
  const dock = { ...defaultDock(), order: ['patterns', 'layers', 'comps', 'advanced'], floating: { layers: { x: 1, y: 1, w: 300, h: null } } };
  assert.deepEqual(railItems('arrange', dock).map(item => item.id), ['patterns', 'comps', 'advanced']);
  assert.equal(railItems('arrange', dock)[0].title, 'Pattern');
});

test('Wiring shows one icon', () => {
  assert.deepEqual(railItems('wiring', defaultDock()), [{ id: 'wiring', title: 'Wiring' }]);
});

test('a pulled-out panel the rail no longer has is closed', () => {
  const items = railItems('arrange', defaultDock());
  assert.equal(openFlyout(items, 'patterns'), 'patterns');
  assert.equal(openFlyout(items, 'wiring'), null);
  assert.equal(openFlyout(items, null), null);
});

test('the flyout touches the rail, lines up with its icon and stays on screen', () => {
  const viewport = { width: 1440, height: 900 };
  const dock = defaultDock();
  const near = flyoutRect({ id: 'patterns', iconTop: 120, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(near.left + near.width, 1400);
  assert.equal(near.top, 120);
  assert.equal(near.height, DOCKED_DEFAULT_H.patterns);
  const low = flyoutRect({ id: 'patterns', iconTop: 880, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(low.top + low.height, 900 - FLYOUT_MARGIN);
  const tall = flyoutRect({ id: 'layers', iconTop: 60, railLeft: 1400, viewport, width: 320, dock });
  assert.equal(tall.height, null);
  assert.equal(tall.maxHeight, 900 - FLYOUT_MARGIN - 60);
  const tallLow = flyoutRect({ id: 'wiring', iconTop: 890, railLeft: 1400, viewport, width: 320, dock });
  assert.ok(tallLow.maxHeight >= 280);
});

test('the flyout keeps the owner height and never runs past the left edge', () => {
  const dock = { ...defaultDock(), heights: { patterns: 400 } };
  assert.equal(flyoutRect({ id: 'patterns', iconTop: 100, railLeft: 1400, viewport: { width: 1440, height: 900 }, dock }).height, 400);
  const narrow = flyoutRect({ id: 'layers', iconTop: 10, railLeft: 500, viewport: { width: 540, height: 700 }, width: 700 });
  assert.ok(narrow.left >= 0);
  const short = flyoutRect({ id: 'patterns', iconTop: 10, railLeft: 900, viewport: { width: 1000, height: 200 }, dock });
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
  let dock = joinGroup(defaultDock(), 'advanced', 'patterns');
  assert.deepEqual(railItems('arrange', dock).map(item => item.id), ['layers', 'comps', 'patterns', 'advanced']);
  assert.equal(flyoutPanel(dock, 'patterns'), 'advanced');
  dock = setActiveTab(dock, 'patterns');
  assert.equal(flyoutPanel(dock, 'advanced'), 'patterns');
  assert.equal(flyoutPanel(dock, 'layers'), 'layers');
  assert.equal(flyoutPanel(dock, null), null);
  // A floating frame takes both icons off the rail.
  const floating = { ...dock, floating: { patterns: { x: 1, y: 1, w: 300, h: null } } };
  assert.deepEqual(railItems('arrange', floating).map(item => item.id), ['layers', 'comps']);
});
