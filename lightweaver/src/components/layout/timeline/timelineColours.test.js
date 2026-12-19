import test from 'node:test';
import assert from 'node:assert/strict';
import { lookColours, momentGradient, momentColourStops } from './timelineColours.js';
import { filmFrameSeconds } from './timelineColours.js';
import { generatorInputs } from './generatorInputs.js';

const look = { id: 'mix', defaultLook: { patternId: 'fire' }, sectionLooks: { a: { patternId: 'fire' }, b: { patternId: 'ocean' } } };

test('a saved look takes the colours of the patterns its sections play, each once', () => {
  const colours = lookColours(look);
  assert.equal(colours.length, 6);
  assert.deepEqual(lookColours({ defaultLook: { patternId: 'fire' } }), lookColours({ patternId: 'fire' }));
  assert.deepEqual(lookColours({}), []);
});

test('a Moment that carries colours is drawn with them, on the track and on the closed bar', () => {
  const moment = { type: 'combo', layers: [], colours: lookColours(look) };
  assert.match(momentGradient(moment, { groupings: [] }), /^linear-gradient/);
  assert.equal(momentColourStops(moment, { groupings: [] }).length, 4);
});

test('Make a timeline is not offered a comp whose layers have no pattern', () => {
  const arrangements = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Empty', layers: [], stripLooks: {} }] };
  const inputs = generatorInputs({ arrangements, savedLooks: [look] });
  assert.deepEqual(inputs.comps, []);
  assert.equal(inputs.savedLooks[0].colours.length, 4);
});

test('film frames: the shortest step that keeps a frame readable at this zoom', () => {
  assert.equal(filmFrameSeconds(40), 1);
  assert.equal(filmFrameSeconds(20), 2);
  assert.equal(filmFrameSeconds(3), 15);
  assert.equal(filmFrameSeconds(0), 300);
});
