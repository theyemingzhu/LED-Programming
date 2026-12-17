/**
 * export.js — serialise pixel maps to WLED / FastLED / CSV formats
 *
 * Two JSON shapes, easy to confuse:
 *   WLED ledmap.json (toWLEDIndexMap): { "width": W, "height": H, "map": [led or -1, ...] }
 *     Upload via WLED web UI, Config, LED Preferences, 2D setup, Custom ledmap.
 *   Coordinate map (toCoordinateMap): { "n": <totalLEDs>, "map": [[x,y], ...] }
 *     For Pixelblaze-style mappers and 2D effect code; stock WLED does not read it.
 *
 * Coordinates are in draw order (strip 0 pixel 0, strip 0 pixel 1, ... strip 1 pixel 0, ...)
 */

import { expandPatchBoard } from './patchBoard.js';
import { compileWiring, pixelsInPlaybackOrder } from './wiringCompiler.js';

import { physicalStrips } from './stripTwins.js';
/**
 * @typedef {{ x: number, y: number, index: number }} Pixel
 * @typedef {{ normalize?: boolean, scaleX?: number, scaleY?: number, offsetX?: number, offsetY?: number }} ExportOpts
 */

/**
 * Coordinate map: one [x,y] pair per LED in index order. This is what
 * Pixelblaze-style mappers and most 2D effect code read. It is NOT a stock
 * WLED ledmap (that is `toWLEDIndexMap`). Normalising keeps the artwork's
 * proportions: both axes are divided by the larger side, so a wide piece
 * stays wide.
 *
 * @param {Pixel[]} pixels
 * @param {ExportOpts} opts
 * @returns {string}  pretty-printed JSON
 */
export function toCoordinateMap(pixels, opts = {}) {
  const {
    normalize = true,
    scaleX  = 1, scaleY  = 1,
    offsetX = 0, offsetY = 0,
  } = opts;

  const sorted = [...pixels].sort((a, b) => a.index - b.index);
  let coords = sorted.map(px => [px.x, px.y]);

  if (normalize && coords.length > 0) {
    const { minX, minY, maxX, maxY } = bounds(sorted);
    const range = Math.max(maxX - minX, maxY - minY) || 1;
    coords = coords.map(([x, y]) => [(x - minX) / range, (y - minY) / range]);
  }

  const map = coords.map(([x, y]) => [
    r2(x * scaleX + offsetX),
    r2(y * scaleY + offsetY),
  ]);

  return JSON.stringify({ n: pixels.length, map }, null, 2);
}

/**
 * Kept for older callers and tests: this name always produced the coordinate
 * map, which stock WLED does not read. New code names the format it means.
 * @deprecated use toCoordinateMap or toWLEDIndexMap
 */
export const toWLEDLedmap = toCoordinateMap;

/**
 * Stock WLED ledmap.json (WLED 0.15: Config, LED Preferences, 2D, custom
 * ledmap). WLED wants a grid: `map` is width*height cells in row order, each
 * holding the LED number that sits there, or -1 for an empty cell. Each LED
 * goes to its nearest cell; when two land on one cell the later one moves to
 * the nearest free cell, so no LED is lost. Dark wiring blocks
 * (`inactive`) take no cell.
 *
 * @param {Pixel[]} pixels
 * @returns {string}  pretty-printed JSON
 */
export function toWLEDIndexMap(pixels) {
  const sorted = [...pixels].sort((a, b) => a.index - b.index);
  const lit = sorted.filter(px => !px.inactive);
  const n = lit.length;
  if (n === 0) return JSON.stringify({ width: 0, height: 0, map: [] }, null, 2);

  const { minX, minY, maxX, maxY } = bounds(lit);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  // Two cells per LED leaves room to settle collisions without a sea of gaps.
  const desired = Math.min(4096, Math.max(n, n * 2));
  let width;
  let height;
  if (n === 1) { width = 1; height = 1; }
  // A straight row or column needs no spare cells: one cell per LED.
  else if (spanY === 0) { width = n; height = 1; }
  else if (spanX === 0) { width = 1; height = n; }
  else {
    height = Math.max(1, Math.round(Math.sqrt(desired / (spanX / spanY))));
    width = Math.max(1, Math.round(desired / height));
  }
  while (width * height < n) {
    if (width <= height) width++; else height++;
  }

  const map = new Array(width * height).fill(-1);
  const cellOf = (x, y) => [
    clamp(Math.round(((x - minX) / (spanX || 1)) * (width - 1)), 0, width - 1),
    clamp(Math.round(((y - minY) / (spanY || 1)) * (height - 1)), 0, height - 1),
  ];
  const nearestFree = (cx, cy) => {
    if (map[cy * width + cx] === -1) return cy * width + cx;
    for (let r = 1; r <= width + height; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const slot = ny * width + nx;
          if (map[slot] !== -1) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = slot; }
        }
      }
      if (best !== -1) return best;
    }
    return -1;
  };
  for (const px of lit) {
    const [cx, cy] = cellOf(px.x, px.y);
    const slot = nearestFree(cx, cy);
    if (slot !== -1) map[slot] = px.index;
  }
  return JSON.stringify({ width, height, map }, null, 2);
}

