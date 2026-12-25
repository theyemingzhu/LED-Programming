// The piece as carved wood: walnut in front, the lights shining through the channels
// cut along the strips. Patterns' large picture and its tiles are drawn with this.
// It only draws. The colours come from the pattern renderer, light by light, so what
// it shows is what the lights play.

const TAU = Math.PI * 2;
const GLOW = 160;            // the soft light is added up on a small square
const GLOW_PIECE = 100;      // of which the piece takes this much
const MAX_STEPS = 12;        // pieces of line between two lights
const CORNER = Math.cos(Math.PI / 3);

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = values => (values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : 0);

// Lights in wiring order, cut where the wire jumps to another shape. The step between
// neighbours is judged against the lights around it, because one piece can hold a dense
// strip and a sparse one.
function runsOf(leds) {
  const gaps = leds.slice(1).map((led, i) => distance(leds[i], led));
  const usual = middle(gaps.filter(gap => gap > 0));
  const runs = [];
  let run = [];
  leds.forEach((led, i) => {
    const gap = i ? gaps[i - 1] : 0;
    const near = middle(gaps.slice(Math.max(0, i - 6), i + 5).filter(value => value > 0)) || usual;
    if (run.length && gap > Math.max(near, usual * 0.5) * 2.4) { runs.push(run); run = []; }
    run.push({ x: led.x, y: led.y, i });
  });
  if (run.length) runs.push(run);
  return runs.map(points => {
    const pitch = middle(points.slice(1).map((point, i) => distance(points[i], point)).filter(gap => gap > 0));
    const closed = points.length > 5 && distance(points[0], points[points.length - 1]) < pitch * 1.8;
    return { points, pitch, closed };
  });
}

// A smooth line through the lights that still turns sharply at a corner.
function smooth({ points, closed }, steps) {
  const n = points.length;
  const at = i => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  const tangent = i => {
    const [before, here, after] = [at(i - 1), at(i), at(i + 1)];
    const [ax, ay, bx, by] = [here.x - before.x, here.y - before.y, after.x - here.x, after.y - here.y];
    const size = Math.hypot(ax, ay) * Math.hypot(bx, by);
    return !size || (ax * bx + ay * by) / size < CORNER ? [0, 0] : [(ax + bx) / 2, (ay + by) / 2];
  };
  const line = [];
  for (let k = 0; k < (closed ? n : n - 1); k += 1) {
    const [a, b, [tax, tay], [tbx, tby]] = [at(k), at(k + 1), tangent(k), tangent(k + 1)];
    const straight = !tax && !tay && !tbx && !tby;
    for (let step = 0; step < steps; step += 1) {
      const u = step / steps;
      const [uu, uuu] = [u * u, u * u * u];
      const [h0, h1, h2, h3] = straight ? [1 - u, 0, u, 0] : [2 * uuu - 3 * uu + 1, uuu - 2 * uu + u, 3 * uu - 2 * uuu, uuu - uu];
      line.push({ x: h0 * a.x + h1 * tax + h2 * b.x + h3 * tbx, y: h0 * a.y + h1 * tay + h2 * b.y + h3 * tby, a: a.i, b: b.i, u });
    }
  }
  const last = closed ? points[0] : points[n - 1];
  line.push({ x: last.x, y: last.y, a: last.i, b: last.i, u: 0 });
  return line;
}

/**
 * What stays the same from frame to frame. `strips` are lists of lights ({x, y}); each
 * light is known afterwards by its place in all of them together. Places come back with
 * the longer side of the piece running from 0 to 1. Null when there is nothing to draw.
 * `most` thins each line evenly, for a small picture.
 */
export function carvedGeometry(strips, { most = Infinity } = {}) {
  let offset = 0;
  const runs = [];
  for (const leds of strips) {
    const placed = leds.map(led => ({ x: Number(led.x), y: Number(led.y) }));
    if (placed.every(led => Number.isFinite(led.x) && Number.isFinite(led.y))) {
      for (const run of runsOf(placed)) runs.push({ ...run, points: run.points.map(point => ({ ...point, i: point.i + offset })) });
    }
    offset += leds.length;
  }
  const keep = Math.ceil(runs.reduce((sum, run) => sum + run.points.length, 0) / most);
  if (keep > 1) {
    for (const run of runs) {
      run.points = run.points.filter((_, i, all) => i % keep === 0 || i === all.length - 1);
      run.pitch *= keep;
    }
  }
  const lights = runs.flatMap(run => run.points);
  if (!lights.length) return null;
  const xs = lights.map(light => light.x);
  const ys = lights.map(light => light.y);
  const [left, top] = [xs.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.min(a, b))];
  const [wide, high] = [xs.reduce((a, b) => Math.max(a, b)) - left, ys.reduce((a, b) => Math.max(a, b)) - top];
  const size = Math.max(wide, high);
  if (!(size > 0)) return null;
  const unit = point => ({ ...point, x: (point.x - left) / size, y: (point.y - top) / size });
  const [w, h] = [wide / size, high / size];
  const steps = Math.max(1, Math.min(MAX_STEPS, Math.floor(1800 / lights.length)));
  const reach = Math.max(...runs.map(run => Math.max(...run.points.map(point => {
    const { x, y } = unit(point);
    return Math.hypot(x - w / 2, y - h / 2);
  }))));
  const placed = lights.map(unit);
  return {
    w,
    h,
    // A round piece gets a round panel, anything else a panel with soft corners.
    round: Math.min(w, h) > 0.88 && reach < 0.56,
    reach: Math.max(reach, 0.5),
    pitch: middle(runs.map(run => run.pitch).filter(Boolean)) / size,
    lights: placed,
    lines: runs.map(run => smooth({ ...run, points: run.points.map(unit) }, steps)),
    key: `${lights.length}:${placed.reduce((hash, { x, y }) => (Math.imul(hash ^ Math.round(x * 4096), 16777619) ^ Math.round(y * 4096)) >>> 0, 2166136261)}`,
  };
}

