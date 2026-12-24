// The engine of the signature patterns (lib/signaturePatterns.js): looks made
// for light behind carved wood. A pattern is DATA, a palette of up to six
// colours and up to four layers, and this file turns one into a Studio pattern
// source string (the dialect of lib/patterns.js).
//
// What is new against pattern bank 2: a light is found by where it SITS in the
// piece (x, y, its distance from a centre, its angle), not only by its place
// along the strip. So rings are rings, fire rises, and a honeycomb has cells.
// The card reads the same places from its position table (lib/cardShapeMap.js).
// Where no place is known (x below 0: a card without the table, a virtual
// line) the light's place along its run stands in, and the look is still whole.
//
// Pieces are not always square. x and y share one scale (the longer side is
// 0..1), so rings stay round; `pieceWidth` and `pieceHeight` say how much of
// that box the piece fills. The picture is centered on the piece, and "from the
// bottom" and "from the side" mean the piece's own edges.
//
// Nothing loops: every moving part is hash noise over time, or a choice made
// afresh on each pass. Time is split into a whole and a fraction in double
// before anything becomes a float, so a card that has run for weeks draws the
// same picture as Studio. Keep in step with the firmware's
// LightweaverSignatureBank.h; tests/signature-bank-parity.mjs compares them.
//
// Light that adds up past full is scaled back as one color, so gold stays gold
// and never clips to yellow-green.
//
// Layer kinds:
//   cloud    soft noise over the piece, drifting (dx, dy cells a second) and
//            changing (evolve); warp folds it into silk, flag ridge keeps only
//            its creases (veins, light on water)
//   band     soft bars across an axis: rings on radius, rays on angle, arms
//            with aux > 0 on angle (a spiral)
//   facet    irregular panes; flag ridge lights the cracks between them
//   hex      honeycomb cells
//   twinkle  single lights: a quick rise and a slow fade, or held (flag hold)
//   burst    a bloom that opens at a random place and falls; without rays, a
//            ring spreading on water
//   motes    soft points that travel (petals, sparks) or wander (flag meander)
//   fill     a plain ramp along an axis

export const SIGNATURE_LIMITS = Object.freeze({ layers: 4, palette: 6, bursts: 5, motes: 12 });
export const SIGNATURE_KINDS = Object.freeze(['cloud', 'band', 'facet', 'hex', 'twinkle', 'burst', 'motes', 'fill']);
export const SIGNATURE_BLENDS = Object.freeze(['over', 'add', 'max', 'mul']);
export const SIGNATURE_AXES = Object.freeze(['line', 'x', 'y', 'radius', 'angle']);
export const SIGNATURE_FLAGS = Object.freeze({
  wrap: 1, oct2: 2, square: 4, invert: 8, ridge: 16, hold: 32, meander: 64, rare: 128, swing: 256, own: 512,
});
const INTEGER_FIELDS = ['kind', 'blend', 'flags', 'axis', 'fold', 'mAxis', 'cAxis', 'seed'];

// The order of a layer's numbers, in the generated C++ table and in the Studio code.
export const SIGNATURE_LAYER_FIELDS = Object.freeze([
  ...INTEGER_FIELDS,
  'cx', 'cy', 'tilt', 'turn', 'scale', 'stretch', 'dx', 'dy', 'evolve', 'warp', 'aux', 'vary',
  'lo', 'hi', 'gain', 'floor', 'breathDepth', 'breathPeriod', 'sway', 'swayPeriod',
  'mLo', 'mHi', 'c0', 'cSpan', 'cDrift', 'cPeriod', 'cAlong',
]);
export const isSignatureIntegerField = name => INTEGER_FIELDS.includes(name);

export const SIGNATURE_DEFAULTS = Object.freeze({
  axis: 'line', fold: 0, mAxis: 'line', cAxis: 'line',
  cx: 0.5, cy: 0.5, tilt: 0, turn: 0, scale: 1, stretch: 1, dx: 0, dy: 0, evolve: 0, warp: 0, aux: 0, vary: 0,
  lo: 0, hi: 0, gain: 1, floor: 0, breathDepth: 0, breathPeriod: 20, sway: 0, swayPeriod: 40,
  mLo: 0, mHi: 0, c0: 0, cSpan: 1, cDrift: 0, cPeriod: 120, cAlong: 0,
});

