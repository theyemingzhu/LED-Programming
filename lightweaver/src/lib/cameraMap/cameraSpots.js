// Finds the spots of light in one picture of the film: where each one is, how strong, and
// its colour. The colour is read beside the core, because the core is usually burnt to white.

export const SPOT_FIELDS = 6; // x, y, strength, red, green, blue (the last three add up to 1)
const MAX_SPOTS = 1200;
const REACH = 8;       // pixels around a spot that belong to it
const WIDE = 14;       // a burnt-out spot is read this far out
const FLOOR = 9;       // of 255: how far a spot must stand out from what is around it

function boxBlur(from, to, scratch, width, height, radius) {
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = from[row] * (radius + 1);
    for (let x = 1; x <= radius; x += 1) sum += from[row + Math.min(width - 1, x)];
    for (let x = 0; x < width; x += 1) {
      scratch[row + x] = sum / span;
      sum += from[row + Math.min(width - 1, x + radius + 1)] - from[row + Math.max(0, x - radius)];
    }
  }
  const sums = new Float32Array(width);
  for (let x = 0; x < width; x += 1) sums[x] = scratch[x] * (radius + 1);
  for (let y = 1; y <= radius; y += 1) { const row = Math.min(height - 1, y) * width; for (let x = 0; x < width; x += 1) sums[x] += scratch[row + x]; }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const next = Math.min(height - 1, y + radius + 1) * width;
    const past = Math.max(0, y - radius) * width;
    for (let x = 0; x < width; x += 1) { to[row + x] = sums[x] / span; sums[x] += scratch[next + x] - scratch[past + x]; }
  }
}

export function createSpotFinder(width, height) {
  const size = width * height;
  const value = new Float32Array(size);
  const near = new Float32Array(size);
  const far = new Float32Array(size);
  const scratch = new Float32Array(size);
  const around = Math.max(12, Math.round(Math.max(width, height) / 45));

  // `rgba` is the picture's bytes. Returns a Float32Array of SPOT_FIELDS numbers for each spot.
  return function findSpots(rgba) {
    for (let i = 0, j = 0; i < size; i += 1, j += 4) value[i] = Math.max(rgba[j], rgba[j + 1], rgba[j + 2]);
    boxBlur(value, near, scratch, width, height, 2);
    boxBlur(near, near, scratch, width, height, 1);
    boxBlur(value, far, scratch, width, height, around);
    const peaks = [];
    for (let y = 3; y < height - 3; y += 1) {
      for (let x = 3; x < width - 3; x += 1) {
        const i = y * width + x;
        const v = near[i];
        if (v - far[i] < FLOOR || v < 24) continue;
        if (v < near[i - 1] || v <= near[i + 1] || v < near[i - width] || v <= near[i + width]
          || v < near[i - width - 1] || v <= near[i + width + 1] || v < near[i - width + 1] || v <= near[i + width - 1]) continue;
        peaks.push({ x, y, strength: v - far[i] });
      }
    }
    peaks.sort((a, b) => b.strength - a.strength);
    const spots = [];
    for (const peak of peaks.slice(0, MAX_SPOTS * 2)) {
      // Walk to the middle of the light, so a wide burnt-out spot gives one place.
      let { x, y } = peak;
      for (let step = 0; step < 4; step += 1) {
        let sx = 0, sy = 0, sw = 0;
        const x0 = Math.max(0, Math.round(x) - REACH), x1 = Math.min(width - 1, Math.round(x) + REACH);
        const y0 = Math.max(0, Math.round(y) - REACH), y1 = Math.min(height - 1, Math.round(y) + REACH);
        for (let py = y0; py <= y1; py += 1) for (let px = x0; px <= x1; px += 1) {
          if ((px - x) ** 2 + (py - y) ** 2 > REACH * REACH) continue;
          const i = py * width + px;
          const w = Math.max(0, near[i] - far[i]) ** 2;
          sx += w * px; sy += w * py; sw += w;
        }
        if (!sw) break;
        const nx = sx / sw, ny = sy / sw;
        const moved = Math.abs(nx - x) + Math.abs(ny - y);
        x = nx; y = ny;
        if (moved < 0.1) break;
      }
      if (spots.some(spot => (spot.x - x) ** 2 + (spot.y - y) ** 2 < 25)) continue;
      const colour = readColour(rgba, x, y, REACH) || readColour(rgba, x, y, WIDE);
      if (!colour) continue;
      spots.push({ x, y, strength: peak.strength, colour });
      if (spots.length >= MAX_SPOTS) break;
    }
    const out = new Float32Array(spots.length * SPOT_FIELDS);
    spots.forEach((spot, k) => out.set([spot.x, spot.y, spot.strength, ...spot.colour], k * SPOT_FIELDS));
    return out;
  };

  function readColour(rgba, x, y, reach) {
    let r = 0, g = 0, b = 0, total = 0;
    const x0 = Math.max(0, Math.round(x - reach)), x1 = Math.min(width - 1, Math.round(x + reach));
    const y0 = Math.max(0, Math.round(y - reach)), y1 = Math.min(height - 1, Math.round(y + reach));
    for (let py = y0; py <= y1; py += 1) for (let px = x0; px <= x1; px += 1) {
      if ((px - x) ** 2 + (py - y) ** 2 > reach * reach) continue;
      const i = py * width + px;
      if (value[i] >= 250) continue; // burnt to white
      const w = near[i] - far[i];
      if (w <= 2) continue;
      const j = i * 4;
      r += rgba[j] * w; g += rgba[j + 1] * w; b += rgba[j + 2] * w; total += w;
    }
    const sum = r + g + b;
    return total > 120 && sum > 0 ? [r / sum, g / sum, b / sum] : null;
  }
}
