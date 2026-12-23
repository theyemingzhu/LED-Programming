// "Make": an owner's own look from four choices, colors, movement, size and pace.
// The choices are what is kept; the recipe the card plays (lib/builtPattern.js)
// is worked out from them, so a look can be opened and changed again later.
// Everything is slow and soft by construction: no choice can make it strobe.
import { builtPatternId, sealBuiltPattern } from './builtPattern.js';
import { hslToHex, mulberry32, rgbToHsl } from './exploreGenerator.js';
import { normalizeMake } from './ownerSetShape.js';
import { GRADIENTS } from './patternBuilder.js';

export { DEFAULT_MAKE, normalizeMake } from './ownerSetShape.js';

export const OWNER_PALETTES = Object.freeze([
  ...GRADIENTS.filter(gradient => gradient.id !== 'spectrum').map(({ id, name, palette }) => ({ id, name, colors: palette })),
  { id: 'jade', name: 'Jade', colors: ['#021a14', '#07503c', '#12a077', '#6fe0a0', '#e0ffd0'] },
  { id: 'orchid', name: 'Orchid', colors: ['#1a0424', '#5a1170', '#b536b8', '#ff78c8', '#ffd6e8'] },
  { id: 'peacock', name: 'Peacock', colors: ['#04122e', '#0b4aa0', '#0fb0b4', '#7be07a', '#f2f7a0'] },
  { id: 'sunset', name: 'Sunset', colors: ['#1c0630', '#7a1650', '#e2453a', '#ff9a3c', '#ffe08a'] },
]);

export const OWNER_MOVEMENTS = Object.freeze([
  { id: 'drift', name: 'Drift', line: 'Colors slide slowly into each other.' },
  { id: 'waves', name: 'Waves', line: 'Soft waves of light roll through.' },
  { id: 'sparkle', name: 'Sparkle', line: 'Small glints over a quiet glow.' },
  { id: 'breathe', name: 'Glow', line: 'Light gathers and spreads from the middle.' },
  { id: 'mist', name: 'Mist', line: 'Clouds of light drift past.' },
]);

const layer = (node, source, extra = {}) => ({
  source: { node, colorIndex: 0, frequency: 1, speed: 0, phase: 0, scale: 1, density: 0.05, brightness: 1, ...source },
  blend: 'max', opacity: 1, transforms: [], modulators: [], ...extra,
});

/** The recipe the card plays for these choices, or null. */
export function makeRecipe(raw) {
  const make = normalizeMake(raw);
  if (!make) return null;
  // Pace: from a cycle of about two minutes to one of about seven seconds.
  const speed = 0.008 * 18 ** (make.pace / 100);
  // Size: 0 is fine detail, 100 is one broad sweep.
  const fine = 1 - make.size / 100;
  const base = (frequency, rate = speed, brightness = 1) => layer('palette', { frequency, speed: rate, brightness }, { blend: 'crossfade' });
  const layers = {
    drift: [base(0.5 + fine * 2.5), layer('palette', { frequency: 0.4 + fine * 1.6, speed: -speed * 0.62, phase: 0.4 }, { opacity: 0.4 })],
    waves: [base(0.4 + fine, speed * 0.5), layer('wave', { frequency: Math.round(1 + fine * 7), speed }, { blend: 'multiply', opacity: 0.88 })],
    // Fine noise, brightest at its peaks: each glint swells and fades on its own.
    sparkle: [base(0.4 + fine, speed * 0.4, 0.3), layer('fastled-noise', { scale: 4 + fine * 4, speed: speed * 1.6 }, { blend: 'add', opacity: 1, threshold: 0.62 })],
    breathe: [base(0.3 + fine, speed * 0.4, 0.28), layer('palette', { frequency: 0.5 + fine * 1.8, speed }, {
      mask: { node: 'radial-mask', center: 0.5, radius: 0.18 + (1 - fine) * 0.27, softness: 0.3 }, transforms: [{ node: 'mirror' }],
    })],
    mist: [base(0.4 + fine, speed * 0.5, 0.75), layer('fastled-noise', { scale: 0.6 + fine * 3.4, speed: speed * 0.7 }, { blend: 'multiply', opacity: 0.85 })],
  }[make.movement];
  return sealBuiltPattern({ version: 1, seed: 7, palette: make.colors, layers });
}

export const makePatternId = make => { const recipe = makeRecipe(make); return recipe ? builtPatternId(recipe) : ''; };

/** A palette of five from two colors a person chose: dark, the first, between, the second, a light end. */
export function paletteFromPair(first, second) {
  const hsl = hex => rgbToHsl([1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)));
  const a = hsl(first); const b = hsl(second);
  const turn = ((b.h - a.h + 540) % 360) - 180;
  const middle = { h: a.h + turn / 2, s: (a.s + b.s) / 2, l: (a.l + b.l) / 2 };
  return [hslToHex({ ...a, l: 0.07 }), first, hslToHex(middle), second, hslToHex({ ...b, l: Math.max(0.78, b.l) })].map(color => color.toLowerCase());
}

/** New choices from a seed, never the ones given. */
export function surpriseMake(seed, from = null) {
  const random = mulberry32(seed);
  const pick = list => list[Math.floor(random() * list.length) % list.length];
  const colors = pick(OWNER_PALETTES.filter(palette => palette.colors.join() !== from?.colors?.join())).colors;
  const movement = pick(OWNER_MOVEMENTS.filter(item => item.id !== from?.movement)).id;
  return { colors, movement, size: Math.round(15 + random() * 75), pace: Math.round(12 + random() * 50) };
}

export const paletteOfMake = make => OWNER_PALETTES.find(palette => palette.colors.join() === make?.colors?.join()) || null;

/** "Dusk waves", unique among the names already used. */
export function makeName(make, taken = []) {
  const palette = paletteOfMake(make)?.name || 'My';
  const word = OWNER_MOVEMENTS.find(item => item.id === make?.movement)?.name.toLowerCase() || 'look';
  const used = new Set(taken.map(name => String(name).toLowerCase()));
  const base = `${palette} ${word}`;
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

export function paceWord(pace) {
  return pace < 20 ? 'Very slow' : pace < 45 ? 'Slow' : pace < 72 ? 'Easy' : 'Lively';
}
export const sizeWord = size => (size < 25 ? 'Fine' : size < 60 ? 'Medium' : 'Broad');
