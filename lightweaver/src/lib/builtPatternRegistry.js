// Where a `built:<hash>` pattern id is turned back into something the Layout
// preview can use: its Studio source code, a label and the palette for its
// swatch gradient. The recipes themselves live in the project (the groupings
// record's `built` map, lib/groupings.js); this module only remembers the ones
// the page has read so far. Ids are content hashes (lib/builtPattern.js), so one
// id is one recipe in every project and the memory can only grow, never clash.
//
// patternRegistry.getPatternById and the v3 REAL_PATTERN_BY_ID map consult it,
// which is how every Layout lookup of a pattern id understands built ids
// without each call site knowing about them.

import {
  BUILT_ID_PREFIX, builtPatternHash, builtPatternToCode, isBuiltPatternId, normalizeBuiltPattern,
} from './builtPattern.js';

const recipes = new Map(); // 'built:<hash>' -> recipe
const entries = new Map(); // 'built:<hash>' -> pattern entry

/** Remember the recipes of a groupings `built` map. A recipe that does not match its key is ignored. */
export function registerBuiltPatterns(built) {
  if (!built || typeof built !== 'object') return;
  for (const [hash, raw] of Object.entries(built)) {
    const id = `${BUILT_ID_PREFIX}${hash}`;
    if (recipes.has(id)) continue;
    const recipe = normalizeBuiltPattern(raw);
    if (recipe && builtPatternHash(recipe) === hash) recipes.set(id, recipe);
  }
}

export const builtRecipeFor = id => (isBuiltPatternId(id) ? recipes.get(id) || null : null);

function makeEntry(id, recipe) {
  const pal = recipe.palette.slice(0, 4);
  while (pal.length < 4) pal.push(pal[pal.length - 1]);
  let code = null;
  return {
    id,
    label: 'Explored pattern',
    name: 'Explored pattern',
    cat: 'built',
    sp: 'SLOW',
    grad: `linear-gradient(110deg, ${recipe.palette.join(',')})`,
    pal: recipe.palette,
    palette4: pal,
    desc: '',
    built: true,
    recipe,
    get code() { if (code === null) code = builtPatternToCode(recipe); return code; },
  };
}

/** The pattern entry (id, label, pal, code) for a built id, or null when it has not been read. */
export function builtPatternEntry(id) {
  const recipe = builtRecipeFor(id);
  if (!recipe) return null;
  if (!entries.has(id)) entries.set(id, makeEntry(id, recipe));
  return entries.get(id);
}
