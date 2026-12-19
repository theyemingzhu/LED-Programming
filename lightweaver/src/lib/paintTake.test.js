import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_TAKE_ID, TAKE_MAX_POINTS, TAKE_MAX_SECONDS, TAKE_MAX_STORED, addPoint, addTake, endStroke, finishTake, hold, ledBounds, nextTakeIdentity,
  normalizeTake, normalizeTakes, registerTakes, removeTake, setLiveTake, startTake, takeById, takePeriodSeconds, takePicture, takePictureSample,
  takeSample, takesField, tap,
} from './paintTake.js';
import { normalizePlacedLook, placedLookSample } from './placedLook.js';
import { mixOverlays, normalizeOverlay, overlaySampler } from './overlays.js';
import { groupingsAreEmpty, normalizeGroupings } from './groupings.js';

const CENTRE = { x: 0, y: 0 };
const OPTS = { centre: CENTRE, diag: 1000 };
const line = (n, dt = 20, dx = 5) => Array.from({ length: n }, (_, i) => ({ t: i * dt, x: i * dx, y: 0 }));
const stroke = points => ({ kind: 'stroke', points });
const mk = (events, extra = {}) => normalizeTake({ id: 't1', name: 'Take 1', colour: [255, 255, 255], fold: 1, centre: CENTRE, diag: 1000, events, ...extra });

test('normalizeTake clamps, fills in and refuses empty takes', () => {
  assert.equal(normalizeTake(null), null);
  assert.equal(normalizeTake({ id: 'a', events: [] }), null);
  assert.equal(normalizeTake({ id: LIVE_TAKE_ID, events: [{ kind: 'tap', t: 0, x: 1, y: 1 }] }), null);
  const take = normalizeTake({ id: 'a', fold: 5, brush: 'paint', colour: [999, -4, 'x'], events: [{ kind: 'tap', t: 10, x: 1, y: 2 }, { kind: 'bogus' }] });
  assert.equal(take.fold, 4);
  assert.equal(take.brush, 'trail');
  assert.deepEqual(take.colour, [255, 0, 255]);
  assert.equal(take.name, 'Take');
  assert.equal(take.events.length, 1);
  assert.equal(take.centre, null);
});

test('duration is capped at 120 s and later events are dropped', () => {
  const take = normalizeTake({ id: 'a', durationMs: 999999, events: [{ kind: 'tap', t: 1000, x: 0, y: 0 }, { kind: 'tap', t: 200000, x: 0, y: 0 }] });
  assert.equal(take.events.length, 1);
  assert.ok(take.durationMs <= TAKE_MAX_SECONDS * 1000);
});

test('points closer than 1.5 units or 15 ms are dropped, the end of a stroke is kept', () => {
  const take = mk([stroke([
    { t: 0, x: 0, y: 0 }, { t: 5, x: 40, y: 0 }, { t: 30, x: 40.5, y: 0 }, { t: 60, x: 80, y: 0 }, { t: 70, x: 80.2, y: 0 },
  ])]);
  const ts = take.events[0].points.map(point => point.t);
  assert.deepEqual(ts, [0, 30, 70]);
});

test('over 4000 points are thinned evenly and the ends survive', () => {
  const points = Array.from({ length: 9000 }, (_, i) => ({ t: i * 20, x: i * 3, y: 0 }));
  const take = normalizeTake({ id: 'a', events: [stroke(points)] });
  const kept = take.events[0].points;
  assert.ok(kept.length <= TAKE_MAX_POINTS + 2);
  assert.equal(kept[0].t, 0);
  assert.equal(kept[kept.length - 1].t, 8999 * 20);
});

