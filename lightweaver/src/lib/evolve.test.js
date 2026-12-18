import test from 'node:test';
import assert from 'node:assert/strict';
import { evolveHue, evolvePace, evolvedTime } from './evolve.js';

test('pace stays within 0.58 and 1.42 and averages 1', () => {
  let sum = 0; let n = 0; let lo = 9; let hi = 0;
  for (let ms = 0; ms < 97 * 233 * 1000; ms += 1000) { const p = evolvePace(ms); sum += p; n += 1; lo = Math.min(lo, p); hi = Math.max(hi, p); }
  assert.ok(lo >= 0.579 && hi <= 1.421 && lo < 0.65 && hi > 1.35);
  assert.ok(Math.abs(sum / n - 1) < 0.001);
});

test('hue leans 10 of 256 each way', () => {
  const values = Array.from({ length: 3110 }, (_, i) => evolveHue(i * 100));
  assert.equal(Math.min(...values), -10);
  assert.equal(Math.max(...values), 10);
});

test('evolvedTime is the integral of the pace, so a straight render lands where the card clock does', () => {
  let clock = 0;
  const step = 0.033;
  for (let t = 0; t < 600; t += step) clock += step * evolvePace((t + step / 2) * 1000);
  assert.ok(Math.abs(clock - evolvedTime(600)) < 0.05, `${clock} vs ${evolvedTime(600)}`);
  assert.equal(evolvedTime(0), 0);
});

test('evolve reaches only a card that plays it', async () => {
  const { planCardEvolve } = await import('./evolve.js');
  const zones = [{ id: 'a', evolve: true, speed: 1 }, { id: 'b', speed: 1 }];
  const looks = [{ id: 'l', zones: [{ id: 'a', evolve: true }] }, { id: 'm', patternId: 'aurora' }];
  const old = planCardEvolve({ zones, looks, capabilities: {} });
  assert.ok(old.zones.every(zone => !('evolve' in zone)));
  assert.ok(!('evolve' in old.looks[0].zones[0]));
  assert.deepEqual(old.looks[1], looks[1]);
  const fresh = planCardEvolve({ zones, looks, capabilities: { evolve: 1 } });
  assert.equal(fresh.zones[0].evolve, true);
  assert.equal(fresh.looks[0].zones[0].evolve, true);
});
