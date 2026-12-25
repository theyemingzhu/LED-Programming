// From places in a film to a layout: drops the false ones, straightens the angle the piece was
// filmed from, gives it its true size and fills in the lights the camera could not see.
//
// All of it rests on one fact: the lights on a strip sit an even distance apart, and that
// distance is known from the strip (60 lights a metre are 16.7 mm apart).

import { IDENTITY, apply, fitSimilarity, invert, multiply } from './geometry.js';

const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const between = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// How far apart two lights of one strip can be, `steps` lights on, before the strip must have been cut there.
const reach = (steps, pitch) => pitch * (steps * 1.25 + 0.8);

const LOOK_BACK = 14;
const JUMP = 2.5; // what a jump costs, in "a light seen once"

// The likeliest row of places along one strip. A false place needs two jumps, so it loses; a real cut needs one.
function chain(options, pitch) {
  const best = options.map(list => list.map(() => null));
  let end = null;
  options.forEach((list, i) => list.forEach((place, c) => {
    const worth = (place.times > 1 ? 1.6 : 1) * (c ? 0.8 : 1);
    let top = { score: worth, from: null };
    for (let j = i - 1; j >= Math.max(0, i - LOOK_BACK); j -= 1) options[j].forEach((other, d) => {
      const far = between(place, other) / reach(i - j, pitch);
      const score = best[j][d].score + worth - (far <= 1 ? 0.15 * (far > 0.9 ? 1 : 0) : Math.min(JUMP, 0.8 + far));
      if (score > top.score) top = { score, from: [j, d] };
    });
    best[i][c] = top;
    if (!end || top.score > end.score) end = { score: top.score, at: [i, c] };
  }));
  const kept = options.map(() => null);
  for (let at = end?.at; at; at = best[at[0]][at[1]].from) kept[at[0]] = options[at[0]][at[1]];
  return kept;
}

const rotation = (tiltX, tiltY) => {
  const [a, b, c, d] = [Math.cos(tiltX), Math.sin(tiltX), Math.cos(tiltY), Math.sin(tiltY)];
  return [c, 0, d, b * d, a, -b * c, -a * d, b, a * c];
};

/** The view as if the camera had stood straight in front of the piece. */
function straightView({ width, height }, [tiltX, tiltY, zoom]) {
  const f = Math.max(width, height) * 0.8 * Math.exp(zoom);
  const r = rotation(tiltX, tiltY);
  const cx = width / 2, cy = height / 2;
  // p -> f * R * ((p - centre) / f, 1)
  return [
    r[0], r[1], r[2] * f - r[0] * cx - r[1] * cy,
    r[3], r[4], r[5] * f - r[3] * cx - r[4] * cy,
    r[6] / f, r[7] / f, r[8] - (r[6] * cx + r[7] * cy) / f,
  ];
}

const inFront = (h, p) => h[6] * p.x + h[7] * p.y + h[8] > 0.15;

// The angle at which the lights come out most evenly spaced.
function findAngle(strips, size) {
  const links = [];
  for (const { kept, pitch } of strips) for (let i = 0; i < kept.length; i += 1) for (const step of [1, 2, 4]) {
    if (kept[i] && kept[i + step] && between(kept[i], kept[i + step]) > 0) links.push([kept[i], kept[i + step], pitch * step]);
  }
  if (links.length < 12) return [0, 0, 0];
  const cost = view => {
    const h = straightView(size, view);
    const logs = [];
    for (const [a, b, pitch] of links) {
      if (!inFront(h, a) || !inFront(h, b)) return Infinity;
      logs.push(Math.log(between(apply(h, a), apply(h, b)) / pitch));
    }
    const middle = median(logs);
    let sum = 0;
    for (const v of logs) { const e = (v - middle) / 0.12; sum += Math.log(1 + e * e); }
    // With little to go on, straight ahead and an ordinary lens are the better guess.
    return sum / logs.length + 0.02 * (view[0] ** 2 + view[1] ** 2) + 0.15 * view[2] ** 2;
  };
  let best = [0, 0, 0], least = cost(best);
  const attempt = view => { const c = cost(view); if (c < least - 1e-9) { least = c; best = view; return true; } return false; };
  for (let x = -0.7; x <= 0.71; x += 0.2) for (let y = -0.7; y <= 0.71; y += 0.2) attempt([x, y, 0]);
  for (let step = 0.1; step > 0.002; step /= 2) {
    for (let tries = 0, moved = true; moved && tries < 12; tries += 1) {
      moved = false;
      for (let i = 0; i < 3; i += 1) for (const way of [step, -step]) { const next = [...best]; next[i] += way * (i === 2 ? 2 : 1); if (Math.abs(next[i]) < 1) moved = attempt(next) || moved; }
    }
  }
  return best;
}

