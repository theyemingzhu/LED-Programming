// Moving points from one view of a flat piece to another.

export const apply = (h, p) => {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
};
export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out;
}

export function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-14) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det);
}

export function solveLinear(rows, n) {
  for (let col = 0; col < n; col += 1) {
    let best = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(rows[r][col]) > Math.abs(rows[best][col])) best = r;
    if (Math.abs(rows[best][col]) < 1e-12) return null;
    [rows[col], rows[best]] = [rows[best], rows[col]];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = rows[r][col] / rows[col][col];
      if (f) for (let c = col; c <= n; c += 1) rows[r][c] -= f * rows[col][c];
    }
  }
  return rows.map((row, i) => row[n] / row[i]);
}

/** Turn, size and place (no mirroring): the best fit from `from` to `to`, as a 3 by 3 matrix. */
export function fitSimilarity(from, to, weights = null) {
  let sw = 0, fx = 0, fy = 0, tx = 0, ty = 0;
  from.forEach((p, i) => { const w = weights ? weights[i] : 1; sw += w; fx += w * p.x; fy += w * p.y; tx += w * to[i].x; ty += w * to[i].y; });
  if (!sw) return null;
  fx /= sw; fy /= sw; tx /= sw; ty /= sw;
  let a = 0, b = 0, d = 0;
  from.forEach((p, i) => {
    const w = weights ? weights[i] : 1;
    const x = p.x - fx, y = p.y - fy, u = to[i].x - tx, v = to[i].y - ty;
    a += w * (x * u + y * v); b += w * (x * v - y * u); d += w * (x * x + y * y);
  });
  if (d < 1e-9) return [1, 0, tx - fx, 0, 1, ty - fy, 0, 0, 1];
  a /= d; b /= d;
  return [a, -b, tx - a * fx + b * fy, b, a, ty - b * fx - a * fy, 0, 0, 1];
}

function normalizer(points) {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p.x, 0) / n, cy = points.reduce((s, p) => s + p.y, 0) / n;
  const spread = points.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / n || 1;
  const k = Math.SQRT2 / spread;
  return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
}

/** A flat piece seen from another place: least squares over all pairs (4 or more). */
export function fitHomography(from, to) {
  if (from.length < 4) return null;
  const A = normalizer(from), B = normalizer(to);
  const m = Array.from({ length: 8 }, () => new Array(9).fill(0));
  from.forEach((raw, i) => {
    const p = apply(A, raw), q = apply(B, to[i]);
    for (const row of [[p.x, p.y, 1, 0, 0, 0, -p.x * q.x, -p.y * q.x, q.x], [0, 0, 0, p.x, p.y, 1, -p.x * q.y, -p.y * q.y, q.y]]) {
      for (let r = 0; r < 8; r += 1) for (let c = 0; c < 9; c += 1) m[r][c] += row[r] * row[c];
    }
  });
  for (let r = 0; r < 8; r += 1) m[r][r] += 1e-9;
  const h = solveLinear(m, 8);
  return h && h.every(Number.isFinite) ? multiply(invert(B), multiply([...h, 1], A)) : null;
}

/** The best view change for pairs of which some are wrong. With few pairs it only turns, sizes and places. */
export function fitView(from, to, tolerance, random = Math.random) {
  const n = from.length;
  if (n < 2) return null;
  const rich = n >= 8;
  const need = rich ? 4 : 2;
  const fit = rich ? fitHomography : fitSimilarity;
  const inliersOf = h => {
    const out = [];
    for (let i = 0; i < n; i += 1) { const p = apply(h, from[i]); if (Math.hypot(p.x - to[i].x, p.y - to[i].y) < tolerance) out.push(i); }
    return out;
  };
  let best = [];
  for (let tries = 0; tries < 300 && best.length < n; tries += 1) {
    const pick = new Set();
    while (pick.size < need) pick.add(Math.floor(random() * n));
    const ids = [...pick];
    const h = fit(ids.map(i => from[i]), ids.map(i => to[i]));
    if (!h) continue;
    const inliers = inliersOf(h);
    if (inliers.length > best.length) best = inliers;
  }
  if (best.length < Math.max(need, Math.min(3, n))) return null;
  let h = null;
  for (let k = 0; k < 3; k += 1) {
    const next = fit(best.map(i => from[i]), best.map(i => to[i]));
    if (!next) break;
    h = next;
    const inliers = inliersOf(h);
    if (inliers.length < need) break;
    best = inliers;
  }
  return h && { h, inliers: best };
}
