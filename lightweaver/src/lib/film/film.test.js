import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceField } from './distanceField.js';
import { buildFilmScene, sceneColours, WOOD_MM } from './filmScene.js';
import { CAMERAS, detailSpots, shotList, viewsAt } from './filmShots.js';
import { DEFAULT_FILM, filmFades, filmLook, filmShape, filmSize, normalizeFilm } from './filmPlan.js';
import { timelineParts } from './filmParts.js';
import { mp4Parts } from './mp4.js';

const ring = (id, r, n = 40, extra = {}) => ({ id, pixels: Array.from({ length: n }, (_, i) => ({ x: 200 + r * Math.cos(i / n * 6.2831853), y: 200 + r * Math.sin(i / n * 6.2831853) })), ...extra });
const picture = (sheets, lights) => ({ sheets: sheets.map(id => ({ id, paths: ['M0,0Z'] })), lights });
const box = r => ({ x: 200 - r, y: 200 - r, w: r * 2, h: r * 2 });
const piece = () => buildFilmScene({
  picture: picture(['back', 'top'], [{ id: 'a', stripIds: ['a'], aim: 'back', depth: 0 }, { id: 'b', stripIds: ['b'], aim: 'back', depth: 1 }]),
  boxes: [box(200), box(100)], strips: [ring('a', 180), ring('b', 90)], pxPerMm: 0.5, wallGap: 30,
});

test('the distance to a cut edge is right on both sides, between pixels too', () => {
  const size = 32;
  const cover = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) cover[y * size + x] = x < 10 ? 255 : x === 10 ? 128 : 0;
  const far = distanceField(cover, size, 2);
  const at = x => far[16 * size + x];
  assert.ok(Math.abs(at(10)) < 0.1);
  assert.ok(Math.abs(at(20) - 20) < 0.2, `${at(20)}`);
  assert.ok(Math.abs(at(3) + 14) < 0.2, `${at(3)}`);
});

test('the piece gets real sizes, and every light sits where the Build order puts it', () => {
  const scene = piece();
  assert.equal(scene.side, 800);
  const [back, top] = scene.sheets;
  assert.equal(back.back, 30);
  assert.equal(back.front - back.back, WOOD_MM);
  assert.ok(top.back > back.front);
  const a = scene.leds.find(led => led.stripId === 'a');
  const b = scene.leds.find(led => led.stripId === 'b');
  assert.ok(a.z > 0 && a.z < back.back, 'behind the back sheet, facing the wall');
  assert.ok(b.z > back.front && b.z < top.back, 'between the two sheets');
  assert.ok(Math.abs(a.x - 360) < 1e-6 && Math.abs(a.y) < 1e-6);
});

test('bare strips face the person until the owner has arranged them', () => {
  const only = { picture: picture([], [{ id: 'a', stripIds: ['a'], aim: 'back', depth: 0 }]), strips: [ring('a', 180)], pxPerMm: 1 };
  assert.equal(buildFilmScene(only).leds[0].aim, 2);
  assert.equal(buildFilmScene({ ...only, stacked: true }).leds[0].aim, 0);
  assert.equal(buildFilmScene({ picture: picture([], []), strips: [] }), null);
});

test('a reflected copy is a real strip: it is in the film and shows its source’s colours', () => {
  const scene = buildFilmScene({ picture: picture([], [{ id: 'a', stripIds: ['a'], aim: 'front', depth: 0 }]), strips: [ring('a', 50, 3), ring('t', 90, 3, { twinOf: 'a' })], pxPerMm: 1 });
  assert.equal(scene.leds.length, 6);
  const colours = sceneColours(scene, new Map([['a', { leds: [{ r: 9, g: 8, b: 7 }] }]]));
  assert.deepEqual([...colours.slice(0, 4)], [9, 8, 7, 255]);
  assert.deepEqual([...colours.slice(12, 16)], [9, 8, 7, 255]);
});

