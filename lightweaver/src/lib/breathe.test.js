import test from 'node:test';
import assert from 'node:assert/strict';
import { BREATHS, breathAt, breathById, breathSeconds, sessionSeconds } from './breathe/breath.js';
import { breathePoints, createBreatheLight } from './breathe/breatheLight.js';
import { FADE_OUT_S, createBreatheSession } from './breathe/breatheSession.js';
import { LEARN_SECONDS, createMindReader, journeyWeights, leadingMind } from './breathe/mind.js';
import { createPracticeBrain } from './breathe/practiceBrain.js';
import { createBrainLevels, decodeMuseEeg, encodeMuseEeg } from './inputBrain.js';

const ring = breathePoints([{ x: 5, y: 5 }, ...Array.from({ length: 24 }, (_, i) => ({ x: 5 + 5 * Math.cos(i / 24 * 6.283), y: 5 + 5 * Math.sin(i / 24 * 6.283) }))]);
const hue = ([r, g, b]) => {
  const max = Math.max(r, g, b); const d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const light = ([r, g, b]) => { const f = v => (v / 255) ** 2.2; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };

// WCAG 2.3.1: a flash is a pair of opposing changes of 10% or more. Counts the most in any one second.
function mostFlashes(levels, fps) {
  const turns = [];
  let from = levels[0]; let way = 0;
  levels.forEach((value, i) => {
    if (way >= 0 && value > from) { if (way > 0) from = value; }
    if (way <= 0 && value < from) { if (way < 0) from = value; }
    if (Math.abs(value - from) >= 0.1) { way = Math.sign(value - from); from = value; turns.push(i / fps); }
  });
  return turns.reduce((most, t) => Math.max(most, turns.filter(other => other >= t && other < t + 1).length / 2), 0);
}

test('the flash count sees a flicker', () => {
  assert.ok(mostFlashes(Array.from({ length: 60 }, (_, i) => 0.5 + 0.4 * Math.sin(2 * Math.PI * 5 * i / 30)), 30) > 3);
});

test('each breath opens and closes smoothly, and a session ends breathed out', () => {
  for (const breath of BREATHS) {
    assert.ok(breathSeconds(breath) >= 8);
    let before = 0;
    for (let t = 0; t < breathSeconds(breath) * 2; t += 0.05) {
      const { open } = breathAt(breath, t);
      assert.ok(Math.abs(open - before) < 0.05, `${breath.id} jumps at ${t}`);
      before = open;
    }
    assert.ok(breathAt(breath, sessionSeconds(breath, 5) - 0.001).open < 0.01);
    assert.ok(Math.abs(sessionSeconds(breath, 5) - 300) <= breathSeconds(breath) / 2);
  }
  assert.deepEqual(breathAt(breathById('sleep'), 5), { phase: 'hold', word: 'Hold', left: 6, open: 1 });
});

test('the light opens from the middle as you breathe in', () => {
  const made = createBreatheLight();
  made.step(0, { focus: 1, calm: 0, deep: 0 });
  const [middle, edge] = [0, 1].map(i => t => light(made.frame(0, ring, t)[i]));
  assert.ok(middle(0.45) > middle(0) * 5);
  assert.ok(edge(0.45) < middle(0.45) / 4);
  assert.ok(edge(1) > edge(0) * 5);
});

test('the three states are plainly different colours, and a change leaves the middle first', () => {
  const made = createBreatheLight();
  const hues = {};
  for (const [i, key] of ['focus', 'calm', 'deep'].entries()) {
    for (let t = i * 30; t < i * 30 + 30; t += 0.05) made.step(t, { focus: 0, calm: 0, deep: 0, [key]: 1 });
    hues[key] = made.frame(i * 30 + 29.9, ring, 1).map(hue);
  }
  assert.ok(hues.focus.every(h => h < 50), String(hues.focus));
  assert.ok(hues.calm.every(h => h > 140 && h < 175), String(hues.calm));
  assert.ok(hues.deep.every(h => h > 245 && h < 300), String(hues.deep));
  // 2.5 seconds into the way back to Focus.
  for (let t = 90; t < 93.5; t += 0.05) made.step(t, { focus: 1, calm: 0, deep: 0 });
  const now = made.frame(93.5, ring, 1);
  assert.ok(now[0][0] > now[0][2], 'the middle has turned');
  assert.ok(now[1][2] > now[1][1] * 2, 'the edge is still violet');
});

test('never a flash: whatever the readings do, no light flashes, at the fastest breath', () => {
  const fps = 30;
  let seed = 1; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const guide of [true, false]) {
    const session = createBreatheSession({ breath: 'calm', minutes: 3, follow: 'mind', guide });
    const seen = ring.map(() => []);
    for (let i = 0; i < 100 * fps; i += 1) {
      const t = i / fps;
      // The worst headband there could be: a new extreme every reading, at brainwave-like speed.
      const loud = ['deep', 'calm', 'focus'][Math.floor(random() * 3)];
      session.read({ shares: { deep: 0.02, calm: 0.02, focus: 0.02, [loud]: 0.96 }, channels: 4 }, t);
      session.frame(t, ring).forEach((colour, k) => { seen[k].push(light(colour)); if (i) assert.ok(Math.abs(seen[k][i] - seen[k][i - 1]) < 0.1); });
    }
    for (const levels of seen) assert.ok(mostFlashes(levels, fps) <= 1);
  }
});