test('the library keeps at most 24 takes and adds nothing for an empty one', () => {
  const raw = {};
  for (let n = 0; n < 30; n += 1) raw[`k${n}`] = { id: `k${n}`, events: [{ kind: 'tap', t: 0, x: 0, y: 0 }] };
  assert.equal(Object.keys(normalizeTakes(raw)).length, TAKE_MAX_STORED);
  assert.deepEqual(takesField({}), {});
  assert.equal(addTake({}, { id: 'x', events: [] }).takeId, null);
  const { state, takeId } = addTake({}, { id: 'x', events: [{ kind: 'tap', t: 0, x: 0, y: 0 }] });
  assert.equal(takeId, 'x');
  assert.equal(removeTake(state, 'x').takes, undefined);
  assert.deepEqual(nextTakeIdentity(state), { id: 'take1', name: 'Take 1' });
  assert.deepEqual(nextTakeIdentity({ takes: { take1: { name: 'Take 1' } } }), { id: 'take2', name: 'Take 2' });
});

test('a trail is brightest at the head and fades along its tail', () => {
  // Finger moves along +x from t 0 to 400 (x 0..200), then stops.
  const take = mk([stroke(line(21, 20, 10))]);
  const head = takeSample(take, { x: 100, y: 0 }, 200, OPTS);
  assert.ok(head.level > 0.95, `head ${head.level}`);
  const behind = takeSample(take, { x: 60, y: 0 }, 200, OPTS); // 80 ms ago
  assert.ok(behind.level < head.level && behind.level > 0.5, `behind ${behind.level}`);
  const farBehind = takeSample(take, { x: 0, y: 0 }, 700, OPTS); // 700 ms later: past the 600 ms tail
  assert.equal(farBehind.level, 0);
  assert.ok(takeSample(take, { x: 190, y: 0 }, 200, OPTS).level < 0.02, 'ahead of the head is dark');
  assert.equal(takeSample(take, { x: 100, y: 400 }, 200, OPTS).level, 0, 'far from the line is dark');
  assert.deepEqual(head.rgb.map(c => c > 240), [true, true, true]);
});

test('glow is wider and spark is shorter than trail', () => {
  const events = [stroke(line(21, 20, 10))];
  const at = brush => takeSample(mk(events, { brush }), { x: 100, y: 45 }, 200, OPTS).level;
  assert.ok(at('glow') > at('trail'));
  const late = brush => takeSample(mk(events, { brush }), { x: 190, y: 0 }, 400 + 400, OPTS).level;
  assert.equal(late('spark'), 0);
});

test('fold symmetry: a point and its rotation read alike', () => {
  const take = mk([stroke(line(21, 20, 10)), { kind: 'tap', t: 100, x: 50, y: 30 }], { fold: 4 });
  for (const fold of [2, 3, 4, 6, 8]) {
    for (const ms of [100, 250, 400]) {
      const p = { x: 73, y: -21 };
      const a = takeSample(take, p, ms, { ...OPTS, fold });
      const turn = (2 * Math.PI) / fold;
      const q = { x: p.x * Math.cos(turn) - p.y * Math.sin(turn), y: p.x * Math.sin(turn) + p.y * Math.cos(turn) };
      const b = takeSample(take, q, ms, { ...OPTS, fold });
      assert.ok(Math.abs(a.level - b.level) < 1e-9, `fold ${fold} @${ms}: ${a.level} vs ${b.level}`);
    }
  }
  // Fold 4 lights the three turned copies of the drawn spot; fold 1 does not.
  const one = takeSample(take, { x: 0, y: 100 }, 400, { ...OPTS, fold: 1 });
  const four = takeSample(take, { x: 0, y: 100 }, 400, { ...OPTS, fold: 4 });
  assert.ok(four.level > one.level);
});