// Dim light looks darker on a screen than it does on wood, so it is raised, every
// channel by the same share.
function css(r, g, b) {
  const lift = (Math.max(r, g, b, 1) / 255) ** -0.22;
  return `rgb(${Math.round(r * lift)},${Math.round(g * lift)},${Math.round(b * lift)})`;
}

// The colour at one place on a line, between its two lights.
function colorAt({ a, b, u }, colors, share = 1) {
  const [from, to] = [colors[a], colors[b]];
  if (!from || !to) return [0, 0, 0];
  return ['r', 'g', 'b'].map(channel => (from[channel] * (1 - u) + to[channel] * u) * share);
}

// The wood's own colours, from the master (v3-styles.css). Read once for each picture.
function tones(host) {
  host._carved ??= {};
  if (host._carved.tones) return host._carved.tones;
  const css = host.ownerDocument.defaultView.getComputedStyle(host.ownerDocument.documentElement);
  const tone = name => css.getPropertyValue(`--carved-${name}`).trim() || 'black';
  host._carved.tones = Object.fromEntries(['wall', 'tile', 'wood-hi', 'wood-lo', 'rim', 'channel', 'shade', 'edge'].map(name => [name, tone(name)]));
  return host._carved.tones;
}

function layer(host, name, width, height) {
  const layers = host._carved ??= {};
  const canvas = layers[name] ??= host.ownerDocument.createElement('canvas');
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}

// The soft light: every bit of lit line as a small patch, shrunk and grown again in
// halves, which is a wide even blur without a filter. Taken from the lines and not from
// the lights, so a piece with few lights glows as smoothly as one with many.
function softLight(host, geometry, colors) {
  const sharp = layer(host, 'soft0', GLOW, GLOW);
  const ctx = sharp.getContext('2d');
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, GLOW, GLOW);
  ctx.globalCompositeOperation = 'lighter';
  const [ox, oy] = [(GLOW - geometry.w * GLOW_PIECE) / 2, (GLOW - geometry.h * GLOW_PIECE) / 2];
  for (const line of geometry.lines) {
    // The same light for the same length, however many patches it is made of.
    const step = line.length > 1 ? distance(line[0], line[1]) : 0.03;
    ctx.globalAlpha = Math.max(0.02, Math.min(0.4, step * 11));
    for (const point of line) {
      const [r, g, b] = colorAt(point, colors);
      if (r + g + b < 8) continue;
      ctx.fillStyle = css(r, g, b);
      ctx.fillRect(ox + point.x * GLOW_PIECE - 3, oy + point.y * GLOW_PIECE - 3, 6, 6);
    }
  }
  let from = sharp;
  [2, 4, 2, 1].forEach((share, i) => {
    const to = layer(host, `soft${i + 1}`, GLOW / share, GLOW / share);
    const out = to.getContext('2d');
    out.imageSmoothingQuality = 'high';
    out.drawImage(from, 0, 0, to.width, to.height);
    from = to;
  });
  return from;
}

function panel(ctx, geometry, x, y, size, pad) {
  ctx.beginPath();
  if (geometry.round) ctx.arc(x + size * geometry.w / 2, y + size * geometry.h / 2, size * geometry.reach + pad, 0, TAU);
  else ctx.roundRect(x - pad, y - pad, size * geometry.w + pad * 2, size * geometry.h + pad * 2, pad * 0.5);
}

const trace = (ctx, line, x, y, size) => {
  ctx.beginPath();
  for (const point of line) ctx.lineTo(x + point.x * size, y + point.y * size);
  // A light on its own is still a hole in the wood.
  if (line.length === 1) ctx.lineTo(x + line[0].x * size + 0.01, y + line[0].y * size);
};

