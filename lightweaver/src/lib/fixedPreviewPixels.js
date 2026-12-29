import { isShippedPreviewSource } from './patternRegistry.js';
import { packPatternFrameJob } from './patternFrameProtocol.js';

// A small, closed set of arithmetic kernels. No registry function or source
// ever runs here. previewRecovery.test.js compares every channel with the
// bundled programs in patterns-library.js, including the tuners and clock.
const fract = x => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = x => Math.max(0, Math.min(1, x));
const channel = x => Math.round(clamp(x) * 255);
function hsv(h, s, v) {
  const hue = ((h % 1) + 1) % 1 * 6;
  const i = Math.floor(hue), f = hue - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v,t,p], [q,v,p], [p,v,t], [p,q,v], [t,p,v], [v,p,q]][i % 6].map(channel);
}

function noise(x, y) {
  const a = Math.floor(x), b = Math.floor(y);
  const fade = t => t * t * (3 - 2 * t);
  const hash = (u, v) => fract(Math.sin(u * 127.1 + v * 311.7) * 43758.5453);
  const f = fade(x - a);
  return mix(mix(hash(a, b), hash(a + 1, b), f), mix(hash(a, b + 1), hash(a + 1, b + 1), f), fade(y - b));
}
function fbm(x, y, octaves) {
  let sum = 0, scale = 1;
  for (let i = 0; i < octaves; i++, scale *= 2) sum += noise(x * scale, y * scale) * (0.5 / scale);
  return sum;
}

function numeric(value) {
  if (!Number.isFinite(value)) throw new Error('Expected numeric preview inputs.');
  return value;
}
const tuner = (params, key) => numeric(Object.getOwnPropertyDescriptor(params || {}, key)?.value);
const kernels = new Map([
  ['plasma', (_, x, y, t, time) => {
    const h = Math.sin(x * 6 + time * 3.14) * 0.5 + Math.sin(y * 5 - time * 2.1) * 0.5;
    return hsv(fract(h * 0.5 + 0.5), 0.9, 1);
  }],
  ['rainbow', (index, x, y, t, time) => hsv(fract(index / 60 + time), 1, 1)],
  ['ripple', (_, x, y, t, time, params) => {
    const r = Math.sqrt((x - 0.5) ** 2 + (y - 0.5) ** 2);
    const tau = Math.PI * 2;
    const ring = Math.sin(r * tuner(params, 'freq') * tau - t * tuner(params, 'speed') * tau) * 0.5 + 0.5;
    return hsv(0.58, 0.9, ring * (1 - clamp(r * 1.8)));
  }],
  ['ocean', (_, x, y, t, time, params) => {
    const phase = t * tuner(params, 'speed');
    const h = mix(Math.sin(x * 8 - phase * 2) * 0.5 + 0.5, Math.sin(x * 5 + y * 3 - phase * 1.3) * 0.5 + 0.5, 0.5);
    return hsv(mix(0.55, 0.62, h), mix(0.9, 0.1, Math.pow(h, 8)), mix(0.4, 1, h));
  }],
  ['fire', (index, x, y, t, time, params) => {
    const sway = Math.sin(t * 1.7 + y * 3) * 0.18;
    const n = noise(x * tuner(params, 'scale') + sway, y * 4 - t * tuner(params, 'rise'));
    const flicker = (Math.sin((t * 7 + index * 0.13) * 6.28318) + 1) * 0.5 * 0.18;
    return hsv(0.1 * n, 1, clamp(n * 1.45 + flicker));
  }],
  ['aurora', (_, x, y, t, time, params) => {
    const phase = t * tuner(params, 'speed');
    const drift = fbm(x * 2 + phase, y * 1.5, 3);
    const curtain = fbm(x * 3 - phase * 0.7, drift * 2, 4);
    return hsv(mix(0.35, 0.82, curtain), 0.85, Math.pow(curtain, 1.2));
  }],
  ['lava', (_, x, y, t, time, params) => {
    const phase = t * tuner(params, 'speed');
    const blob = fbm(x * 2 + Math.sin(phase * 0.3) * 0.5, y * 2 - phase + Math.cos(phase * 0.2) * 0.3, 5);
    return hsv(mix(0, 0.12, blob), 1, Math.pow(clamp(blob * 1.8 - 0.3), 0.7));
  }],
  ['meteor', (_, x, y, t, time, params, beat, progress) => {
    const distance = fract(numeric(progress) - fract(time * tuner(params, 'speed')) + 1);
    const tail = tuner(params, 'tailLen');
    return hsv(0.62, 0.6, distance < tail ? Math.pow(1 - distance / tail, 2) : 0);
  }],
  ['pulse-ring', (_, x, y, t, time, params, beat) => {
    const radius = Math.sqrt((x - 0.5) ** 2 + (y - 0.5) ** 2);
    const distance = Math.abs(radius - fract(1 - numeric(beat)));
    const width = tuner(params, 'ringWidth');
    return hsv(0.58 + beat * 0.15, 0.9, distance < width ? Math.pow(1 - distance / width, 2) : 0);
  }],
  ['sunset', (_, x, y, t, time, params) => {
    const phase = fract(x * 0.8 + y * 0.2 + time * tuner(params, 'speed') * 0.25);
    const wave = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
    return hsv(fract(0.9 + wave * 0.22), 0.85, 0.55 + 0.3 * wave);
  }],
]);

// Use the same geometry collector and packet limits as the worker. Check
// every actual descriptor again, even if the owner did not re-render yet.
export function fixedPreviewFor(ids) {
  if (!ids.length || !ids.every(id => kernels.has(id) && isShippedPreviewSource(id))) return null;
  return {
    render({ sources, descriptors, samples }) {
      const remaining = new Set(ids);
      const byIndex = new Map();
      for (const [id, index] of descriptors) {
        if (!remaining.delete(id) || !Number.isInteger(index) || !sources[index]
          || !isShippedPreviewSource(id, sources[index])) throw new Error('Preview source changed.');
        byIndex.set(index, kernels.get(id));
      }
      if (remaining.size || byIndex.size !== sources.length) throw new Error('Preview source changed.');
      const packet = packPatternFrameJob({ sources, samples });
      const pixels = new Uint8Array(packet.sampleCount * 3);
      for (let i = 0; i < packet.sampleCount; i++) {
        const draw = byIndex.get(packet.sourceIndices[i]);
        const [index, x, y, t, time, , , beat, , params, , progress = 0] = samples[i].args;
        pixels.set(draw(numeric(index), numeric(x), numeric(y), numeric(t), numeric(time), params, beat, progress), 3 * i);
      }
      return pixels;
    },
  };
}
