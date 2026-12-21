// Sorts swatches into colour families by reading their palettes, so the
// Swatches panel can group the built-in ones under small labels. Pure.

export const SWATCH_FAMILIES = Object.freeze([
  Object.freeze({ id: 'warm', label: 'Warm' }),
  Object.freeze({ id: 'cool', label: 'Cool' }),
  Object.freeze({ id: 'nature', label: 'Nature' }),
  Object.freeze({ id: 'twilight', label: 'Twilight' }),
  Object.freeze({ id: 'pastel', label: 'Whites and pastels' }),
  Object.freeze({ id: 'rainbow', label: 'Rainbow' }),
]);

const DARK = 0.15; // below this brightness a colour is too dark to carry a hue
const MUTED = 0.3; // average saturation under this reads as white or pastel
const RAINBOW_SPREAD = 180; // degrees of hue the palette must cover to read as a rainbow

function parseHex(value) {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!match) return null;
  const hex = match[1].length === 3 ? [...match[1]].map(ch => ch + ch).join('') : match[1];
  return [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
}

export function hsvOf(value) {
  const rgb = parseHex(value);
  if (!rgb) return null;
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // Saturation and brightness as in HSV, so a near-white reads as unsaturated.
  const l = max;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / max;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

// How many degrees of the wheel the hues cover: 360 minus the widest empty gap.
function hueSpread(hues) {
  if (hues.length < 2) return 0;
  const sorted = [...hues].sort((a, b) => a - b);
  let widest = 360 - sorted[sorted.length - 1] + sorted[0];
  for (let at = 1; at < sorted.length; at += 1) widest = Math.max(widest, sorted[at] - sorted[at - 1]);
  return 360 - widest;
}

// The family id of one palette (a list of hex colours). Unreadable palettes
// land with the whites, which is the quietest group.
export function swatchFamily(palette) {
  const colours = (Array.isArray(palette) ? palette : []).map(hsvOf).filter(Boolean).filter(colour => colour.l >= DARK);
  if (!colours.length) return 'pastel';
  const saturation = colours.reduce((sum, colour) => sum + colour.s, 0) / colours.length;
  if (saturation < MUTED) return 'pastel';
  const vivid = colours.filter(colour => colour.s >= MUTED);
  const hues = vivid.map(colour => colour.h);
  if (vivid.length >= 3 && hueSpread(hues) >= RAINBOW_SPREAD) return 'rainbow';
  let x = 0;
  let y = 0;
  for (const colour of vivid) {
    x += colour.s * Math.cos((colour.h * Math.PI) / 180);
    y += colour.s * Math.sin((colour.h * Math.PI) / 180);
  }
  const hue = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  if (hue >= 345 || hue < 70) return 'warm';
  if (hue < 165) return 'nature';
  if (hue < 255) return 'cool';
  return 'twilight';
}

// Entries ({ pattern: { pal } } as the panel holds them) in family order, empty families left out.
// `paletteOf(entry)` can name the colours to sort by (the colours a pattern really shows).
export function groupByFamily(entries, paletteOf = entry => entry?.pattern?.pal || entry?.pal) {
  const buckets = new Map(SWATCH_FAMILIES.map(family => [family.id, []]));
  for (const entry of entries) buckets.get(swatchFamily(paletteOf(entry)))?.push(entry);
  return SWATCH_FAMILIES.map(family => ({ ...family, items: buckets.get(family.id) })).filter(group => group.items.length);
}
