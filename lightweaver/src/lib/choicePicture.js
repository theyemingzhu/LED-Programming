// The small moving picture on a Flow, Feel or Sound card.
//
// Each card shows what its choice does on one small made-up piece: a spine,
// eight ribs and a ring, about 150 lights. A frame is a pure function of the
// choice and the time, so the pictures can be tested and never drift.
//
// These are teaching pictures, not the engine. Their times are shortened so a
// slow breath can be seen in a few seconds; the real times are in swatchFeel.js
// and soundMotion.js.

const TAU = Math.PI * 2;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const frac = value => value - Math.floor(value);
const mix = (a, b, amount) => a + (b - a) * amount;
const smooth = (edge0, edge1, value) => {
  const x = clamp((value - edge0) / (edge1 - edge0 || 1e-6));
  return x * x * (3 - 2 * x);
};
const hash = (a, b) => frac(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);

// The line a "drawn path" card follows, q from 0 to 1.
export const pathPoint = q => ({ x: -0.7 + 1.4 * q, y: 0.55 - 1.1 * q + 0.24 * Math.sin(q * TAU) });

function buildMotif() {
  const strips = [];
  strips.push(Array.from({ length: 19 }, (_, i) => {
    const u = i / 18;
    return { x: 0.05 * Math.sin(u * 3.4), y: -0.66 + 1.32 * u };
  }));
  for (let rib = 0; rib < 4; rib++) {
    const y0 = -0.45 + rib * 0.3;
    const reach = [0.5, 0.62, 0.62, 0.5][rib];
    for (const side of [1, -1]) {
      strips.push(Array.from({ length: 11 }, (_, i) => {
        const u = i / 10;
        return { x: side * (0.09 + reach * u), y: y0 - 0.11 * Math.sin(u * Math.PI * 1.7) };
      }));
    }
  }
  strips.push(Array.from({ length: 46 }, (_, i) => {
    const angle = (i / 46) * TAU - Math.PI / 2;
    return { x: 0.9 * Math.cos(angle), y: 0.9 * Math.sin(angle) };
  }));
  const points = [];
  strips.forEach((strip, s) => strip.forEach((point, i) => {
    const u = strip.length > 1 ? i / (strip.length - 1) : 0;
    let nearest = 0;
    let best = Infinity;
    for (let step = 0; step <= 32; step++) {
      const on = pathPoint(step / 32);
      const gap = (on.x - point.x) ** 2 + (on.y - point.y) ** 2;
      if (gap < best) { best = gap; nearest = step / 32; }
    }
    points.push({
      x: point.x, y: point.y, u, s,
      wire: (s + u) / strips.length,
      dist: clamp(Math.hypot(point.x, point.y) / 0.9),
      turn: frac(Math.atan2(point.y, point.x) / TAU + 1.25),
      height: (1 - point.y) / 2,
      path: nearest,
    });
  }));
  return Object.freeze(points);
}

export const MOTIF = buildMotif();

// Colors as [r, g, b] from 0 to 255.
const DEFAULT_STOPS = [[12, 58, 150], [30, 127, 224], [53, 195, 232], [226, 244, 255]];
const BLOOM_STOPS = [[255, 96, 20], [255, 44, 190], [128, 70, 255]];
const WHITE = [255, 255, 255];

export function parseColour(text) {
  const value = String(text || '').trim();
  let match = /^#([0-9a-f]{3})$/i.exec(value);
  if (match) return [...match[1]].map(digit => parseInt(digit + digit, 16));
  match = /^#([0-9a-f]{6})/i.exec(value);
  if (match) return [0, 2, 4].map(at => parseInt(match[1].slice(at, at + 2), 16));
  match = /^rgba?\(([^)]+)\)/i.exec(value);
  if (match) {
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) return parts.map(part => clamp(part, 0, 255));
  }
  return null;
}

// The colors a card plays in: the swatch's own when it has two or more that parse.
export function pictureStops(colours) {
  const parsed = (Array.isArray(colours) ? colours : []).map(parseColour).filter(Boolean);
  return parsed.length >= 2 ? parsed : parsed.length === 1 ? [parsed[0].map(part => part * 0.35), parsed[0]] : DEFAULT_STOPS;
}

function ramp(stops, v, wrap = true) {
  const count = stops.length;
  const at = (wrap ? frac(v) : clamp(v, 0, 0.9999)) * (wrap ? count : count - 1);
  const from = stops[Math.floor(at) % count];
  const to = stops[(Math.floor(at) + 1) % count];
  const amount = at - Math.floor(at);
  return [mix(from[0], to[0], amount), mix(from[1], to[1], amount), mix(from[2], to[2], amount)];
}

// Turn a color round the wheel by `degrees`.
function turnHue([r, g, b], degrees) {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const third = 1 / 3;
  const root = Math.sqrt(third);
  const a = cos + (1 - cos) * third;
  const b1 = third * (1 - cos) - root * sin;
  const c = third * (1 - cos) + root * sin;
  return [
    clamp(r * a + g * b1 + b * c, 0, 255),
    clamp(r * c + g * a + b * b1, 0, 255),
    clamp(r * b1 + g * c + b * a, 0, 255),
  ];
}