/**
 * @param {Pixel[]} pixels
 * @param {ExportOpts} opts
 * @returns {string}  C++ header snippet
 */
export function toFastLED(pixels, opts = {}) {
  const data  = JSON.parse(toCoordinateMap(pixels, opts));
  // Whole numbers must still be C++ float literals: "1.0000f", never "1f".
  const fmt   = value => `${value.toFixed(4)}f`;
  const lines = data.map.map((pt, i) => `  {${fmt(pt[0])}, ${fmt(pt[1])}},  // LED ${i}`);
  return [
    `// FastLED 2D coordinate map, ${pixels.length} LEDs`,
    `// Generated by Lightweaver`,
    ``,
    `struct Point { float x, y; };`,
    `const Point ledCoords[${pixels.length}] PROGMEM = {`,
    ...lines,
    `};`,
  ].join('\n');
}

/**
 * @param {Pixel[]} pixels
 * @returns {string}  CSV with header row
 */
export function toCSV(pixels) {
  const sorted = [...pixels].sort((a, b) => a.index - b.index);
  const rows   = sorted.map(px => `${px.index},${px.x.toFixed(3)},${px.y.toFixed(3)}`);
  return `index,x,y\n${rows.join('\n')}`;
}

/**
 * The LEDs of a project in the order the card numbers them: the compiled
 * wiring when it compiles (pins in order, each strip in its wired direction),
 * otherwise the drawing order. Dark wiring blocks keep their LED numbers but
 * borrow the position of the nearest lit LED before them, so a coordinate
 * list stays one entry per LED without dragging the bounds to the corner.
 *
 * @returns {{ pixels: Pixel[], order: 'wiring' | 'drawing' }}
 */
export function ledMapPixels(compiledWiring, strips = []) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  const wired = compiledWiring?.ok && compiledWiring.pixels?.length
    ? pixelsInPlaybackOrder(compiledWiring)
    : null;
  if (!wired) return { pixels: pixelsFromStrips(strips), order: 'drawing' };
  const firstLit = wired.find(px => !px.inactive);
  let last = firstLit ? { x: firstLit.x, y: firstLit.y } : { x: 0, y: 0 };
  const pixels = wired.map((px, index) => {
    if (!px.inactive) {
      last = { x: px.x, y: px.y };
      return { index, stripId: px.stripId, x: px.x, y: px.y };
    }
    return { index, stripId: null, x: last.x, y: last.y, inactive: true };
  });
  return { pixels, order: 'wiring' };
}

/** The four LED map files, in the order Layout offers them. */
export const LED_MAP_FORMATS = [
  { key: 'wled', label: 'WLED', hint: 'ledmap.json for WLED 2D', filename: 'ledmap.json', mime: 'application/json', make: pixels => toWLEDIndexMap(pixels) },
  { key: 'coords', label: 'Points', hint: 'x,y per LED, 0 to 1, for Pixelblaze and 2D effect code', filename: 'led-coordinates.json', mime: 'application/json', make: pixels => toCoordinateMap(pixels) },
  { key: 'fastled', label: 'FastLED', hint: 'C++ header with one point per LED', filename: 'led-coordinates.h', mime: 'text/plain', make: pixels => toFastLED(pixels) },
  { key: 'csv', label: 'CSV', hint: 'index, x, y in artwork units', filename: 'led-coordinates.csv', mime: 'text/csv', make: pixels => toCSV(pixels) },
];

export function pixelsFromStrips(strips = []) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  const out = [];
  let index = 0;
  for (const strip of strips) {
    for (const px of strip.pixels || []) {
      out.push({
        index,
        stripId: strip.id,
        stripName: strip.name,
        x: px.x,
        y: px.y,
      });
      index++;
    }
  }
  return out;
}

export function pixelsFromPatchBoard(patchBoard, strips = []) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  return expandPatchBoard(patchBoard, strips).pixels;
}

export function pixelsFromWiring(wiring, strips = [], groups = [], capabilities, options = {}) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  const compiled = compileWiring({ wiring, strips, groups, symmetry: options.symmetry || null, capabilities });
  if (!compiled.ok) throw new Error(compiled.errors.map(error => error.message).join(' '));
  if (options.requireSendReady === true && compiled.sendReady !== true) {
    throw new Error('Compiled physical wiring is not send-ready; lock and verify every run before export.');
  }
  return options.physicalPlaybackOrder ? pixelsInPlaybackOrder(compiled) : compiled.pixels;
}