test('a tap grows a ring at 40 percent of the diagonal a second and fades', () => {
  const take = mk([{ kind: 'tap', t: 0, x: 0, y: 0 }]);
  assert.ok(takeSample(take, { x: 0, y: 0 }, 0, OPTS).level > 0.9, 'a ring starts at the point');
  const ring = takeSample(take, { x: 200, y: 0 }, 500, OPTS); // 0.4 * 1000 * 0.5 s = 200
  assert.ok(ring.level > 0.6, `ring ${ring.level}`);
  assert.ok(takeSample(take, { x: 100, y: 0 }, 500, OPTS).level < 0.05, 'inside the ring is dark');
  assert.equal(takeSample(take, { x: 600, y: 0 }, 1600, OPTS).level, 0, 'gone after 1.5 s');
  assert.ok(takeSample(take, { x: 400, y: 0 }, 1000, OPTS).level < ring.level, 'it fades as it grows');
});

test('a hold lights everything while held, then fades over 800 ms', () => {
  const take = mk([{ kind: 'hold', t0: 100, t1: 600, x: 0, y: 0 }]);
  const far = { x: 900, y: -700 };
  assert.equal(takeSample(take, far, 50, OPTS).level, 0);
  assert.equal(takeSample(take, far, 300, OPTS).level, 1);
  assert.deepEqual(takeSample(take, far, 300, OPTS).rgb, [255, 255, 255]);
  const fading = takeSample(take, far, 1000, OPTS).level;
  assert.ok(fading > 0.4 && fading < 0.6, `${fading}`);
  assert.equal(takeSample(take, far, 1400, OPTS).level, 0);
});

test('every N seconds plays once then goes dark; 0 loops back to back', () => {
  const take = mk([{ kind: 'hold', t0: 0, t1: 200, x: 0, y: 0 }]);
  registerTakes({ t1: take });
  const p = { x: 5, y: 5 };
  const looped = takePicture('t1', 4, 0);
  assert.equal(takePictureSample(looped, p, 0.1).level, 1);
  const period = takePeriodSeconds(looped);
  assert.ok(Math.abs(period - take.durationMs / 1000) < 1e-9);
  assert.equal(takePictureSample(looped, p, period + 0.1).level, 1, 'back to back');
  const spaced = takePicture('t1', 4, 10);
  assert.equal(takePeriodSeconds(spaced), 10);
  assert.equal(takePictureSample(spaced, p, 0.1).level, 1);
  assert.equal(takePictureSample(spaced, p, 5).level, 0, 'dark in between');
  assert.equal(takePictureSample(spaced, p, 10.1).level, 1, 'and again');
});

test('the registry finds takes by id and the live take plays once', () => {
  assert.equal(takeById('nope'), null);
  registerTakes({ r1: { id: 'r1', events: [{ kind: 'tap', t: 0, x: 0, y: 0 }] } });
  assert.equal(takeById('r1').id, 'r1');
  setLiveTake({ id: LIVE_TAKE_ID, fold: 1, colour: [255, 255, 255], brush: 'trail', durationMs: 100, events: [{ kind: 'hold', t0: 0, t1: 100, x: 0, y: 0 }] });
  const pic = takePicture(LIVE_TAKE_ID, 1);
  assert.equal(takePictureSample(pic, { x: 1, y: 1 }, 0.05).level, 1);
  assert.equal(takePictureSample(pic, { x: 1, y: 1 }, 50).level, 0, 'a live take does not loop');
  setLiveTake(null);
  assert.equal(takeById(LIVE_TAKE_ID), null);
});

test('the recorder builds a take from gestures', () => {
  const rec = startTake({ id: 'k', name: 'Take 9', fold: 6, centre: CENTRE, diag: 800 }, 1000);
  addPoint(rec, 0, 0, 1000); addPoint(rec, 30, 0, 1040); addPoint(rec, 60, 0, 1100);
  endStroke(rec);
  tap(rec, 10, 10, 1500);
  hold(rec, 0, 0, 1800, 2300);
  const take = finishTake(rec, 2600);
  assert.equal(take.events.length, 3);
  assert.deepEqual(take.events.map(event => event.kind), ['stroke', 'tap', 'hold']);
  assert.equal(take.fold, 6);
  assert.ok(take.durationMs >= 1600);
  assert.equal(finishTake(startTake({}, 0), 500), null, 'nothing drawn is no take');
});

