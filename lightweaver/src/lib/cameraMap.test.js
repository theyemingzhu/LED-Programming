import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMERA_MAX_LIGHTS, cameraFrame, cameraPlan } from './cameraMap/cameraCode.js';
import { createSpotFinder } from './cameraMap/cameraSpots.js';
import { readFilm } from './cameraMap/cameraRead.js';
import { fitPlaces, pathThrough, placeFit } from './cameraMap/cameraFit.js';
import { cameraOrder, cameraWireFrame } from './cameraMap/cameraOrder.js';
import { fitSimilarity, apply } from './cameraMap/geometry.js';
import { alongPath, circle, createFilm, randomFrom } from '../../tests/harness/cameraFilm.mjs';

const PITCH = 1000 / 60;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const all = n => Array.from({ length: n }, (_, i) => i);

test('every light has its own word, no colour repeats, and one turn shows every light twice', () => {
  for (const count of [1, 2, 41, 288]) {
    const { words, rounds } = cameraPlan(count);
    words.forEach((word, i) => {
      let last = 2;
      for (const colour of word) { assert.notEqual(colour, last); last = colour; }
      for (let j = 0; j < i; j += 1) assert.ok(word.filter((colour, k) => colour !== words[j][k]).length >= 4);
    });
    for (let i = 0; i < count; i += 1) assert.ok(rounds.filter(lit => lit[i]).length >= 2);
    // Two lights side by side are never on together, or they would run into one.
    if (count > 1) for (const lit of rounds) lit.forEach((on, i) => assert.ok(!(on && lit[i + 1])));
  }
  assert.throws(() => cameraPlan(CAMERA_MAX_LIGHTS + 1));
});

test('a frame starts dark, then teaches red, green and blue, and never goes over the code\'s own brightness', () => {
  const plan = cameraPlan(41);
  assert.ok(cameraFrame(plan, 0.1).every(hex => hex === '000000'));
  const lit = seconds => [...new Set(cameraFrame(plan, seconds))].filter(hex => hex !== '000000');
  assert.deepEqual([0, 1, 2].map(k => lit(plan.gap + (k + 0.5) * plan.beat)), [['c80000'], ['009600'], ['0000f0']]);
  assert.deepEqual(cameraFrame(plan, 1 + plan.seconds), cameraFrame(plan, 1));
});

test('the frame follows the card\'s wire: turned runs and sockets with no light', () => {
  const compiled = { pixels: [
    { stripId: 'a', sourceLed: 1 }, { stripId: 'a', sourceLed: 0 }, { inactive: true }, { stripId: 'b', sourceLed: 0 },
  ], runs: [] };
  const order = cameraOrder(compiled, [{ id: 'a', pixelCount: 2 }, { id: 'b', pixelCount: 2 }]);
  assert.equal(order.count, 3);
  assert.deepEqual(order.wire, [0, 1, -1, 2]);
  assert.deepEqual(order.strips, [{ id: 'a', lights: [1, 0] }, { id: 'b', lights: [2, -1] }]);
  const plan = cameraPlan(3), frame = cameraWireFrame(order, plan, 0.6);
  assert.equal(frame.length, 4);
  assert.equal(frame[2], '000000');
});

test('a shaking, tilted film with a lamp, a reflection and hidden lights gives the true shape', () => {
  const lights = alongPath([{ x: 0, y: 0 }, { x: 260, y: 40 }, { x: 260, y: 240 }, { x: 0, y: 200 }], PITCH);
  const plan = cameraPlan(lights.length);
  const hidden = new Uint8Array(lights.length);
  hidden.fill(2, 18, 21);
  const film = createFilm(lights, plan, { width: 480, height: 270, fps: 10, shake: 3, tilt: [12, -16], lamps: 2, reflection: 0.3, noise: 2, hidden, seed: 4 });
  const find = createSpotFinder(480, 270);
  const frames = [];
  for (let k = 0; k < film.count; k += 1) { frames.push({ t: k / film.fps, spots: find(film.picture(k)) }); }
  const { places, at } = readFilm({ width: 480, height: 270, frames }, plan);
  const fit = fitPlaces(places, [{ id: 'a', lights: all(lights.length), pitch: PITCH }], { width: 480, height: 270 });
  assert.ok(fit.found >= lights.length - 5, `found ${fit.found} of ${lights.length}`);
  const { points } = fit.strips[0];
  const over = fitSimilarity(points, lights);
  const off = points.map((p, i) => gap(apply(over, p), lights[i]) / PITCH).sort((a, b) => a - b);
  assert.ok(off[Math.floor(off.length * 0.9)] < 0.5, `90% within ${off[Math.floor(off.length * 0.9)]} of a step`);
  assert.ok(Math.abs(Math.hypot(over[0], over[3]) - 1) < 0.05, 'true size');
  assert.equal(points[19].found, false);
  // Back on the film, a mark sits on its light.
  const seen = points.findIndex(p => p.found), mark = apply(fit.onFilm, points[seen]);
  assert.ok(gap(mark, places[seen][0]) < 6);
  assert.ok(at >= 0);
});