test('every camera, shape and length keeps looking at the piece, from in front of it, with no gaps', () => {
  const scene = piece();
  for (const { id } of CAMERAS) for (const shape of ['wide', 'tall', 'square']) for (const seconds of [6, 10, 15, 60, 240]) {
    const shots = shotList({ scene, shape: filmShape({ shape }), camera: id, seconds });
    assert.equal(shots[0].from, 0);
    assert.ok(Math.abs(shots.at(-1).to - seconds) < 1e-6);
    let was = null;
    for (let t = 0; t <= seconds; t += 1 / 30) {
      const { camera, next, mix } = viewsAt(shots, t);
      for (const view of [camera, next].filter(Boolean)) {
        assert.ok(view.eye.every(Number.isFinite));
        assert.ok(view.eye[2] > scene.front + 100, `${id} ${shape} ${seconds} at ${t}`);
        assert.ok(view.ahead[2] < 0);
      }
      if (was && !was.next && !next && mix === 0) assert.ok(Math.hypot(...camera.eye.map((v, i) => v - was.camera.eye[i])) < scene.side * 0.3, 'no jumps');
      was = { camera, next };
    }
  }
});

test('close looks are on the piece and apart from each other', () => {
  const [a, b] = detailSpots(piece(), 3);
  assert.ok(Math.hypot(a.x, a.y) < 420);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 200);
});

test('settings survive anything that was saved', () => {
  const cameras = CAMERAS;
  assert.deepEqual(normalizeFilm(null, { cameras }), { ...DEFAULT_FILM });
  const odd = normalizeFilm({ play: 'timeline', length: 'whole', shape: 'x', room: 900, title: 'x'.repeat(200), camera: 'drift' }, { cameras, hasTimeline: false });
  assert.equal(odd.play, 'look'); assert.equal(odd.length, 15); assert.equal(odd.shape, 'wide'); assert.equal(odd.room, 100); assert.equal(odd.title.length, 60); assert.equal(odd.camera, 'drift');
  assert.deepEqual(filmSize({ shape: 'tall', sharp: true }), { width: 2160, height: 3840 });
});

test('a film opens dark, comes up, and ends dark, with the name last', () => {
  assert.equal(filmFades({ t: 0, seconds: 10 }).show, 0);
  assert.equal(filmFades({ t: 0.4, seconds: 10 }).lights, 0);
  assert.deepEqual(filmFades({ t: 5, seconds: 10 }), { lights: 1, show: 1, words: 0 });
  assert.equal(filmFades({ t: 10, seconds: 10 }).show, 0);
  const end = filmFades({ t: 8.7, seconds: 10, title: true });
  assert.ok(end.show < 0.01 && end.words > 0.99);
});

test('the exposure never breaks on a dark film', () => {
  const look = filmLook(DEFAULT_FILM, piece(), { bright: 0, mean: [0, 0, 0] });
  assert.ok(Number.isFinite(look.gain));
});

test('a Timeline that is too long shows a part of each Moment', () => {
  const moments = [30, 30, 30].map((s, i) => ({ startMs: i * 30000, lengthMs: s * 1000, fadeMs: 1500 }));
  assert.deepEqual(timelineParts(moments, 90), [{ from: 0, to: 90, start: 0 }]);
  assert.deepEqual(timelineParts(moments, 15).map(part => [part.from, part.start]), [[0, 1500], [5, 31500], [10, 61500]]);
  assert.equal(timelineParts(moments, 10).length, 2);
  assert.deepEqual(timelineParts(moments, 10).map(part => part.start), [1500, 61500]);
});

test('the MP4 index points at the pictures', () => {
  const samples = Array.from({ length: 65 }, (_, i) => ({ data: new Uint8Array(10 + i).fill(i), key: i % 60 === 0, timestamp: Math.round(i * 1e6 / 30) }));
  const parts = mp4Parts({ samples, width: 64, height: 64, fps: 30, codec: 'avc1.640028', description: new Uint8Array([1, 2, 3]) });
  const bytes = Buffer.concat(parts);
  const at = bytes.indexOf('stco') + 8;
  assert.equal(bytes.readUInt32BE(at), 3);
  assert.equal(bytes[bytes.readUInt32BE(at + 8)], 30, 'the second chunk starts with picture 30');
  assert.equal(bytes[bytes.readUInt32BE(at + 12)], 60);
  assert.equal(bytes.indexOf('ctts'), -1);
  assert.ok(bytes.indexOf('moov') < bytes.indexOf('mdat'));
});
