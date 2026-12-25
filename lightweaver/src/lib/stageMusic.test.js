import test from 'node:test';
import assert from 'node:assert/strict';
import { createStageMusic, sectorOf, sectorOfNote } from './stageMusic.js';

// Nine lights out along each of 24 spokes: every ring, sector and the rim.
const places = [];
for (let s = 0; s < 24; s += 1) {
  for (const r of [0, 0.1, 0.2, 0.3, 0.45, 0.55, 0.65, 0.8, 0.95]) {
    const a = (s / 24) * Math.PI * 2 - Math.PI;
    places.push({ index: places.length, r, a, x: r * Math.cos(a), y: r * Math.sin(a) });
  }
}
const lum = rgb => Math.max(...rgb);
const silent = { bass: 0, mid: 0, hi: 0, kick: 0 };

test('silence says nothing: before any sound and 1.5 s after it', () => {
  const music = createStageMusic();
  assert.equal(music.render(places, 0), null);
  music.feed(0, silent);
  assert.equal(music.render(places, 0), null);
  music.feed(100, { bass: 0.8 });
  assert.ok(music.render(places, 100));
  for (let t = 133; t <= 1700; t += 33) music.feed(t, silent);
  assert.equal(music.render(places, 1700), null);
});

test('a kick lights the centre first, then further out', () => {
  const music = createStageMusic();
  music.feed(0, { kick: 1 });
  const early = music.render(places, 0);
  const at = r => places.findIndex(place => place.r === r);
  assert.ok(lum(early[at(0)]) > 100);
  assert.ok(lum(early[at(0.3)]) < 5);
  music.feed(500, silent);
  const later = music.render(places, 500);
  assert.ok(lum(later[at(0.3)]) > 40);
  assert.ok(lum(later[at(0)]) < 5);
  assert.equal(lum(later[at(0.95)]), 0);
});

test('under a 20 Hz kick and everything loud, no light rises more than 3 times a second', () => {
  const music = createStageMusic({ strength: 1 });
  const last = places.map(() => ({ value: 0, rising: false, rises: [] }));
  let tick = 0;
  for (let t = 0; t < 6000; t += 25, tick += 1) {
    const beat = tick % 2 === 0;
    music.feed(t, { kick: beat ? 1 : 0, bass: beat ? 1 : 0.1, mid: tick % 6 < 3 ? 1 : 0.1, hi: beat ? 1 : 0.2 });
    music.render(places, t).forEach((rgb, i) => {
      const light = last[i];
      const value = lum(rgb);
      if (value > light.value + 4) {
        if (!light.rising) light.rises.push(t);
        light.rising = true;
        light.value = value;
      } else if (value < light.value - 4) { light.rising = false; light.value = value; }
    });
  }
  for (const [i, { rises }] of last.entries()) {
    for (const start of rises) assert.ok(rises.filter(t => t >= start && t < start + 1000).length <= 3, `light ${i}`);
  }
});

test('a note lights exactly one sector band', () => {
  const music = createStageMusic();
  for (let t = 0; t <= 300; t += 33) music.feed(t, { note: 3 });
  const frame = music.render(places, 300);
  const lit = places.filter((_, i) => lum(frame[i]) > 0);
  assert.ok(lit.length > 0);
  assert.ok(lit.every(place => sectorOf(place) === sectorOfNote(3) && place.r >= 0.4 && place.r <= 0.85));
  assert.equal(lit.length, places.filter(place => sectorOf(place) === sectorOfNote(3) && place.r >= 0.4 && place.r <= 0.85).length);
});

test('highs are sparks on the rim only', () => {
  const music = createStageMusic();
  const lit = new Set();
  for (let t = 0; t < 2000; t += 33) {
    music.feed(t, { hi: 0.9 });
    music.render(places, t).forEach((rgb, i) => { if (lum(rgb) > 0) lit.add(places[i].r); });
  }
  assert.deepEqual([...lit], [0.95]);
});

test('strength 0 says nothing, and levels read what was heard', () => {
  const music = createStageMusic({ strength: 0 });
  music.feed(0, { kick: 1, bass: 1, mid: 1, hi: 1 });
  assert.equal(music.render(places, 0), null);
  music.setStrength(1);
  assert.ok(music.render(places, 0));
  const levels = music.levels();
  assert.equal(levels.drums, 1);
  assert.ok(levels.bass > 0 && levels.highs > 0 && levels.melody > 0);
});

test('the same sound gives the same light', () => {
  const run = () => {
    const music = createStageMusic();
    const frames = [];
    for (let t = 0; t < 1000; t += 33) {
      music.feed(t, { bass: 0.5, mid: (t % 200) / 200, hi: 0.8, kick: t % 495 === 0 ? 1 : 0 });
      frames.push(music.render(places, t));
    }
    return frames;
  };
  assert.deepEqual(run(), run());
});