// The walnut with its channels. It changes only with the piece and the size.
function woodLayer(host, geometry, x, y, size) {
  const { width, height } = host;
  const canvas = layer(host, 'wood', width, height);
  const key = [geometry.key, width, height].join();
  if (host._carved.key === key) return canvas;
  host._carved.key = key;
  let seed = 11;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ctx = canvas.getContext('2d');
  const pad = size * 0.045;
  const tone = tones(host);
  const [w, h] = [size * geometry.w, size * geometry.h];
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  panel(ctx, geometry, x, y, size, pad);
  ctx.clip();
  const walnut = ctx.createLinearGradient(x, y, x + w, y + h);
  walnut.addColorStop(0, tone['wood-hi']);
  walnut.addColorStop(1, tone['wood-lo']);
  ctx.fillStyle = walnut;
  ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < 150; i += 1) {
    const [gy, bend, phase] = [y - pad * 2 + next() * (h + pad * 4), size * (0.004 + next() * 0.012), next() * 6];
    ctx.strokeStyle = `rgba(${next() < 0.5 ? '12,6,3' : '112,72,42'},${0.08 + next() * 0.16})`;
    ctx.lineWidth = 0.5 + next() * size * 0.004;
    ctx.beginPath();
    for (let step = 0; step <= 24; step += 1) ctx.lineTo(x - pad * 2 + (step / 24) * (w + pad * 4), gy + bend * Math.sin(step / 24 * 5 + phase));
    ctx.stroke();
  }
  ctx.restore();
  panel(ctx, geometry, x, y, size, pad);
  ctx.strokeStyle = tone.rim;
  ctx.lineWidth = Math.max(1, size * 0.003);
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // The shadowed edge, the lit edge, the channel itself.
  for (const [share, color, shift] of [[0.019, tone.shade, 0], [0.016, tone.edge, 0.002], [0.0145, tone.channel, 0]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = size * share;
    for (const line of geometry.lines) { trace(ctx, line, x + shift * size, y + shift * size, size); ctx.stroke(); }
  }
  return canvas;
}

function litLines(ctx, geometry, colors, x, y, size, width, apart = true) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineCap = 'round';
  ctx.lineWidth = width;
  const pitch = geometry.pitch * size;
  // Where lights sit far apart the channel dims a little between them, so each stays visible.
  const dip = !apart ? 0 : Math.max(0, Math.min(0.55, (pitch / width - 1.6) * 0.16));
  for (const line of geometry.lines) {
    for (let k = 0; k < line.length; k += 1) {
      const point = line[k];
      const to = line[k + 1] || point;
      const [r, g, b] = colorAt(point, colors, 1 - dip * Math.sin(point.u * Math.PI));
      if (r + g + b < 6) continue;
      ctx.strokeStyle = css(r, g, b);
      ctx.beginPath();
      ctx.moveTo(x + point.x * size, y + point.y * size);
      ctx.lineTo(x + to.x * size + (to === point ? 0.01 : 0), y + to.y * size);
      ctx.stroke();
    }
  }
}

/** The whole picture: the glow on the wall, the wood, the lit channels, the light on the wood. */
export function drawCarvedPiece(ctx, geometry, colors) {
  const { canvas } = ctx;
  const { width, height } = canvas;
  const size = Math.min(width / (geometry.w * 1.16 + 0.02), height / (geometry.h * 1.16 + 0.02), (geometry.round ? 0.86 : 1.1) * Math.max(width, height));
  const [x, y] = [(width - size * geometry.w) / 2, (height - size * geometry.h) / 2];
  const wood = woodLayer(canvas, geometry, x, y, size);
  const soft = softLight(canvas, geometry, colors);
  const reach = size * GLOW / GLOW_PIECE;
  const shine = amount => {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = amount;
    // Plain smoothing: the light is already soft, and the finer kind costs five times the paint.
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(soft, (width - reach) / 2, (height - reach) / 2, reach, reach);
    ctx.globalAlpha = 1;
  };
  ctx.save();
  ctx.fillStyle = tones(canvas).wall;
  ctx.fillRect(0, 0, width, height);
  shine(1);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(wood, 0, 0);
  litLines(ctx, geometry, colors, x, y, size, size * 0.0115);
  shine(0.85);
  ctx.restore();
}

/** A tile: only the light, large, with no wood round it. */
export function drawCarvedTile(ctx, geometry, colors) {
  const { canvas } = ctx;
  const { width, height } = canvas;
  const size = Math.min(width * 0.92 / geometry.w, height * 0.92 / geometry.h);
  const [x, y] = [(width - size * geometry.w) / 2, (height - size * geometry.h) / 2];
  const reach = size * GLOW / GLOW_PIECE;
  ctx.save();
  ctx.fillStyle = tones(canvas).tile;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(softLight(canvas, geometry, colors), (width - reach) / 2, (height - reach) / 2, reach, reach);
  litLines(ctx, geometry, colors, x, y, size, Math.max(1.4, size * 0.017), false);
  ctx.restore();
}