// Which way the strip runs at light `i`, looking `way` (-1 back, 1 on) for a neighbour.
function heading(points, breaks, i, way) {
  for (let step = 3; step >= 1; step -= 1) {
    let whole = true;
    for (let k = 1; k <= step; k += 1) if (!points[i + k * way] || breaks.has(way > 0 ? i + k - 1 : i - k)) { whole = false; break; }
    if (!whole) continue;
    const other = points[i + step * way];
    const d = between(points[i], other);
    if (d > 0) return { x: (points[i].x - other.x) * way * -1 / d, y: (points[i].y - other.y) * way * -1 / d };
  }
  return null;
}

// Fills the lights nobody saw, following the curve of the strip on both sides.
function fill(kept, pitch) {
  const points = kept.map(p => (p ? { x: p.x, y: p.y, found: true } : null));
  const breaks = new Set(); // light k: the strip was cut between k and k + 1
  const seen = points.flatMap((p, i) => (p ? [i] : []));
  if (!seen.length) return { points, breaks };
  for (let s = 1; s < seen.length; s += 1) {
    const a = seen[s - 1], b = seen[s];
    if (between(points[a], points[b]) > reach(b - a, pitch)) breaks.add(a + Math.floor((b - a - 1) / 2));
  }
  const put = (i, x, y) => { points[i] = { x, y, found: false }; };
  const on = (from, to, way) => { // carry straight on
    const dir = heading(points, breaks, from, -way);
    for (let i = from + way, k = 1; way > 0 ? i <= to : i >= to; i += way, k += 1) put(i, points[from].x + (dir ? dir.x * way * k * pitch : 0), points[from].y + (dir ? dir.y * way * k * pitch : 0));
  };
  const gaps = [];
  for (let s = 1; s < seen.length; s += 1) if (seen[s] - seen[s - 1] > 1) gaps.push([seen[s - 1], seen[s]]);
  // The headings are read before anything is filled in, so a guess never steers another guess.
  const curves = gaps.map(([a, b]) => ({ a, b, out: heading(points, breaks, a, -1), into: heading(points, breaks, b, 1) }));
  for (const { a, b, out, into } of curves) {
    let cut = -1;
    for (let k = a; k < b; k += 1) if (breaks.has(k)) cut = k;
    if (cut >= 0) { on(a, cut, 1); on(b, cut + 1, -1); continue; }
    const A = points[a], B = points[b], n = b - a, d = between(A, B) || 1;
    const line = { x: (B.x - A.x) / d, y: (B.y - A.y) / d };
    const u = out || line, v = into || line, long = Math.max(d, n * pitch);
    for (let i = 1; i < n; i += 1) {
      const t = i / n, t2 = t * t, t3 = t2 * t;
      const [h0, h1, h2, h3] = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2];
      put(a + i, h0 * A.x + h1 * long * u.x + h2 * B.x + h3 * long * v.x, h0 * A.y + h1 * long * u.y + h2 * B.y + h3 * long * v.y);
    }
  }
  if (seen[0] > 0) on(seen[0], 0, -1);
  if (seen[seen.length - 1] < points.length - 1) on(seen[seen.length - 1], points.length - 1, 1);
  return { points, breaks };
}

