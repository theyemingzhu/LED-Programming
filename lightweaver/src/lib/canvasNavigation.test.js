import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZOOM_STEPS, nextZoomStep, wheelIntent, viewZoomedAt, interpolateView, easeOutCubic,
  constrainMove, viewForResize, snapFeatures, snapMove, guidesEqual, cloneStripsForCopy, deletedNote,
} from './canvasNavigation.js';

test('zoom steps walk the ladder in and out from any zoom', () => {
  assert.equal(nextZoomStep(1, 1), 1.5);
  assert.equal(nextZoomStep(1, -1), 2 / 3);
  assert.equal(nextZoomStep(0.8, 1), 1);
  assert.equal(nextZoomStep(0.8, -1), 2 / 3);
  assert.equal(nextZoomStep(1.2, -1), 1);
  // Past the ends the steps keep going.
  assert.equal(nextZoomStep(ZOOM_STEPS[ZOOM_STEPS.length - 1], 1), 96);
  assert.equal(nextZoomStep(ZOOM_STEPS[0], -1), ZOOM_STEPS[0] / 1.5);
  assert.equal(nextZoomStep(NaN, 1), 1.5);
});

test('twelve steps out from 100% pass well below 10%', () => {
  let zoom = 1;
  for (let i = 0; i < 12; i += 1) zoom = nextZoomStep(zoom, -1);
  assert.ok(zoom < 0.1);
});

test('wheel zooms by default; Cmd, Ctrl and pinch zoom; Alt and sideways swipes pan', () => {
  assert.deepEqual(wheelIntent({ deltaX: 3, deltaY: 9 }), { kind: 'zoom', deltaY: 9 });
  assert.equal(wheelIntent({ ctrlKey: true, deltaY: -4 }).kind, 'zoom');
  assert.equal(wheelIntent({ metaKey: true, deltaY: -4 }).kind, 'zoom');
  assert.deepEqual(wheelIntent({ altKey: true, deltaX: 2, deltaY: -4 }), { kind: 'pan', dx: 2, dy: -4 });
  assert.deepEqual(wheelIntent({ deltaX: 30, deltaY: 4 }), { kind: 'pan', dx: 30, dy: 0 });
});

test('shift turns a vertical scroll sideways only when there is no sideways part', () => {
  assert.deepEqual(wheelIntent({ shiftKey: true, deltaY: 40 }), { kind: 'pan', dx: 40, dy: 0 });
  assert.deepEqual(wheelIntent({ shiftKey: true, deltaX: 12, deltaY: 40 }), { kind: 'pan', dx: 12, dy: 40 });
});

test('zooming at a point keeps that point under the pointer', () => {
  const viewBox = { x: 0, y: 0, w: 640, h: 400 };
  const view = { zoom: 1, panX: 0, panY: 0 };
  const anchor = { x: 500, y: 100 };
  const next = viewZoomedAt(view, viewBox, 2, anchor);
  // Visible width is w / zoom; the anchor's fractional place in it must not move.
  const place = (v) => ({
    x: (anchor.x - (viewBox.x + viewBox.w / 2 + v.panX - viewBox.w / v.zoom / 2)) / (viewBox.w / v.zoom),
    y: (anchor.y - (viewBox.y + viewBox.h / 2 + v.panY - viewBox.h / v.zoom / 2)) / (viewBox.h / v.zoom),
  });
  assert.ok(Math.abs(place(view).x - place(next).x) < 1e-9);
  assert.ok(Math.abs(place(view).y - place(next).y) < 1e-9);
  assert.deepEqual(viewZoomedAt(view, viewBox, 2, null), { zoom: 2, panX: 0, panY: 0 });
});

test('a glide starts at the old view, ends exactly on the new one and only moves forward', () => {
  const from = { zoom: 1, panX: 0, panY: 0 };
  const to = { zoom: 4, panX: 100, panY: -40 };
  assert.deepEqual(interpolateView(from, to, 0), from);
  assert.deepEqual(interpolateView(from, to, 1), to);
  let last = 1;
  for (let t = 0.1; t < 1; t += 0.1) {
    const view = interpolateView(from, to, t);
    assert.ok(view.zoom >= last);
    last = view.zoom;
  }
  assert.ok(easeOutCubic(0.5) > 0.5);
});

test('shift keeps a move horizontal, vertical or at 45 degrees', () => {
  assert.deepEqual(constrainMove(30, 4), { dx: 30, dy: 0, lockX: false, lockY: true });
  assert.deepEqual(constrainMove(-3, 40), { dx: 0, dy: 40, lockX: true, lockY: false });
  const diagonal = constrainMove(30, -20);
  assert.equal(Math.abs(diagonal.dx), Math.abs(diagonal.dy));
  assert.equal(Math.sign(diagonal.dx), 1);
  assert.equal(Math.sign(diagonal.dy), -1);
  assert.deepEqual(constrainMove(0, 0), { dx: 0, dy: 0, lockX: false, lockY: false });
});

const line = (x1, y1, x2, y2, count = 5) => ({
  pixels: Array.from({ length: count }, (_, i) => ({ x: x1 + (x2 - x1) * i / (count - 1), y: y1 + (y2 - y1) * i / (count - 1) })),
});

