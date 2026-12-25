// Bass, voice and high notes as three levels that each use their whole range.
//
// showAudioFeatures.js scales all three by ONE loudness, so in an ordinary room
// the high notes reached 0.22 and a sung line hardly moved. Here each part of the
// sound is measured against its own recent quiet and its own recent loud (in
// decibels), so a soft room and a loud one, a deep speaker and a small one, all
// move the lights fully. A part with no life in it (an empty room's hiss) stays 0.
//
// Same shape as createShowAudioFeatures, plus `note`: the strongest melody note,
// 0 (A) to 11 (G sharp), or -1 when nothing stands out.

import { createShowAudioFeatures } from './showAudioFeatures.js';

export const ROOM_BANDS = Object.freeze({
  bass: Object.freeze({ hz: [38, 150], curve: 1.25 }),
  mid: Object.freeze({ hz: [300, 2600], curve: 1.7 }),
  high: Object.freeze({ hz: [5000, 12000], curve: 1.25 }),
});

const MIN_DB = -100;
const DB_SPAN = 70; // the analyser's 0..255 covers -100 to -30 dB
const WINDOW_DB = 22; // how far under the loudest a sound still shows
const LIFE_DB = [7, 14]; // under 7 dB between quiet and loud nothing is playing

const clamp01 = value => Math.max(0, Math.min(1, value));
const toward = (dt, tau) => 1 - Math.exp(-dt / tau);

function createBand({ hz, curve }, binHz, binCount) {
  const first = Math.max(1, Math.round(hz[0] / binHz));
  const last = Math.min(binCount - 1, Math.max(first, Math.round(hz[1] / binHz)));
  let quiet = null;
  let loud = 0;
  let even = 0; // a steadied reading, so one frame of hiss sets no limit
  return {
    step(bins, dt) {
      let power = 0;
      for (let i = first; i <= last; i += 1) power += 10 ** ((MIN_DB + (bins[i] || 0) * DB_SPAN / 255) / 10);
      const db = 10 * Math.log10(power / (last - first + 1));
      // Starting in the middle of loud music: take it that a quiet exists below.
      if (quiet === null) { quiet = db > -62 ? db - 18 : db; loud = db; even = db; }
      even += (db - even) * toward(dt, 0.05);
      quiet += (even - quiet) * toward(dt, even < quiet ? 0.12 : 20);
      loud += (even - loud) * toward(dt, even > loud ? 0.04 : 9);
      const life = clamp01((loud - quiet - LIFE_DB[0]) / (LIFE_DB[1] - LIFE_DB[0]));
      if (life === 0) return 0;
      const low = Math.max(quiet + 4, loud - WINDOW_DB);
      return life * clamp01((db - low) / Math.max(6, loud - low)) ** curve;
    },
  };
}

// The loudest peak between 200 and 1100 Hz, as a note. Louder than its surroundings
// by 12 dB, or it is not a note.
function noteIn(bins, binHz) {
  const first = Math.ceil(200 / binHz);
  const last = Math.min(bins.length - 2, Math.floor(1100 / binHz));
  let at = -1;
  let sum = 0;
  for (let i = first; i <= last; i += 1) { sum += bins[i]; if (at < 0 || bins[i] > bins[at]) at = i; }
  const mean = sum / Math.max(1, last - first + 1);
  if (at < 0 || (bins[at] - mean) * DB_SPAN / 255 < 12) return -1;
  // The true top lies between bins.
  const [a, b, c] = [bins[at - 1], bins[at], bins[at + 1]];
  const bend = a - 2 * b + c;
  const hz = (at + (bend ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / bend)) : 0)) * binHz;
  return ((Math.round(12 * Math.log2(hz / 440)) % 12) + 12) % 12;
}

export function createRoomBands({ sampleRate = 44100, fftSize = 2048 } = {}) {
  const show = createShowAudioFeatures({ sampleRate, fftSize });
  const binHz = sampleRate / fftSize;
  const binCount = Math.floor(fftSize / 2);
  const make = () => Object.fromEntries(Object.entries(ROOM_BANDS).map(([key, band]) => [key, createBand(band, binHz, binCount)]));
  let bands = make();
  // A note counts once it has been heard three times running.
  let held = -1;
  let candidate = -1;
  let times = 0;
  const steadyNote = note => {
    times = note === candidate ? times + 1 : 1;
    candidate = note;
    if (times >= 3) held = note;
    return held;
  };
  const buffer = new Uint8Array(binCount);
  function updateBins(bins, dt = 1 / 60) {
    const step = Math.max(0.001, Math.min(1, Number(dt) || 1 / 60));
    const features = show.updateBins(bins, step);
    return { ...features, bass: bands.bass.step(bins, step), mid: bands.mid.step(bins, step), high: bands.high.step(bins, step), note: steadyNote(noteIn(bins, binHz)) };
  }
  return {
    updateBins,
    updateAnalyser(analyser, dt) { analyser.getByteFrequencyData(buffer); return updateBins(buffer, dt); },
    reset() { show.reset(); bands = make(); },
  };
}
