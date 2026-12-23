// Finding a swatch by feel: what colours it shows, how fast it reads, how it
// moves and whether it reacts to sound. Pure. Every answer comes from a
// measure Studio already has (colour families, the pace table, the swatch's own
// sound reaction); nothing here guesses a new one.

import { shownColours } from './swatchMotionPrint.js';
import { SWATCH_FAMILIES, swatchFamily } from './swatchFamilies.js';
import { paceOf } from './patternPace.js';

const chip = (id, label, words) => Object.freeze({ id, label, words: Object.freeze(words.split(' ')) });

const FAMILY_WORDS = {
  warm: 'warm red orange gold',
  cool: 'cool blue',
  nature: 'nature green',
  twilight: 'twilight purple violet pink',
  pastel: 'pastel white',
  rainbow: 'rainbow',
};

export const FILTER_GROUPS = Object.freeze([
  Object.freeze({
    id: 'family',
    label: 'Colour',
    chips: Object.freeze(SWATCH_FAMILIES.map(family => chip(family.id, family.id === 'pastel' ? 'Pastel' : family.label, FAMILY_WORDS[family.id] || family.id))),
  }),
  Object.freeze({
    id: 'pace',
    label: 'Pace',
    chips: Object.freeze([
      chip('calm', 'Calm', 'calm slow'),
      chip('lively', 'Lively', 'lively medium'),
      chip('restless', 'Restless', 'restless fast busy'),
    ]),
  }),
  Object.freeze({
    id: 'motion',
    label: 'Motion',
    chips: Object.freeze([
      chip('wave', 'Waves', 'waves rolling'),
      chip('colour', 'Colour turns', 'colour color turns'),
      chip('breath', 'Breathing', 'breathing breathe'),
      chip('flicker', 'Flicker', 'flicker flame'),
      chip('sparkle', 'Sparkle', 'sparkle twinkle'),
      chip('beat', 'Pulses', 'pulses beat rings'),
      chip('travel', 'Travelling', 'travelling traveling chase'),
    ]),
  }),
  Object.freeze({
    id: 'sound',
    label: 'Sound',
    chips: Object.freeze([chip('sound', 'Reacts to sound', 'sound reacts reactive music')]),
  }),
]);

// The pace line on screen says 'very slow' for the slowest; it files under Calm.
const paceChip = feel => (feel === 'very slow' ? 'calm' : feel);

/** { family, pace, motion, sound } for { patternId, palette, speed, reacts }; null where unknown. */
export function swatchFacets({ patternId, palette, look = null, speed = 1, reacts = false } = {}) {
  const colours = patternId ? shownColours({ patternId, palette, look }) : palette || [];
  const pace = paceOf(patternId, speed);
  return {
    family: colours.length ? swatchFamily(colours) : null,
    pace: pace ? paceChip(pace.feel) : null,
    motion: pace ? pace.kind : null,
    sound: reacts ? 'sound' : null,
  };
}

export const filterKey = (groupId, chipId) => `${groupId}:${chipId}`;

/** Chips of one group widen the search, chips of different groups narrow it. */
export function matchesFilters(facets, selected) {
  if (!selected?.size) return true;
  return FILTER_GROUPS.every(group => {
    const wanted = group.chips.filter(item => selected.has(filterKey(group.id, item.id)));
    return !wanted.length || wanted.some(item => facets?.[group.id] === item.id);
  });
}

/** The groups and chips that at least one of these swatches has (a picked chip always stays). */
export function availableFilters(facetsList, selected = new Set()) {
  return FILTER_GROUPS
    .map(group => ({
      ...group,
      chips: group.chips.filter(item => selected.has(filterKey(group.id, item.id)) || facetsList.some(facets => facets?.[group.id] === item.id)),
    }))
    .filter(group => group.chips.length);
}

/** The words a swatch can be searched by. */
export function facetWords(facets) {
  return FILTER_GROUPS.flatMap(group => group.chips.find(item => item.id === facets?.[group.id])?.words || []);
}

/**
 * Name search that also reads feel words: "calm", "warm sparkle". The whole
 * query in the name always matches; otherwise every word of it must be in the
 * name or start one of the swatch's words (from three letters). `facets` may be
 * a function, so it is only worked out when the name alone does not answer.
 */
export function matchesSearch(name, query, facets) {
  const wanted = String(query || '').trim().toLowerCase();
  const text = String(name || '').toLowerCase();
  if (!wanted || text.includes(wanted)) return true;
  let words = null;
  return wanted.split(/\s+/).every(token => {
    if (text.includes(token)) return true;
    if (token.length < 3) return false;
    words ??= facetWords(typeof facets === 'function' ? facets() : facets);
    return words.some(word => word.startsWith(token));
  });
}
