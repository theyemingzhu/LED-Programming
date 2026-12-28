// The same lights as LedStyles.jsx and the wash and glow in LayoutCanvas.jsx, painted onto
// a bitmap. As SVG a piece of 3,000 lights is some 20,000 shapes for the browser to restyle
// and repaint for every picture, which played at about 8 pictures a second. The shapes,
// sizes and strengths here must stay those of the SVG: tests/layout-light-canvas.spec.ts
// holds the two drawings against each other.

import { ledLight } from '../../../lib/previewVisuals.js';
import { MARKER_LIGHT, chipSize, hasMarkerLight, pitchOf, stripDetail, tangents } from './LedStyles.jsx';

// Below this many LEDs the SVG keeps up by itself.
export const CANVAS_LIGHTS_MIN_LEDS = 240;

// WebKit (Safari, and every browser on an iPhone or iPad) paints a canvas inside an SVG in
// the wrong place, so it keeps the SVG drawing.
export function canvasLightsSupported() {
  return typeof navigator !== 'undefined' && typeof CanvasRenderingContext2D !== 'undefined'
    && 'filter' in CanvasRenderingContext2D.prototype && 'roundRect' in CanvasRenderingContext2D.prototype
    && !/^Apple/.test(navigator.vendor || '');
}

const geometryOf = new WeakMap();
function stripGeometry(pixels) {
  let geometry = geometryOf.get(pixels);
  if (!geometry) {
    geometry = { pitch: pitchOf(pixels), dirs: tangents(pixels) };
    geometryOf.set(pixels, geometry);
  }
  return geometry;
}

const toLinear = value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toByte = value => {
  const clipped = Math.max(0, Math.min(1, value));
  return Math.round(255 * (clipped <= 0.0031308 ? clipped * 12.92 : 1.055 * clipped ** (1 / 2.4) - 0.055));
};
// color-mix(in oklch, <colour> 86%, white): white has no hue of its own, so the mix keeps
// the colour's and is a straight line in oklab.
function lighterCentre(r, g, b) {
  const lr = toLinear(r / 255); const lg = toLinear(g / 255); const lb = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.86 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s) + 0.14;
  const A = 0.86 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s);
  const B = 0.86 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
  const l3 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m3 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s3 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return `rgb(${toByte(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3)} ${toByte(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3)} ${toByte(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3)})`;
}
const CENTRES_KEPT = 8192;
const centres = new Map();
function centreColor(color) {
  let centre = centres.get(color);
  if (centre) return centre;
  const [r, g, b] = color.startsWith('#') ? [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16))
    : color === 'black' ? [0, 0, 0] : color.match(/\d+/g).map(Number);
  centre = lighterCentre(r, g, b);
  if (centres.size >= CENTRES_KEPT) centres.clear();
  centres.set(color, centre);
  return centre;
}

const TURN = Math.PI * 2;

