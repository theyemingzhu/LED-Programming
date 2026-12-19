import test from 'node:test';
import assert from 'node:assert/strict';
import { BEAT_LEAD_S, bassWithKick, createBeatDetector } from './beatDetector.js';

const FPS = 30;

// A kick drum as the analyser reports it: a sharp jump that falls away, on a
// floor of other sound, with a little noise. `shift` moves the hits in time.
function kickAt(bpm, t, { floor = 0.18, noise = 0.03, seed = 1 } = {}) {
  const period = 60 / bpm;
  const phase = (t % period) / period;
  const wobble = Math.sin(t * 91.7 + seed) * noise;
  return Math.max(0, Math.min(1, floor + 0.75 * Math.exp(-14 * phase) + wobble));
}

function run(seconds, levelAt) {
  const detector = createBeatDetector();
  const out = [];
  for (let i = 0; i <= seconds * FPS; i += 1) {
    const t = i / FPS;
    out.push({ t, ...detector.step(levelAt(t), t, 1 / FPS) });
  }
  return out;
}

test('a steady kick at 120 is found, its tempo learned, and locked', () => {
  const frames = run(12, t => kickAt(120, t));
  const hits = frames.filter(frame => frame.hit).map(frame => frame.t);
  const late = hits.filter(t => t > 4);
  assert.ok(late.length >= 14 && late.length <= 18, `about two hits a second, got ${late.length} in 8 s`);
  const last = frames.at(-1);
  assert.equal(last.locked, true);
  assert.ok(Math.abs(last.bpm - 120) <= 3, `bpm ${last.bpm}`);
});

test('once locked, the flash fires a little before the beat it expects', () => {
  const frames = run(12, t => kickAt(120, t));
  const hits = frames.filter(frame => frame.hit && frame.t > 6).map(frame => frame.t);
  // Beats fall on whole half seconds; locked flashes land at or just before them.
  const offsets = hits.map(t => { const off = t - Math.round(t * 2) / 2; return Math.abs(off) < 0.25 ? off : null; }).filter(value => value !== null);
  assert.ok(offsets.length >= 8);
  const early = offsets.filter(off => off <= 0.001 && off >= -(BEAT_LEAD_S + 1 / FPS + 0.001)).length;
  assert.ok(early >= offsets.length * 0.7, `most flashes land on or just before the beat: ${offsets.map(o => o.toFixed(3)).join(' ')}`);
});

test('never more than three flashes a second, even at 240', () => {
  const frames = run(10, t => kickAt(240, t));
  const hits = frames.filter(frame => frame.hit).map(frame => frame.t);
  for (let i = 1; i < hits.length; i += 1) assert.ok(hits[i] - hits[i - 1] >= 1 / 3 - 1e-9, `gap ${hits[i] - hits[i - 1]}`);
  assert.ok(hits.length > 5, 'still flashes on the beat');
});

test('a loud steady hum and silence make no hits', () => {
  assert.equal(run(8, () => 0.8).filter(frame => frame.hit).length, 0);
  assert.equal(run(8, () => 0).filter(frame => frame.hit).length, 0);
});

test('when the music stops, it stops guessing within a few beats', () => {
  const frames = run(14, t => (t < 8 ? kickAt(120, t) : 0.02));
  const after = frames.filter(frame => frame.hit && frame.t > 8);
  assert.ok(after.length <= 2, `at most two guessed beats after the music stops, got ${after.length}`);
  assert.equal(frames.at(-1).kick, 0);
  assert.equal(frames.at(-1).bpm, 0);
});

test('the flash jumps and falls away', () => {
  const frames = run(6, t => kickAt(100, t));
  const at = frames.findIndex(frame => frame.hit && frame.t > 3);
  assert.ok(frames[at].kick >= 0.8);
  assert.ok(frames[at + 2].kick >= 0.8, 'holds for a moment');
  assert.ok(frames[at + 9].kick < frames[at].kick * 0.4);
});

test('the kick folds into the bass as the louder of the two', () => {
  assert.equal(bassWithKick(0.3, 0.8), 0.8);
  assert.equal(bassWithKick(0.6, 0.1), 0.6);
  assert.equal(bassWithKick(Number.NaN, 2), 1);
});
