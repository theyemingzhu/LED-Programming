import test from 'node:test';
import assert from 'node:assert/strict';
import { galleryPaceAll, galleryPaceSentence } from './galleryPaceAll.js';
import { normalizeGroupings, swatchOf, updateSwatch } from './groupings.js';
import { gallerySpeedOf } from './patternPace.js';

const project = () => ({
  groupings: updateSwatch(normalizeGroupings(null), 'plasma', { speed: 2 }),
  patchBoard: { patches: [
    { id: 'a', playback: { patternId: 'fire', speed: 2, brightness: 0.5 } },
    { id: 'b', playback: { patternId: 'fire', speed: 2 } },
    { id: 'c', playback: { patternId: 'aurora', speed: 0.05 } },
  ] },
  controller: {
    defaultLook: { patternId: 'aurora', speed: 1.5 },
    looks: [
      { id: 'mine', defaultLook: { patternId: 'ocean', speed: 3 }, sectionLooks: { a: { patternId: 'fire', speed: 2 } } },
      { id: 'recorded', nativeRecipe: {}, defaultLook: { patternId: 'fire', speed: 2 } },
    ],
  },
});

test('every look faster than gallery pace is slowed, once each', () => {
  const result = galleryPaceAll(project());
  assert.equal(swatchOf(result.groupings, 'plasma').speed, gallerySpeedOf('plasma'));
  assert.deepEqual(result.patchBoard.patches.map(patch => patch.playback.speed),
    [gallerySpeedOf('fire'), gallerySpeedOf('fire'), 0.05]);
  assert.equal(result.patchBoard.patches[0].playback.brightness, 0.5);
  assert.equal(result.controllerPatch.defaultLook.speed, gallerySpeedOf('aurora'));
  assert.equal(result.controllerPatch.looks[0].defaultLook.speed, gallerySpeedOf('ocean'));
  assert.equal(result.controllerPatch.looks[0].sectionLooks.a.speed, gallerySpeedOf('fire'));
  assert.equal(result.controllerPatch.looks[1].defaultLook.speed, 2);
  // one swatch, one section look (on two strips), one saved look, the default look
  assert.equal(result.count, 4);
  assert.equal(result.savedCount, 2);
});

test('a second press changes nothing and says so', () => {
  const first = galleryPaceAll(project());
  const input = { groupings: first.groupings, patchBoard: first.patchBoard, controller: { ...project().controller, ...first.controllerPatch } };
  const again = galleryPaceAll(input);
  assert.equal(again.count, 0);
  assert.equal(again.groupings, input.groupings);
  assert.equal(again.patchBoard, input.patchBoard);
  assert.equal(again.controllerPatch, null);
  assert.equal(galleryPaceSentence(again), 'Every look is already at gallery pace.');
});

test('the sentence counts and warns about saved looks', () => {
  assert.equal(galleryPaceSentence({ count: 12, savedCount: 0 }), '12 looks slowed to gallery pace.');
  assert.equal(galleryPaceSentence({ count: 1, savedCount: 1 }), '1 look slowed to gallery pace. Undo does not bring back saved looks or the default look.');
});
