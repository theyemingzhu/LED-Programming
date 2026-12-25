// Made-up phone footage of a piece playing the camera map lights. Deterministic: the same
// settings always give the same film. It copies what makes real footage hard: a shaking hand, an
// angle, blur, rolling shutter, burnt-out cores, lamps and window glare in view, a reflection
// on the floor, lights behind wood that only show as a glow, and a card that is late or stalls.

import { cameraFrame } from '../../src/lib/cameraMap/cameraCode.js';

export function randomFrom(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const bell = random => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());

/** Lights along a line of points (mm), `pitch` mm apart. */
export function alongPath(points, pitch) {
  const out = [];
  let left = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let at = left;
    for (; at <= length; at += pitch) out.push({ x: a.x + (b.x - a.x) * at / length, y: a.y + (b.y - a.y) * at / length });
    left = at - length;
  }
  return out;
}
export const circle = (r, cx = 0, cy = 0, turns = 1, r2 = r) => Array.from({ length: 721 }, (_, i) => { const a = i / 720 * turns * 2 * Math.PI - Math.PI / 2; const q = r + (r2 - r) * i / 720; return { x: cx + q * Math.cos(a), y: cy + q * Math.sin(a) }; });

export const EASY = {
  width: 1280, height: 720, fps: 15, seconds: null, start: 1.3, seed: 1,
  fill: 0.8,             // how much of the picture's short side the piece fills
  tilt: [0, 0], roll: 0, // degrees
  shake: 0,              // px, slow sway; plus a fifth of it as tremble
  drift: 0,              // px a second, the person slowly walking
  exposure: 1, room: 0.01, noise: 1.5,
  blur: 0,               // focus blur, px
  shutter: 1 / 60, rolling: 0,
  lamps: 0, reflection: 0,
  glow: 1,
  hidden: null,          // light index -> 0 (seen), 1 (behind wood: only a glow), 2 (never seen)
  delay: 0.06, jitter: 0.02, stalls: 0, parts: 320, partDelay: 0.07,
  depth: 0,              // mm between the front and the back lights
  order: [0, 1, 2],      // the strip's colour order as the camera sees it
};

