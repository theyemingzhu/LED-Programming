import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOTION_STYLES, NEUTRAL_LIGHT, PETALS, createSoundMotion, motionAt, motionPlaces, motionValue, sparkPicks } from './soundMotion.js';
import { applyLookColorModifiers } from './previewColorModifiers.js';
import { reactBytes } from './soundReaction.js';

const { pulse, kick, swell, bloom, sparkle, full } = MOTION_STYLES;
// Runs `levelsAt(seconds)` and returns the state at `until` seconds.
const run = (levelsAt, until, onTick = null, step = 25) => {
  const motion = createSoundMotion();
  let state = null;
  for (let ms = 0; ms <= until * 1000; ms += step) { state = motion.tick(ms, levelsAt(ms / 1000), true); onTick?.(state, ms); }
  return state;
};
const loud = { bass: 0, mid: 0.6, hi: 0 };
const at = (u, v = 0.5, a = 0, index = 0) => ({ u, v, a, index });

test('a beat travels from the middle outward', () => {
  const beat = t => (t >= 2 && t < 2.1 ? { ...loud, bass: 1 } : loud);
  const early = run(beat, 2.05);
  assert.ok(motionAt(kick, early, at(0)).light > 0.6, 'the middle is lit first');
  assert.ok(motionAt(kick, early, at(0.9)).light < 0.3, 'the far light waits');
  const later = run(beat, 2.55);
  assert.ok(motionAt(kick, later, at(0.9)).light > 0.5, 'then it arrives');
  assert.ok(motionAt(kick, later, at(0)).light < motionAt(kick, early, at(0)).light);
});

test('Pulse opens from the middle by how much bass there is', () => {
  const half = run(() => ({ bass: 0.4, mid: 0.5, hi: 0 }), 2);
  assert.ok(motionAt(pulse, half, at(0.1)).light > 0.8);
  assert.ok(motionAt(pulse, half, at(1)).light < 0.25);
});

test('Swell fills from the bottom, more with more sound', () => {
  const soft = run(() => ({ bass: 0.4, mid: 0.5, hi: 0.2 }), 4);
  assert.ok(motionAt(swell, soft, at(0.5, 0)).light > motionAt(swell, soft, at(0.5, 1)).light + 0.4);
  const big = run(() => ({ bass: 1, mid: 1, hi: 1 }), 4);
  assert.ok(motionAt(swell, big, at(0.5, 1)).light > 0.8);
});

test('a voice climbs the piece as colour', () => {
  const sung = t => ({ bass: 0, mid: t > 2 ? 1 : 0, hi: 0 });
  const early = run(sung, 2.25);
  assert.ok(Math.abs(motionAt(bloom, early, at(0.5, 0)).hue) > 15);
  assert.equal(Math.abs(motionAt(bloom, early, at(0.5, 1)).hue), 0);
  assert.ok(Math.abs(motionAt(bloom, run(sung, 3.4), at(0.5, 1)).hue) > 30);
});

test('high sounds light a few scattered lights', () => {
  const hat = run(t => ({ bass: 0, mid: 0.5, hi: t > 2 && t < 2.08 ? 1 : 0 }), 2.05);
  const lit = Array.from({ length: 1000 }, (_, index) => motionAt(sparkle, hat, at(0.5, 0.5, 0, index)).spark).filter(spark => spark > 0);
  assert.ok(lit.length > 20 && lit.length < 90, `${lit.length} of 1000`);
  assert.equal(sparkPicks(3, 9, 1), true);
  assert.equal(sparkPicks(3, 9, 0), false);
});

test('Full gives each note one petal, and the same note the same petal', () => {
  const song = names => t => ({ bass: 0, mid: 0.9, hi: 0, note: names[Math.min(names.length - 1, Math.floor(t / 0.8))] });
  const petalAt = seconds => run(song([0, 4, 0]), seconds).notes[0].petal;
  assert.notEqual(petalAt(0.9), petalAt(0.7));
  assert.equal(petalAt(1.7), petalAt(0.7));
  const state = run(song([0, 0, 4]), 1.7);
  const lit = Array.from({ length: 64 }, (_, i) => i / 64).filter(a => motionAt(full, state, at(0.8, 0.5, a)).light > 0.6);
  assert.ok(lit.length >= 5 && lit.length <= 10, `one petal in eight, ${lit.length} of 64`);
});

test('without named notes a voice still moves from petal to petal', () => {
  const seen = new Set();
  run(t => ({ bass: 0, mid: t % 0.5 < 0.25 ? 1 : 0, hi: 0 }), 4, state => state.notes.forEach(note => seen.add(note.petal)));
  assert.equal(seen.size, PETALS);
});

test('no sound rests as a calm glow, and nothing listening leaves the look alone', () => {
  const quiet = run(() => ({}), 3);
  for (const style of [pulse, kick, swell, full]) assert.equal(motionAt(style, quiet, at(0.5)).light, 0.5);
  const motion = createSoundMotion();
  const none = motion.tick(0, { bass: 1, mid: 1, hi: 1 }, false);
  const pixels = [{ r: 200, g: 80, b: 10 }];
  applyLookColorModifiers(pixels, 0, { react: reactBytes('full') }, { presence: 0, motion: none }, [at(0)]);
  assert.deepEqual(pixels, [{ r: 200, g: 80, b: 10 }]);
});

