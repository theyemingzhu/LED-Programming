import test from 'node:test';
import assert from 'node:assert/strict';
import { promotePatternFirst } from './installController.js';
import { deriveSectionPresentationRows, sectionPatternSource } from './sectionPresentation.js';

test('keeping Ocean after opening Fire still describes Ocean when the draft clears and the project reloads', () => {
  const fire = { id: 'card-fire', label: 'Fire', defaultLook: { patternId: 'fire' }, sectionLooks: {} };
  const ocean = { patternId: 'ocean' };
  const kept = promotePatternFirst({
    looks: [fire], activeLookId: fire.id, defaultLook: ocean,
    playlist: [{ type: 'pattern', patternId: 'fire' }, { type: 'pattern', patternId: 'aurora' }],
  }, ocean.patternId);
  for (const controller of [kept, JSON.parse(JSON.stringify(kept))]) {
    const before = structuredClone(controller);
    const target = { kind: 'all', id: 'all', look: controller.defaultLook };
    const sections = Array.from({ length: 5 }, (_, index) => ({
      kind: 'section', id: 'patch-' + index, look: { ...ocean, speed: index + 1 },
    }));
    const saved = controller.looks.find(item => item.id === controller.activeLookId);
    assert.deepEqual(sectionPatternSource({ saved, target, targets: [target, ...sections], look: target.look }),
      { patternId: 'ocean', savedName: '' });
    assert.equal(controller.playlist.length, 3);
    assert.equal(controller.activeLookId, 'card-fire');
    assert.deepEqual(controller, before);
  }
});

test('a matching named mix keeps its name, and a changed section is described by its own pattern', () => {
  const fire = { patternId: 'fire' }, ocean = { patternId: 'ocean' };
  const all = { kind: 'all', id: 'all', look: fire };
  const one = { kind: 'section', id: 'one', look: fire };
  const two = { kind: 'section', id: 'two', zoneId: 'ring', look: ocean };
  const saved = { id: 'fire', label: 'Named section mix', defaultLook: fire, sectionLooks: { ring: ocean } };
  const targets = [all, one, two];
  assert.equal(sectionPatternSource({ saved, targets, target: all, look: fire }).savedName, saved.label);
  assert.deepEqual(sectionPatternSource({ saved, targets, target: two, look: ocean }),
    { patternId: 'ocean', savedName: saved.label });
  const changed = { ...one, look: ocean };
  assert.deepEqual(sectionPatternSource({ saved, targets: [all, changed, two], target: all, look: fire }),
    { patternId: 'ocean', savedName: '' });
  assert.deepEqual(sectionPatternSource({ saved, targets: [all, changed, two], target: changed, look: ocean }),
    { patternId: 'ocean', savedName: '' });
});

test('section presentation keeps patch identity distinct from zones and GPIOs', () => {
  const targets = [
    { id: 'all', kind: 'all', label: 'All sections', pixelCount: 5, look: { patternId: 'fire' } },
    { id: 'patch-a', zoneId: 'zone-a', kind: 'section', label: 'Branch', pixelCount: 3, ranges: [{ start: 0, count: 3 }], look: { patternId: 'fire' } },
    { id: 'patch-b', zoneId: 'zone-b', kind: 'section', label: 'Open line', pixelCount: 2, ranges: [{ start: 3, count: 2 }], look: { patternId: 'ocean' } },
  ];
  const compiledWiring = {
    ok: true,
    outputs: [{ id: 'out-a', pin: 16 }, { id: 'out-b', pin: 17 }],
    pixels: [
      { outputId: 'out-a' }, { outputId: 'out-b' }, { outputId: 'out-b' },
      { outputId: 'out-b' }, { outputId: 'out-b' },
    ],
  };
  const rows = deriveSectionPresentationRows({ targets, compiledWiring, patternNameFor: id => ({ fire: 'Fire', ocean: 'Ocean' })[id] });
  assert.deepEqual(rows.map(row => row.id), ['all', 'patch-a', 'patch-b']);
  assert.equal(rows[0].lookLabel, 'Mixed');
  assert.deepEqual(rows[1].outputIds, ['out-a', 'out-b']);
  assert.deepEqual(rows[1].pins, [16, 17]);
  assert.equal(rows[1].routeLabel, 'GPIO 16 · GPIO 17');
  assert.equal(rows[1].zoneId, 'zone-a');
  assert.equal(rows[2].routeLabel, 'GPIO 17');
});

test('All shows the shared effective section look even when its saved default differs', () => {
  const rows = deriveSectionPresentationRows({
    targets: [
      { id: 'all', kind: 'all', look: { patternId: 'fire' } },
      { id: 'one', kind: 'section', look: { patternId: 'ocean', speed: 1 } },
      { id: 'two', kind: 'section', look: { speed: 1, patternId: 'ocean' } },
    ],
    patternNameFor: id => id === 'ocean' ? 'Ocean' : 'Fire',
  });
  assert.equal(rows[0].lookLabel, 'Ocean');
  assert.equal(rows[0].patternId, 'ocean');
});

test('rows carry the full look so a colour change reaches the row swatch', () => {
  const targets = [
    { id: 'all', kind: 'all', label: 'All sections', pixelCount: 3, look: { patternId: 'fire' } },
    { id: 'a', kind: 'section', label: 'A', pixelCount: 3, ranges: [{ start: 0, count: 3 }], look: { patternId: 'fire', customHue: 120 } },
  ];
  const rows = deriveSectionPresentationRows({ targets });
  assert.equal(rows[1].look.customHue, 120);
  assert.equal(rows[0].look.customHue, 120);
});
