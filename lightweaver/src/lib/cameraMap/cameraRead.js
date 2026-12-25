// Reads a film's spots of light (cameraSpots.js) back into lights: which spot is which light,
// and where it is, on one flat picture of the piece. No pictures are needed here, only spots.

import { HEADER } from './cameraCode.js';
import { SPOT_FIELDS } from './cameraSpots.js';
import { IDENTITY, apply, fitSimilarity, fitView, invert } from './geometry.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const mean3 = list => { const out = [0, 0, 0]; for (const c of list) { out[0] += c[0]; out[1] += c[1]; out[2] += c[2]; } return out.map(v => v / list.length); };
const apart = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function seeded() {
  let s = 12345;
  return () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

// The dark moments come at an even pace, so they are found all at once and then each a little better.
export function findRounds(frames, plan) {
  if (frames.length < 8) return [];
  const light = frames.map(frame => { let sum = 0; for (let i = 2; i < frame.spots.length; i += SPOT_FIELDS) sum += frame.spots[i]; return sum; });
  const start = frames[0].t, end = frames[frames.length - 1].t;
  const at = t => { let lo = 0, hi = frames.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (frames[mid].t < t) lo = mid + 1; else hi = mid; } return lo; };
  const before = new Float64Array(frames.length + 1);
  light.forEach((v, i) => { before[i + 1] = before[i] + v; });
  const level = (a, b) => { const i = at(a), j = at(b); return j > i ? { sum: before[j] - before[i], n: j - i } : { sum: 0, n: 0 }; };
  const period = plan.roundSeconds;
  let best = null;
  for (let phase = 0; phase < period; phase += 0.02) {
    let sum = 0, n = 0;
    for (let t = start - period + phase; t < end; t += period) { const part = level(t + 0.08, t + plan.gap - 0.08); sum += part.sum; n += part.n; }
    if (n && (!best || sum / n < best.dark)) best = { phase, dark: sum / n };
  }
  const usual = before[frames.length] / frames.length;
  if (!best || best.dark > usual * 0.6) return [];
  const rounds = [];
  for (let t = start - period + best.phase; t < end; t += period) {
    let from = t, least = Infinity;
    for (let shift = -0.4; shift <= 0.4001; shift += 0.02) {
      const part = level(t + shift + 0.05, t + shift + plan.gap - 0.05);
      const dark = part.n ? part.sum / part.n + usual * 0.1 * Math.abs(shift) : Infinity;
      if (dark < least) { least = dark; from = t + shift; }
    }
    const a = at(from + plan.gap - 0.12), b = at(from + period + 0.1);
    // A round cut off by the start or the end of the film still counts when most of it is there.
    if (b - a >= 8 && Math.min(end, from + period) - Math.max(start, from + plan.gap) > (period - plan.gap) * 0.7) rounds.push({ begin: from + plan.gap, frames: frames.slice(a, b) });
  }
  return rounds;
}

const spotAt = (spots, k) => { const i = k * SPOT_FIELDS; return { x: spots[i], y: spots[i + 1], strength: spots[i + 2], colour: [spots[i + 3], spots[i + 4], spots[i + 5]] }; };

