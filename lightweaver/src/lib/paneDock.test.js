import test from 'node:test';
import assert from 'node:assert/strict';
import { dropAt, leavesOf, shapeOf, snapEdge } from './paneDock.js';
import { HOME_PANES, LAB_PANES, LOOK_DESIGN_PANES, PATTERN_PANES, SHOW_PANES } from './panePages.js';

const { first: DEFAULT_PANES, presets: PRESETS, dropPane, dropWords, freeEdge, moveEdge, placePanes, readTree } = PATTERN_PANES;

const box = { left: 0, top: 0, width: 1408, height: 727 };
const place = (tree, at = box) => placePanes(tree, at);
const area = pane => pane.width * pane.height;

test('every arrangement fills the box with no overlap, also in a small one', () => {
  for (const { tree } of PRESETS) for (const at of [box, { ...box, width: 1069, height: 430 }]) {
    const { panes } = place(tree, at);
    const list = Object.values(panes);
    list.forEach((a, i) => {
      assert.ok(a.width > 0 && a.height > 0 && a.left >= 0 && a.top >= 0 && a.left + a.width <= at.width && a.top + a.height <= at.height);
      list.slice(i + 1).forEach(b => assert.ok(a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top));
    });
    assert.ok(list.reduce((sum, pane) => sum + area(pane), 0) > at.width * at.height * 0.95);
  }
});

test('What plays dropped on the bottom edge goes all the way across with the others above it', () => {
  const { panes } = place(DEFAULT_PANES);
  const drop = dropAt({ panes, box, id: 'plays', x: 700, y: 760 });
  assert.deepEqual(drop, { kind: 'edge', side: 'bottom' });
  assert.equal(dropWords(drop), 'All the way across the bottom');
  const next = dropPane(DEFAULT_PANES, 'plays', drop);
  assert.equal(shapeOf(next), 'col(row(library,piece,adjust),plays)');
  const after = place(next).panes;
  assert.equal(after.plays.width, 1408);
  assert.ok(['library', 'piece', 'adjust'].every(id => after[id].top === 0));
});

test('any panel can go to any edge or side and none is ever lost', () => {
  for (const { tree } of PRESETS) for (const id of leavesOf(tree)) {
    const others = leavesOf(tree).filter(item => item !== id);
    const sides = ['left', 'right', 'top', 'bottom'];
    const drops = [...sides.map(side => ({ kind: 'edge', side })), ...others.flatMap(on => [{ kind: 'swap', on }, ...sides.map(side => ({ kind: 'beside', on, side }))])];
    for (const drop of drops) {
      const next = dropPane(tree, id, drop);
      assert.equal(leavesOf(next).sort().join(), 'adjust,library,piece,plays', `${id} ${JSON.stringify(drop)}`);
      assert.deepEqual(readTree(JSON.parse(JSON.stringify(next))), next);
      if (drop.kind === 'swap') continue;
      const { panes } = place(next);
      const mine = panes[id];
      if (drop.kind === 'edge') {
        if (drop.side === 'bottom') assert.equal(mine.top + mine.height, 727);
        if (drop.side === 'bottom' || drop.side === 'top') assert.equal(mine.width, 1408); else assert.equal(mine.height, 727);
      } else {
        const on = panes[drop.on];
        if (drop.side === 'left') assert.equal(mine.left + mine.width + PATTERN_PANES.gap, on.left);
        if (drop.side === 'bottom') assert.equal(on.top + on.height + PATTERN_PANES.gap, mine.top);
      }
    }
  }
});

test('an edge moves both its panels, stops at the smallest size and clicks into its usual place', () => {
  const { edges } = place(DEFAULT_PANES);
  const edge = edges.find(item => item.key === '0');
  const wider = place(moveEdge(DEFAULT_PANES, edge, edge.at + 100)).panes;
  assert.equal(wider.library.width, 560);
  assert.equal(wider.adjust.width, 320);
  assert.equal(snapEdge(edge, -500, edges).at, 220);
  const moved = moveEdge(DEFAULT_PANES, edge, edge.at + 100);
  const now = place(moved).edges;
  assert.deepEqual(snapEdge(now.find(item => item.key === '0'), 465, now), { at: 460, snapped: true });
  assert.deepEqual(snapEdge(now.find(item => item.key === '0'), 500, now), { at: 500, snapped: false });
  assert.equal(place(freeEdge(moved, edge)).panes.library.width, 460);
});

test('a bigger window gives its room to the piece', () => {
  const small = place(DEFAULT_PANES).panes;
  const large = place(DEFAULT_PANES, { ...box, width: 1900, height: 1000 }).panes;
  assert.equal(large.library.width, small.library.width);
  assert.equal(large.piece.width - small.piece.width, 492);
});

test('What plays is as tall as its rows until it is given a height', () => {
  assert.equal(placePanes(DEFAULT_PANES, box, { plays: 100 }).panes.plays.height, 100);
  assert.equal(placePanes(DEFAULT_PANES, box, { plays: 900 }).panes.plays.height, 220);
});

test('a broken or old store opens the usual arrangement', () => {
  for (const value of [null, 'x', {}, { dir: 'row', kids: [{ id: 'library' }] }, { dir: 'row', kids: [{ id: 'library' }, { id: 'library' }, { id: 'piece' }, { id: 'plays' }] }]) assert.equal(readTree(value), DEFAULT_PANES);
});

test('every page fills its room in every ready arrangement, and its controls can cross to the other side', () => {
  for (const set of [HOME_PANES, LAB_PANES, LOOK_DESIGN_PANES, SHOW_PANES]) {
    for (const { tree } of set.presets) {
      const { panes } = set.placePanes(tree, box);
      assert.deepEqual(Object.keys(panes).sort(), [...set.ids].sort());
      assert.ok(Object.values(panes).reduce((sum, pane) => sum + area(pane), 0) > box.width * box.height * 0.99, set.key);
    }
    assert.equal(set.readTree(PRESETS[0].tree), set.first, 'another page\'s arrangement is not taken over');
  }
  const { panes } = LAB_PANES.placePanes(LAB_PANES.first, box);
  assert.equal(panes.controls.width, 300);
  const drop = dropAt({ panes, box, id: 'controls', x: 1400, y: 300, gap: LAB_PANES.gap });
  assert.equal(shapeOf(LAB_PANES.dropPane(LAB_PANES.first, 'controls', drop)), 'row(piece,controls)');
});
