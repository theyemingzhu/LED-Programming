// A practice headband: made-up brainwaves for trying the colours with no
// headband. It makes the headband's own packets, so everything after the
// Bluetooth link (decoding, bands, learning, colours) runs as it would for real.
import { EEG_RATE, MUSE_EEG, createBrainLevels, decodeMuseEeg, encodeMuseEeg } from '../inputBrain.js';

const PACKET = 12;
// How strong each rhythm is, in microvolts: delta, theta, alpha, beta, gamma.
export const PRACTICE_MINDS = Object.freeze({
  focus: [17, 9, 9, 10, 5],
  calm: [15, 9, 30, 7, 3],
  deep: [30, 27, 9, 4, 2],
});
const HZ = [2.3, 6.1, 10.2, 19.7, 37.3];
const GLIDE_S = 2.5;

/** The same engine shape as createBrainInput: start(), stop(). `getMind` says which state to make. */
export function createPracticeBrain({
  onReading = () => {}, getMind = () => 'focus',
  now = () => performance.now(), setTimer = (fn, ms) => globalThis.setInterval(fn, ms), clearTimer = handle => globalThis.clearInterval(handle),
} = {}) {
  let timer = null;
  let sample = 0;
  let began = 0;
  const mix = [...PRACTICE_MINDS.focus];
  const brain = createBrainLevels({ channels: MUSE_EEG.length, onReading });
  const send = () => {
    // A slept tab does not owe the past: catch up by two seconds at most.
    const due = Math.floor(((now() - began) / 1000) * EEG_RATE);
    if (due - sample > EEG_RATE * 2) sample = due - EEG_RATE * 2;
    while (sample + PACKET <= due) {
      const goal = PRACTICE_MINDS[getMind()] || PRACTICE_MINDS.focus;
      mix.forEach((value, i) => { mix[i] = value + (goal[i] - value) * (1 - Math.exp(-(PACKET / EEG_RATE) / GLIDE_S)); });
      for (let channel = 0; channel < MUSE_EEG.length; channel += 1) {
        const samples = Array.from({ length: PACKET }, (_, i) => {
          const t = (sample + i) / EEG_RATE;
          const slow = 1 + 0.18 * Math.sin(t * 0.9 + channel);
          return mix.reduce((sum, size, band) => sum + size * slow * Math.sin(2 * Math.PI * HZ[band] * t + channel * 1.7 + band), 0) + (Math.random() - 0.5) * 8;
        });
        brain.push(channel, decodeMuseEeg(encodeMuseEeg(samples)), (sample + PACKET) / EEG_RATE);
      }
      sample += PACKET;
    }
  };
  return {
    async start() { if (timer === null) { began = now(); sample = 0; timer = setTimer(send, 60); } return { ok: true }; },
    stop() { if (timer !== null) clearTimer(timer); timer = null; },
    isActive: () => timer !== null,
  };
}