export const FLOW_KINDS = ['wire', 'straight', 'centre', 'around', 'path'];

function flowPhase(point, id, angle) {
  switch (id) {
    case 'straight': {
      const turn = ((angle || 0) * Math.PI) / 180;
      return ((point.x * Math.cos(turn) + point.y * Math.sin(turn)) / 0.9 + 1) / 2 * 1.15;
    }
    case 'centre': return point.dist * 1.35;
    case 'around': return point.turn;
    case 'path': return point.path * 1.2;
    default: return point.wire * 2;
  }
}

// The made-up music every Sound card hears: a beat, a slow melody and high notes.
export function testMusic(t) {
  const beat = frac(t / 0.62);
  return {
    beat,
    bass: Math.exp(-beat * 5.5),
    mid: clamp(0.45 + 0.4 * Math.sin((TAU * t) / 3.7) + 0.15 * Math.sin((TAU * t) / 1.3)),
    high: (0.5 + 0.5 * Math.sin((TAU * t) / 2.3 + 1)) ** 2,
  };
}

function light(kind, id, point, index, t, stops, angle, music) {
  if (kind === 'flow') {
    const v = frac(flowPhase(point, id, angle) - t * 0.32);
    return { colour: ramp(stops, v), level: 0.12 + 0.88 * (0.5 + 0.5 * Math.cos(TAU * v)) ** 2.2 };
  }
  if (kind === 'feel') {
    const evolve = id === 'evolve';
    const clock = evolve ? t + 3 * Math.sin(t * 0.23) : t;
    // One whole wave on every strip, so the piece as a whole keeps its brightness.
    const v = frac(point.u + point.s * 0.37 - clock * 0.1);
    let colour = ramp(stops, v);
    let level = 0.5 + 0.5 * (0.5 + 0.5 * Math.cos(TAU * v));
    const breath = (low, seconds) => mix(low, 1, 0.5 - 0.5 * Math.cos((TAU * t) / seconds)) ** 1.6;
    if (id === 'breathe' || id === 'breathe-wander') level *= breath(0.7, 4.5);
    if (id === 'deep-breathe') level *= breath(0.45, 7);
    if (id === 'wander' || id === 'breathe-wander') colour = turnHue(colour, t * 26);
    if (evolve) {
      colour = turnHue(colour, 70 * Math.sin(t * 0.17) + 45 * Math.sin(t * 0.31 + 1));
      level *= 0.78 + 0.22 * Math.sin(t * 0.43);
    }
    return { colour, level };
  }
  // Sound
  let colour = ramp(stops, frac(point.wire * 2 - t * 0.06));
  let level = id === 'off' ? 0.5 : 0.26;
  const kick = () => { level += Math.exp(-(((point.dist - music.beat * 1.15) / 0.11) ** 2)) * (1 - music.beat) * 1.1; };
  const bloom = () => {
    const top = clamp(0.2 + 0.75 * music.mid);
    const lit = smooth(top + 0.06, top - 0.06, point.height);
    colour = [0, 1, 2].map(at => mix(colour[at], ramp(BLOOM_STOPS, point.height / top, false)[at], lit));
    level = mix(level, 0.95, lit * 0.8);
  };
  const sparkle = () => {
    const tick = Math.floor(t / 0.11);
    if (hash(index, tick) < 0.03 + 0.1 * music.high) {
      const spark = 1 - frac(t / 0.11);
      colour = [0, 1, 2].map(at => mix(colour[at], WHITE[at], spark));
      level = Math.max(level, spark);
    }
  };
  if (id === 'pulse') {
    const reach = 0.2 + 0.8 * music.bass;
    level += 0.85 * smooth(reach, reach - 0.35, point.dist);
  }
  if (id === 'kick' || id === 'full') kick();
  if (id === 'swell') {
    const top = clamp(0.25 + 0.5 * music.mid + 0.2 * music.bass);
    level = 0.14 + 0.82 * smooth(top + 0.06, top - 0.06, point.height);
  }
  if (id === 'bloom' || id === 'full') bloom();
  if (id === 'sparkle' || id === 'full') sparkle();
  return { colour, level };
}

// One frame: for every light of MOTIF, its color and how bright it is (0 to 1).
// kind is 'flow', 'feel' or 'sound'; id is the choice.
export function choiceFrame(kind, id, t, { stops = DEFAULT_STOPS, angle = 0 } = {}) {
  const music = kind === 'sound' ? testMusic(t) : null;
  return MOTIF.map((point, index) => {
    const lit = light(kind, id, point, index, t, stops, angle, music);
    return { x: point.x, y: point.y, colour: lit.colour, level: clamp(lit.level) };
  });
}

// A moment that shows the choice well when the picture may not move.
export const STILL_MOMENT = Object.freeze({ flow: 1.4, feel: 2.1, sound: 0.12 });