/** One layer as the flat row of numbers both renderers read (floats as the card holds them). */
export function signatureLayerRow(entry) {
  return SIGNATURE_LAYER_FIELDS.map(name => {
    if (name === 'kind') return SIGNATURE_KINDS.indexOf(entry.kind);
    if (name === 'blend') return SIGNATURE_BLENDS.indexOf(entry.blend);
    if (name === 'flags') return entry.flags.reduce((bits, flag) => bits | SIGNATURE_FLAGS[flag], 0);
    if (name === 'axis' || name === 'mAxis' || name === 'cAxis') return SIGNATURE_AXES.indexOf(entry[name]);
    if (name === 'fold' || name === 'seed') return entry[name];
    return Math.fround(entry[name]);
  });
}

const at = name => `L[${SIGNATURE_LAYER_FIELDS.indexOf(name)}]`;
const has = flag => `(flags & ${SIGNATURE_FLAGS[flag]})`;

const HEAD = `
const F = Math.fround;
const W2 = 6.283185307179586;
function hz(a, b, c, s) { return lowbias32((Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA77) ^ Math.imul(c | 0, 0xC2B2AE35) ^ Math.imul(s | 0, 0x27D4EB2F)) >>> 0) * 2.3283064365386963e-10; }
function fd(q) { return q * q * (3 - 2 * q); }
function ss(lo, hi, v) { const q = clamp((v - lo) / (hi - lo), 0, 1); return q * q * (3 - 2 * q); }
function tn(v, s) { const i = Math.floor(v); const f = fd(F(v - i)); const a = hz(i, 0, 0, s); return a + (hz(i + 1, 0, 0, s) - a) * f; }
function n3(ax, ay, X, Y, Z, s) {
  const bx = Math.floor(X), by = Math.floor(Y), bz = Math.floor(Z);
  const fx = ax + F(X - bx), fy = ay + F(Y - by), fz = fd(F(Z - bz));
  const gx = Math.floor(fx), gy = Math.floor(fy);
  const sx = fd(fx - gx), sy = fd(fy - gy);
  const i = gx + bx, j = gy + by;
  const a = hz(i, j, bz, s), b = hz(i + 1, j, bz, s), c = hz(i, j + 1, bz, s), d = hz(i + 1, j + 1, bz, s);
  const e = hz(i, j, bz + 1, s), g = hz(i + 1, j, bz + 1, s), h = hz(i, j + 1, bz + 1, s), k = hz(i + 1, j + 1, bz + 1, s);
  const p = a + (b - a) * sx, q = c + (d - c) * sx, u = e + (g - e) * sx, v = h + (k - h) * sx;
  const lo = p + (q - p) * sy, hi = u + (v - u) * sy;
  return lo + (hi - lo) * fz;
}
const u0 = F(clamp(stripProgress, 0, 1));
const NP = !(x >= 0);
// How much of the 0..1 box the piece fills. A side this thin is a line.
const sw = params && params.pieceWidth >= 0 ? F(params.pieceWidth) : 1, sh = params && params.pieceHeight >= 0 ? F(params.pieceHeight) : 1;
const thinX = sw < 0.02, thinY = NP || sh < 0.02;
const X0 = NP ? u0 : thinX ? 0.5 : F(x) + (1 - sw) * 0.5, Y0 = thinY ? 0.5 : F(y) + (1 - sh) * 0.5;
const U = NP || thinX ? u0 : F(x) / sw, V = thinY ? 1 - u0 : F(y) / sh;
// Centers and travellers spread over the piece, and stay near a piece that is one line.
const SX = NP ? 1 : max(0.3, sw), SY = NP ? 0.3 : max(0.3, sh);
const T = t;
let R = 0, G = 0, B = 0;
for (let k = 0; k < LAYERS.length; k++) {
  const L = LAYERS[k];
  const kind = ${at('kind')}, flags = ${at('flags')}, axis = ${at('axis')}, fold = ${at('fold')}, seed = ${at('seed')};
  const scale = ${at('scale')}, dx = ${at('dx')}, dy = ${at('dy')}, evolve = ${at('evolve')}, warp = ${at('warp')}, aux = ${at('aux')}, vary = ${at('vary')};
  let breath = 1;
  if (${at('breathDepth')} > 0) {
    let n = tn(T / ${at('breathPeriod')}, seed + 11);
    if (${has('rare')}) n = ss(0.55, 0.85, n);
    breath = 1 - ${at('breathDepth')} + ${at('breathDepth')} * n;
  }
  const sway = ${at('sway')} !== 0 ? ${at('sway')} * (tn(T / ${at('swayPeriod')}, seed + 23) * 2 - 1) : 0;
  const pal = ${at('cDrift')} !== 0 ? ${at('cDrift')} * (tn(T / ${at('cPeriod')}, seed + 37) * 2 - 1) : 0;
  const px = X0 - 0.5 - (${at('cx')} - 0.5) * SX, py = Y0 - 0.5 - (${at('cy')} - 0.5) * SY;
  const r = sqrt(px * px + py * py);
  let ang = 0;
  if (axis === 4 || fold > 0 || ${at('mAxis')} === 4 || ${at('cAxis')} === 4) {
    ang = NP ? u0 : atan2(py, px) / W2;
    ang -= Math.floor(ang);
  }
  let qx = px, qy = py, qa = ang;
  const swing = ${has('swing')} ? sway : 0;
  if (${at('tilt')} !== 0 || ${at('turn')} !== 0 || swing !== 0) {
    const w = T * ${at('turn')};
    const th = F(w - Math.floor(w)) + ${at('tilt')} + swing;
    if (fold > 0 || axis === 4) { qa = ang - th; qa -= Math.floor(qa); }
    if (fold === 0) {
      const C = cos(W2 * th), S = sin(W2 * th);
      qx = px * C + py * S; qy = py * C - px * S;
    }
  }
  if (fold > 0) {
    let w = qa * fold; w -= Math.floor(w); w = min(w, 1 - w) / fold;
    qx = r * cos(W2 * w); qy = r * sin(W2 * w);
  }
  const push = ${has('swing')} ? 0 : sway;
  let v = 0, c = -1;`;

