import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from './exploreGenerator.js';
import { ROOM_SENTENCES, createRoomFollower } from './stageRoom.js';

const STEP = 50; // ms, 20 readings a second

// One follower on a fake clock. run() plays `seconds` of level(t).
function room() {
  const follower = createRoomFollower({ now: 0 });
  let now = 0;
  return {
    follower,
    run(seconds, level) {
      const out = [];
      for (let i = 0; i < (seconds * 1000) / STEP; i += 1) {
        now += STEP;
        out.push({ t: now, ...follower.tick(now, level(now / 1000)) });
      }
      return out;
    },
  };
}

const silence = () => 0.02;
// Words and pauses of uneven length and loudness.
function speech(seed = 5) {
  const random = mulberry32(seed);
  let until = 0;
  let on = false;
  let loud = 0;
  return t => {
    if (t >= until) {
      on = !on;
      until = t + (on ? 0.2 + random() * 1.2 : 0.15 + random() * 0.8);
      loud = 0.15 + random() * 0.4;
    }
    return on ? loud : 0.02;
  };
}
const smoothSteps = samples => samples.every((sample, i) => !i || Math.abs(sample.glow - samples[i - 1].glow) <= 0.01);

test('silence is quiet and rests', () => {
  const out = room().run(30, silence);
  assert.ok(out.every(sample => sample.state === 'quiet' && !sample.ripple));
  assert.ok(Math.abs(out.at(-1).glow - 0.55) < 0.001);
});

test('talk warms slowly and falls back slowly', () => {
  const place = room();
  place.run(10, silence);
  const talking = place.run(30, speech());
  assert.equal(talking.at(-1).state, 'talk');
  assert.ok(!talking.some(sample => sample.state === 'music'));
  assert.ok(talking.at(-1).glow > 0.95);
  assert.ok(smoothSteps(talking));
  const after = place.run(30, silence);
  const restAt = after.find(sample => sample.state === 'quiet').t - after[0].t;
  assert.ok(restAt >= 6000 && restAt <= 11000, `quiet after ${restAt} ms`);
  assert.equal(after.at(-1).state, 'quiet');
  assert.ok(Math.abs(after.at(-1).glow - 0.55) < 0.001);
  assert.ok(smoothSteps(after));
  const changes = [...talking, ...after].filter((sample, i, all) => i && sample.state !== all[i - 1].state);
  assert.equal(changes.length, 2); // quiet to talk, talk to quiet, no flicker
});

test('one spike is one ripple, and never two within two seconds', () => {
  const place = room();
  place.run(10, silence);
  const spike = place.run(5, t => (t > 11 && t <= 11.2 ? 0.8 : 0.02));
  assert.equal(spike.filter(sample => sample.ripple).length, 1);
  assert.ok(spike.every(sample => sample.state === 'quiet'));
  const claps = place.run(20, t => (Math.round(t * 20) % 10 === 0 ? 0.9 : 0.02)).filter(sample => sample.ripple);
  assert.ok(claps.length > 1);
  assert.ok(claps.every((sample, i) => !i || sample.t - claps[i - 1].t >= 2000));
});

test('steady loud sound is music', () => {
  const place = room();
  place.run(10, silence);
  const out = place.run(20, t => 0.6 + 0.1 * Math.sin(t * 12));
  assert.equal(out.at(-1).state, 'music');
  assert.ok(out.at(-1).glow > 0.95 && smoothSteps(out));
  assert.equal(place.run(240, t => 0.6 + 0.1 * Math.sin(t * 12)).at(-1).state, 'music');
});

test('a fan is quiet once the floor knows it', () => {
  const fromStart = room().run(60, () => 0.2);
  assert.ok(fromStart.every(sample => sample.state === 'quiet'));
  const place = room();
  place.run(20, silence);
  assert.equal(place.run(240, () => 0.2).at(-1).state, 'quiet');
});

test('reset starts again, and every state has its sentence', () => {
  const place = room();
  place.run(20, () => 0.02);
  place.run(20, () => 0.7);
  place.follower.reset(40000);
  assert.deepEqual(place.follower.tick(40050, 0.02), { state: 'quiet', glow: 0.55, ripple: false });
  assert.deepEqual(Object.keys(ROOM_SENTENCES), ['quiet', 'talk', 'music']);
});
