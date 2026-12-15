import test from 'node:test';
import assert from 'node:assert/strict';

import { ARTWORK_LIGHT_FALLBACK_COLOR, artworkLightFrom, patternColors } from './artworkLight.js';
import { makePatternPlaylistItem } from './cardPlaylist.js';

const HEX = /^#[0-9a-f]{6}$/;

test('with no playlist the light is the active pattern: its label and palette', () => {
  const light = artworkLightFrom({ standaloneController: {}, activePatternId: 'aurora' });
  assert.equal(light.name, 'Aurora');
  assert.ok(light.colors.length >= 1 && light.colors.length <= 6);
  assert.ok(light.colors.every(color => HEX.test(color)));
});

test('the first enabled playlist entry wins over the active pattern', () => {
  const first = { ...makePatternPlaylistItem('ocean'), enabled: false };
  const second = makePatternPlaylistItem('fire');
  const light = artworkLightFrom({ standaloneController: { playlist: [first, second] }, activePatternId: 'aurora' });
  assert.equal(light.name, 'Fire');
  assert.deepEqual(light.colors, patternColors('fire'));
});

test('a saved look is named by its label and coloured by its default pattern', () => {
  const controller = {
    looks: [{ id: 'dusk', label: 'Dusk', defaultLook: { patternId: 'ocean' }, sectionLooks: {} }],
    playlist: [{ id: 'combo-dusk', type: 'combo', lookId: 'dusk', label: 'Dusk', enabled: true }],
  };
  const light = artworkLightFrom({ standaloneController: controller, activePatternId: 'aurora' });
  assert.equal(light.name, 'Dusk');
  assert.deepEqual(light.colors, patternColors('ocean'));
});

test('an arrangement has no pattern colours, so the neutral fallback is sent with its name', () => {
  const controller = { playlist: [{ id: 'comp-a', type: 'comp', groupingId: 'a', label: 'Both sides', enabled: true }] };
  assert.deepEqual(artworkLightFrom({ standaloneController: controller }), {
    name: 'Both sides', colors: [ARTWORK_LIGHT_FALLBACK_COLOR],
  });
});

test('nothing named means no light', () => {
  assert.equal(artworkLightFrom({ standaloneController: null, activePatternId: '' }), null);
  assert.deepEqual(patternColors(''), []);
});