// Settles every light to an even distance from its neighbours while staying where it was seen.
function settle(points, breaks, pitch) {
  const now = points.map(p => ({ ...p }));
  for (let round = 0; round < 80; round += 1) {
    now.forEach((p, i) => { const pull = points[i].found ? 0.12 : 0.01; p.x += (points[i].x - p.x) * pull; p.y += (points[i].y - p.y) * pull; });
    // Lights nobody saw lie on the smoothest line between the others.
    for (let i = 1; i < now.length - 1; i += 1) if (!points[i].found && !breaks.has(i - 1) && !breaks.has(i)) {
      now[i].x += ((now[i - 1].x + now[i + 1].x) / 2 - now[i].x) * 0.12;
      now[i].y += ((now[i - 1].y + now[i + 1].y) / 2 - now[i].y) * 0.12;
    }
    for (let k = 1; k < now.length; k += 1) {
      const i = round % 2 ? now.length - k : k;
      if (breaks.has(i - 1)) continue;
      const a = now[i - 1], b = now[i], d = between(a, b);
      if (d < 1e-6) continue;
      // Of a seen and a guessed light, the guess gives way.
      const give = points[i - 1].found === points[i].found ? 0.5 : points[i].found ? 0.9 : 0.1;
      const push = (d - pitch) / d * 0.7;
      const x = (b.x - a.x) * push, y = (b.y - a.y) * push;
      a.x += x * give; a.y += y * give; b.x -= x * (1 - give); b.y -= y * (1 - give);
    }
  }
  return now;
}

/**
 * `places` and `size` come from the film (readFilm). `strips` is [{ id, lights, pitch }]: the light
 * numbers in the order they sit on the strip, and how far apart they are in the layout's own units.
 * Returns { strips: [{ id, points: [{ x, y, found }], breaks: [light, …] }], found, total, angle, onFilm }.
 * `onFilm` is the 3 by 3 matrix that takes a point back to the film's picture.
 * The points are at true size, seen from straight in front, around 0, 0. A strip nobody saw has no points.
 */
export function fitPlaces(places, strips, size) {
  const rows = strips.map(strip => ({ ...strip, options: strip.lights.map(light => places[light] || []) }));
  // How many film pixels one layout unit is, from neighbours that were both seen.
  const sizeOf = pick => {
    const all = rows.flatMap(row => row.options.slice(1).flatMap((list, i) => {
      const a = pick(row, i), b = pick(row, i + 1);
      return a && b ? [between(a, b) / row.pitch] : [];
    }));
    return median(all);
  };
  const first = sizeOf((row, i) => row.options[i][0]);
  const total = strips.reduce((sum, strip) => sum + strip.lights.length, 0);
  if (!(first > 0)) return { strips: strips.map(({ id }) => ({ id, points: [], breaks: [] })), found: 0, total, angle: 0, onFilm: IDENTITY };
  rows.forEach(row => { row.kept = chain(row.options, row.pitch * first); });
  const view = findAngle(rows, size);
  const h = straightView(size, view);
  rows.forEach(row => { row.options = row.options.map(list => list.filter(p => inFront(h, p)).map(p => ({ ...p, ...apply(h, p) }))); });
  const second = sizeOf((row, i) => row.options[i][0]) || first;
  rows.forEach(row => {
    row.options = row.options.map(list => list.map(p => ({ ...p, x: p.x / second, y: p.y / second })));
    row.kept = chain(row.options, row.pitch);
  });
  // The size once more, on the lights that were kept: it carries the whole piece.
  const scale = median(rows.flatMap(({ kept, pitch }) => kept.flatMap((p, i) => (p && kept[i + 1] ? [between(p, kept[i + 1]) / pitch] : [])))) || 1;
  const seen = rows.flatMap(row => row.kept.filter(Boolean));
  const middle = { x: (Math.min(...seen.map(p => p.x)) + Math.max(...seen.map(p => p.x))) / 2, y: (Math.min(...seen.map(p => p.y)) + Math.max(...seen.map(p => p.y))) / 2 };
  const k = second * scale;
  return {
    onFilm: multiply(invert(h), [k, 0, middle.x * second, 0, k, middle.y * second, 0, 0, 1]),
    strips: rows.map(({ id, kept, pitch }) => {
      if (kept.filter(Boolean).length < 2) return { id, points: [], breaks: [] };
      const { points, breaks } = fill(kept.map(p => p && { x: (p.x - middle.x) / scale, y: (p.y - middle.y) / scale }), pitch);
      return { id, points: settle(points, breaks, pitch), breaks: [...breaks] };
    }),
    found: seen.length, total,
    angle: Math.round(Math.acos(Math.cos(view[0]) * Math.cos(view[1])) * 180 / Math.PI),
  };
}

