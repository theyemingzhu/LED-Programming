import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock, formatFade, fitPxPerSecond, momentRects, insertIndexAtX, reorderTarget, lengthFromDrag, fadeFromDrag,
  changeTenthsFromX, brightnessPointFromXY, rulerTicks, zoomAround, momentIndexAtTime, insertLineX, snapTo,
} from './timelineLayout.js';

const moments = [{ id: 'a', startMs: 0, lengthMs: 10000 }, { id: 'b', startMs: 10000, lengthMs: 20000 }];

test('formatClock and formatFade', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(98999), '1:38');
  assert.equal(formatClock(3_600_000), '60:00');
  assert.equal(formatFade(4000), '4');
  assert.equal(formatFade(500), '0.5');
  assert.equal(formatFade(12500), '12.5');
});

test('fit, rects and index by time', () => {
  assert.equal(fitPxPerSecond(30000, 300), 10);
  const rects = momentRects(moments, 10);
  assert.deepEqual(rects.map(r => [r.x, r.w]), [[0, 100], [100, 200]]);
  assert.equal(momentIndexAtTime(moments, 9999), 0);
  assert.equal(momentIndexAtTime(moments, 10000), 1);
  assert.equal(momentIndexAtTime(moments, 99999), 1);
});

test('insert position uses block middles', () => {
  assert.equal(insertIndexAtX(moments, 10, 10), 0);
  assert.equal(insertIndexAtX(moments, 60, 10), 1);
  assert.equal(insertIndexAtX(moments, 250, 10), 2);
  assert.equal(insertLineX(moments, 1, 10), 100);
  assert.equal(insertLineX(moments, 2, 10), 300);
  assert.equal(reorderTarget(0, 2), 1);
  assert.equal(reorderTarget(1, 0), 0);
});

test('length drag snaps to whole seconds, never under one', () => {
  assert.equal(lengthFromDrag(10, 24, 10), 12);
  assert.equal(lengthFromDrag(10, -500, 10), 1);
  assert.equal(lengthFromDrag(10, 1e6, 10), 3600);
});

test('fade drag snaps to half seconds within 0..60 s', () => {
  assert.equal(fadeFromDrag(1500, 10, 10), 2500);
  assert.equal(fadeFromDrag(1500, 2, 10), 1500);
  assert.equal(fadeFromDrag(1000, -1000, 10), 0);
  assert.equal(fadeFromDrag(1000, 1e5, 10), 60000);
  assert.equal(snapTo(1260, 500), 1500);
});

test('change time and brightness point', () => {
  assert.equal(changeTenthsFromX(47, 10, 30), 45);
  assert.equal(changeTenthsFromX(9999, 10, 30), 300);
  assert.deepEqual(brightnessPointFromXY(100, 0, 20, 10, 30), { at: 100, level: 100 });
  assert.deepEqual(brightnessPointFromXY(100, 20, 20, 10, 30), { at: 100, level: 5 });
  assert.equal(brightnessPointFromXY(0, 10, 20, 10, 30).level, 50);
});

test('ruler ticks spread out as the zoom falls', () => {
  assert.equal(rulerTicks(60000, 100)[1].ms, 1000);
  assert.ok(rulerTicks(600000, 2)[1].ms >= 30000);
});

test('zoom keeps the anchor time still', () => {
  const next = zoomAround({ pxPerSecond: 10, scrollLeft: 50, anchorX: 100, factor: 2 });
  assert.equal(next.pxPerSecond, 20);
  assert.equal(next.scrollLeft, 200);
});

import { withLengthDraft } from './timelineLayout.js';
test('a length draft moves later Moments and clamps the fade', () => {
  const list = [{ id: 'a', startMs: 0, lengthMs: 10000, fadeMs: 4000, fadeKind: 'blend' }, { id: 'b', startMs: 10000, lengthMs: 5000, fadeMs: 1000, fadeKind: 'blend' }];
  const next = withLengthDraft(list, 'a', 3);
  assert.deepEqual(next.map(m => [m.startMs, m.lengthMs, m.fadeMs]), [[0, 3000, 3000], [3000, 5000, 1000]]);
});

test('movePoint keeps the dragged point when it lands on the time of a later point', async () => {
  const { movePoint } = await import('./timelineLayout.js');
  const { normalizeMomentSpeed, normalizeMomentBrightness } = await import('./cardPlaylist.js');
  const speed = [{ at: 0, rate: 100 }, { at: 50, rate: 200 }];
  assert.deepEqual(normalizeMomentSpeed(movePoint(speed, 0, { at: 50, rate: 300 }), { dwellSeconds: 10 }), [{ at: 50, rate: 300 }]);
  const bright = [{ at: 0, level: 100 }, { at: 30, level: 50 }, { at: 60, level: 20 }];
  assert.deepEqual(normalizeMomentBrightness(movePoint(bright, 0, { at: 30, level: 80 }), { dwellSeconds: 10 }), [{ at: 30, level: 80 }, { at: 60, level: 20 }]);
  assert.deepEqual(movePoint(speed, 1, { at: 20, rate: 150 }), [{ at: 0, rate: 100 }, { at: 20, rate: 150 }]);
});
