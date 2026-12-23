// Paints the lights of a piece as light: a soft halo around each LED and a
// bright core, added together the way light adds. Used by the owner's screens
// (components/pieces/GlowTile.jsx) where the picture is the thing being chosen.
//
// Pure drawing: points are in a 0..1 box that keeps the piece's proportions,
// colours are [r, g, b] bytes, and nothing here knows about patterns or cards.

const SPRITE = 64;
let sprite = null;

// One white halo, tinted per light. Made once.
function halo(document_) {
  if (sprite) return sprite;
  const canvas = document_.createElement('canvas');
  canvas.width = SPRITE; canvas.height = SPRITE;
  const context = canvas.getContext('2d');
  const middle = SPRITE / 2;
  const glow = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  glow.addColorStop(0, 'rgba(255,255,255,0.62)');
  glow.addColorStop(0.18, 'rgba(255,255,255,0.30)');
  glow.addColorStop(0.45, 'rgba(255,255,255,0.09)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, SPRITE, SPRITE);
  sprite = canvas;
  return sprite;
}

// Tinted halos are kept by a coarse colour, so a moving pattern reuses them.
const tinted = new Map();
const TINT_LIMIT = 900;
function tint(document_, r, g, b) {
  const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  const known = tinted.get(key);
  if (known) return known;
  const canvas = document_.createElement('canvas');
  canvas.width = SPRITE; canvas.height = SPRITE;
  const context = canvas.getContext('2d');
  context.drawImage(halo(document_), 0, 0);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = `rgb(${r},${g},${b})`;
  context.fillRect(0, 0, SPRITE, SPRITE);
  if (tinted.size >= TINT_LIMIT) tinted.delete(tinted.keys().next().value);
  tinted.set(key, canvas);
  return canvas;
}

// How big a light and its halo are for this many lights in this box.
export function glowSizes(count, width, height) {
  const side = Math.min(width, height);
  const spacing = side / Math.sqrt(Math.max(1, count));
  return {
    core: Math.min(side * 0.02, Math.max(1.1, spacing * 0.15)),
    halo: Math.min(side * 0.24, Math.max(7, spacing * 1.7)),
  };
}

// Fit points (any units) into the box with a margin, keeping proportions.
export function fitPoints(points, width, height, margin = 0.1) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  const inset = Math.min(width, height) * margin;
  const spanX = Math.max(maxX - minX, 1e-6); const spanY = Math.max(maxY - minY, 1e-6);
  const scale = Math.min((width - inset * 2) / spanX, (height - inset * 2) / spanY);
  const left = (width - spanX * scale) / 2; const top = (height - spanY * scale) / 2;
  return points.map(point => ({ x: left + (point.x - minX) * scale, y: top + (point.y - minY) * scale }));
}

// A light that is dim in numbers still reads clearly on a wall, but not on a
// screen: dim lights are lifted, bright ones stay, and the hue does not change.
const LIFT = 0.62;
function lifted(colour) {
  const top = Math.max(...colour) / 255;
  if (top < 0.01) return colour;
  const gain = top ** (LIFT - 1);
  return colour.map(value => Math.min(255, value * gain));
}

export function paintGlow(context, placed, raw, { width, height, dim = 1, document: document_ = globalThis.document } = {}) {
  context.clearRect(0, 0, width, height);
  const colours = raw.map(colour => colour && lifted(colour));
  const size = glowSizes(placed.length, width, height);
  // `screen` adds light without running to white where halos overlap; a pale
  // light spreads less than a deep one, so its shape stays readable.
  context.globalCompositeOperation = 'screen';
  for (let i = 0; i < placed.length; i += 1) {
    const colour = colours[i];
    if (!colour) continue;
    const [r, g, b] = colour;
    const level = Math.max(r, g, b) / 255;
    if (level < 0.02) continue;
    const reach = size.halo * (0.7 + 0.5 * level);
    // The hue at full strength, laid down as strongly as the light is bright.
    const pale = Math.min(r, g, b) / 255;
    context.globalAlpha = Math.min(1, level * (1.05 - 0.7 * pale)) * dim;
    context.drawImage(tint(document_, Math.min(255, r / level), Math.min(255, g / level), Math.min(255, b / level)), placed[i].x - reach, placed[i].y - reach, reach * 2, reach * 2);
  }
  // The lights themselves, whiter than their halo and never darker than it.
  context.globalCompositeOperation = 'lighter';
  for (let i = 0; i < placed.length; i += 1) {
    const colour = colours[i];
    if (!colour) continue;
    const level = Math.max(...colour) / 255;
    context.globalAlpha = (0.22 + 0.78 * Math.min(1, level * 1.2)) * dim;
    const lift = level * 0.25;
    context.fillStyle = `rgb(${colour.map(value => Math.round(value + (255 - value) * lift)).join(',')})`;
    context.beginPath();
    context.arc(placed[i].x, placed[i].y, size.core * (0.8 + 0.35 * level), 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
}