// Holds one round steady: follows how the camera moved from picture to picture on the lights
// themselves, and gathers what each light did. Every place is given as in the round's first picture.
export function followRound(frames, scale) {
  const lights = [];
  let view = IDENTITY; // from the round's own picture to the current one
  const wide = 90 * scale;
  let used = 0;
  for (const frame of frames) {
    const n = frame.spots.length / SPOT_FIELDS;
    if (n < 2) continue;
    const spots = Array.from({ length: n }, (_, k) => spotAt(frame.spots, k));
    if (lights.length) {
      const strong = lights.filter(light => light.seen.length >= Math.min(3, used * 0.3));
      const expected = strong.map(light => apply(view, light));
      // The shift most lights agree on, preferring a small one.
      const bin = 6 * scale;
      const votes = new Map();
      for (const e of expected) for (const s of spots) {
        const dx = s.x - e.x, dy = s.y - e.y;
        if (Math.abs(dx) > wide || Math.abs(dy) > wide) continue;
        const key = `${Math.round(dx / bin)},${Math.round(dy / bin)}`;
        votes.set(key, (votes.get(key) || 0) + 1);
      }
      let shift = null, top = 0;
      for (const key of votes.keys()) {
        const [bx, by] = key.split(',').map(Number);
        let count = 0;
        for (let ox = -1; ox <= 1; ox += 1) for (let oy = -1; oy <= 1; oy += 1) count += (votes.get(`${bx + ox},${by + oy}`) || 0) * (ox || oy ? 0.5 : 1);
        const score = count * Math.exp(-((bx * bin) ** 2 + (by * bin) ** 2) / (2 * (45 * scale) ** 2));
        if (score > top) { top = score; shift = { x: bx * bin, y: by * bin }; }
      }
      if (!shift) continue;
      let next = [1, 0, shift.x, 0, 1, shift.y, 0, 0, 1];
      let current = strong.map((light, i) => ({ light, p: { x: expected[i].x + shift.x, y: expected[i].y + shift.y } }));
      let fitted = null;
      for (const reach of [12, 8, 5]) {
        const from = [], to = [];
        for (const { light, p } of current) {
          let near = null, d = (reach * scale) ** 2;
          for (const s of spots) { const q = (s.x - p.x) ** 2 + (s.y - p.y) ** 2; if (q < d) { d = q; near = s; } }
          if (near) { from.push(light); to.push(near); }
        }
        if (from.length < 2) break;
        next = from.length >= 3 ? fitSimilarity(from, to) : null;
        if (!next) break;
        fitted = next;
        current = strong.map(light => ({ light, p: apply(next, light) }));
      }
      if (!fitted) continue;
      const size = Math.hypot(fitted[0], fitted[3]);
      if (size < 0.8 || size > 1.25) continue;
      view = fitted;
    }
    const back = invert(view);
    for (const spot of spots) {
      const home = apply(back, spot);
      let near = null, d = (7 * scale) ** 2;
      for (const light of lights) { const q = (light.x - home.x) ** 2 + (light.y - home.y) ** 2; if (q < d) { d = q; near = light; } }
      if (!near) { near = { x: home.x, y: home.y, seen: [], strength: 0 }; lights.push(near); }
      if (near.seen.length && near.seen[near.seen.length - 1].t === frame.t) continue;
      const weight = 1 / Math.min(40, near.seen.length + 1);
      near.x += (home.x - near.x) * weight;
      near.y += (home.y - near.y) * weight;
      near.strength += (spot.strength - near.strength) * weight;
      near.seen.push({ t: frame.t, colour: spot.colour });
    }
    used += 1;
  }
  return lights.filter(light => light.seen.length >= Math.max(5, used * 0.3));
}

// When each beat really came, from how much all lights change together at each picture.
function findBeats(lights, begin, plan) {
  const step = 0.02;
  const length = Math.ceil((plan.beats + 2) * plan.beat / step);
  const change = new Float64Array(length + 1);
  for (const light of lights) for (let i = 1; i < light.seen.length; i += 1) {
    const a = light.seen[i - 1], b = light.seen[i];
    if (b.t - a.t > plan.beat) continue;
    const slot = Math.round(((a.t + b.t) / 2 - begin) / step);
    if (slot >= 0 && slot <= length) change[slot] += Math.min(0.2, apart(a.colour, b.colour));
  }
  const smooth = change.map((_, i) => { let s = 0; for (let k = -3; k <= 3; k += 1) s += (change[i + k] || 0) * (4 - Math.abs(k)); return s; });
  const top = Math.max(...smooth, 1e-9);
  // One lag for the round, then a small lag of its own for each beat.
  const read = t => smooth[Math.round((t - begin) / step)] || 0;
  let lag = 0, best = -1;
  for (let d = -plan.beat / 2; d <= plan.beat / 2; d += step) {
    let sum = 0;
    for (let k = 1; k < plan.beats; k += 1) sum += read(begin + d + k * plan.beat);
    sum *= 1 - 0.15 * Math.abs(d);
    if (sum > best) { best = sum; lag = d; }
  }
  const beats = [begin + lag];
  for (let k = 1; k < plan.beats; k += 1) {
    const usual = begin + lag + k * plan.beat;
    let at = usual, score = -Infinity;
    for (let d = -plan.beat * 0.45; d <= plan.beat * 0.45; d += step) {
      const value = read(usual + d) / top - (d / (plan.beat * 0.4)) ** 2 * 0.5;
      if (value > score && usual + d > beats[k - 1] + plan.beat * 0.3) { score = value; at = usual + d; }
    }
    beats.push(at);
  }
  beats.push(beats[plan.beats - 1] + plan.beat);
  return beats;
}

