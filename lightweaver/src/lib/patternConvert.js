// One pattern format. The built recipe (lib/builtPattern.js) is the canonical
// editable pattern; Pattern Lab can hold one as its base (base.kind 'built').
// This module converts between the shapes, pure, and says in plain words what
// a conversion cannot carry.
//
//   toBuiltRecipe(source)        anything -> built recipe, with what was lost
//   lossSentence(lost)           the sentence the owner reads about it
//   labRecipeFromBuilt(r, opts)  a built recipe as a Pattern Lab recipe
//   builtFromLabRecipe(lab)      a Pattern Lab recipe back to a built recipe

import { normalizeBuiltPattern, sealBuiltPattern, BUILT_LIMITS } from './builtPattern.js';
import {
  createPatternLabRecipe, normalizePatternLabRecipe, patternLabEffectiveBuiltRecipe,
} from './patternLabRecipe.js';

const DEFAULT_COLOURS = ['#1a0c05', '#8f3f18', '#f0a04a', '#ffe1a3'];
const DEFAULT_MACROS = { color: 0.5, movement: 0.5, shape: 0.5, texture: 0.5 };

/**
 * A first built recipe for a colour list: a calm glow with a soft wave and a few
 * sparkles (the "Ember tide" starter).
 * Minimal copy of recipeFromColours in lib/patternBuilder.js (Pattern Builder,
 * commit b3be1fc, not on this branch yet). When that file lands, replace this
 * body with an import and keep the export.
 */
/** '#rgb' or '#rrggbb' as lower-case '#rrggbb'; null for anything else. */
export function normaliseHexColour(color) {
  if (typeof color !== 'string') return null;
  const text = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return null;
}

function usableColours(colours) {
  return (Array.isArray(colours) ? colours : []).map(normaliseHexColour).filter(Boolean).slice(0, BUILT_LIMITS.paletteMax);
}

export function recipeFromColours(colours) {
  const palette = usableColours(colours);
  const stops = palette.length >= BUILT_LIMITS.paletteMin ? palette : DEFAULT_COLOURS;
  const layer = (node, source, extra = {}) => ({
    source: { node, colorIndex: 0, frequency: 1, speed: 0.05, phase: 0, scale: 1, density: 0.08, brightness: 1, ...source },
    blend: 'max', opacity: 0.6, transforms: [], modulators: [], ...extra,
  });
  return sealBuiltPattern({
    version: 1, seed: 1, palette: stops,
    layers: [
      layer('palette', { frequency: 1.2, speed: 0.04 }, { blend: 'crossfade', opacity: 1 }),
      layer('wave', { frequency: 4, speed: 0.06 }, { blend: 'multiply', opacity: 0.7, threshold: 0.2 }),
      layer('hash-sparkle', { density: 0.03, speed: 0.05 }, { blend: 'add', opacity: 0.25 }),
    ],
  });
}

const COLOUR_ONLY_LOST = ['movement', 'shape'];

/** What a colour-only conversion drops; adds 'colours' when the palette could not be read and a default was used. */
function coloursLost(colours) {
  const usable = usableColours(colours).length >= BUILT_LIMITS.paletteMin;
  return usable ? [...COLOUR_ONLY_LOST] : ['colours', ...COLOUR_ONLY_LOST];
}

/**
 * source: { kind: 'built', recipe } | { kind: 'coded', patternId, palette }
 *       | { kind: 'shape' | 'journey', palette }
 * Returns { recipe, lossless, lost }. recipe is null only for a built source
 * that is not a valid recipe.
 */
export function toBuiltRecipe(source) {
  if (!source || typeof source !== 'object') return { recipe: null, lossless: false, lost: ['recipe'] };
  if (source.kind === 'built') {
    const recipe = sealBuiltPattern(normalizeBuiltPattern(source.recipe));
    return recipe ? { recipe, lossless: true, lost: [] } : { recipe: null, lossless: false, lost: ['recipe'] };
  }
  if (source.kind === 'coded' || source.kind === 'shape' || source.kind === 'journey') {
    return { recipe: recipeFromColours(source.palette), lossless: false, lost: coloursLost(source.palette) };
  }
  return { recipe: null, lossless: false, lost: ['recipe'] };
}

const LAB_PARTS = {
  evolution: 'the slow evolution over time',
  layers: 'the extra Lab layers',
  journey: 'the colour journey',
  macros: 'the colour, movement, shape and texture settings',
  sections: 'the choice of which part of the piece it plays on',
  base: 'the pattern it was built on',
  settings: 'the pattern settings you changed',
  sectionMix: 'the different looks for different parts',
};

function joinWords(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Plain words for what a conversion dropped; '' when nothing was. */
export function lossSentence(lost) {
  const list = Array.isArray(lost) ? lost.filter(Boolean) : [];
  if (!list.length) return '';
  if (list.includes('recipe')) return 'This pattern could not be read, so nothing was carried over.';
  const programmed = list.includes('movement') || list.includes('shape');
  const parts = list.filter(item => LAB_PARTS[item]).map(item => LAB_PARTS[item]);
  const sentences = [];
  if (programmed) {
    sentences.push(list.includes('colours')
      ? 'The colours could not be read, so they are new too, and the movement is new, because that pattern is a program.'
      : 'This keeps the colours. The movement is new, because that pattern is a program.');
  }
  const named = parts.filter(part => !(programmed && part === LAB_PARTS.base));
  if (named.length) sentences.push(`Turning this into a pattern drops ${joinWords(named)}.`);
  return sentences.join(' ');
}

/** A Pattern Lab recipe whose base is this built recipe. Evolution starts off: a built pattern plays as it is. */
export function labRecipeFromBuilt(recipe, { name } = {}) {
  const sealed = sealBuiltPattern(normalizeBuiltPattern(recipe));
  if (!sealed) throw new TypeError('labRecipeFromBuilt needs a valid built recipe');
  return createPatternLabRecipe({
    name: name || 'Built pattern',
    base: { kind: 'built', recipe: sealed, params: {} },
    palette: sealed.palette,
    evolution: { enabled: false },
  });
}

const sameMacros = macros => Object.keys(DEFAULT_MACROS).every(key => macros?.[key] === DEFAULT_MACROS[key]);
const wholePiece = targets => !Array.isArray(targets) || targets.every(target => target?.kind === 'whole-piece' || target?.kind === 'all');

/** The built recipe a Pattern Lab recipe amounts to, with what that conversion drops. */
export function builtFromLabRecipe(labRecipe) {
  const lab = normalizePatternLabRecipe(labRecipe);
  const lost = [];
  if (lab.evolution?.enabled === true) lost.push('evolution');
  if (lab.layers.length) lost.push('layers');
  if (lab.journey) lost.push('journey');
  if (!sameMacros(lab.macros)) lost.push('macros');
  if (!wholePiece(lab.targets)) lost.push('sections');
  if (Object.keys(lab.base.params || {}).length) lost.push('settings');
  if (lab.base.sectionMix) lost.push('sectionMix');
  let recipe;
  if (lab.base.kind === 'built') {
    recipe = patternLabEffectiveBuiltRecipe(lab);
  } else {
    recipe = recipeFromColours(lab.palette);
    lost.unshift(...coloursLost(lab.palette));
  }
  return { recipe, lossless: lost.length === 0, lost };
}
