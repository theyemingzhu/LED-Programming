// The cut lines and the lights going in, drawn with a pen on two pictures. Only
// what is new since last time is added, so following the scroll stays cheap.
const TURN = Math.PI * 2;
const EDGES = [0.37, 0.59, 0.83, 1.12];
const RINGS = [
  { tier: 0, at: 0.262, count: 30, tall: 0.052, wide: 0.0195 },
  { tier: 1, at: 0.478, count: 36, tall: 0.053, wide: 0.0205, between: true },
  { tier: 2, at: 0.7, count: 42, tall: 0.05, wide: 0.0205 },
  { tier: 3, at: 0.915, count: 48, tall: 0.04, wide: 0.017, between: true },
  { tier: 3, at: 1.03, count: 48, tall: 0.02, wide: 0.009, small: true },
];

// Colours are light on the piece, not interface colours: red, green, blue 0..255.
const LINE = [176, 160, 134], WIRE = [132, 146, 104, 0.8], HOT = [255, 176, 96], LAMP = [255, 236, 200];

/** The point on a hexagon `far` from the middle, `turn` of the way round from the top. */
export function onHexagon(far, turn) {
  const x = Math.sin(turn * TURN), y = Math.cos(turn * TURN);
  const size = Math.max(Math.abs(x), Math.abs(x) * 0.5 + Math.abs(y) * 0.8660254);
  return [x * far / size, -y * far / size];
}

// Every hole, in the order the laser reaches it: tier by tier from the middle, clockwise.
export const HOLES = RINGS.flatMap(ring => Array.from({ length: ring.count }, (_, i) => {
  const turn = (i + (ring.between ? 0.5 : 0)) / ring.count;
  return { ...ring, turn, order: (ring.tier + turn) / 4, spot: onHexagon(ring.at, turn) };
})).sort((a, b) => a.order - b.order);

const ink = ([r, g, b, alpha = 1]) => `rgb(${r} ${g} ${b} / ${alpha})`;

function glow(side, color, core) {
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
  canvas.width = side; canvas.height = side;
  const fade = pen.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, side / 2);
  for (const [at, alpha] of [[0, 1], [core, 0.95], [core + 0.1, 0.42], [0.6, 0.1], [1, 0]]) fade.addColorStop(at, ink([...color, alpha]));
  pen.fillStyle = fade;
  pen.fillRect(0, 0, side, side);
  return canvas;
}

/** `layer(name, reach, side)` makes a picture that reaches that far from its own middle. */
export function startDrawing(layer, reach) {
  const lines = layer('lines', reach), lights = layer('lights', reach), tip = layer('tip', 0.09, 64);
  const side = lines.canvas.width, unit = side / reach / 2;
  const lamp = glow(64, LAMP, 0.16);
  tip.pen.drawImage(glow(64, HOT, 0.2), 0, 0);
  for (const { pen } of [lines, lights]) { pen.setTransform(unit, 0, 0, unit, side / 2, side / 2); pen.lineJoin = 'round'; }
  const stamp = (pen, picture, [x, y], size) => pen.drawImage(picture, x - size / 2, y - size / 2, size, size);
  const wipe = pen => pen.clearRect(-reach, -reach, reach * 2, reach * 2);

  // A stretch of a tier's hexagon, turning through each of its corners.
  function stretch(pen, far, from, to) {
    pen.moveTo(...onHexagon(far, from));
    for (let corner = Math.floor(from * 6) + 1; corner / 6 < to; corner += 1) pen.lineTo(...onHexagon(far, corner / 6));
    pen.lineTo(...onHexagon(far, to));
  }
  const tiers = (from, to, each) => EDGES.forEach((edge, tier) => {
    const a = Math.max(0, from * 4 - tier), b = Math.min(1, to * 4 - tier);
    if (b > a) each(edge, tier, a, b);
  });

  function cut(from, to) {
    const { pen } = lines;
    pen.strokeStyle = ink(LINE);
    pen.lineWidth = 2.2 / unit;
    pen.beginPath();
    tiers(from, to, (edge, tier, a, b) => { stretch(pen, edge, a, b); if (tier === 0) stretch(pen, 0.17, a, b); });
    for (const { order, turn, tall, wide, spot: [x, y] } of HOLES) {
      if (order < from || order >= to) continue;
      const s = Math.sin(turn * TURN), c = -Math.cos(turn * TURN);
      pen.moveTo(x + s * tall, y + c * tall);
      pen.lineTo(x - c * wide, y + s * wide);
      pen.lineTo(x - s * tall, y - c * tall);
      pen.lineTo(x + c * wide, y - s * wide);
      pen.closePath();
    }
    pen.stroke();
  }

  function light(from, to) {
    const { pen } = lights;
    pen.strokeStyle = ink(WIRE);
    pen.lineWidth = 2.2 / unit;
    pen.beginPath();
    tiers(from, to, (_, tier, a, b) => stretch(pen, RINGS[tier].at, a, b));
    pen.stroke();
    for (const { order, small, spot } of HOLES) if (!small && order >= from && order < to) stamp(pen, lamp, spot, 0.08);
  }

  // Adds what is new, or starts again when the page scrolls back. The bright tip is on its own.
  function follow(item, add) {
    let done = 0;
    return to => {
      if (to === done) return;
      if (to < done) { wipe(item.pen); done = 0; }
      add(done, to);
      done = to;
    };
  }
  const cutTo = follow(lines, cut), lightTo = follow(lights, light);

  return {
    lines, lights, tip,
    /** Draws up to this point. Says where the bright tip is, or null when nothing is being drawn. */
    update({ cut: reached, placed, line, dots }) {
      const to = Math.min(1, reached * 1.06);
      if (line > 0) cutTo(to);
      if (dots > 0) lightTo(placed);
      const lighting = dots > 0 && placed > 0, now = lighting ? placed : to;
      if (!(line > 0) || now <= 0 || now >= 1) return null;
      const tier = Math.floor(now * 4);
      return onHexagon(lighting ? RINGS[tier].at : EDGES[tier], now * 4 - tier);
    },
  };
}
