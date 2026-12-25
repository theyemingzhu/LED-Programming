// The wall Explore shows for a described mood (lib/moodReader.js): looks from
// the pattern banks that already show the idea, some of them in the mood's own
// colors, and new patterns made for it. Pure and seeded.
//
// A tile is either
//   { id, name, recipe, palette }                    a generated pattern
//   { id, name, recipe, palette, patternId, stops }  a bank pattern; `stops` are
//     its new colors or null for its own, and `recipe` is the closest editable
//     pattern, which "More like this" starts from
import { builtPatternId, hexToRgb } from './builtPattern.js';
import { CARD_BANK_PATTERN_BY_ID } from './cardBankPatterns.js';
import { cardPlaysOwnPattern, getCardPatternById } from './cardPatternBank.js';
import {
  ARCHETYPES, SHAPE_WORDS, jitterPalette, mixSeed, mulberry32, recipeDistance, recipeInColours, rgbToHsl,
} from './exploreGenerator.js';
import { cardPlaysLookPalettes } from './lookPalette.js';
import { MOOD_PALETTES } from './moodReader.js';
import { toBuiltRecipe } from './patternConvert.js';

const PACE = { '-2': 0.45, '-1': 0.65, 0: 1, 1: 1.35, 2: 1.7 };
const LIGHT = { '-2': 0.6, '-1': 0.8, 0: 1, 1: 1.08, 2: 1.15 };
const DEFAULT_PALETTES = ['candle', 'gold', 'dusk'];

/** The shadows and body of one palette under the highlights of another: dusk, lit by candles. */
const blend = (dark, bright) => [dark.colors[0], dark.colors[1], dark.colors[2], bright.colors[3], bright.colors[4]];

/** The color sets of a mood, the best first: [{ name, colors }]. Two ideas give their two mixes first. */
export function moodPalettes(mood) {
  let ids = mood.palettes.map(entry => entry.id);
  if (!ids.length) ids = DEFAULT_PALETTES.filter(id => !mood.avoid.includes(id));
  if (!ids.length) ids = Object.keys(MOOD_PALETTES).filter(id => !mood.avoid.includes(id)).slice(0, 3);
  const plain = ids.slice(0, 4).map(id => MOOD_PALETTES[id]);
  // Two sets named by two words are both meant, so they are mixed. A set far behind the first is only a hint.
  const near = mood.palettes.filter(entry => entry.score >= (mood.palettes[0]?.score || 0) * 0.5);
  const [a, b] = near.slice(0, 2).map(entry => MOOD_PALETTES[entry.id]);
  if (!a || !b) return plain;
  const body = set => rgbToHsl(hexToRgb(set.colors[2])).l;
  const [dark, bright] = body(a) <= body(b) ? [a, b] : [b, a];
  return [
    { name: `${dark.name} ${bright.name.toLowerCase()}`, colors: blend(dark, bright) },
    a, b,
    { name: `${bright.name} ${dark.name.toLowerCase()}`, colors: blend(bright, dark) },
    ...plain.slice(2),
  ];
}

// Looks named for their colors, or made of many: they are shown as they are.
const OWN_COLORS = new Set(['golden-hour', 'liquid-amber', 'copper-shimmer', 'heartwood', 'jade', 'ice', 'lacquer', 'autumn-leaves', 'afterglow',
  'sunrise', 'sunrise-horizon', 'first-frost', 'lamplight-snow', 'kintsugi', 'willow-gold', 'rose-window', 'mother-of-pearl', 'slow-fireworks',
  'kaleido', 'prism', 'tie-dye', 'oil-slick', 'ribbons', 'bubble', 'watercolor', 'crystal', 'northern', 'aurora-borealis', 'aurora-curtain', 'moonrise', 'canopy', 'peacock']);

const colorGap = (a, b) => {
  const at = (colors, p) => hexToRgb(colors[Math.round(p * (colors.length - 1))]);
  return [0.25, 0.5, 0.75, 1].reduce((sum, p) => {
    const x = at(a, p); const y = at(b, p);
    return sum + Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) / 441.7;
  }, 0) / 4;
};
const NEAR_COLORS = 0.16;
const CLOSE_COLORS = 0.2; // nearer than this, a bank look already wears the mood's colors

/** What a bank tile is called: its pattern and its colors. */
export const bankTileId = (patternId, stops = null) => `bank:${patternId}:${stops?.length ? stops.join('') : 'own'}`;

/**
 * `count` tiles for a mood. The same mood and `turn` give the same wall; the
 * next turn is another set for the same words. `capabilities` of a connected
 * card hold back bank looks and colors that card would not play as shown.
 */