test('no light goes above the look\'s own brightest light', () => {
  assert.equal(motionValue(100, NEUTRAL_LIGHT, 200), 100);
  assert.ok(motionValue(100, 1, 200) <= 200 && motionValue(100, 1, 200) > 170);
  const places = Array.from({ length: 40 }, (_, i) => at(i / 40, i / 40, i / 40, i));
  run(t => ({ bass: t % 0.5 < 0.1 ? 1 : 0, mid: 1, hi: t % 0.25 < 0.05 ? 1 : 0 }), 4, motion => {
    for (const id of Object.keys(MOTION_STYLES)) {
      const pixels = places.map((_, i) => ({ r: 90 + i, g: 40, b: 5 }));
      applyLookColorModifiers(pixels, 0, { react: reactBytes(id) }, { presence: 1, motion }, places);
      for (const px of pixels) assert.ok(Math.max(px.r, px.g, px.b) <= 129, `${id}: ${JSON.stringify(px)}`);
    }
  });
});

test('places: the middle, the bottom and round; a single line runs along itself', () => {
  const [[mid, top, right]] = motionPlaces([{ pixels: [{ x: 5, y: 5 }, { x: 5, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }, { x: 5, y: 10 }] }]);
  assert.deepEqual([mid.u, top.u, top.v, right.a], [0, 1, 1, 0]);
  assert.ok(Math.abs(top.a - 0.25) < 1e-9);
  const [line] = motionPlaces([{ pixels: [{ x: 0, y: 3 }, { x: 5, y: 3 }, { x: 10, y: 3 }] }]);
  assert.deepEqual(line.map(place => place.v), [0, 0.5, 1]);
  assert.deepEqual(motionPlaces([{ pixels: [{}, {}] }, { pixels: [{}] }]).map(list => list.map(place => place.v)), [[0, 0.5], [1]]);
});

// WCAG 2.3.1: at most three flashes in any second over any large part of the view.
// Judged the hard way, with sounds chosen to flash: a flash is a rise of a tenth of
// full light followed by a fall, counted for the whole piece and for every light.
test('whatever the sound, no large part of the piece flashes more than three times a second', () => {
  const pixels = [];
  for (let ring = 1; ring <= 5; ring += 1) for (let i = 0; i < 12 * ring; i += 1) {
    const a = i / (12 * ring) * 2 * Math.PI;
    pixels.push({ x: ring * Math.cos(a), y: ring * Math.sin(a) });
  }
  const [places] = motionPlaces([{ pixels }]);
  const linear = c => ((c / 255 + 0.055) / 1.055) ** 2.4;
  const flashes = values => {
    const rises = [];
    let [low, peak, up] = [values[0], values[0], false];
    values.forEach((value, i) => {
      if (up) { if (value > peak) peak = value; else if (value < peak - 0.1) { up = false; low = value; } }
      else if (value < low) low = value;
      else if (value > low + 0.1) { up = true; peak = value; rises.push(i * 25); }
    });
    return Math.max(0, ...rises.map((ms, i) => rises.slice(i).filter(other => other - ms < 999).length));
  };
  let x = 1;
  const random = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const noise = Array.from({ length: 400 }, () => ({ bass: random(), mid: random(), hi: random(), note: Math.floor(random() * 12) }));
  const strobe = (hz, flip) => t => { const on = Math.sin(t * hz * 2 * Math.PI) > 0 ? 1 : 0; return { bass: on, mid: flip ? 1 - on : on, hi: on }; };
  const sounds = { 'strobe 4': strobe(4), 'strobe 5 crossed': strobe(5, true), 'strobe 8': strobe(8), noise: t => noise[Math.floor(t * 30) % 400] };
  for (const [name, levelsAt] of Object.entries(sounds)) for (const id of Object.keys(MOTION_STYLES)) {
    const each = pixels.map(() => []);
    const whole = [];
    run(levelsAt, 6, (motion, ms) => {
      if (ms < 1500) return;
      const frame = pixels.map((_, i) => ({ r: 160 + (i % 5) * 19, g: 90 + (i % 7) * 12, b: 30 }));
      applyLookColorModifiers(frame, 0, { react: reactBytes(id) }, { presence: 1, motion }, places);
      const light = frame.map(px => 0.2126 * linear(px.r) + 0.7152 * linear(px.g) + 0.0722 * linear(px.b));
      light.forEach((value, i) => each[i].push(value));
      whole.push(light.reduce((sum, value) => sum + value, 0) / light.length);
    });
    assert.ok(flashes(whole) <= 3, `${name}, ${id}: the whole piece flashes ${flashes(whole)} times`);
    const over = each.filter(values => flashes(values) > 3).length / each.length;
    assert.ok(over < 0.25, `${name}, ${id}: ${Math.round(over * 100)}% of the lights flash more than three times a second`);
  }
});

test('the golden numbers the card repeats', () => {
  const path = new URL('./soundMotion.golden.json', import.meta.url);
  const round = value => Math.round(value * 1e4) / 1e4;
  const beat = t => ({ bass: t % 0.6 < 0.12 ? 1 : 0.1, mid: 0.5 + 0.5 * Math.sin(t * 5), hi: t % 0.3 < 0.06 ? 0.9 : 0 });
  const spots = [at(0, 0.5, 0, 0), at(0.3, 0.7, 0.2, 11), at(0.6, 0.2, 0.55, 42), at(0.95, 0.9, 0.8, 137)];
  const golden = { step: 25, spots, frames: [] };
  const motion = createSoundMotion();
  for (let i = 0; i <= 200; i += 1) {
    const t = i * 0.025;
    const levels = beat(t);
    const state = motion.tick(i * 25, levels, true);
    const row = { levels: [levels.bass, levels.mid, levels.hi].map(round) };
    if (i % 10 === 0) row.out = Object.values(MOTION_STYLES).map(style => spots.map(spot => { const o = motionAt(style, state, spot); return [round(o.light), o.hue, round(o.rich), round(o.spark)]; }));
    golden.frames.push(row);
  }
  if (process.env.UPDATE_GOLDEN) writeFileSync(path, `${JSON.stringify(golden)}\n`);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), JSON.parse(JSON.stringify(golden)));
});