test('a move snaps its edges, centre and ends to other strips within the tolerance', () => {
  const moving = snapFeatures([line(0, 0, 100, 0)]);
  const others = [snapFeatures([line(0, 50, 100, 50)])];
  // Moved down 46: its y is 46, the other is at 50. Within 6, so it snaps to 50.
  const snapped = snapMove({ moving, others, dx: 2, dy: 46, tolerance: 6 });
  assert.equal(snapped.dy, 50);
  assert.equal(snapped.dx, 0);
  assert.ok(snapped.guides.some(guide => guide.axis === 'y' && guide.pos === 50));
  assert.ok(snapped.guides.some(guide => guide.axis === 'x' && guide.pos === 0));
});

test('a move out of range is left alone and shows no guides', () => {
  const moving = snapFeatures([line(0, 0, 100, 0)]);
  const others = [snapFeatures([line(0, 50, 100, 50)])];
  const result = snapMove({ moving, others, dx: 30, dy: 20, tolerance: 6 });
  assert.equal(result.dx, 30);
  assert.equal(result.dy, 20);
  assert.deepEqual(result.guides, []);
});

test('centres line up and a locked axis never snaps', () => {
  const moving = snapFeatures([line(0, 0, 40, 0)]);
  const others = [snapFeatures([line(100, 0, 200, 0)])];
  // The moving centre (20) lands at 20+dx; the other centre is 150.
  const centred = snapMove({ moving, others, dx: 127, dy: 0, tolerance: 6 });
  assert.equal(centred.dx, 130);
  const locked = snapMove({ moving, others, dx: 127, dy: 0, tolerance: 6, lockX: true });
  assert.equal(locked.dx, 127);
});

test('end points snap to other end points', () => {
  const moving = snapFeatures([{ pixels: [{ x: 0, y: 0 }, { x: 100, y: 30 }] }]);
  const others = [snapFeatures([{ pixels: [{ x: 203, y: 5 }, { x: 260, y: 90 }] }])];
  const result = snapMove({ moving, others, dx: 200, dy: 3, tolerance: 6 });
  assert.equal(result.dx, 203);
  assert.equal(result.dy, 5);
});

test('guidesEqual compares by position', () => {
  const a = [{ axis: 'x', pos: 1, from: 0, to: 4 }];
  assert.ok(guidesEqual(a, [{ axis: 'x', pos: 1.001, from: 0, to: 4 }]));
  assert.ok(!guidesEqual(a, []));
});

test('copies get new ids, a copy name and no claim on the artwork', () => {
  const strips = [{ id: 'strip-1', name: 'Arch', sourceLayerId: 'l1', sourcePathId: 'p1', pixels: [{ x: 0, y: 0 }] },
    { id: 'strip-2', name: 'Arch copy', pixels: [] }];
  const nextId = list => `strip-${list.length + 1}`;
  const made = cloneStripsForCopy(strips, strips, { dx: 10, dy: 10, nextId, translate: (s, dx, dy) => ({ ...s, x: dx, y: dy }) });
  assert.deepEqual(made.map(s => s.id), ['strip-3', 'strip-4']);
  assert.deepEqual(made.map(s => s.name), ['Arch copy', 'Arch copy']);
  assert.equal(made[0].sourceLayerId, null);
  assert.equal(made[0].x, 10);
  assert.notEqual(made[0].pixels, strips[0].pixels);
});

test('the delete note reads as a sentence', () => {
  assert.equal(deletedNote(['Strip 3']), 'Deleted Strip 3');
  assert.equal(deletedNote(['a', 'b', 'c', 'd']), 'Deleted 4 strips');
  assert.equal(deletedNote(['a', 'b'], 'path'), 'Deleted 2 paths');
  assert.equal(deletedNote([]), '');
});

test('a resized canvas keeps every artwork point at the same place on screen', () => {
  const base = { w: 400, h: 200 };
  const view = { zoom: 2, panX: 30, panY: -10 };
  const from = { left: 40, top: 50, width: 800, height: 600 };
  // Artwork x to screen x: the box centre is the view box centre.
  const screen = (v, box, ax, ay) => {
    const scale = v.zoom * Math.min(box.width / base.w, box.height / base.h);
    return { x: box.left + box.width / 2 + (ax - (base.w / 2 + v.panX)) * scale, y: box.top + box.height / 2 + (ay - (base.h / 2 + v.panY)) * scale, scale };
  };
  for (const to of [
    { left: 40, top: 50, width: 500, height: 600 },
    { left: 0, top: 50, width: 840, height: 600 },
    { left: 76, top: 50, width: 764, height: 580 },
  ]) {
    const next = viewForResize(view, base, from, to);
    const a = screen(view, from, 120, 90);
    const b = screen(next, to, 120, 90);
    assert.ok(Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6);
    assert.ok(Math.abs(a.scale - b.scale) < 1e-9);
  }
});

test('nearestGaps measures the closest neighbour on each axis that overlaps across', async () => {
  const { nearestGaps } = await import('./canvasNavigation.js');
  const moved = { minX: 100, maxX: 110, minY: 0, maxY: 100 };
  const others = [
    { bounds: { minX: 150, maxX: 160, minY: 20, maxY: 80 } },
    { bounds: { minX: 60, maxX: 70, minY: 0, maxY: 100 } },
    { bounds: { minX: 120, maxX: 130, minY: 300, maxY: 400 } },
    { bounds: { minX: 90, maxX: 120, minY: 130, maxY: 140 } },
  ];
  const gaps = nearestGaps(moved, others);
  const gx = gaps.find(g => g.axis === 'gapx');
  const gy = gaps.find(g => g.axis === 'gapy');
  assert.equal(gx.from, 70); assert.equal(gx.to, 100);
  assert.equal(gy.from, 100); assert.equal(gy.to, 130);
  assert.deepEqual(nearestGaps(moved, []), []);
});
