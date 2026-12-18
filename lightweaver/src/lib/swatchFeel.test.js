import test from 'node:test';
import assert from 'node:assert/strict';
import { FEELS, feelFields, feelOf, isFeelId } from './swatchFeel.js';
import { normalizeBreatheSettings } from './breatheEnvelope.js';

test('six feels in order, each with a name and a description', () => {
  assert.deepEqual(FEELS.map(feel => feel.id), ['still', 'breathe', 'deep-breathe', 'wander', 'breathe-wander', 'evolve']);
  for (const feel of FEELS) assert.ok(feel.name && feel.description);
  assert.equal(isFeelId('wander'), true);
  assert.equal(isFeelId('nope'), false);
});

test('feelFields gives exactly the card zone fields', () => {
  const keys = ['breatheCycleSeconds', 'breatheLowerPct', 'breatheUpperPct', 'customBreathe', 'customDrift'];
  for (const feel of FEELS) {
    // Evolve adds its own field; every other feel gives exactly the breathe and drift fields.
    assert.deepEqual(Object.keys(feelFields(feel.id)).sort(), feel.id === 'evolve' ? [...keys, 'evolve'].sort() : keys);
  }
  assert.deepEqual(feelFields('evolve'), { ...feelFields('still'), evolve: true });
  assert.deepEqual(feelFields('still'), { customBreathe: false, breatheLowerPct: 85, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false });
  assert.deepEqual(feelFields('breathe'), { customBreathe: true, breatheLowerPct: 70, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false });
  assert.deepEqual(feelFields('deep-breathe'), { customBreathe: true, breatheLowerPct: 45, breatheUpperPct: 100, breatheCycleSeconds: 14, customDrift: false });
  assert.equal(feelFields('wander').customDrift, true);
  assert.equal(feelFields('wander').customBreathe, false);
  assert.deepEqual(feelFields('breathe-wander'), { ...feelFields('breathe'), customDrift: true });
});

test('every feel is within the card ranges and survives normalisation', () => {
  for (const feel of FEELS) {
    const fields = feelFields(feel.id);
    assert.deepEqual(normalizeBreatheSettings(fields), {
      breatheLowerPct: fields.breatheLowerPct, breatheUpperPct: fields.breatheUpperPct, breatheCycleSeconds: fields.breatheCycleSeconds,
    });
  }
});

test('feelOf maps fields back, and anything else is still', () => {
  for (const feel of FEELS) assert.equal(feelOf(feelFields(feel.id)), feel.id);
  assert.equal(feelOf(undefined), 'still');
  assert.equal(feelOf({}), 'still');
  assert.equal(feelOf({ customBreathe: true, breatheLowerPct: 10, breatheUpperPct: 20, breatheCycleSeconds: 5 }), 'still');
});
