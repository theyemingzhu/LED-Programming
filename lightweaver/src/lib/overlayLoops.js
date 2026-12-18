// The Loop library: ready, moving pictures an overlay can play (lib/overlays.js).
//
// A loop is a procedural picture: a pure function of where (u, v run 0..1
// across the overlay's frame, v down) and when (t seconds) that returns a
// colour. Nothing is stored but the loop's id, so it is sharp at any size and
// a recording made twice is identical. Each LED takes the colour of the loop at
// its position, as it does for a clip.
//
// SEAMLESS. Every loop repeats exactly every OVERLAY_LOOP_SECONDS (20 s, the
// length of the card's recording). Time enters only as whole turns of a circle
// (theta * k for a whole number k) or as a scroll over a lattice that tiles, a
// whole number of periods per loop. So the frame at 20 s is the frame at 0 s,
// and Slow, Trails and the recording's loop closing treat it like any clip.
//
// GALLERY PACE. Nothing moves faster than a slow drift, nothing blinks: the
// fastest light change is a gentle swell over several seconds.
//
//   overlayLoopSample(id, u, v, t) -> { rgb: [r, g, b], level } | null
//
// Every function here is pure and deterministic.

export const OVERLAY_LOOP_SECONDS = 20;

const TAU = Math.PI * 2;
const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, w) => a + (b - a) * w;
const smooth = (a, b, x) => { const w = clamp01((x - a) / (b - a)); return w * w * (3 - 2 * w); };

// ---- noise: value noise that can tile, so a scroll can close on itself