test('a mind is read against its own ordinary state, whatever headband or head it is', () => {
  for (const usual of [{ deep: 0.8, calm: 0.1, focus: 0.1 }, { deep: 0.4, calm: 0.2, focus: 0.4 }]) {
    const reader = createMindReader();
    let t = 0;
    const hold = (shares, seconds) => { for (const end = t + seconds; t < end; t += 0.25) reader.read(shares, t); return leadingMind(reader.state.weights); };
    hold(usual, LEARN_SECONDS - 1);
    assert.ok(reader.state.learning < 1);
    assert.equal(hold(usual, 10), 'focus');
    const calm = { ...usual, calm: usual.calm * 2.5 };
    assert.equal(hold(calm, 12), 'calm');
    assert.equal(hold(calm, 180), 'calm', 'a calm that lasts stays calm');
    assert.equal(hold(usual, 12), 'focus');
  }
});

test('the practice headband drives the real decoding: each made-up mind is read as itself', () => {
  const samples = Array.from({ length: 12 }, (_, i) => 40 * Math.sin(i));
  decodeMuseEeg(encodeMuseEeg(samples)).forEach((value, i) => assert.ok(Math.abs(value - samples[i]) < 0.3));
  let clock = 0; let run = null; let mind = 'focus';
  const session = createBreatheSession({ breath: 'calm', minutes: 5, follow: 'mind' });
  const brain = createPracticeBrain({ onReading: reading => session.read(reading, clock / 1000), getMind: () => mind, now: () => clock, setTimer: fn => { run = fn; return 1; }, clearTimer: () => {} });
  brain.start();
  const pass = seconds => { for (const end = clock + seconds * 1000; clock < end; clock += 60) run(); return session.now(clock / 1000); };
  assert.equal(pass(5).learning, true);
  assert.equal(pass(12).mind, 'focus');
  for (const next of ['calm', 'deep', 'focus', 'deep', 'calm']) { mind = next; const now = pass(14); assert.equal(now.mind, next); assert.ok(now.weights[next] > 0.8, `${next} ${JSON.stringify(now.weights)}`); }
});

test('a headband that cannot hear is said, and the colours hold', () => {
  const heard = [];
  const levels = createBrainLevels({ channels: 1, onReading: (reading, t) => heard.push([reading.channels, t]) });
  for (let i = 0; i < 30; i += 1) levels.push(0, new Array(12).fill(900), i / 20);
  assert.ok(heard.length > 0 && heard.every(([channels]) => channels === 0));
  const session = createBreatheSession({ follow: 'mind' });
  session.read({ shares: { deep: 0.5, calm: 0.2, focus: 0.3 }, channels: 4 }, 1);
  assert.equal(session.now(3).quiet, false);
  session.read({ shares: null, channels: 0 }, 9);
  assert.equal(session.now(9).quiet, true);
});

test('with no headband the colours travel from gold to violet, and the session fades to its end', () => {
  assert.equal(leadingMind(journeyWeights(0)), 'focus');
  assert.equal(leadingMind(journeyWeights(0.5)), 'calm');
  assert.equal(leadingMind(journeyWeights(1)), 'deep');
  const session = createBreatheSession({ breath: 'calm', minutes: 3 });
  assert.equal(session.now(1).word, 'Breathe in');
  assert.equal(session.now(session.seconds + 1).word, '');
  assert.equal(session.now(session.seconds + FADE_OUT_S).ended, true);
  session.finish(20);
  assert.equal(session.now(20 + FADE_OUT_S).ended, true);
  assert.deepEqual(session.frame(20 + FADE_OUT_S, ring)[0], [0, 0, 0]);
});