const KINDS = {
  cloud: `
    let ax = (qx + push) * scale, ay = qy * scale * ${at('stretch')};
    if (warp !== 0) {
      const wz = T * evolve * 0.7;
      const w1 = n3(ax * 0.6, ay * 0.6, 0, 0, wz, seed + 51), w2 = n3(ax * 0.6, ay * 0.6, 0, 0, wz + 31, seed + 52);
      ax += warp * (w1 * 2 - 1); ay += warp * (w2 * 2 - 1);
    }
    const Xo = -dx * T, Yo = -dy * T, Zo = T * evolve;
    v = n3(ax, ay, Xo, Yo, Zo, seed);
    if (${has('oct2')}) v = (v * 2 + n3(ax * 2, ay * 2, Xo * 2, Yo * 2, Zo * 1.6 + 17, seed + 1)) / 3;
    if (${has('ridge')}) v = 1 - abs(2 * v - 1);`,
  band: `
    let s = axis === 0 ? u0 : axis === 1 ? qx + 0.5 : axis === 2 ? (thinY ? V : qy + 0.5) : axis === 3 ? r * 2 : qa;
    s = (s + push) * scale;
    if (axis === 4 && aux !== 0) s += aux * r * 2;
    if (warp !== 0) s += warp * (n3(px * 3, py * 3, 0, 0, T * evolve, seed + 51) * 2 - 1);
    const D = -dx * T; const di = Math.floor(D);
    s += F(D - di);
    const sf = Math.floor(s + 0.5);
    let id = sf + di;
    if (axis === 4) { const n = max(1, Math.round(scale)); id = ((id % n) + n) % n; }
    v = 0.5 + 0.5 * cos(W2 * (s - sf));
    if (vary > 0) v *= 1 - vary * hz(id, 0, 0, seed + 3);
    if (${has('own')}) c = hz(id, 1, 0, seed + 4);`,
  facet: `
    const ax = (qx + push) * scale, ay = qy * scale * ${at('stretch')};
    const gx = Math.floor(ax), gy = Math.floor(ay);
    let f1 = 9, f2 = 9, ix = 0, iy = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const ex = gx + i + 0.15 + 0.7 * hz(gx + i, gy + j, 1, seed) - ax, ey = gy + j + 0.15 + 0.7 * hz(gx + i, gy + j, 2, seed) - ay;
      const dd = ex * ex + ey * ey;
      if (dd < f1) { f2 = f1; f1 = dd; ix = gx + i; iy = gy + j; } else if (dd < f2) { f2 = dd; }
    }
    const edge = sqrt(f2) - sqrt(f1);
    if (${has('ridge')}) { v = 1 - ss(0, aux, edge); }
    else {
      const Z = T * evolve + hz(ix, iy, 3, seed) * 8; const zi = Math.floor(Z); const zf = fd(F(Z - zi));
      const g0 = hz(ix, iy, zi, seed + 5), c1 = hz(ix, iy, zi, seed + 6);
      const glow = g0 + (hz(ix, iy, zi + 1, seed + 5) - g0) * zf;
      c = c1 + (hz(ix, iy, zi + 1, seed + 6) - c1) * zf;
      v = ss(0, aux, edge) * (1 - vary + vary * glow);
    }`,
  hex: `
    const ax = (qx + push) * scale, ay = qy * scale;
    const H = 1.7320508;
    let hx = ax - Math.floor(ax) - 0.5, hy = ay / H; hy = (hy - Math.floor(hy) - 0.5) * H;
    let kx = ax - 0.5; kx = kx - Math.floor(kx) - 0.5; let ky = (ay - H * 0.5) / H; ky = (ky - Math.floor(ky) - 0.5) * H;
    if (kx * kx + ky * ky < hx * hx + hy * hy) { hx = kx; hy = ky; }
    const ix = Math.floor((ax - hx) * 2 + 0.5), iy = Math.floor((ay - hy) / (H * 0.5) + 0.5);
    const e = max(0, 0.5 - max(abs(hx), abs(hx) * 0.5 + abs(hy) * 0.8660254));
    const Z = T * evolve + hz(ix, iy, 3, seed) * 8; const zi = Math.floor(Z); const zf = fd(F(Z - zi));
    const g0 = hz(ix, iy, zi, seed + 5), c1 = hz(ix, iy, zi, seed + 6);
    const glow = g0 + (hz(ix, iy, zi + 1, seed + 5) - g0) * zf;
    c = c1 + (hz(ix, iy, zi + 1, seed + 6) - c1) * zf;
    v = (${has('ridge')} ? 1 - ss(0, aux, e) : ss(0, aux, e)) * (1 - vary + vary * glow);`,
  twinkle: `
    const g = min(7, Math.floor(hz(index, 0, 0, seed + 1) * 8));
    const K = T * ((0.75 + 0.5 * g / 7) / evolve) + g * 0.37;
    let ki = Math.floor(K); let ph = F(K - ki) + hz(index, 0, 0, seed + 2);
    if (ph >= 1) { ph -= 1; ki += 1; }
    c = 0;
    if (hz(index, ki, 0, seed + 101) < aux) {
      const top = 1 - vary * hz(index, ki, 0, seed + 202);
      if (${has('hold')}) v = ss(0, 0.12, ph) * (1 - ss(0.86, 1, ph)) * top;
      else { const q = (1 - ph) / 0.82; v = (ph < 0.18 ? ss(0, 0.18, ph) : q * q) * top; }
      c = hz(index, ki, 0, seed + 303);
      if (!${has('own')}) c = v * (0.8 + 0.2 * c);
    }`,
  burst: `
    const n = min(5, Math.floor(scale)); let sum = 0, cs = 0;
    for (let j = 0; j < n; j++) {
      const K = T * evolve * (0.8 + 0.4 * hz(j, 0, 0, seed + 1)) + j / n + hz(j, 0, 0, seed + 2) * 0.3;
      const ki = Math.floor(K); const q = F(K - ki);
      if (hz(j, ki, 0, seed + 101) < vary) continue;
      const big = aux * (0.7 + 0.3 * hz(j, ki, 1, seed)), left = 1 - q;
      const ox = X0 - 0.5 - dx * (hz(j, ki, 2, seed) - 0.5) * SX, oy = Y0 - 0.5 - (${at('cy')} - 0.5 + dy * (hz(j, ki, 3, seed) - 0.5) + warp * q * q) * SY;
      const d = sqrt(ox * ox + oy * oy);
      let w = 0;
      if (fold === 0) {
        const th = big * (0.10 + 0.12 * q), R1 = big * q * 1.1, e1 = (d - R1) / th, e2 = (d - R1 * 0.55) / th;
        w = max(0, 1 - e1 * e1) + 0.45 * max(0, 1 - e2 * e2);
        w *= left * ss(0, 0.08, q);
      } else {
        const R1 = big * (1 - left * left * left), th = big * (0.16 + 0.34 * q);
        if (d < R1 + th) {
          let sa = (NP ? u0 : atan2(oy, ox) / W2) * fold; sa -= Math.floor(sa);
          const ray = 0.25 + 0.75 * ss(0.2, 0.9, 0.5 + 0.5 * cos(W2 * (sa + hz(j, ki, 4, seed))));
          const e1 = (d - R1) / th;
          const shell = d > R1 ? max(0, 1 - e1 * e1) : 1;
          const trail = d < R1 ? 0.25 + 0.75 * (d / R1) * (d / R1) : 1;
          w = shell * trail * (ray + (1 - ray) * max(0, 1 - d / (big * 0.3))) * left * sqrt(left) * ss(0, 0.07, q);
        }
      }
      sum += w; cs += w * (${has('own')} ? hz(j, ki, 5, seed) : left);
    }
    v = min(1, sum); c = sum > 0 ? cs / sum : 0;`,
  motes: `
    const n = min(12, Math.floor(scale)); let sum = 0, cs = 0;
    for (let j = 0; j < n; j++) {
      let mx, my, life = 1, id, ex = 0, ey = 0;
      if (${has('meander')}) {
        const K = T * evolve * (0.7 + 0.6 * hz(j, 0, 0, seed + 1));
        mx = 0.5 + dx * (tn(K, seed + 400 + j * 7) - 0.5) * 1.3; my = 0.5 + dy * (tn(K * 0.83 + 9, seed + 401 + j * 7) - 0.5) * 1.3;
        life = 1 - vary * tn(K * 1.7 + 4, seed + 402 + j * 7); id = hz(j, 0, 5, seed);
      } else {
        const K = T * evolve * (0.7 + 0.6 * hz(j, 0, 0, seed + 1)) + j * 0.618034;
        const ki = Math.floor(K); const q = F(K - ki);
        if (hz(j, ki, 0, seed + 101) < vary) continue;
        const side = hz(j, ki, 1, seed) - 0.5, go = 1.5 * (q - 0.5), sw = sway * sin(W2 * (q * 1.7 + hz(j, ki, 2, seed)));
        mx = 0.5 + dx * go + (abs(dy) >= abs(dx) ? side * 1.05 + sw : 0); my = 0.5 + dy * go + (abs(dy) >= abs(dx) ? 0 : side * 1.05 + sw);
        life = ss(0, 0.15, q) * (1 - ss(0.8, 1, q)); id = hz(j, ki, 5, seed);
      }
      ex = X0 - 0.5 - (mx - 0.5) * SX; ey = Y0 - 0.5 - (my - 0.5) * SY;
      let size = aux * (0.7 + 0.6 * hz(j, 1, 6, seed));
      let dd = ex * ex + ey * ey;
      if (${at('stretch')} !== 1) {
        const along = ex * dx + ey * dy;
        if (along < 0) { const m = 1 / ${at('stretch')}; dd -= along * along * (1 - m * m); }
      }
      const q = 1 - dd / (size * size);
      if (q > 0) { const w = q * q * life; sum += w; cs += w * id; }
    }
    v = min(1, sum); c = ${has('own')} ? (sum > 0 ? cs / sum : 0) : v;`,
  fill: `
    const s = axis === 0 ? u0 : axis === 1 ? U : axis === 2 ? V : axis === 3 ? r * 2 : qa;
    v = clamp(s * scale + push, 0, 1);`,
};

