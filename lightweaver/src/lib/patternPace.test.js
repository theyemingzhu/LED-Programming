import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GALLERY_TARGET_SECONDS, KNOWN_PACE_IDS, basePace, builtPace, busiestRatio, formatPaceSeconds, gallerySpeedOf, paceOf, paceWords,
} from './patternPace.js';
import { CORE_CARD_PATTERN_BANK } from './cardPatternBank.js';
import { LOOK_SPEED_MIN } from './controlScale.js';

test('card patterns at 1x read in seconds, from the card renderer', () => {
  assert.equal(paceOf('plasma', 1).short, '3.1 s');
  assert.equal(paceOf('aurora', 1).sentence, 'One wave every 4.6 s.');
  assert.equal(paceOf('rainbow', 1).feel, 'restless');
  assert.equal(paceOf('meteor', 1).sentence, 'Crosses 100 lights in 1.8 s.');
  assert.equal(paceOf('meteor', 1, { lights: 50 }).sentence, 'Crosses 50 lights in 0.90 s.');
  assert.equal(paceOf('sparkle', 1).sentence, 'The sparkles change every 0.07 s.');
});

test('speed divides the cycle', () => {
  assert.equal(paceOf('plasma', 0.5).seconds, paceOf('plasma', 1).seconds * 2);
  assert.equal(paceOf('aurora', 0.25).short, '18 s');
});

test('gallery pace slows to the target for its kind and never speeds up', () => {
  for (const id of KNOWN_PACE_IDS) {
    const pace = paceOf(id, 1);
    assert.ok(pace.gallerySpeed <= 1 && pace.gallerySpeed >= LOOK_SPEED_MIN, id);
    const at = paceOf(id, pace.gallerySpeed);
    assert.equal(at.busy, false, `${id} is calm at gallery pace`);
    assert.equal(at.atGallery, true, id);
    if (pace.gallerySpeed < 1) {
      const target = GALLERY_TARGET_SECONDS[pace.kind];
      assert.ok(Math.abs(at.seconds - target) / target < 0.1, `${id} lands near ${target} s`);
    }
  }
  assert.equal(gallerySpeedOf('warm-fade'), 1);
  assert.equal(gallerySpeedOf('plasma'), 0.13);
});

test('the fast card looks are busy at 1x', () => {
  for (const id of ['aurora', 'plasma', 'ocean', 'ripple', 'rainbow', 'meteor', 'chase', 'sparkle']) {
    assert.equal(paceOf(id, 1).busy, true, id);
  }
  assert.equal(paceOf('warm-fade', 1).busy, false);
});

test('every moving pattern on the card has a pace', () => {
  const still = new Set(['custom-color', 'warm-white', 'cool-white', 'photo-white', 'blackout', 'off']);
  for (const pattern of CORE_CARD_PATTERN_BANK) {
    if (still.has(pattern.id)) continue;
    assert.ok(basePace(pattern.id), `${pattern.id} has a pace`);
  }
});

test('unknown patterns give null, so the plain multiplier stays', () => {
  assert.equal(paceOf('nope', 1), null);
  assert.equal(paceOf('', 1), null);
  assert.equal(paceOf('built:unknown', 1), null);
  assert.equal(paceWords(null), '');
});

test('a built recipe is as fast as its fastest layer', () => {
  const recipe = {
    version: 1, palette: ['#100404', '#e0a040'],
    layers: [
      { source: { node: 'palette', speed: 0.04 }, blend: 'crossfade', opacity: 1 },
      { source: { node: 'wave', speed: -0.1 }, blend: 'add', opacity: 0.5 },
    ],
  };
  const pace = builtPace(recipe);
  assert.equal(pace.kind, 'wave');
  assert.equal(Math.round(pace.cycle), 10);
});

test('busiestRatio finds the fastest look, relative to its gallery target', () => {
  const ratio = busiestRatio([{ patternId: 'warm-fade', speed: 1 }, { patternId: 'plasma', speed: 1 }, { patternId: 'nope' }]);
  assert.ok(Math.abs(ratio - paceOf('plasma', 1).seconds / 24) < 1e-9);
  assert.equal(busiestRatio([{ patternId: 'nope' }]), null);
});

test('seconds are written the way people say them', () => {
  assert.deepEqual([0.07, 3.07, 4, 24, 95, 480].map(formatPaceSeconds), ['0.07 s', '3.1 s', '4 s', '24 s', '1 min 35 s', '8 min']);
  assert.equal(formatPaceSeconds(0), '');
});

test('the card bank\'s other names move like the pattern they play', () => {
  assert.equal(paceOf('jellyfish', 1).short, paceOf('ocean', 1).short);
  assert.equal(paceOf('strobe-color', 1).short, paceOf('neon', 1).short);
});

test('strobing and stepping patterns are never offered to a calm loop', async () => {
  const { calmSuitable, runtimePatternId } = await import('./patternPace.js');
  assert.equal(runtimePatternId('deep-sea'), 'ocean');
  assert.equal(calmSuitable('strobe-color'), false);
  assert.equal(calmSuitable('lightning-storm'), false);
  assert.equal(calmSuitable('aurora'), true);
});