export function createFilm(lights, plan, options = {}) {
  const set = { ...EASY, ...options };
  const { width, height } = set;
  const random = randomFrom(set.seed);
  const seconds = set.seconds ?? plan.seconds + 3;
  const minX = Math.min(...lights.map(p => p.x)), maxX = Math.max(...lights.map(p => p.x));
  const minY = Math.min(...lights.map(p => p.y)), maxY = Math.max(...lights.map(p => p.y));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const extent = Math.max((maxX - minX) / width, (maxY - minY) / height) * height; // mm that must fit the height
  const focal = height * 1.35;
  const away = focal * extent / (height * set.fill);
  const rad = Math.PI / 180;
  const waves = Array.from({ length: 6 }, () => ({ f: 0.25 + random() * 1.1, p: random() * 7, g: 5 + random() * 4, q: random() * 7 }));
  const wave = (i, t) => 0.6 * Math.sin(2 * Math.PI * waves[i].f * t + waves[i].p) + 0.4 * Math.sin(2 * Math.PI * waves[i].f * 1.7 * t + waves[i].q) + 0.12 * Math.sin(2 * Math.PI * waves[i].g * t + waves[i].q);
  const depths = lights.map((p, i) => set.depth * (Math.sin(i * 0.05) * 0.5));

  function project(i, t, out) {
    const s = set.shake;
    const ax = (set.tilt[0] * rad) + wave(0, t) * s / focal * 0.6, ay = (set.tilt[1] * rad) + wave(1, t) * s / focal * 0.6;
    const roll = set.roll * rad + wave(2, t) * s / width;
    const x = lights[i].x - cx, y = lights[i].y - cy, z = depths[i];
    const X = x * Math.cos(ay) + z * Math.sin(ay), Z1 = -x * Math.sin(ay) + z * Math.cos(ay);
    const Y = y * Math.cos(ax) - Z1 * Math.sin(ax), Z = y * Math.sin(ax) + Z1 * Math.cos(ax);
    const k = focal / (away * (1 + wave(3, t) * s / 1500) + Z);
    const u = X * k, v = Y * k;
    out.x = width / 2 + u * Math.cos(roll) - v * Math.sin(roll) + wave(4, t) * s + set.drift * t;
    out.y = height / 2 + u * Math.sin(roll) + v * Math.cos(roll) + wave(5, t) * s;
    return out;
  }

  // What the card really shows and when: frames leave Studio 18 times a second and arrive late.
  const shows = [];
  let busy = 0;
  const stallAt = Array.from({ length: set.stalls }, () => random() * seconds);
  for (let k = 0; k < (seconds + set.start) * 18; k += 1) {
    const sent = k / 18 - set.start;
    if (sent < busy) continue; // still waiting for the last one: the newest wins
    let late = Math.max(0.01, set.delay + bell(random) * set.jitter);
    if (stallAt.some(s => s > sent && s < sent + 1 / 18)) late += 0.9;
    busy = sent + late * 0.8;
    shows.push({ t: sent + late, frame: k / 18 });
  }
  const playing = (t, light) => {
    const when = t - Math.floor(light / set.parts) * set.partDelay;
    let lo = 0, hi = shows.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (shows[mid].t <= when) lo = mid + 1; else hi = mid; }
    return lo ? shows[lo - 1].frame : -1;
  };
  const colours = new Map();
  const colourAt = frame => {
    if (frame < 0) return null;
    if (!colours.has(frame)) {
      colours.set(frame, cameraFrame(plan, frame).map(hex => {
        if (hex === '000000') return null;
        const raw = [0, 2, 4].map(o => (parseInt(hex.slice(o, o + 2), 16) / 255));
        const rgb = set.order.map(k => raw[k]);
        // A camera sees some green in red and blue light, and the other way round.
        return [rgb[0] * 0.9 + rgb[1] * 0.12 + rgb[2] * 0.03, rgb[0] * 0.1 + rgb[1] * 0.85 + rgb[2] * 0.14, rgb[0] * 0.02 + rgb[1] * 0.1 + rgb[2] * 0.95];
      }));
      if (colours.size > 40) colours.delete(colours.keys().next().value);
    }
    return colours.get(frame);
  };

  const dot = (sigma) => { const r = Math.ceil(sigma * 3); const k = []; for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) { const v = Math.exp(-(x * x + y * y) / (2 * sigma * sigma)); if (v > 0.012) k.push([x, y, v]); } return k; };
  const q = 4;
  const core = dot(1.5 + set.blur), mid = dot((6 + set.blur) / 2), wide = dot(22 / q);
  const hw = Math.ceil(width / 2), hh = Math.ceil(height / 2), qw = Math.ceil(width / q), qh = Math.ceil(height / q);
  const sharp = new Float32Array(width * height * 3), half = new Float32Array(hw * hh * 3), soft = new Float32Array(qw * qh * 3);
  const back = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 3;
    const wall = set.room * (0.8 + 0.4 * x / width);
    back[i] = wall * 1.15; back[i + 1] = wall; back[i + 2] = wall * 0.8;
  }
  // Lamps and a window: always lit, always the same colour, in view or beside the piece.
  const lamps = Array.from({ length: set.lamps }, (_, k) => ({ x: width * (k % 2 ? 0.08 + random() * 0.1 : 0.82 + random() * 0.1), y: height * (0.1 + random() * 0.6), size: 6 + random() * 16 }));
  const noise = new Float32Array(1 << 16).map(() => bell(random));
  const stamp = (buffer, w, h, kernel, x, y, colour, power) => {
    const px = Math.round(x), py = Math.round(y);
    for (const [ox, oy, v] of kernel) {
      const ax = px + ox, ay = py + oy;
      if (ax < 0 || ay < 0 || ax >= w || ay >= h) continue;
      const i = (ay * w + ax) * 3;
      buffer[i] += colour[0] * v * power; buffer[i + 1] += colour[1] * v * power; buffer[i + 2] += colour[2] * v * power;
    }
  };
  const curve = new Uint8Array(4097).map((_, i) => Math.round(255 * (i / 4096) ** (1 / 2.2)));
  const point = { x: 0, y: 0 };
  const count = Math.floor(seconds * set.fps);

  return {
    width, height, fps: set.fps, count, seconds,
    /** Where light i is in the picture at time t (the truth). */
    truth: (i, t = 0) => ({ ...project(i, t, {}) }),
    /** Picture k as RGBA bytes. */
    picture(k, out = new Uint8ClampedArray(width * height * 4)) {
      const t = k / set.fps;
      sharp.fill(0); half.fill(0); soft.fill(0);
      const steps = 3;
      for (let i = 0; i < lights.length; i += 1) {
        const seen = set.hidden ? set.hidden[i] : 0;
        if (seen === 2) continue;
        for (let s = 0; s < steps; s += 1) {
          let at = t + (s / steps) * set.shutter;
          project(i, at, point);
          at += set.rolling * (point.y / height);
          const colour = colourAt(playing(at, i))?.[i];
          if (!colour) continue;
          project(i, at, point);
          const power = set.exposure / steps;
          if (seen === 0) {
            stamp(sharp, width, height, core, point.x, point.y, colour, 9 * power / (1 + set.blur));
            stamp(half, hw, hh, mid, point.x / 2, point.y / 2, colour, 0.45 * power * set.glow);
          }
          stamp(soft, qw, qh, wide, (point.x + (seen ? 5 : 0)) / q, point.y / q, colour, (seen ? 0.16 : 0.07) * power * set.glow);
          if (set.reflection) stamp(half, hw, hh, mid, point.x / 2, (2 * height * 0.93 - point.y) / 2, colour, 0.45 * power * set.reflection);
        }
      }
      for (const lamp of lamps) {
        const kernel = lamp.kernel || (lamp.kernel = dot(lamp.size));
        project(0, t, point); const now = { ...point }; project(0, 0, point);
        stamp(sharp, width, height, kernel, lamp.x + now.x - point.x, lamp.y + now.y - point.y, [1.5, 1.2, 0.8], 1.6);
      }
      let n = (k * 7919) & 65535;
      for (let y = 0; y < height; y += 1) {
        const hy = Math.min(hh - 1, y >> 1) * hw;
        const fy = Math.min(qh - 1.001, Math.max(0, (y - 1.5) / q)), y0 = fy | 0, wy = fy - y0;
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 3, h = (hy + (x >> 1)) * 3;
          const fx = Math.min(qw - 1.001, Math.max(0, (x - 1.5) / q)), x0 = fx | 0, wx = fx - x0;
          const a = (y0 * qw + x0) * 3, b = a + 3, c = a + qw * 3, d = c + 3;
          for (let ch = 0; ch < 3; ch += 1) {
            const far = (soft[a + ch] * (1 - wx) + soft[b + ch] * wx) * (1 - wy) + (soft[c + ch] * (1 - wx) + soft[d + ch] * wx) * wy;
            const lin = back[i + ch] + sharp[i + ch] + half[h + ch] + far;
            n = (n + 1) & 65535;
            out[(y * width + x) * 4 + ch] = curve[Math.min(4096, lin * 4096) | 0] + noise[n] * set.noise;
          }
          out[(y * width + x) * 4 + 3] = 255;
        }
      }
      return out;
    },
  };
}