const SPREAD = 0.1; // how far a colour usually sits from the one it was taught
const LEAST = Math.log(0.03);

function readWord(light, beats, plan, usual, lag, allowed) {
  const means = [];
  for (let k = 0; k < plan.beats; k += 1) {
    const from = beats[k] + lag + 0.05, to = beats[k + 1] + lag - 0.03;
    const seen = light.seen.filter(item => item.t >= from && item.t <= to);
    means.push(seen.length ? mean3(seen.map(item => item.colour)) : null);
  }
  const taught = HEADER.map((colour, k) => (means[k] && apart(means[k], usual[colour]) < 0.12 ? means[k].map((v, i) => v * 0.7 + usual[colour][i] * 0.3) : usual[colour]));
  const logs = means.slice(HEADER.length).map(colour => {
    if (!colour) return null;
    const near = taught.map(ref => Math.exp(-apart(colour, ref) / (2 * SPREAD * SPREAD)) + 1e-6);
    const total = near[0] + near[1] + near[2];
    return near.map(v => Math.max(LEAST, Math.log(v / total)));
  });
  const known = logs.filter(Boolean).length;
  if (known < plan.words[0].length * 0.6) return null;
  let best = -Infinity, second = -Infinity, index = -1;
  for (let i = 0; i < plan.count; i += 1) {
    if (allowed && !allowed[i]) continue;
    const word = plan.words[i];
    let score = 0;
    for (let k = 0; k < logs.length; k += 1) score += logs[k] ? logs[k][word[k]] : 0;
    if (score > best) { second = best; best = score; index = i; } else if (score > second) second = score;
  }
  if (index < 0) return null;
  return { index, score: best / known, margin: Math.min(20, best - second), known };
}

const LAGS = [0, 0.04, 0.08, 0.13, 0.18, 0.24];

function readAt(lights, begin, plan) {
  const beats = findBeats(lights, begin, plan);
  // How red, green and blue look in this film: what most lights showed when all played the same.
  const usual = HEADER.map((_, k) => {
    const all = lights.map(light => light.seen.filter(item => item.t > beats[k] + 0.06 && item.t < beats[k + 1] - 0.04)).filter(seen => seen.length).map(seen => mean3(seen.map(item => item.colour)));
    return all.length ? [0, 1, 2].map(i => median(all.map(c => c[i]))) : null;
  });
  if (usual.some(colour => !colour) || Math.min(apart(usual[0], usual[1]), apart(usual[1], usual[2]), apart(usual[0], usual[2])) < 0.01) return { found: [], turn: -1 };
  // A long chain reaches the card in parts, so its later lights change a little after the first.
  const lags = plan.count > 300 ? LAGS : LAGS.slice(0, 2);
  const readAll = (allowed, needMargin) => lights.map(light => {
    let best = null;
    for (const lag of lags) {
      const word = readWord(light, beats, plan, usual, lag, allowed);
      if (word && (!best || word.score > best.score + 0.02)) best = word;
    }
    return best && best.score > -0.9 && best.margin > needMargin ? { ...best, x: light.x, y: light.y, strength: light.strength } : null;
  }).filter(Boolean);
  const first = readAll(null, 3);
  // The lights that answered say which round this was; then only that round's lights are possible.
  let turn = -1, most = 0;
  plan.rounds.forEach((lit, r) => { const hits = first.reduce((sum, item) => sum + (lit[item.index] ? 1 : -1), 0); if (hits > most) { most = hits; turn = r; } });
  return turn >= 0 && most >= Math.max(2, first.length * 0.5) ? { found: readAll(plan.rounds[turn], 1.5), turn } : { found: [], turn: -1 };
}