const asSeen = (lights, scale = 1.4) => lights.map(p => [{ x: 640 + p.x * scale, y: 360 + p.y * scale, weight: 1, times: 2 }]);

test('one false place is dropped and a hidden arc keeps its curve', () => {
  const lights = alongPath(circle(200), PITCH);
  const places = asSeen(lights);
  places[10] = [{ x: 40, y: 700, weight: 1, times: 1 }];
  for (let i = 30; i < 40; i += 1) places[i] = [];
  const { strips } = fitPlaces(places, [{ id: 'a', lights: all(lights.length), pitch: PITCH }], { width: 1280, height: 720 });
  const { points, breaks } = strips[0];
  assert.deepEqual(breaks, []);
  assert.deepEqual(points.flatMap((p, i) => (p.found ? [] : [i])), [10, ...all(10).map(i => i + 30)]);
  points.forEach((p, i) => assert.ok(gap(p, lights[i]) < PITCH * 0.4, `light ${i} is ${gap(p, lights[i]).toFixed(1)} mm off`));
});

test('a strip that was cut and moved on keeps its two parts, and the line gives every light its place', () => {
  const lights = [...alongPath([{ x: 0, y: 0 }, { x: 300, y: 0 }], PITCH), ...alongPath([{ x: 0, y: 200 }, { x: 300, y: 200 }], PITCH)];
  const { strips } = fitPlaces(asSeen(lights), [{ id: 'a', lights: all(lights.length), pitch: PITCH }], { width: 1280, height: 720 });
  const { points, breaks } = strips[0];
  assert.equal(breaks.length, 1);
  const d = pathThrough(points, breaks);
  assert.equal(d.match(/M/g).length, 2);
  // Walk the line as a browser does: jumps have no length.
  const lines = d.split('M').filter(Boolean).map(part => part.split('L').map(pair => { const [x, y] = pair.trim().split(' ').map(Number); return { x, y }; }));
  const steps = lines.flatMap(line => line.slice(1).map((p, i) => [line[i], p, gap(line[i], p)]));
  const total = steps.reduce((sum, step) => sum + step[2], 0);
  points.forEach((p, i) => {
    let left = total * i / (points.length - 1);
    const step = steps.find(item => { if (left <= item[2] + 1e-6) return true; left -= item[2]; return false; }) || steps[steps.length - 1];
    const t = Math.min(1, left / step[2]);
    assert.ok(gap(p, { x: step[0].x + (step[1].x - step[0].x) * t, y: step[0].y + (step[1].y - step[0].y) * t }) < PITCH * 0.15, `light ${i}`);
  });
});

test('found lights go over a layout of the same shape, also filmed from the back; otherwise around the middle', () => {
  const lights = alongPath([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 120 }], PITCH);
  const seen = fitPlaces(asSeen(lights.map(p => ({ x: -p.x, y: p.y }))), [{ id: 'a', lights: all(lights.length), pitch: PITCH }], { width: 1280, height: 720 });
  const drawn = lights.map(p => ({ x: 900 - p.y * 2, y: 50 + p.x * 2 })); // turned and twice the size
  const over = placeFit(seen, { a: drawn }, { x: 0, y: 0 });
  assert.equal(over.onArtwork, true);
  assert.equal(over.flip, true);
  over.strips[0].points.forEach((p, i) => assert.ok(gap(p, drawn[i]) < PITCH));
  const random = randomFrom(3);
  const other = placeFit(seen, { a: lights.map(() => ({ x: random() * 400, y: random() * 400 })) }, { x: 500, y: 500 });
  assert.equal(other.onArtwork, false);
  const xs = other.strips[0].points.map(p => p.x);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 500) < 5);
});

test('a film with no code finds nothing', () => {
  const frames = Array.from({ length: 200 }, (_, k) => ({ t: k / 10, spots: new Float32Array([100, 100, 50, 1, 0, 0, 300, 200, 50, 0, 1, 0]) }));
  const read = readFilm({ width: 640, height: 360, frames }, cameraPlan(41));
  assert.equal(read.rounds, 0);
  assert.equal(fitPlaces(read.places, [{ id: 'a', lights: all(41), pitch: PITCH }], { width: 640, height: 360 }).found, 0);
});
