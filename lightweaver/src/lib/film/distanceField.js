// How far every point is from the nearest cut edge: below 0 inside the wood, above 0 in
// the air. A film reads edges from this instead of from a picture of the wood, so a cut
// stays sharp however close the camera comes. Exact Euclidean distances (Felzenszwalb and
// Huttenlocher), started from the soft edge pixels so edges land between pixels.
const FAR = 1e12;

function pass(grid, offset, stride, length, f, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -FAR; z[1] = FAR;
  for (let q = 0; q < length; q += 1) f[q] = grid[offset + q * stride];
  for (let q = 1; q < length; q += 1) {
    let s;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k += 1;
    v[k] = q; z[k] = s; z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < length; q += 1) {
    while (z[k + 1] < q) k += 1;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

function transform(grid, size) {
  const f = new Float64Array(size); const v = new Uint32Array(size); const z = new Float64Array(size + 1);
  for (let x = 0; x < size; x += 1) pass(grid, x, size, size, f, v, z);
  for (let y = 0; y < size; y += 1) pass(grid, y * size, 1, size, f, v, z);
}

/** `coverage` is how much wood each pixel holds, 0..255, every `stride`th value. `unit` is the size of a pixel. */
export function distanceField(coverage, size, unit = 1, stride = 1) {
  const outer = new Float64Array(size * size);
  const inner = new Float64Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    const a = coverage[i * stride] / 255;
    if (a >= 1) { outer[i] = 0; inner[i] = FAR; }
    else if (a <= 0) { outer[i] = FAR; inner[i] = 0; }
    else {
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }
  transform(outer, size);
  transform(inner, size);
  const out = new Float32Array(size * size);
  const most = size * 2;
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(-most, Math.min(most, Math.sqrt(outer[i]) - Math.sqrt(inner[i]))) * unit;
  return out;
}
