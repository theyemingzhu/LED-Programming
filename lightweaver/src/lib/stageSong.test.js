import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from './exploreGenerator.js';
import { SONG_PART_NAMES, assignLooks, partAt, planSong, songEnvelope } from './stageSong.js';

const RATE = 1000;
// Stretches of seeded noise: [seconds, loudness at the start, loudness at the end].
function song(stretches, seed = 3) {
  const random = mulberry32(seed);
  const out = [];
  for (const [seconds, from, to = from] of stretches) {
    const n = seconds * RATE;
    for (let i = 0; i < n; i += 1) out.push((random() * 2 - 1) * (from + (to - from) * (i / n)));
  }
  return Float32Array.from(out);
}

function covers(plan) {
  assert.equal(plan.parts[0].startS, 0);
  assert.equal(plan.parts.at(-1).endS, plan.durationS);
  plan.parts.forEach((part, i) => {
    assert.ok(part.endS > part.startS);
    assert.ok(part.level >= 0 && part.level <= 1);
    if (i) assert.equal(part.startS, plan.parts[i - 1].endS);
  });
}

const whole = () => planSong(songEnvelope(song([[10, 0.1], [10, 0.1, 0.9], [20, 0.9], [10, 0.1]]), RATE));

test('the envelope is one value per window, loud parts near 1', () => {
  const envelope = songEnvelope(song([[5, 0.1], [5, 0.8]]), RATE);
  assert.equal(envelope.length, 20);
  assert.ok(envelope.every(value => value >= 0 && value <= 1));
  assert.ok(envelope[2] < 0.2 && envelope[15] > 0.9);
  assert.deepEqual(songEnvelope([], RATE), []);
});

test('a song becomes quiet, build, peak, rest', () => {
  const plan = whole();
  assert.deepEqual(plan.parts.map(part => part.kind), ['quiet', 'build', 'peak', 'rest']);
  assert.equal(plan.durationS, 50);
  covers(plan);
  assert.ok(plan.parts.every(part => part.endS - part.startS >= 8));
  assert.ok(plan.parts[2].level > plan.parts[0].level);
});

test('a short part joins its longer neighbour', () => {
  const plan = planSong(songEnvelope(song([[30, 0.1], [5, 0.9], [20, 0.1]]), RATE));
  covers(plan);
  assert.deepEqual(plan.parts.map(part => part.kind), ['quiet']);
});

test('a flat song is one build part, soft or loud', () => {
  for (const loud of [0.05, 0.9]) {
    const plan = planSong(songEnvelope(song([[30, loud]]), RATE));
    assert.deepEqual(plan.parts.map(part => part.kind), ['build']);
    covers(plan);
  }
});

test('partAt at the edges', () => {
  const plan = whole();
  assert.equal(partAt(plan, -5), plan.parts[0]);
  assert.equal(partAt(plan, 0), plan.parts[0]);
  assert.equal(partAt(plan, plan.parts[1].startS), plan.parts[1]);
  assert.equal(partAt(plan, plan.durationS), plan.parts.at(-1));
  assert.equal(partAt(plan, 999), plan.parts.at(-1));
  assert.equal(partAt(planSong([]), 3), null);
  assert.equal(partAt(null, 3), null);
});

test('each kind takes one look, spread as far as the looks allow', () => {
  const plan = { parts: ['quiet', 'build', 'peak', 'rest', 'peak', 'quiet'].map(kind => ({ kind })) };
  const got = ids => Object.values(assignLooks(plan, ids));
  assert.deepEqual(got(['a']), ['a', 'a', 'a', 'a', 'a', 'a']);
  assert.deepEqual(got(['a', 'b']), ['a', 'b', 'b', 'a', 'b', 'a']);
  assert.deepEqual(got(['a', 'b', 'c', 'd']), ['a', 'b', 'c', 'd', 'c', 'a']);
  assert.deepEqual(got(['a', 'b', 'c', 'd', 'e', 'f']), ['a', 'b', 'c', 'd', 'c', 'a']);
  assert.deepEqual(assignLooks(plan, []), {});
  assert.deepEqual(Object.keys(SONG_PART_NAMES), ['quiet', 'build', 'peak', 'rest']);
});
