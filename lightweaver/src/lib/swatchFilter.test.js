import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FILTER_GROUPS, availableFilters, facetWords, filterKey, matchesFilters, matchesSearch, swatchFacets,
} from './swatchFilter.js';

const warmCalm = { family: 'warm', pace: 'calm', motion: 'wave', sound: null };
const coolFast = { family: 'cool', pace: 'restless', motion: 'sparkle', sound: 'sound' };
const picked = (...pairs) => new Set(pairs.map(([group, id]) => filterKey(group, id)));

test('facets come from the pace table and the colours shown', () => {
  const slow = swatchFacets({ patternId: 'aurora', speed: 0.2 });
  assert.equal(slow.pace, 'calm');
  assert.equal(slow.motion, 'wave');
  assert.equal(slow.sound, null);
  assert.ok(FILTER_GROUPS[0].chips.some(chip => chip.id === slow.family));
  assert.equal(swatchFacets({ patternId: 'aurora', speed: 4, reacts: true }).pace, 'restless');
  assert.equal(swatchFacets({ patternId: 'aurora', reacts: true }).sound, 'sound');
});

test('an unknown pattern with no colours claims nothing', () => {
  assert.deepEqual(swatchFacets({ patternId: 'no-such-pattern' }), { family: null, pace: null, motion: null, sound: null });
});

test('chips widen within a group and narrow across groups', () => {
  assert.equal(matchesFilters(warmCalm, new Set()), true);
  assert.equal(matchesFilters(warmCalm, picked(['family', 'warm'], ['family', 'cool'])), true);
  assert.equal(matchesFilters(warmCalm, picked(['family', 'warm'], ['pace', 'restless'])), false);
  assert.equal(matchesFilters(coolFast, picked(['sound', 'sound'], ['motion', 'sparkle'])), true);
  assert.equal(matchesFilters(warmCalm, picked(['sound', 'sound'])), false);
});

test('only chips some swatch has are offered, and a picked chip stays', () => {
  const groups = availableFilters([warmCalm]);
  assert.deepEqual(groups.map(group => group.id), ['family', 'pace', 'motion']);
  assert.deepEqual(groups[0].chips.map(chip => chip.id), ['warm']);
  const kept = availableFilters([warmCalm], picked(['sound', 'sound']));
  assert.equal(kept.at(-1).id, 'sound');
});

test('search matches the name or the feel words', () => {
  assert.equal(matchesSearch('Ocean', 'oce', warmCalm), true);
  assert.equal(matchesSearch('Ocean', 'warm', warmCalm), true);
  assert.equal(matchesSearch('Ocean', 'Calm warm', warmCalm), true);
  assert.equal(matchesSearch('Ocean', 'calm ocean', warmCalm), true);
  assert.equal(matchesSearch('Ocean', 'cool', warmCalm), false);
  assert.equal(matchesSearch('Ocean', 'fast', coolFast), true);
  assert.equal(matchesSearch('Ocean', 'wa', coolFast), false);
  assert.ok(facetWords(coolFast).includes('sound'));
});

test('facets are not worked out when the name already answers', () => {
  assert.equal(matchesSearch('Ocean', 'ocean', () => { throw new Error('not needed'); }), true);
});
