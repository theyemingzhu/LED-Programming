import test from 'node:test';
import assert from 'node:assert/strict';
import { lookColours, momentGradient, momentColourStops } from './timelineColours.js';
import { generatorInputs } from './generatorInputs.js';
import { shownStops } from '../../../lib/swatchMotionPrint.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';

// What a pattern shows in its own colours (the same render as the canvas).
const shows = id => shownStops({ patternId: id, palette: REAL_PATTERN_BY_ID.get(id).pal });

const look = { id: 'mix', defaultLook: { patternId: 'fire' }, sectionLooks: { a: { patternId: 'fire' }, b: { patternId: 'ocean' } } };

test('a saved look takes the colours of the patterns its sections play, each once', () => {
  const colours = lookColours(look);
  assert.deepEqual(colours, [...shows('fire').slice(0, 3), ...shows('ocean').slice(0, 3)]);
  assert.ok(colours.length >= 2);
  assert.deepEqual(lookColours({ defaultLook: { patternId: 'fire' } }), lookColours({ patternId: 'fire' }));
  assert.deepEqual(lookColours({}), []);
});

test('a Moment that carries colours is drawn with them, on the track and on the closed bar', () => {
  const moment = { type: 'combo', layers: [], colours: lookColours(look) };
  assert.match(momentGradient(moment, { groupings: [] }), /^linear-gradient/);
  assert.deepEqual(momentColourStops(moment, { groupings: [] }), lookColours(look).slice(0, 4));
});

test('Make a timeline is not offered a comp whose layers have no pattern', () => {
  const arrangements = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Empty', layers: [], stripLooks: {} }] };
  const inputs = generatorInputs({ arrangements, savedLooks: [look] });
  assert.deepEqual(inputs.comps, []);
  assert.deepEqual(inputs.savedLooks[0].colours, lookColours(look).slice(0, 4));
});