function hash(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul((seed | 0) + 1, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrap = (i, period) => (period > 0 ? ((i % period) + period) % period : i);

/** Smooth value noise 0..1. `px`, `py` > 0 make it repeat every that many cells. */
function vnoise(x, y, seed = 0, px = 0, py = 0) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const ax = wrap(x0, px), bx = wrap(x0 + 1, px), ay = wrap(y0, py), by = wrap(y0 + 1, py);
  return mix(mix(hash(ax, ay, seed), hash(bx, ay, seed), sx), mix(hash(ax, by, seed), hash(bx, by, seed), sx), sy);
}

/** Noise carried round a circle by time: k whole turns a loop, so it closes. */
const boil = (x, y, theta, k, radius, seed, phase = 0) =>
  vnoise(x + radius * Math.cos(k * theta + phase), y + radius * Math.sin(k * theta + phase), seed);

/** Boiling noise with several octaves. */
function fbm(x, y, theta, { octaves = 3, radius = 0.8, k = 1, seed = 0 } = {}) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * boil(x * f, y * f, theta, k + o, radius * (o ? 0.7 : 1), seed + o * 17, o * 1.9);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

// ---- colour

/** A ramp through `stops` ([position, r, g, b], ascending) at 0..1. */
function ramp(stops, x) {
  const w = clamp01(x);
  for (let i = 1; i < stops.length; i += 1) {
    if (w <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      const k = (w - a[0]) / Math.max(1e-9, b[0] - a[0]);
      return [mix(a[1], b[1], k), mix(a[2], b[2], k), mix(a[3], b[3], k)];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}
const add = (a, b, w = 1) => [a[0] + b[0] * w, a[1] + b[1] * w, a[2] + b[2] * w];
const lerp3 = (a, b, w) => [mix(a[0], b[0], w), mix(a[1], b[1], w), mix(a[2], b[2], w)];

// ---- the loops. Each returns [r, g, b] 0..255 (unclamped), from u, v, theta = TAU * t / 20.

const FIRE = [[0, 4, 0, 0], [0.18, 70, 6, 2], [0.42, 190, 38, 6], [0.66, 255, 120, 14], [0.86, 255, 205, 80], [1, 255, 244, 190]];
function fire(u, v, th) {
  const rise = (th / TAU) * 12; // lattice cells scrolled in a loop: whole, so it closes
  const sway = (boil(u * 2, v * 2, th, 1, 0.6, 3) - 0.5) * 0.5;
  const x = (u + sway * (1.3 - v)) * 4.2;
  const n = vnoise(x, v * 2.4 + rise, 5, 0, 12) * 0.55 + vnoise(x * 2, v * 4.8 + rise * 2, 9, 0, 24) * 0.3 + boil(x, v * 3, th, 1, 0.5, 21) * 0.15;
  const heat = clamp01(0.66 - (1 - v) * 1.02 + (n - 0.5) * 1.5);
  return ramp(FIRE, heat * heat * (3 - 2 * heat));
}

const EMBER_GLOW = [[0, 255, 70, 8], [0.5, 255, 150, 40], [1, 255, 225, 140]];
function embers(u, v, th) {
  let col = [10 + 40 * smooth(0.5, 1, v), 2 + 8 * smooth(0.5, 1, v), 0];
  const base = fbm(u * 3, v * 3, th, { radius: 0.6, seed: 31 });
  col = add(col, [150, 34, 4], smooth(0.35, 1, v) * base * 0.55);
  const columns = 9;
  const cell = Math.floor(u * columns);
  for (let dc = -1; dc <= 1; dc += 1) {
    const c = cell + dc;
    for (let e = 0; e < 2; e += 1) {
      const id = wrapInt(c, columns) * 2 + e;
      const lanes = 1 + Math.floor(hash(id, 1, 77) * 2); // rises once or twice a loop
      const y = 1.1 - ((hash(id, 2, 77) + lanes * th / TAU) % 1) * 1.3; // top is 0
      const sway = Math.sin(th * 2 + hash(id, 3, 77) * TAU) * 0.018 + Math.sin(th * 3 + id) * 0.008;
      const x = (c + 0.2 + hash(id, 4, 77) * 0.6) / columns + sway;
      const dx = (u - x) * 1.5, dy = v - y;
      const size = 0.009 + hash(id, 5, 77) * 0.012;
      const d2 = (dx * dx + dy * dy) / (size * size);
      if (d2 > 30) continue;
      const fade = smooth(0, 0.2, 1 - Math.max(0, y)) * smooth(-0.05, 0.25, y); // dims as it climbs, gone at the top
      const breathe = 0.78 + 0.22 * Math.sin(th * (2 + Math.floor(hash(id, 6, 77) * 3)) + id);
      const light = (Math.exp(-d2 * 0.5) + 0.12 * Math.exp(-d2 * 0.04)) * fade * breathe;
      col = add(col, ramp(EMBER_GLOW, 0.3 + light * 0.7), light * 1.1);
    }
  }
  return col;
}
const wrapInt = (i, n) => ((i % n) + n) % n;

function caustics(u, v, th) {
  const px = u * 7.0, py = v * 7.0;
  let ix = px, iy = py, c = 1;
  for (let n = 0; n < 4; n += 1) {
    const tt = th * (n + 1);
    ix = px + Math.cos(tt - ix) + Math.sin(tt + iy);
    iy = py + Math.sin(tt - iy) + Math.cos(tt + ix);
    const sx = Math.sin(ix + tt), cy = Math.cos(iy + tt);
    const gx = px / ((Math.abs(sx) < 0.05 ? 0.05 : sx) * 4), gy = py / ((Math.abs(cy) < 0.05 ? 0.05 : cy) * 4);
    c += 1 / Math.max(0.35, Math.hypot(gx, gy) * 5);
  }
  const bright = clamp01(1.16 - Math.pow(c / 4, 1.3));
  const web = smooth(0.9, 0.985, bright) ** 1.6;
  const deep = lerp3([4, 40, 70], [10, 110, 150], 0.5 + 0.5 * Math.sin(th + u * 3 + v * 2));
  return add(deep, [170, 245, 255], web * 0.95 + smooth(0.8, 1, bright) * 0.08);
}

function ocean(u, v, th) {
  const wave = (kx, ky, m, ph, a) => a * Math.sin(kx * u + ky * v - m * th + ph);
  const h = wave(10, 2.5, 2, 0.3, 0.55) + wave(7, -5, 1, 1.7, 0.3) + wave(16, 6, 3, 4, 0.12);
  const slope = wave(10, 2.5, 2, 0.3 + 1.57, 0.55) * 10 + wave(16, 6, 3, 4 + 1.57, 0.12) * 16;
  const depth = clamp01(0.5 + h * 0.5 + (v - 0.5) * 0.3);
  let col = lerp3([4, 22, 64], [14, 118, 156], depth);
  col = add(col, [70, 190, 205], smooth(0.2, 1, slope * 0.1 + 0.2) * 0.35 * depth);
  return add(col, [225, 250, 255], smooth(0.72, 0.98, h * 0.55 + 0.45 + slope * 0.02) * 0.65);
}

const SMOKE = [[0, 6, 6, 12], [0.4, 38, 38, 56], [0.7, 120, 108, 120], [1, 232, 204, 188]];
function smoke(u, v, th) {
  const rise = (th / TAU) * 6;
  const wx = (vnoise(u * 2.2, v * 2.2 + rise, 41, 0, 6) - 0.5) * 1.6;
  const wy = (boil(u * 2.4, v * 2.4, th, 1, 0.7, 43) - 0.5) * 1.2;
  const n = vnoise((u + wx * 0.35) * 2.6, (v + wy * 0.35) * 2.6 + rise, 47, 0, 6) * 0.62 + fbm(u * 3 + wx, v * 3 + wy, th, { radius: 0.7, seed: 51 }) * 0.38;
  const drift = smooth(0.0, 0.9, n) * (0.55 + 0.45 * (1 - v));
  return ramp(SMOKE, drift * 1.05 - 0.05);
}

function nebula(u, v, th) {
  const wx = fbm(u * 2, v * 2, th, { radius: 0.6, seed: 61 }), wy = fbm(u * 2 + 5, v * 2, th, { radius: 0.6, seed: 62 });
  const a = fbm(u * 2.4 + wx * 1.6, v * 2.4 + wy * 1.6, th, { octaves: 4, radius: 0.5, seed: 63 });
  const b = fbm(u * 3 - wy * 1.4, v * 3 + wx * 1.4, th, { octaves: 3, radius: 0.5, seed: 67 });
  let col = [6, 4, 22];
  col = add(col, [190, 40, 170], smooth(0.35, 0.8, a) * 0.85);
  col = add(col, [30, 130, 220], smooth(0.4, 0.85, b) * 0.7);
  col = add(col, [255, 190, 120], smooth(0.62, 0.95, a * b * 1.6) * 0.8);
  for (let i = 0; i < 24; i += 1) { // a few slow stars
    const sx = hash(i, 1, 90), sy = hash(i, 2, 90);
    const d2 = ((u - sx) ** 2 + (v - sy) ** 2) / 0.00005;
    if (d2 < 20) col = add(col, [255, 245, 235], Math.exp(-d2) * (0.6 + 0.4 * Math.sin(th * 2 + i)));
  }
  return col;
}

function aurora(u, v, th) {
  let col = lerp3([2, 4, 16], [8, 12, 40], 1 - v);
  const stars = hash(Math.floor(u * 60), Math.floor(v * 40), 95);
  if (stars > 0.992) col = add(col, [200, 210, 255], (stars - 0.992) * 30 * (0.7 + 0.3 * Math.sin(th * 3 + stars * 60)));
  for (let c = 0; c < 3; c += 1) {
    const phase = c * 2.1;
    const centre = 0.34 + c * 0.14 + 0.1 * Math.sin(u * (3 + c) * 2 + th * (c + 1) + phase) + 0.05 * Math.sin(u * 11 - th * 2 + phase);
    const streak = 0.55 + 0.45 * vnoise(u * 38 + c * 7, 0.5, 100 + c, 38, 0) * (0.7 + 0.3 * Math.sin(th * (c + 1) + u * 5));
    const reach = v < centre ? 0.16 : 0.035; // a soft glow above, a sharp lower edge
    const light = Math.exp(-(((v - centre) / reach) ** 2)) * streak * (0.7 + 0.3 * Math.sin(th * 2 + c * 1.3));
    const hue = lerp3([30, 235, 120], [150, 60, 220], smooth(centre + 0.05, centre - 0.3, v));
    col = add(col, hue, light * 0.95);
  }
  return col;
}

const LAVA = [[0, 8, 2, 2], [0.35, 70, 6, 2], [0.6, 205, 40, 6], [0.8, 255, 128, 12], [1, 255, 224, 110]];
function lava(u, v, th) {
  const wx = fbm(u * 1.6, v * 1.6, th, { radius: 0.8, seed: 71 }) - 0.5;
  const wy = fbm(u * 1.6 + 7, v * 1.6, th, { radius: 0.8, seed: 72 }) - 0.5;
  const n = fbm(u * 2.2 + wx * 1.8, v * 2.2 + wy * 1.8, th, { octaves: 3, radius: 0.9, seed: 73 });
  const ridge = 1 - Math.abs(n * 2 - 1);
  const glow = Math.pow(ridge, 3.2);
  const crust = smooth(0.35, 0.8, ridge);
  return ramp(LAVA, clamp01(glow * 1.0 + crust * 0.1 - 0.1));
}

function rain(u, v, th) {
  let col = lerp3([8, 10, 26], [24, 18, 36], v);
  const bokeh = [[0.2, 0.3, [255, 150, 60]], [0.7, 0.25, [70, 140, 255]], [0.5, 0.7, [255, 90, 120]], [0.85, 0.75, [255, 200, 110]], [0.12, 0.8, [90, 220, 200]]];
  bokeh.forEach(([bx, by, tint], i) => {
    const x = bx + 0.03 * Math.cos(th + i * 1.3), y = by + 0.03 * Math.sin(th + i * 1.3);
    const d2 = ((u - x) ** 2 + (v - y) ** 2) / 0.012;
    col = add(col, tint, Math.exp(-d2) * 0.42 * (0.8 + 0.2 * Math.sin(th * 2 + i)));
  });
  for (let i = 0; i < 14; i += 1) {
    const x = hash(i, 1, 120) * 0.92 + 0.04 + 0.012 * Math.sin(th * 2 + i * 2);
    const lanes = 1 + (i % 2);
    const head = ((hash(i, 2, 120) + lanes * th / TAU) % 1) * 1.25 - 0.1; // wrapped to one loop
    const len = 0.18 + hash(i, 3, 120) * 0.2;
    const dy = head - v; // above the head is the trail
    const dx = (u - x) / (0.012 + hash(i, 4, 120) * 0.01);
    if (Math.abs(dx) > 5) continue;
    const trail = dy >= 0 ? Math.exp(-dy / len * 3) * 0.3 : 0;
    const cap = Math.exp(-((dy / 0.03) ** 2));
    const body = Math.exp(-dx * dx) * (cap * 1.0 + trail);
    const lens = Math.exp(-(dx * dx) * 2) * Math.exp(-(((dy + 0.01) / 0.05) ** 2));
    col = add(col, [190, 220, 255], body * 0.7 + lens * 0.3);
  }
  return col;
}

function clouds(u, v, th) {
  const slide = (th / TAU) * 4; // four lattice cells across a loop, tiled 4 wide
  const cell = u * 4;
  const base = vnoise(cell + slide, v * 2.5, 131, 4, 0) * 0.5 + vnoise(cell * 2 + slide * 2, v * 5, 137, 8, 0) * 0.3
    + boil(cell * 4, v * 10, th, 1, 0.5, 139) * 0.2;
  const cover = smooth(0.45, 0.72, base + (0.5 - v) * 0.3);
  const sky = lerp3([36, 70, 150], [255, 168, 120], smooth(0.2, 1, v));
  const lit = lerp3([120, 110, 160], [255, 236, 214], clamp01(1 - (base - 0.4) * 1.6 + (0.5 - v) * 0.4));
  return lerp3(sky, lit, cover * 0.94);
}

function stars(u, v, th) {
  let col = lerp3([3, 4, 18], [12, 8, 34], v);
  const milky = vnoise((u + th / TAU) * 3, v * 3 + u, 150, 3, 0);
  col = add(col, [60, 50, 110], smooth(0.55, 0.95, milky) * 0.35);
  const layers = [[7, 2, 0.14, 1], [11, 1, 0.1, 2], [17, 1, 0.07, 3]]; // cells across, widths per loop, size, id
  layers.forEach(([cells, widths, size, id]) => {
    const x = (u + widths * th / TAU) * cells;
    const y = v * cells;
    const cx = Math.floor(x), cy = Math.floor(y);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const ix = wrapInt(cx + dx, cells), iy = cy + dy;
        if (hash(ix, iy, 160 + id) < 0.62) continue;
        const sx = cx + dx + 0.2 + hash(ix, iy, 170 + id) * 0.6, sy = iy + 0.2 + hash(ix, iy, 180 + id) * 0.6;
        const d2 = ((x - sx) ** 2 + (y - sy) ** 2) / (size * size);
        if (d2 > 14) continue;
        const warm = hash(ix, iy, 190 + id);
        const tint = warm < 0.33 ? [255, 214, 170] : warm < 0.66 ? [200, 220, 255] : [255, 255, 255];
        const twinkle = 0.72 + 0.28 * Math.sin(th * (1 + Math.floor(hash(ix, iy, 200) * 3)) + hash(ix, iy, 210) * TAU);
        col = add(col, tint, (Math.exp(-d2) + 0.1 * Math.exp(-d2 * 0.15)) * twinkle);
      }
    }
  });
  return col;
}

const INK = [[0, 2, 14, 22], [0.25, 10, 40, 60], [0.5, 120, 20, 40], [0.75, 235, 70, 30], [1, 255, 200, 110]];
function ink(u, v, th) {
  const swirl = (x, y, s) => {
    const a = (fbm(x, y, th, { radius: 0.9, seed: s }) - 0.5) * 7;
    return [x + Math.cos(a) * 0.5, y + Math.sin(a) * 0.5];
  };
  const [x1, y1] = swirl(u * 2, v * 2, 221);
  const [x2, y2] = swirl(x1 + 1.3, y1 + 0.7, 227);
  const n = fbm(x2 * 1.3, y2 * 1.3, th, { octaves: 3, radius: 0.7, seed: 229 });
  const body = smooth(0.5, 0.66, n);
  const edge = smooth(0.0, 0.5, body) * (1 - smooth(0.5, 1, body)) * 2;
  return ramp(INK, clamp01(body * 0.55 + edge * 0.4));
}

/** The loops, in shelf order. `note` is the one line shown under the name. */
export const OVERLAY_LOOPS = Object.freeze([
  { id: 'fire', name: 'Fire', note: 'Flames rising and swaying', draw: fire },
  { id: 'embers', name: 'Embers', note: 'Sparks drifting up in the dark', draw: embers },
  { id: 'caustics', name: 'Water caustics', note: 'Light netting across a pool floor', draw: caustics },
  { id: 'ocean', name: 'Ocean swell', note: 'Long waves rolling through', draw: ocean },
  { id: 'smoke', name: 'Smoke', note: 'Grey curls lit from below', draw: smoke },
  { id: 'nebula', name: 'Nebula', note: 'Violet and rose gas with stars', draw: nebula },
  { id: 'aurora', name: 'Aurora', note: 'Green and violet curtains', draw: aurora },
  { id: 'lava', name: 'Lava', note: 'Glowing cracks in dark rock', draw: lava },
  { id: 'rain', name: 'Rain on glass', note: 'Drops sliding past city lights', draw: rain },
  { id: 'clouds', name: 'Clouds', note: 'Dusk clouds sliding by', draw: clouds },
  { id: 'starfield', name: 'Starfield drift', note: 'Stars drifting sideways', draw: stars },
  { id: 'ink', name: 'Ink in water', note: 'Warm ink unfurling in dark water', draw: ink },
]);

export const OVERLAY_LOOP_IDS = Object.freeze(OVERLAY_LOOPS.map(loop => loop.id));
export const overlayLoopById = id => OVERLAY_LOOPS.find(loop => loop.id === id) || null;
export const isOverlayLoopId = id => OVERLAY_LOOP_IDS.includes(id);

const byte = value => (value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value));

/**
 * The loop under frame position `u`, `v` (0..1) at `seconds`: `{ rgb, level }`
 * (level is the luma 0..1, as for a clip), or null for an unknown loop. The
 * loop repeats every OVERLAY_LOOP_SECONDS, whatever `seconds` is.
 */
export function overlayLoopSample(id, u, v, seconds = 0) {
  const loop = overlayLoopById(id);
  if (!loop) return null;
  const t = Number.isFinite(seconds) ? seconds : 0;
  const turn = (((t / OVERLAY_LOOP_SECONDS) % 1) + 1) % 1;
  const rgb = loop.draw(clamp01(Number.isFinite(u) ? u : 0), clamp01(Number.isFinite(v) ? v : 0), turn * TAU).map(byte);
  return { rgb, level: (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 };
}