const mirrored = p => ({ ...p, x: -p.x });

/**
 * Where the found lights go in the layout. When the strips already lie on the artwork in about
 * this shape, they are laid over it (also when the piece was filmed from the back); if not, they
 * go around `centre` the way up they were filmed. `now` is { stripId: [{ x, y }] }.
 */
export function placeFit(fit, now, centre, { fromBack = false } = {}) {
  const pairs = fit.strips.flatMap(({ id, points }) => points.flatMap((p, i) => (p.found && now[id]?.[i] ? [[p, now[id][i]]] : [])));
  const spread = pairs.length ? median(pairs.map(([, to]) => between(to, pairs[0][1]))) : 0;
  let best = null;
  if (pairs.length >= 8 && spread > 0) for (const flip of [false, true]) {
    let use = pairs.map(([p, to]) => [flip ? mirrored(p) : p, to]);
    let h = null;
    for (let pass = 0; pass < 4; pass += 1) {
      h = fitSimilarity(use.map(([p]) => p), use.map(([, to]) => to));
      const off = pairs.map(([p, to]) => between(apply(h, flip ? mirrored(p) : p), to));
      const limit = Math.max(median(off) * 2, 1e-6);
      use = pairs.filter((_, i) => off[i] <= limit).map(([p, to]) => [flip ? mirrored(p) : p, to]);
      // Every light counts: one long straight part would also fit turned over.
      const score = off.reduce((sum, v) => sum + Math.min(v, spread * 0.4), 0) / off.length;
      if (!best || score < best.off * (flip && !best.flip ? 0.8 : 1)) best = { off: score, h, flip };
    }
  }
  const onArtwork = Boolean(best) && best.off < spread * 0.1;
  const flip = onArtwork ? best.flip : fromBack;
  const move = onArtwork ? p => ({ ...p, ...apply(best.h, p) }) : p => ({ ...p, x: p.x + centre.x, y: p.y + centre.y });
  return { onArtwork, flip, strips: fit.strips.map(strip => ({ ...strip, points: strip.points.map(p => move(flip ? mirrored(p) : p)) })) };
}

const n2 = v => Math.round(v * 100) / 100;

// Leaves out the points of a line that hardly bend it, so a straight run is one straight line.
function plain(line, slack) {
  if (line.length < 3) return line;
  const a = line[0], b = line[line.length - 1], d = between(a, b) || 1e-9;
  let far = slack, at = 0;
  for (let i = 1; i < line.length - 1; i += 1) {
    const p = line[i];
    const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (d * d);
    const t = Math.min(1, Math.max(0, along));
    const off = Math.hypot(p.x - a.x - (b.x - a.x) * t, p.y - a.y - (b.y - a.y) * t);
    if (off > far) { far = off; at = i; }
  }
  return at ? [...plain(line.slice(0, at + 1), slack).slice(0, -1), ...plain(line.slice(at), slack)] : [a, b];
}

/** The drawn line through a strip's lights. Its lights, spread evenly along it, land where they were found. */
export function pathThrough(points, breaks) {
  const parts = [];
  const slack = median(points.slice(1).map((p, i) => between(p, points[i]))) * 0.06;
  let from = 0;
  for (const cut of [...breaks, points.length - 1]) { parts.push(points.slice(from, cut + 1)); from = cut + 1; }
  // At a cut the line runs on half a step on both sides, which keeps the count along it right.
  const beyond = (a, b) => ({ x: a.x + (a.x - b.x) / 2, y: a.y + (a.y - b.y) / 2 });
  return parts.filter(part => part.length).map((part, i) => {
    const line = [...part];
    const step = part.length > 1 ? null : { x: part[0].x + 1, y: part[0].y };
    if (i > 0) line.unshift(beyond(part[0], step || part[1]));
    if (i < parts.length - 1) line.push(beyond(part[part.length - 1], step || part[part.length - 2]));
    return plain(line, slack).map((p, k) => `${k ? 'L' : 'M'}${n2(p.x)} ${n2(p.y)}`).join(' ');
  }).join(' ');
}
