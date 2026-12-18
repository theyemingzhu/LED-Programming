import test from 'node:test';
import assert from 'node:assert/strict';
import { EEG_RATE, bandPowers, brainShares, createBrainInput, createBrainLevels, decodeMuseEeg, museCommand } from './inputBrain.js';

test('commands are framed the way the headband reads them', () => {
  assert.deepEqual([...museCommand('s')], [2, 115, 10]);
  assert.deepEqual([...museCommand('p21')], [4, 112, 50, 49, 10]);
});

test('an EEG packet decodes to 12 samples in microvolts', () => {
  const bytes = new Uint8Array(20);
  bytes[2] = 0x80; bytes[3] = 0x08; bytes[4] = 0x00; // 0x800 and 0x800: zero
  bytes[5] = 0xff; bytes[6] = 0xf0; bytes[7] = 0x00; // 0xfff, 0x000
  const samples = decodeMuseEeg(bytes);
  assert.equal(samples.length, 12);
  assert.equal(samples[0], 0);
  assert.equal(samples[1], 0);
  assert.ok(Math.abs(samples[2] - 0.48828125 * 2047) < 1e-9);
  assert.ok(Math.abs(samples[3] + 1000) < 1e-9);
});

const sine = (hz, seconds = 1, amp = 20) => Array.from({ length: EEG_RATE * seconds }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / EEG_RATE));

test('band power finds the frequency a signal is at', () => {
  const alpha = brainShares(bandPowers(sine(10)));
  assert.ok(alpha.calm > 0.9, `alpha share ${alpha.calm}`);
  const theta = brainShares(bandPowers(sine(6)));
  assert.ok(theta.deep > 0.9);
  const beta = brainShares(bandPowers(sine(20)));
  assert.ok(beta.focus > 0.9);
});

test('closing the eyes (more alpha) lifts Calm; a blink is skipped', () => {
  const brain = createBrainLevels({ channels: 1, memoryS: 60 });
  let t = 0;
  const feed = (signal, seconds) => {
    for (let s = 0; s < seconds; s += 1) {
      for (let i = 0; i < EEG_RATE; i += 12) { brain.push(0, signal.slice(i, i + 12), t); t += 12 / EEG_RATE; }
    }
  };
  const awake = sine(20).map((v, i) => v + 0.4 * sine(10)[i]);
  const resting = sine(10).map((v, i) => v + 0.4 * sine(20)[i]);
  feed(awake, 4);
  let level;
  for (let i = 0; i < 60; i += 1) level = brain.levels(t + i / 30, 1 / 30);
  const awakeCalm = level.mid;
  feed(resting, 4);
  for (let i = 0; i < 120; i += 1) level = brain.levels(t + i / 30, 1 / 30);
  assert.ok(level.mid > awakeCalm + 0.4, `calm rose from ${awakeCalm} to ${level.mid}`);
  assert.ok(level.hi < 0.3, 'focus fell');
  const before = level.mid;
  feed(sine(10, 1, 900), 1); // a blink-sized swing on every sample
  for (let i = 0; i < 10; i += 1) level = brain.levels(t + i / 30, 1 / 30);
  assert.ok(Math.abs(level.mid - before) < 0.05, 'held through the blink');
});

test('without Web Bluetooth the headband says which browser to use', async () => {
  const result = await createBrainInput({ bluetooth: undefined }).start();
  assert.equal(result.ok, false);
  assert.match(result.message, /Chrome or Edge/);
});

test('closing the Bluetooth chooser is not reported as a failure', async () => {
  const bluetooth = { requestDevice: async () => { const error = new Error('cancelled'); error.name = 'NotFoundError'; throw error; } };
  assert.deepEqual(await createBrainInput({ bluetooth }).start(), { ok: false, message: '' });
});