// A lamp, a window or a glint holds one colour; every light of the piece keeps changing.
function changes({ seen }) {
  const usual = [0, 1, 2].map(i => median(seen.map(item => item.colour[i])));
  return seen.filter(item => apart(item.colour, usual) > 0.02).length > seen.length * 0.25;
}

export function readRound(round, plan, scale) {
  const lights = followRound(round.frames, scale).filter(changes);
  let best = { found: [], turn: -1 };
  if (lights.length < 2) return { lights, ...best };
  // Every beat looks like the next, so the count can start one beat early or late. Only the
  // right start gives real words.
  for (const early of [0, -1, 1]) {
    const read = readAt(lights, round.begin + early * plan.beat, plan);
    if (read.found.length > best.found.length) best = read;
    if (best.turn >= 0 && best.found.length > plan.rounds[best.turn].reduce((sum, on) => sum + on, 0) * 0.5) break;
  }
  return { at: round.frames[0].t, lights, ...best };
}

// Two spots with the same word are the light and a reflection of it; both are kept for now.
const strongest = found => { const by = new Map(); for (const item of found) { const old = by.get(item.index); if (!old || item.strength * item.margin > old.strength * old.margin) by.set(item.index, item); } return by; };

/**
 * `film` is { width, height, frames: [{ t, spots }] }. Returns { places, rounds, at } where
 * places[light] is a list of { x, y, weight, times } in the film's picture at `at` seconds, the likeliest first.
 */
export function readFilm(film, plan) {
  const scale = clamp(Math.max(film.width, film.height) / 1280, 0.4, 2);
  const parts = findRounds(film.frames, plan).map(round => readRound(round, plan, scale)).filter(round => round.found.length >= 2);
  const places = Array.from({ length: plan.count }, () => []);
  if (!parts.length) return { places, rounds: 0, at: null };
  const random = seeded();
  parts.forEach(part => { part.best = strongest(part.found); });
  const base = parts.reduce((a, b) => (b.best.size > a.best.size ? b : a));
  base.h = IDENTITY;
  const where = new Map([...base.best].map(([index, item]) => [index, { x: item.x, y: item.y }]));
  const near = 9 * scale;
  const waiting = new Set(parts.filter(part => part !== base));
  while (waiting.size) {
    const next = [...waiting].map(part => ({ part, shared: [...part.best.keys()].filter(index => where.has(index)) })).sort((a, b) => b.shared.length - a.shared.length)[0];
    waiting.delete(next.part);
    const fit = fitView(next.shared.map(index => next.part.best.get(index)), next.shared.map(index => where.get(index)), near, random);
    if (!fit) continue;
    next.part.h = fit.h;
    for (const [index, item] of next.part.best) if (!where.has(index)) where.set(index, apply(fit.h, item));
  }
  const joined = parts.filter(part => part.h);
  let groups = null;
  for (let pass = 0; pass < 4; pass += 1) {
    groups = new Map();
    for (const part of joined) for (const item of part.found) {
      const p = apply(part.h, item);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const weight = item.margin * Math.sqrt(Math.max(1, item.strength));
      const list = groups.get(item.index) || groups.set(item.index, []).get(item.index);
      const same = list.find(place => Math.hypot(place.x / place.weight - p.x, place.y / place.weight - p.y) < near);
      if (same) { same.x += p.x * weight; same.y += p.y * weight; same.weight += weight; same.times += 1; } else list.push({ x: p.x * weight, y: p.y * weight, weight, times: 1 });
    }
    where.clear();
    for (const [index, list] of groups) {
      list.sort((a, b) => b.weight - a.weight);
      where.set(index, { x: list[0].x / list[0].weight, y: list[0].y / list[0].weight });
    }
    if (pass < 3) for (const part of joined) {
      const shared = [...part.best.keys()].filter(index => (groups.get(index)?.[0]?.times || 0) > 1);
      const fit = fitView(shared.map(index => part.best.get(index)), shared.map(index => where.get(index)), near, random);
      if (fit && shared.length >= 4) part.h = fit.h;
    }
  }
  for (const [index, list] of groups) places[index] = list.slice(0, 3).map(place => ({ x: place.x / place.weight, y: place.y / place.weight, weight: place.weight, times: place.times }));
  return { places, rounds: joined.length, at: base.at };
}
