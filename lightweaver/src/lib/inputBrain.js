// Brainwaves as an input, from a Muse headband (Muse 2, Muse S, Muse 2016) over
// Web Bluetooth in Chrome or Edge on a computer or an Android phone.
//
// The headband sends four channels of EEG at 256 samples a second. Every
// quarter second the last second of each channel is turned into the power of
// the classic bands, averaged over the channels, and shared out as a fraction
// of the whole:
//
//   low    Deep   delta (1-4 Hz) and theta (4-8 Hz): drowsy, dreaming, deep meditation
//   middle Calm   alpha (8-13 Hz): eyes closed, relaxed, at rest
//   high   Focus  beta (13-30 Hz) and gamma (30-44 Hz): thinking, attention
//
// Each level is then scaled against the range that person has shown over the
// last minute, so the lights answer a change in the wearer, not the absolute
// numbers (which differ widely from head to head and fit to fit). A blink or a
// jaw clench throws a channel far out of range; such a window is skipped and
// the lights hold. Brains change slowly, so the levels glide (about a second);
// nothing ever flickers at the brainwave's own frequency.
//
// Everything below the Bluetooth part is pure and tested.

import { createLevelFollower } from './lightInputs.js';

export const MUSE_SERVICE = 0xfe8d;
export const MUSE_CONTROL = '273e0001-4c4d-454d-96be-f03bac821358';
export const MUSE_EEG = Object.freeze([
  '273e0003-4c4d-454d-96be-f03bac821358', // TP9
  '273e0004-4c4d-454d-96be-f03bac821358', // AF7
  '273e0005-4c4d-454d-96be-f03bac821358', // AF8
  '273e0006-4c4d-454d-96be-f03bac821358', // TP10
]);
export const EEG_RATE = 256;
const WINDOW = 256; // one second
const HOP_SAMPLES = 64; // a new reading every quarter second
const ARTIFACT_UV = 400; // a sample this far from zero is a blink or a clench

export const BRAIN_BANDS = Object.freeze({
  delta: [1, 4], theta: [4, 8], alpha: [8, 13], beta: [13, 30], gamma: [30, 44],
});

export const BRAIN_WORDS = Object.freeze({
  noBluetooth: "This browser can't reach a headband. Use Chrome or Edge on a computer or an Android phone.",
  failed: 'The headband did not connect. Turn it on, keep it close, and try again.',
  lost: 'The headband disconnected.',
});

/** The bytes the headband expects for a command: length, the text, a newline. */
export function museCommand(text) {
  const body = `X${text}\n`;
  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i += 1) bytes[i] = body.charCodeAt(i) & 0xff;
  bytes[0] = bytes.length - 1;
  return bytes;
}

/**
 * One EEG notification: a 2-byte sequence number, then 12 samples packed as
 * 12-bit numbers. Returns microvolts.
 */
export function decodeMuseEeg(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes?.buffer || bytes || []);
  const samples = [];
  for (let i = 2; i + 2 < data.length && samples.length < 12; i += 3) {
    samples.push((data[i] << 4) | (data[i + 1] >> 4));
    samples.push(((data[i + 1] & 0x0f) << 8) | data[i + 2]);
  }
  return samples.slice(0, 12).map(raw => 0.48828125 * (raw - 0x800));
}

/** The other way round, for the practice headband: 12 samples in microvolts as one notification. */
export function encodeMuseEeg(samples) {
  const bytes = new Uint8Array(20);
  const raw = Array.from({ length: 12 }, (_, i) => Math.max(0, Math.min(4095, Math.round((samples[i] || 0) / 0.48828125 + 0x800))));
  for (let i = 0; i < 6; i += 1) {
    const [a, b] = [raw[i * 2], raw[i * 2 + 1]];
    bytes.set([a >> 4, ((a & 0x0f) << 4) | (b >> 8), b & 0xff], 2 + i * 3);
  }
  return bytes;
}

