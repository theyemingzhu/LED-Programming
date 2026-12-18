import test from 'node:test';
import assert from 'node:assert/strict';
import { createDriftInput, driftLevels } from './inputDrift.js';

test('drift is the same at the same second and stays within 0..1', () => {
  assert.deepEqual(driftLevels(123.4), driftLevels(123.4));
  for (let t = 0; t < 2000; t += 0.7) {
    for (const value of Object.values(driftLevels(t))) assert.ok(value >= 0 && value <= 1);
  }
});

test('drift moves, slowly', () => {
  let biggestStep = 0;
  let lowest = 1;
  let highest = 0;
  for (let t = 0; t < 600; t += 1 / 30) {
    const a = driftLevels(t);
    const b = driftLevels(t + 1 / 30);
    biggestStep = Math.max(biggestStep, Math.abs(a.bass - b.bass), Math.abs(a.mid - b.mid), Math.abs(a.hi - b.hi));
    lowest = Math.min(lowest, a.bass);
    highest = Math.max(highest, a.bass);
  }
  assert.ok(biggestStep < 0.03, `no jump between frames (${biggestStep})`);
  assert.ok(highest - lowest > 0.5, 'the low level swells over ten minutes');
});

test('the engine sends levels on a timer until stopped', async () => {
  const sent = [];
  let tick = null;
  let clock = 0;
  const engine = createDriftInput({ onBands: b => sent.push(b), now: () => clock, setTimer: fn => { tick = fn; return 1; }, clearTimer: () => { tick = null; }, offsetS: 0 });
  assert.deepEqual(await engine.start(), { ok: true });
  clock = 1000; tick();
  assert.equal(sent.length, 2);
  assert.ok(Math.abs(sent[1].bass - driftLevels(1).bass) < 1e-9);
  engine.stop();
  assert.equal(tick, null);
  assert.equal(engine.isActive(), false);
});