export function moodWall(mood, { turn = 0, count = 15, wildness = 0.4, takenNames = [], capabilities = null } = {}) {
  const palettes = moodPalettes(mood);
  const names = new Set(takenNames.map(name => name.toLowerCase()));
  const nameOf = (base, extra = []) => {
    for (const name of [base, ...extra]) if (!names.has(name.toLowerCase())) { names.add(name.toLowerCase()); return name; }
    let n = 2;
    while (names.has(`${base} ${n}`.toLowerCase())) n += 1;
    names.add(`${base} ${n}`.toLowerCase());
    return `${base} ${n}`;
  };

  // Bank looks: about half the wall. First those the words name, then the ones
  // nearest in color; a later turn starts further down this list.
  const recolours = !capabilities || cardPlaysLookPalettes(capabilities);
  const named = mood.looks.map(entry => entry.id);
  const nearest = [...CARD_BANK_PATTERN_BY_ID.values()]
    .filter(entry => !named.includes(entry.id) && !mood.avoidLooks.includes(entry.id))
    .map(entry => ({ id: entry.id, gap: Math.min(...palettes.map(palette => colorGap(palette.colors, entry.palette))) }))
    .filter(entry => entry.gap < NEAR_COLORS).sort((a, b) => a.gap - b.gap).map(entry => entry.id);
  const fitting = [...named, ...nearest].filter(id => {
    const pattern = getCardPatternById(id);
    return pattern && CARD_BANK_PATTERN_BY_ID.has(id) && (!capabilities || cardPlaysOwnPattern(pattern, capabilities));
  });
  const wanted = Math.floor(count / 2);
  const banks = [];
  for (let k = 0; k < fitting.length && banks.length < wanted; k += 1) {
    const id = fitting[(k + turn * wanted) % fitting.length];
    const own = CARD_BANK_PATTERN_BY_ID.get(id).palette;
    const label = getCardPatternById(id).label;
    const fits = palettes.some(palette => colorGap(palette.colors, own) < CLOSE_COLORS);
    const set = palettes[(k + turn) % Math.min(3, palettes.length)];
    // Its own colors when they suit the mood or no color was meant, else the mood's.
    const suits = fits || !mood.palettes.length;
    const keep = OWN_COLORS.has(id) || (suits && ((turn + k) % 3 !== 2 || !recolours));
    if (!keep && !recolours) continue;
    const stops = keep ? null : [...set.colors];
    const colors = stops || [...own];
    banks.push({
      id: bankTileId(id, stops), patternId: id, stops, palette: colors,
      name: nameOf(stops && !label.toLowerCase().includes(set.name.toLowerCase()) ? `${label} in ${set.name.toLowerCase()}` : label),
      recipe: toBuiltRecipe({ kind: 'coded', patternId: id, palette: colors }).recipe,
    });
  }

  // New patterns: the mood's shapes first, each in one of its color sets.
  let shapes = mood.moves.map(entry => entry.id);
  if (!shapes.length) shapes = ['glow', 'drift', 'haze'].filter(id => !mood.avoidMoves.includes(id));
  const others = ARCHETYPES.filter(id => !shapes.includes(id) && !mood.avoidMoves.includes(id));
  const order = shapes.length > 2 ? shapes : [...shapes, ...others.slice(0, 3 - shapes.length)];
  const made = [];
  for (let index = 0; banks.length + made.length < count; index += 1) {
    const palette = palettes[index % palettes.length];
    const archetype = order[(index + Math.floor(index / order.length)) % order.length] || 'glow';
    let recipe = null;
    for (let attempt = 0; attempt < 40 && !recipe; attempt += 1) {
      const rng = mulberry32(mixSeed(mood.seed, turn, index, attempt, Math.round(wildness * 100)));
      const colors = index < palettes.length && wildness < 0.5 ? palette.colors : jitterPalette(rng, [...palette.colors], wildness * 0.5);
      const next = recipeInColours(rng, { palette: [...colors], archetype, pace: PACE[mood.pace], light: LIGHT[mood.light] });
      const least = 0.09 * 0.93 ** attempt;
      if (next && made.every(tile => recipeDistance(tile.recipe, next) >= least && tile.id !== builtPatternId(next))) recipe = next;
    }
    if (!recipe) break;
    const words = SHAPE_WORDS[archetype].map(word => `${palette.name} ${word}`);
    const at = index % words.length;
    made.push({ id: builtPatternId(recipe), name: nameOf(words[at], [...words.slice(at + 1), ...words.slice(0, at)]), recipe, palette: recipe.palette });
  }

  // Taking turns, so the wall reads as one set and not as two lists.
  const wall = [];
  for (let i = 0; i < Math.max(banks.length, made.length); i += 1) {
    if (banks[i]) wall.push(banks[i]);
    if (made[i]) wall.push(made[i]);
  }
  return wall;
}

/** "candlelit, temple, dusk", and the words it could not use. For the line under the field. */
export function moodSentence(mood) {
  const read = `Read as: ${mood.known.join(', ')}.`;
  return mood.unknown.length ? `${read} Not known yet: ${mood.unknown.slice(0, 4).join(', ')}.` : read;
}