const TAIL = `
  let s = ${at('hi')} > ${at('lo')} ? ss(${at('lo')}, ${at('hi')}, v) : v;
  if (${has('square')}) s *= s;
  if (${has('invert')}) s = 1 - s;
  let a = ${at('gain')} * breath * (${at('floor')} + (1 - ${at('floor')}) * s);
  const mk = ${at('mAxis')};
  if (${at('mLo')} !== ${at('mHi')}) a *= ss(${at('mLo')}, ${at('mHi')}, mk === 0 ? u0 : mk === 1 ? U : mk === 2 ? V : mk === 3 ? r * 2 : ang);
  a = clamp(a, 0, 1);
  const ck = ${at('cAxis')};
  const p = ${at('c0')} + ${at('cSpan')} * (c < 0 ? (${has('invert')} ? 1 - v : v) : c) + pal + (${at('cAlong')} !== 0 ? ${at('cAlong')} * (ck === 0 ? u0 : ck === 1 ? U : ck === 2 ? V : ck === 3 ? r * 2 : ang) : 0);
  let lo, hi, fr;
  if (${has('wrap')}) {
    const q = (p - Math.floor(p)) * PAL.length; lo = Math.floor(q); fr = q - lo; lo = lo % PAL.length; hi = (lo + 1) % PAL.length;
  } else {
    const q = clamp(p, 0, 1) * (PAL.length - 1); lo = min(PAL.length - 1, Math.floor(q)); fr = q - lo; hi = min(PAL.length - 1, lo + 1);
  }
  const cr = PAL[lo][0] + (PAL[hi][0] - PAL[lo][0]) * fr;
  const cg = PAL[lo][1] + (PAL[hi][1] - PAL[lo][1]) * fr;
  const cb = PAL[lo][2] + (PAL[hi][2] - PAL[lo][2]) * fr;
  const blend = ${at('blend')};
  if (blend === 0) { R += (cr - R) * a; G += (cg - G) * a; B += (cb - B) * a; }
  else if (blend === 1) { R += cr * a; G += cg * a; B += cb * a; }
  else if (blend === 2) { R = max(R, cr * a); G = max(G, cg * a); B = max(B, cb * a); }
  else { R *= 1 - a + cr * 0.003921569 * a; G *= 1 - a + cg * 0.003921569 * a; B *= 1 - a + cb * 0.003921569 * a; }
}
const top = max(R, max(G, B));
if (top > 255) { const q = 255 / top; R *= q; G *= q; B *= q; }
return { r: R, g: G, b: B };`;

const hexToRgb = hex => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The Studio source for a signature pattern, with only the layer kinds it uses. */
export function signatureCode(entry, palette = entry.palette) {
  const used = SIGNATURE_KINDS.filter(kind => entry.layers.some(item => item.kind === kind));
  const kinds = used.map((kind, order) => `${order ? ' else ' : '\n  '}if (kind === ${SIGNATURE_KINDS.indexOf(kind)}) {${KINDS[kind]}\n  }`).join('');
  return `// ${entry.id}: signature pattern. Generated from lib/signaturePatterns.js; the card plays the same numbers.
const PAL = ${JSON.stringify(palette.map(hexToRgb))};
const LAYERS = ${JSON.stringify(entry.layers.map(signatureLayerRow))};${HEAD}${kinds}${TAIL}`;
}
