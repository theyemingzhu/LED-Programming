// A look's swatch is built from its real colours, never invented per tile.
// `bank` is the card pattern bank module (loaded lazily by the player), or null before it arrives.
const HEX = /^#[0-9a-f]{3,8}$/i;
const NEUTRAL = 'linear-gradient(100deg, color-mix(in srgb, currentColor 14%, transparent), color-mix(in srgb, currentColor 30%, transparent))';
const MAX_STOPS = 6;

function paletteOf(id, bank) {
  const key = String(id || '').trim();
  if (!key || !bank?.getCardPatternById || !bank?.getCardPatternFingerprint) return [];
  // The fingerprint invents a generic blue for an unknown id, so only known bank ids count.
  if (!bank.getCardPatternById(key)) return [];
  const palette = bank.getCardPatternFingerprint(key)?.palette;
  return Array.isArray(palette) ? palette.filter(color => typeof color === 'string' && HEX.test(color)) : [];
}

// The colours a look is made of, in order, as '#rrggbb' strings; [] when the bank does not know them.
export function lookPalette(pattern, bank) {
  return lookSources(pattern, bank).flat().filter(color => /^#[0-9a-f]{6}$/i.test(color));
}

function lookSources(pattern, bank) {
  const ids = [];
  for (const zone of Array.isArray(pattern?.zones) ? pattern.zones : []) {
    if (zone?.patternId && !ids.includes(zone.patternId)) ids.push(zone.patternId);
  }
  if (pattern?.id && !ids.includes(pattern.id)) ids.push(pattern.id);
  return ids.map(id => paletteOf(id, bank)).filter(palette => palette.length);
}

export function lookSwatch(pattern, bank) {
  const sources = lookSources(pattern, bank);
  if (!sources.length) return NEUTRAL;
  // One look with several patterns shows a slice of each; a single pattern shows its whole palette.
  const per = sources.length === 1 ? MAX_STOPS : Math.max(2, Math.floor(MAX_STOPS / sources.length));
  const stops = [];
  for (const palette of sources) for (const color of palette.slice(0, per)) if (stops.length < MAX_STOPS) stops.push(color);
  if (stops.length === 1) stops.push(stops[0]);
  return `linear-gradient(100deg, ${stops.join(', ')})`;
}
