import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humLook, humName, humRender, keepHumLook } from './stageHum.js';
import { allLayers, normalizeGroupings, unsortedStripIds } from './groupings.js';
import { activeColumnId, columnView, columnsOf } from './compColumns.js';

const steady = (seconds, pitchHz = 120) => Array.from({ length: seconds * 30 }, () => ({ level: 0.5, pitchHz }));

test('a low steady hum makes a look and says so; silence makes none', () => {
  const look = humLook(steady(3));
  assert.match(look.sentence, /low, steady voice/);
  assert.equal(look.make.movement, 'waves');
  assert.ok(look.recipe);
  const silent = humLook(Array.from({ length: 90 }, () => ({ level: 0, pitchHz: null })));
  assert.equal(silent.recipe, null);
  assert.match(silent.sentence, /could not hear/);
});

test('the name is whose voice it was, or the look\'s own, and never one already used', () => {
  const { make } = humLook(steady(3));
  assert.equal(humName(' Ada ', make), "Ada's light");
  assert.equal(humName('Ada', make, ["ada's light"]), "Ada's light 2");
  assert.ok(humName('', make).length > 3);
});

test('the light has one colour for every light, per strip when the counts fit', () => {
  const { recipe } = humLook(steady(3));
  const places = Array.from({ length: 12 }, (_, index) => ({ index }));
  const frame = humRender(recipe, [6, 6], 1000)(places, 3000);
  assert.equal(frame.length, 12);
  assert.ok(frame.every(rgb => rgb.length === 3 && rgb.every(v => v >= 0 && v <= 255)));
  assert.deepEqual(frame.slice(0, 6), frame.slice(6));
  assert.equal(humRender(recipe, [5], 0)(places, 0).length, 12);
});

test('keeping makes a swatch and a new comp where everything plays it, and leaves the old comp', () => {
  const strips = ['a', 'b'].map(id => ({ id, name: id, pixels: [{ x: 0, y: 0 }], pixelCount: 1 }));
  const state = normalizeGroupings(null, strips);
  const { recipe, make } = humLook(steady(3));
  const before = state.groupings.find(item => item.id === state.activeId);
  const made = keepHumLook(state, recipe, { typed: 'Ada', make, strips });
  const grouping = made.state.groupings.find(item => item.id === state.activeId);
  assert.equal(columnsOf(grouping).length, columnsOf(before).length + 1);
  assert.equal(activeColumnId(grouping), made.columnId);
  assert.equal(made.name, "Ada's light");
  const view = columnView(made.state, grouping.id, made.columnId);
  const looks = [...allLayers(view.layers).map(layer => layer.look), ...unsortedStripIds(view, strips).map(id => view.stripLooks[id])];
  assert.ok(looks.length > 0);
  assert.ok(looks.every(look => look?.swatchId === made.swatchId));
  const first = columnView(made.state, grouping.id, columnsOf(grouping)[0].id);
  assert.ok(allLayers(first.layers).every(layer => layer.look?.swatchId !== made.swatchId));
});
