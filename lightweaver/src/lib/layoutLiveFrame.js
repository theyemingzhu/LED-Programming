import { pixelsInPlaybackOrder, playbackSlotsInStripFrame } from './wiringCompiler.js';
import { ledIntensity, ledRgb } from './previewVisuals.js';

// What the Layout artwork shows, as one frame for the card's live stream: hex
// colours ('rrggbb') in the card's physical pixel order. `frameByStrip` is the
// canvas's own Map (strip id -> { leds: [...] }), so the strip shows exactly
// what the artwork shows. Colours go out as the canvas reads them (`ledRgb`),
// unscaled, the same way a placed look's stream sends them; an LED the canvas
// draws as off (`ledIntensity` at or under 0.015) goes out black, as does a
// strip the Map does not have. Hidden strips are not blacked out: the card has
// no "hidden". Returns [] when the wiring cannot be followed.

const OFF = '000000';
const OFF_BELOW = 0.015;
const hex2 = value => value.toString(16).padStart(2, '0');

function ledHex(led) {
  if (!led || typeof led !== 'object' || ledIntensity(led) <= OFF_BELOW) return OFF;
  const { r, g, b } = ledRgb(led);
  return hex2(r) + hex2(g) + hex2(b);
}

// Patterns paints layers in composition order. Index the drawing once by
// strip and source LED, then read each rendered frame in physical order.
// Never send a partial, ambiguous or stale mapping to the controller.
export function compFrameReader(segments, compiled) {
  if (!compiled?.ok || !compiled.pixels?.length || !Array.isArray(segments)) return null;
  const positions = new Map();
  let length = 0;
  for (const segment of segments) {
    if (!Array.isArray(segment?.pixels)) return null;
    for (const pixel of segment.pixels) {
      if (!pixel?.stripId || !Number.isInteger(pixel.sourceLed) || pixel.sourceLed < 0) return null;
      const key = `${pixel.stripId}:${pixel.sourceLed}`;
      if (positions.has(key)) return null;
      positions.set(key, length++);
    }
  }
  if (!length) return null;
  const slots = [];
  for (const pixel of pixelsInPlaybackOrder(compiled)) {
    if (pixel.inactive) { slots.push(-1); continue; }
    const key = `${pixel.stripId}:${pixel.sourceLed}`;
    if (!positions.has(key)) return null;
    slots.push(positions.get(key));
    positions.delete(key);
  }
  if (positions.size) return null;
  return pixels => Array.isArray(pixels) && pixels.length === length
    ? slots.map(index => index < 0 ? OFF : ledHex(pixels[index])) : null;
}

export function layoutPhysicalFrame(frameByStrip, strips = [], compiledWiring = null) {
  if (!compiledWiring?.ok || !Array.isArray(compiledWiring.pixels) || !compiledWiring.pixels.length) return [];
  const find = frameByStrip && typeof frameByStrip.get === 'function' ? id => frameByStrip.get(id) : () => null;
  const logical = [];
  for (const strip of strips || []) {
    const frame = find(strip.id);
    // An overlay on a strip that plays raw values (lib/overlayStripColour.js).
    const leds = frame?.stripLeds || frame?.leds;
    const count = Array.isArray(strip.pixels) ? strip.pixels.length : 0;
    for (let index = 0; index < count; index += 1) logical.push(ledHex(Array.isArray(leds) ? leds[index] : null));
  }
  return playbackSlotsInStripFrame(compiledWiring, strips || []).map(source => (source >= 0 ? logical[source] || OFF : OFF));
}