// Fit the bitmap to the part of the piece on screen and start clean. `area` is that part
// in the drawing's own units and `density` how many bitmap pixels each unit gets.
function prepare(canvas, area, density) {
  const width = Math.max(1, Math.round(area.w * density));
  const height = Math.max(1, Math.round(area.h * density));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

// The light in every chip, or along the line far out. `strips`: [{ id, pixels }].
export function paintChipLights(canvas, { strips, frame, markers = null, area, density, piece, scale }) {
  const ctx = prepare(canvas, area, density);
  const right = area.x + area.w; const bottom = area.y + area.h;
  for (const { id, pixels } of strips) {
    const leds = frame?.get(id)?.leds;
    const marker = markers?.get(id);
    const marked = hasMarkerLight(marker);
    if ((!leds && !marked) || !pixels?.length) continue;
    const { pitch, dirs } = stripGeometry(pixels);
    const line = stripDetail(piece, pitch, scale, marked) === 'line';
    const size = chipSize(piece, pitch, scale);
    const reach = line ? Math.max(pitch, scale * 4) : size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'miter';
    ctx.lineWidth = scale * 2.6;
    for (let i = 0; i < pixels.length; i += 1) {
      const light = marked && MARKER_LIGHT[marker[i]] ? { color: MARKER_LIGHT[marker[i]], level: 1 } : ledLight(leds?.[i]);
      if (!light || (light.level <= 0 && !line)) continue;
      const { x, y } = pixels[i];
      if (x < area.x - reach || y < area.y - reach || x > right + reach || y > bottom + reach) continue;
      const level = light.level ** 0.55;
      if (line) {
        const before = pixels[i - 1] || pixels[i]; const after = pixels[i + 1] || pixels[i];
        ctx.setTransform(density, 0, 0, density, -area.x * density, -area.y * density);
        ctx.strokeStyle = light.color;
        ctx.beginPath();
        ctx.moveTo((before.x + x) / 2, (before.y + y) / 2);
        ctx.lineTo(x, y);
        ctx.lineTo((x + after.x) / 2, (y + after.y) / 2);
        // Each stretch starts dark, covering the round end of the one before it.
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1;
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = level;
        ctx.stroke();
        continue;
      }
      const cos = dirs[i].x * density; const sin = dirs[i].y * density;
      ctx.setTransform(cos, sin, -sin, cos, (x - area.x) * density, (y - area.y) * density);
      // The SVG fades the four shapes as one group. The square is see-through, the disc
      // over it is not, so the disc's share is what brings the pair to `level` exactly.
      const square = 0.38 * level;
      ctx.fillStyle = light.color;
      ctx.globalAlpha = square;
      ctx.beginPath();
      ctx.roundRect(-size / 2, -size / 2, size, size, size * 0.16);
      ctx.fill();
      ctx.globalAlpha = 1 - (1 - level) / (1 - square);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.48, 0, TURN);
      ctx.fill();
      // The two inner marks colour the disc without making it any stronger.
      const win = size * 0.8;
      ctx.globalCompositeOperation = 'source-atop';
      // A wiring marker can use a CSS name such as "lime". The canvas has
      // already resolved it to opaque hex, so use that for the numeric mix.
      ctx.fillStyle = centreColor(marked ? ctx.fillStyle : light.color);
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.arc(0, 0, win * 0.3, 0, TURN);
      ctx.fill();
      ctx.fillStyle = MARKER_LIGHT.white;
      ctx.globalAlpha = 0.14;
      ctx.beginPath();
      ctx.arc(-win * 0.14, -win * 0.14, win * 0.14, 0, TURN);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
  }
}

// The unblurred discs. One per light canvas: the two differ in size, and resizing one
// bitmap back and forth would allocate it twice for every picture.
const scratches = new WeakMap();

// The light a lit piece throws around itself: one soft disc per LED, blurred together.
// `filterId` names an SVG blur in this bitmap's pixels, so the colours mix as the SVG's do.
export function paintAmbientLight(canvas, { strips, samples, frame, area, density, radius, strength, filterId }) {
  let scratch = scratches.get(canvas);
  if (!scratch) { scratch = document.createElement('canvas'); scratches.set(canvas, scratch); }
  const drawn = prepare(scratch, area, density);
  const right = area.x + area.w; const bottom = area.y + area.h;
  drawn.setTransform(density, 0, 0, density, -area.x * density, -area.y * density);
  for (const strip of strips) {
    const stripFrame = frame.get(strip.id);
    const points = samples[strip.id] || [];
    for (let i = 0; i < points.length; i += 1) {
      const light = ledLight(stripFrame?.leds?.[i] || stripFrame) || { color: strip.color, level: 1 };
      if (light.level <= 0) continue;
      const { x, y } = points[i];
      if (x < area.x - radius || y < area.y - radius || x > right + radius || y > bottom + radius) continue;
      drawn.fillStyle = light.color;
      drawn.globalAlpha = strength * light.level;
      drawn.beginPath();
      drawn.arc(x, y, radius, 0, TURN);
      drawn.fill();
    }
  }
  const ctx = prepare(canvas, area, density);
  ctx.filter = `url(#${filterId})`;
  ctx.drawImage(scratch, 0, 0);
  ctx.filter = 'none';
}
