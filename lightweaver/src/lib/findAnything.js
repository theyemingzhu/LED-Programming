// One box that finds anything: tools and commands, patterns by name or by feel,
// your comps, and the layers of the piece. Pure; components/find draws it.
//
//   findAnything({ query, menus, patterns, comps, layers }) ->
//     { patterns: [pattern], comps: [comp], layers: [layer], commands: [{ id, label, where, item? | hash? | event? }] }

import { searchMenus } from './menuSearch.js';
import { matchesSearch, swatchFacets } from './swatchFilter.js';
import { readMood } from './moodReader.js';

// Tools people look for by what they need, not by what a menu calls them. `hash` opens the
// tool from any page; `id` is the menu command it is, so it is never listed twice.
const tool = (id, label, where, hash, words) => Object.freeze({ id, label, where, hash, words });
export const FIND_TOOLS = Object.freeze([
  tool('file-find-fault', 'Find a dead light', 'Layout, File', '#screen=layout&bench=repair', 'dead dark broken fault repair fix not lighting led off'),
  tool('file-power-sheet', 'Power sheet', 'Layout, File', '#screen=layout&bench=power', 'power supply amps voltage inject feed dim wires psu'),
  tool('file-camera', 'Map lights with a camera', 'Layout, File', '#screen=layout&camera=open', 'camera map film phone scan find lights positions'),
  tool('file-film', 'Make a film', 'Layout, File', '#screen=layout&film=open', 'film video movie record export share instagram clip'),
  tool('file-breathe', 'Breathe with the piece', 'Layout, File', '#screen=layout&breathe=open', 'breathe breathing meditation calm muse brainwave headset'),
  tool('view-stage', 'Stage', 'Layout, View', '#screen=layout&stage=open', 'stage perform live vj play ipad music voice hands room'),
  tool('page-ideas', 'Ideas for this pattern', 'Patterns', '#screen=pattern&tab=ideas', 'ideas variations design inspire new'),
  tool('page-wiring', 'Wiring', 'Layout', '#screen=layout&mode=draw', 'wiring wire wires connect order gpio output pins'),
  tool('page-card', 'Card', 'Card', '#screen=card', 'card connect wifi wi-fi install controller brightness'),
  tool('page-artworks', 'Artworks and places', 'Home', '#screen=card&home=artworks', 'artworks places owner hand over customers plate'),
]);

const words = text => String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
const starts = (text, wanted) => { const have = words(text); return wanted.every(word => have.some(item => item.startsWith(word))); };

/** Patterns by name first, then by feel, then by what the words say about light. */
export function findPatterns(patterns, query, limit = 8) {
  const wanted = String(query || '').trim().toLowerCase();
  if (!wanted) return [];
  const named = patterns.filter(p => String(p.label).toLowerCase().includes(wanted));
  const taken = new Set(named.map(p => p.id));
  const felt = patterns.filter(p => !taken.has(p.id) && matchesSearch(p.label, wanted, () => swatchFacets({ patternId: p.id, palette: p.pal })));
  felt.forEach(p => taken.add(p.id));
  const byId = new Map(patterns.map(p => [p.id, p]));
  const mood = named.length + felt.length < limit ? readMood(wanted) : null;
  const moody = (mood?.looks || []).map(look => byId.get(look.id)).filter(p => p && !taken.has(p.id));
  return [...named, ...felt, ...moody].slice(0, limit);
}

export function findAnything({ query, menus = [], patterns = [], comps = [], layers = [] }) {
  const wanted = words(query);
  if (!wanted.length) return { patterns: [], comps: [], layers: [], commands: [] };
  const inMenus = new Map(menus.flatMap(menu => (menu.items || []).map(item => [item?.id, item])));
  const tools = FIND_TOOLS.filter(item => starts(`${item.label} ${item.words}`, wanted))
    // On the page that has it, the menu's own command runs (and says when it cannot).
    .map(item => { const own = inMenus.get(item.id); return own?.run ? { ...item, item: own, disabled: Boolean(own.disabled) } : item; });
  const listed = new Set(tools.map(item => item.id));
  const commands = searchMenus(menus, query, 6).filter(({ item }) => !listed.has(item.id))
    .map(({ menu, item }) => ({ id: item.id, label: item.label.replace(/…$/, ''), where: menu, item, disabled: Boolean(item.disabled) }));
  return {
    patterns: findPatterns(patterns, query),
    comps: comps.filter(comp => starts(comp.name, wanted)).slice(0, 4),
    layers: layers.filter(layer => starts(layer.name, wanted)).slice(0, 4),
    commands: [...tools, ...commands].slice(0, 7),
  };
}