/** Power in each band of one window of samples (a Hann window, plain DFT up to 44 Hz). */
export function bandPowers(samples, rate = EEG_RATE) {
  const n = samples.length;
  const powers = { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };
  if (n < 16) return powers;
  let mean = 0;
  for (const value of samples) mean += value;
  mean /= n;
  const windowed = new Float64Array(n);
  for (let i = 0; i < n; i += 1) windowed[i] = (samples[i] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  const binHz = rate / n;
  for (const [band, [low, high]] of Object.entries(BRAIN_BANDS)) {
    let sum = 0;
    for (let k = Math.ceil(low / binHz); k * binHz < high; k += 1) {
      let re = 0;
      let im = 0;
      const step = (2 * Math.PI * k) / n;
      for (let i = 0; i < n; i += 1) {
        re += windowed[i] * Math.cos(step * i);
        im -= windowed[i] * Math.sin(step * i);
      }
      sum += (re * re + im * im) / n;
    }
    powers[band] = sum;
  }
  return powers;
}

/** Deep, calm and focus as fractions of all the band power (they add to 1). */
export function brainShares(powers) {
  const deep = (powers.delta || 0) + (powers.theta || 0);
  const calm = powers.alpha || 0;
  const focus = (powers.beta || 0) + (powers.gamma || 0);
  const total = deep + calm + focus;
  if (!(total > 0)) return null;
  return { deep: deep / total, calm: calm / total, focus: focus / total };
}

/**
 * Takes samples per channel and gives the three levels. `push(channel,
 * samples, t)` adds one notification; `levels(t, dt)` gives the gliding levels.
 * `onReading({ shares, channels }, t)` hears every reading before it is scaled:
 * how many channels were clear, and with none, that nothing could be read.
 */
export function createBrainLevels({ channels = 4, memoryS = 60, onReading = () => {} } = {}) {
  const buffers = Array.from({ length: channels }, () => []);
  const since = Array.from({ length: channels }, () => 0);
  const ranges = { deep: null, calm: null, focus: null };
  const target = { deep: 0, calm: 0, focus: 0 };
  const followers = {
    deep: createLevelFollower({ riseS: 0.9, fallS: 1.2 }),
    calm: createLevelFollower({ riseS: 0.9, fallS: 1.2 }),
    focus: createLevelFollower({ riseS: 0.9, fallS: 1.2 }),
  };
  let lastReadingAt = null;

  const widen = (key, value, dt) => {
    const range = ranges[key] || { low: value, high: value };
    // The remembered range relaxes toward the present over `memoryS`.
    const relax = 1 - Math.exp(-Math.max(0, dt) / memoryS);
    range.low = Math.min(value, range.low + (value - range.low) * relax);
    range.high = Math.max(value, range.high + (value - range.high) * relax);
    ranges[key] = range;
    const span = range.high - range.low;
    return span > 0.02 ? (value - range.low) / span : 0.5;
  };

  function reading(t) {
    const shares = [];
    for (const buffer of buffers) {
      if (buffer.length < WINDOW) continue;
      if (buffer.some(value => Math.abs(value) > ARTIFACT_UV)) continue; // blink or clench
      const share = brainShares(bandPowers(buffer));
      if (share) shares.push(share);
    }
    if (shares.length === 0) { onReading({ shares: null, channels: 0 }, t); return; }
    const dt = lastReadingAt === null ? 0 : t - lastReadingAt;
    lastReadingAt = t;
    const mean = {};
    for (const key of ['deep', 'calm', 'focus']) {
      mean[key] = shares.reduce((sum, share) => sum + share[key], 0) / shares.length;
      target[key] = widen(key, mean[key], dt);
    }
    onReading({ shares: mean, channels: shares.length }, t);
  }

  return {
    push(channel, samples, t) {
      const buffer = buffers[channel];
      if (!buffer) return;
      for (const value of samples) buffer.push(value);
      if (buffer.length > WINDOW) buffer.splice(0, buffer.length - WINDOW);
      since[channel] += samples.length;
      // The first channel paces the readings.
      if (channel === 0 && since[0] >= HOP_SAMPLES) { since[0] = 0; reading(t); }
    },
    levels(t, dt) {
      return {
        bass: followers.deep.step(target.deep, t, dt),
        mid: followers.calm.step(target.calm, t, dt),
        hi: followers.focus.step(target.focus, t, dt),
      };
    },
    hasReading: () => lastReadingAt !== null,
  };
}

/** The headband engine: start() opens the browser's Bluetooth chooser. */
export function createBrainInput({
  onBands = () => {},
  onReading = () => {},
  onLost = () => {},
  bluetooth = typeof navigator !== 'undefined' ? navigator.bluetooth : undefined,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimer = (fn, ms) => globalThis.setInterval(fn, ms),
  clearTimer = handle => globalThis.clearInterval(handle),
} = {}) {
  let session = null;

  function release(active, quiet = false) {
    if (!active) return;
    try { clearTimer(active.timer); } catch { /* gone */ }
    try { active.control?.writeValue?.(museCommand('h')).catch?.(() => {}); } catch { /* gone */ }
    try { active.device?.removeEventListener?.('gattserverdisconnected', active.onGone); } catch { /* gone */ }
    try { active.device?.gatt?.disconnect?.(); } catch { /* gone */ }
    if (!quiet) onBands({ bass: 0, mid: 0, hi: 0, energy: 0 });
  }

  async function start() {
    if (session) return { ok: true };
    if (!bluetooth?.requestDevice) return { ok: false, message: BRAIN_WORDS.noBluetooth };
    const active = { device: null, control: null, timer: null, onGone: null };
    session = active;
    try {
      active.device = await bluetooth.requestDevice({ filters: [{ services: [MUSE_SERVICE] }] });
      if (session !== active) { release(active, true); return { ok: false, message: '' }; }
      const server = await active.device.gatt.connect();
      const service = await server.getPrimaryService(MUSE_SERVICE);
      active.control = await service.getCharacteristic(MUSE_CONTROL);
      const brain = createBrainLevels({ channels: MUSE_EEG.length, onReading });
      const startedAt = now();
      for (let channel = 0; channel < MUSE_EEG.length; channel += 1) {
        const characteristic = await service.getCharacteristic(MUSE_EEG[channel]);
        characteristic.addEventListener('characteristicvaluechanged', event => {
          if (session !== active) return;
          const view = event.target.value;
          brain.push(channel, decodeMuseEeg(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)), (now() - startedAt) / 1000);
        });
        await characteristic.startNotifications();
      }
      for (const command of ['h', 'p21', 's', 'd']) await active.control.writeValue(museCommand(command));
      active.onGone = () => {
        if (session !== active) return;
        session = null;
        release(active);
        onLost(BRAIN_WORDS.lost);
      };
      active.device.addEventListener?.('gattserverdisconnected', active.onGone);
      let last = now();
      active.timer = setTimer(() => {
        if (session !== active || !brain.hasReading()) return;
        const at = now();
        const dt = Math.max(0.001, Math.min(1, (at - last) / 1000));
        last = at;
        const levels = brain.levels((at - startedAt) / 1000, dt);
        onBands({ ...levels, energy: (levels.bass + levels.mid + levels.hi) / 3 });
      }, 33);
      return { ok: true };
    } catch (error) {
      if (session === active) session = null;
      release(active, true);
      // Closing the chooser without picking is not a failure to report.
      if (String(error?.name) === 'NotFoundError') return { ok: false, message: '' };
      return { ok: false, message: BRAIN_WORDS.failed };
    }
  }

  function stop() {
    const active = session;
    session = null;
    release(active);
  }

  return { start, stop, isActive: () => session !== null };
}