export function remapFrameToPatchBoard(framePixels = [], patchPixels = [], strips = []) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  if (!patchPixels.length) return framePixels;
  const offsets = new Map();
  let offset = 0;
  for (const strip of strips) {
    offsets.set(strip.id, offset);
    offset += strip.pixels?.length || strip.pixelCount || 0;
  }
  const black = { r: 0, g: 0, b: 0 };
  return patchPixels.map(pixel => {
    if (pixel.inactive || !pixel.stripId || !Number.isFinite(pixel.sourceLed)) return black;
    const sourceOffset = offsets.get(pixel.stripId);
    if (!Number.isFinite(sourceOffset)) return black;
    return framePixels[sourceOffset + pixel.sourceLed] || black;
  });
}

export function remapFrameToWiring(framePixels = [], compiledWiring, strips = []) {
  strips = physicalStrips(strips); // twins add no LEDs and no wiring
  return remapFrameToPatchBoard(framePixels, compiledWiring?.pixels || [], strips);
}

export function dmxAddressForPixel(pixelIndex, options = {}) {
  const integer = (value, label, minimum = 0) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < minimum) {
      throw new RangeError(`${label} must be a safe integer of at least ${minimum}`);
    }
    return number;
  };
  const index = integer(pixelIndex, 'DMX pixel index');
  const startUniverse = integer(options.startUniverse ?? 0, 'DMX start universe');
  const startChannel = integer(options.startChannel ?? 0, 'DMX start channel');
  const channelsPerPixel = integer(options.channelsPerPixel ?? 3, 'DMX channels per pixel', 1);
  const channelsPerUniverse = options.channelsPerUniverse == null
    ? null
    : integer(options.channelsPerUniverse, 'DMX channels per universe', 1);
  const maxUniverse = options.maxUniverse == null
    ? Number.MAX_SAFE_INTEGER
    : integer(options.maxUniverse, 'DMX maximum universe');
  if (startUniverse > maxUniverse) {
    throw new RangeError(`DMX universe ${startUniverse} is outside the 0-${maxUniverse} range`);
  }
  if (channelsPerUniverse != null && startChannel >= channelsPerUniverse) {
    throw new RangeError('DMX start channel must be inside its universe');
  }
  const absoluteChannel = startChannel + index * channelsPerPixel;
  if (!Number.isSafeInteger(absoluteChannel)) {
    throw new RangeError('DMX address exceeds safe integer precision');
  }
  const universe = startUniverse + (channelsPerUniverse == null
    ? 0
    : Math.floor(absoluteChannel / channelsPerUniverse));
  if (!Number.isSafeInteger(universe) || universe > maxUniverse) {
    throw new RangeError(`DMX universe ${universe} is outside the 0-${maxUniverse} range`);
  }
  return {
    universe,
    channel: channelsPerUniverse == null ? absoluteChannel : absoluteChannel % channelsPerUniverse,
  };
}

export function toDmxCsv(frames = []) {
  const rows = ['frame,channel,value'];
  frames.forEach((frame, frameIndex) => {
    frame.forEach((px, i) => {
      const base = dmxAddressForPixel(i, { startChannel: 1, channelsPerUniverse: null }).channel;
      rows.push(`${frameIndex},${base},${px.r}`);
      rows.push(`${frameIndex},${base + 1},${px.g}`);
      rows.push(`${frameIndex},${base + 2},${px.b}`);
    });
  });
  return rows.join('\n');
}

export function toRawFrameDump(frames = []) {
  const bytes = [];
  for (const frame of frames) {
    for (const px of frame) bytes.push(px.r || 0, px.g || 0, px.b || 0);
  }
  return new Uint8Array(bytes);
}

export function makeManifest(project, opts = {}) {
  const strips = project.layout?.strips || [];
  const totalLeds = project.layout?.wiring
    ? pixelsFromWiring(project.layout.wiring, strips, project.layout?.layerGroups).length
    : pixelsFromPatchBoard(project.layout?.patchBoard, strips).length;
  return JSON.stringify({
    app: 'Lightweaver',
    version: project.version,
    project: project.name,
    exportedAt: new Date().toISOString(),
    target: opts.target,
    format: opts.format,
    fps: opts.fps,
    duration: project.show?.duration,
    totalLeds,
    strips: strips.map(s => ({ id: s.id, name: s.name, pixelCount: s.pixels?.length || s.pixelCount || 0 })) || [],
  }, null, 2);
}

/**
 * Trigger a browser file download.
 * @param {string} content
 * @param {string} filename
 * @param {string} mimeType
 */
export function download(content, filename, mimeType = 'application/json') {
  const blob = new Blob([content], { type: mimeType });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

function bounds(pixels) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const px of pixels) {
    if (px.x < minX) minX = px.x;
    if (px.x > maxX) maxX = px.x;
    if (px.y < minY) minY = px.y;
    if (px.y > maxY) maxY = px.y;
  }
  return { minX, minY, maxX, maxY };
}

function clamp(n, lo, hi) { return n < lo ? lo : n > hi ? hi : n; }

/** Round to 2 decimal places */
function r2(n) { return Math.round(n * 100) / 100; }

if (import.meta.hot) import.meta.hot.accept();
