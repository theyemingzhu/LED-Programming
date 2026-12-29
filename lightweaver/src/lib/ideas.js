// The Ideas tab of Patterns: six new patterns. With one pattern playing they are
// relatives of it, near ones, in its colors or its movement if asked; with several,
// or none, they are fresh ones for a mood. Pure and seeded: the same turn gives the
// same six.
//
// A tile is what moodWall makes: { id, name, recipe, palette, patternId?, stops? }.
import { hexToRgb } from './builtPattern.js';
import { exploreWall, hslToHex, mixSeed, rgbToHsl } from './exploreGenerator.js';
import { readMood } from './moodReader.js';
import { moodWall } from './moodWall.js';
import { layerControls, updateLayer, withPalette } from './patternBuilder.js';
import { withCharacter } from './rework.js';

export const IDEA_WAYS = Object.freeze([
  { id: 'calmer', label: 'Calmer', words: 'calm' },
  { id: 'warmer', label: 'Warmer', words: 'warm fire ember' },
  { id: 'livelier', label: 'Livelier', words: 'lively bright party' },
  { id: 'surprise', label: 'Surprise me', words: '' },
]);
const SURPRISES = ['water ocean', 'aurora', 'forest', 'sunset', 'lively bright party', 'warm fire ember', 'night stars', 'calm'];

const paced = (recipe, by) => recipe.layers.reduce((next, layer, index) => {
  const { speed, travels } = layerControls(layer);
  return travels === 'still' ? next : updateLayer(next, index, { speed: Math.max(0, Math.min(100, speed + by)) });
}, recipe);

const AMBER = 32;
// A color brought near amber, from rose to gold by where it was. Its light stays.
function warmed(color) {
  const { h, s, l } = rgbToHsl(hexToRgb(color));
  const away = ((h - AMBER + 540) % 360) - 180;
  return hslToHex({ h: (AMBER + away * 0.08 + 360) % 360, s, l });
}

const START = {
  calmer: recipe => paced(withCharacter(recipe, 'quiet'), -22),
  livelier: recipe => paced(withCharacter(recipe, 'bold'), 18),
  warmer: recipe => withPalette(recipe, recipe.palette.map(warmed)),
};

export function ideasFor({ parent = null, way = '', keepColors = false, keepMotion = false, turn = 0, count = 6, takenNames = [], capabilities = null } = {}) {
  if (!parent || way === 'surprise') {
    const words = way === 'surprise' ? SURPRISES[turn % SURPRISES.length] : (IDEA_WAYS.find(item => item.id === way) || IDEA_WAYS[0]).words;
    return moodWall(readMood(words), { turn, count, wildness: 0.5, takenNames, capabilities });
  }
  const from = START[way] ? START[way](parent) : parent;
  return exploreWall({
    parent: from, seed: mixSeed(41, turn, IDEA_WAYS.findIndex(item => item.id === way) + 2), wildness: 0.42, count, takenNames,
    locks: { colour: keepColors || way === 'warmer', motion: keepMotion },
  }).map(({ id, name, recipe }) => ({ id, name, recipe, palette: recipe.palette }));
}
