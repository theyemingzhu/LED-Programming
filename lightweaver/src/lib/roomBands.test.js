import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomBands } from './roomBands.js';

const RATE = 48000;
const FFT = 2048;
const byte = db => Math.max(0, Math.min(255, Math.round((db + 100) * 255 / 70)));
// A spectrum from peaks [[hz, dB]] over a hiss.
const spectrum = (peaks, hiss = -88) => {
  const bins = new Uint8Array(FFT / 2).fill(byte(hiss));
  for (const [hz, db] of peaks) {
    const at = Math.round(hz / (RATE / FFT));
    for (const [step, less] of [[0, 0], [-1, 6], [1, 6], [-2, 30], [2, 30]]) bins[at + step] = Math.max(bins[at + step], byte(db - less));
  }
  return bins;
};
const play = (features, seconds, peaksAt, hiss) => {
  const seen = [];
  for (let i = 0; i < seconds * 30; i += 1) seen.push(features.updateBins(spectrum(peaksAt(i / 30), hiss), 1 / 30));
  return seen;
};
const top = (list, key) => Math.max(...list.map(entry => entry[key]));

test('a soft room moves every part as fully as a loud one', () => {
  for (const down of [0, 10, 20]) {
    const beat = t => (t % 0.5 < 0.15 ? [[60, -28 - down], [1000, -40 - down], [8000, -36 - down]] : []);
    const seen = play(createRoomBands({ sampleRate: RATE }), 4, beat, -110).slice(60);
    for (const key of ['bass', 'mid', 'high']) {
      assert.ok(top(seen, key) > 0.8, `${key}, ${down} dB softer, reaches ${top(seen, key)}`);
      assert.ok(Math.min(...seen.map(entry => entry[key])) < 0.05, `${key} falls away between`);
    }
  }
});

test('one part does not lift the others', () => {
  const seen = play(createRoomBands({ sampleRate: RATE }), 4, t => (t % 0.5 < 0.15 ? [[60, -30]] : [])).slice(60);
  assert.ok(top(seen, 'bass') > 0.8);
  assert.ok(top(seen, 'high') < 0.05);
});

test('an empty room with only hiss stays at nothing', () => {
  const features = createRoomBands({ sampleRate: RATE });
  let x = 1;
  for (let i = 0; i < 300; i += 1) {
    x = (x * 16807) % 2147483647;
    const out = features.updateBins(spectrum([], -84 + (x % 5) - 2), 1 / 30);
    assert.deepEqual([out.bass, out.mid, out.high, out.note], [0, 0, 0, -1]);
  }
});

test('it names the melody note, and nothing for hiss', () => {
  for (const [hz, note] of [[440, 0], [523.25, 3], [659.26, 7], [880, 0]]) {
    const seen = play(createRoomBands({ sampleRate: RATE, fftSize: FFT }), 0.5, () => [[hz, -35]]);
    // A single flat-topped test peak lands on the nearest bin, so allow a semitone.
    const off = Math.abs(((seen.at(-1).note - note + 18) % 12) - 6);
    assert.ok(off <= 1, `${hz} Hz heard as ${seen.at(-1).note}`);
  }
});