test('ledBounds gives the centre and diagonal of every LED', () => {
  const b = ledBounds([{ pixels: [{ x: 0, y: 0 }, { x: 30, y: 40 }] }, { pixels: [{ x: 10, y: 10 }] }]);
  assert.deepEqual(b.centre, { x: 15, y: 20 });
  assert.equal(b.diag, 50);
});

test('a take picture normalises, samples through placedLookSample and names the overlay', () => {
  registerTakes({ pl: { id: 'pl', name: 'Take 3', events: [{ kind: 'hold', t0: 0, t1: 1000, x: 0, y: 0 }] } });
  const picture = normalizePlacedLook({ mode: 'take', takeId: 'pl', fold: 8, every: 5 });
  assert.equal(picture.mode, 'take');
  assert.equal(picture.fold, 8);
  assert.equal(picture.every, 5);
  assert.equal(picture.alikeOnSides, false);
  assert.equal(normalizePlacedLook({ mode: 'take' }).mode, 'rings', 'a take with no id falls back');
  assert.equal(placedLookSample(picture, { x: 3, y: 3 }, 0.2).level, 1);
  const overlay = normalizeOverlay({ id: 'o1', picture: { mode: 'take', takeId: 'pl' }, blend: 'add' });
  assert.equal(overlay.name, 'Take 3');
  assert.equal(overlay.blend, 'add');
});

test('a take overlay adds light over the patterns, and a loop recording closes it', () => {
  registerTakes({ ov: { id: 'ov', events: [{ kind: 'hold', t0: 0, t1: 1000, x: 0, y: 0 }], colour: [100, 100, 100] } });
  const strips = [{ id: 'a', pixels: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }];
  const overlay = normalizeOverlay({ id: 'o1', picture: { mode: 'take', takeId: 'ov', fold: 1 }, blend: 'add', amount: 1 });
  const base = new Map([['a', { leds: [{ r: 20, g: 0, b: 0 }, { r: 20, g: 0, b: 0 }] }]]);
  const lit = mixOverlays({ baseByStrip: base, overlays: [overlay], strips, t: 0.5 });
  assert.deepEqual(lit.get('a').leds[0], { r: 120, g: 100, b: 100 });
  const spaced = normalizeOverlay({ id: 'o2', picture: { mode: 'take', takeId: 'ov', fold: 1, every: 10 }, blend: 'add', amount: 1 });
  const dark = mixOverlays({ baseByStrip: base, overlays: [spaced], strips, t: 5 });
  assert.deepEqual(dark.get('a').leds[0], { r: 20, g: 0, b: 0 }, 'between plays the patterns are alone');
  const sampler = overlaySampler(overlay, strips, { loopSeconds: 20 });
  assert.equal(sampler(0.5)[0].level, 1);
  assert.equal(sampler(20.5)[0].level, sampler(0.5)[0].level, 'the loop repeats');
});

test('groupings keep takes at the record root, only when there are some, and register them', () => {
  const plain = normalizeGroupings({ groupings: [{ id: 'g1', layers: [{ id: 'l1', name: 'All', children: [{ stripId: 'a' }] }] }] }, [{ id: 'a', pixels: [] }]);
  assert.equal('takes' in plain, false);
  const withTake = normalizeGroupings({ ...plain, takes: { gt: { id: 'gt', name: 'Take 1', events: [{ kind: 'tap', t: 0, x: 1, y: 1 }] } } }, [{ id: 'a', pixels: [] }]);
  assert.equal(Object.keys(withTake.takes).length, 1);
  assert.equal(takeById('gt').name, 'Take 1');
  assert.equal(groupingsAreEmpty({ groupings: [{ id: 'g1', layers: [], stripLooks: {} }], takes: withTake.takes }), false);
  const again = normalizeGroupings(withTake, [{ id: 'a', pixels: [] }]);
  assert.equal(JSON.stringify(again.takes), JSON.stringify(withTake.takes));
});
