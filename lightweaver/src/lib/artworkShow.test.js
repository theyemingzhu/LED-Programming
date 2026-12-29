import test from 'node:test';
import assert from 'node:assert/strict';
import { describeParts, isRealName, readArtwork } from './artworkReading.js';
import { applyShow, planShow, showOrder } from './showComposer.js';
import { SHOW_MOODS } from './showMoods.js';
import { paintComp, pictureLights } from './showPicture.js';
import { paletteIsTasteful } from './exploreGenerator.js';
import { customSwatches, normalizeGroupings } from './groupings.js';
import { columnsOf } from './compColumns.js';
import { normalizeCardPlaylist } from './cardPlaylist.js';
import { prepareCardDeployment } from './cardDeployment.js';
import { prepareCardStoragePayload } from './cardStoragePayload.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { makeDefaultWiring } from './wiringModel.js';

// ---- pieces, drawn the way the SVG import leaves them: strips with LEDs along each path

const TAU = Math.PI * 2;
const C = 500;
const polar = (r, turn) => ({ x: C + r * Math.sin(turn * TAU), y: C - r * Math.cos(turn * TAU) });
let made = 0;
const strip = (pixels, { closed = false, layer = 'Layer 1' } = {}) => {
  made += 1;
  return { id: `s${made}`, name: `${layer} · Path ${made}`, sourceLayerId: layer, closed, pixels, pixelCount: pixels.length };
};
const circle = (r, n, options = {}, at = { x: C, y: C }) => strip(Array.from({ length: n }, (_, i) => ({ x: at.x + r * Math.sin((i / n) * TAU), y: at.y - r * Math.cos((i / n) * TAU) })), { closed: true, ...options });
const petal = (r0, r1, width, turn, n, options = {}) => strip(Array.from({ length: n }, (_, i) => {
  const t = (i / n) * 2; const up = t <= 1 ? t : 2 - t;
  return polar(r0 + (r1 - r0) * up, turn + (t <= 1 ? 1 : -1) * width * Math.sin(up * Math.PI));
}), { closed: true, ...options });
const line = (from, to, n, options = {}) => strip(Array.from({ length: n }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / (n - 1), y: from.y + ((to.y - from.y) * i) / (n - 1) })), options);
const layersOf = strips => [...new Set(strips.map(item => item.sourceLayerId))].map(id => ({ layerId: id, name: id }));

// Six copied wedges, each its own nameless layer, with a hub and an outer ring.
function wedges() {
  const out = [circle(50, 20, { layer: 'Layer 1' })];
  for (let i = 0; i < 6; i += 1) {
    const layer = `Layer ${i + 2}`;
    out.push(petal(80, 300, 0.05, i / 6, 30, { layer }), circle(14, 5, { layer }, polar(340, i / 6 + 1 / 12)), line(polar(360, i / 6), polar(440, i / 6), 6, { layer }));
  }
  return [...out, circle(470, 160, { layer: 'Layer 9' })];
}
// A file whose layers are named.
function named() {
  const each = (n, make) => Array.from({ length: n }, (_, i) => make(i / n));
  return [circle(60, 22, { layer: 'Centre' }), ...each(8, a => petal(90, 230, 0.03, a, 20, { layer: 'Inner_petals' })), circle(255, 90, { layer: 'Ring' }),
    ...each(8, a => petal(280, 430, 0.03, a + 1 / 16, 24, { layer: 'Outer_petals' })), circle(460, 170, { layer: 'Border' })];
}
function tree() {
  return [circle(70, 26, { layer: 'Moon' }, { x: 760, y: 180 }), line({ x: 500, y: 860 }, { x: 500, y: 300 }, 34, { layer: 'Trunk' }),
    ...[0, 1, 2, 3, 4].map(i => line({ x: 500, y: 640 - i * 60 }, { x: 500 + (i % 2 ? 200 : -200), y: 500 - i * 60 }, 15, { layer: 'Branches' })),
    line({ x: 60, y: 870 }, { x: 940, y: 850 }, 54, { layer: 'Hills' })];
}
const rings = () => Array.from({ length: 9 }, (_, i) => circle(50 + i * 50, 19 * (i + 1)));
const PIECES = { wedges, named, tree, rings, one: () => [circle(200, 60)], line: () => [line({ x: 0, y: 0 }, { x: 900, y: 0 }, 60)], pair: () => [line({ x: 0, y: 0 }, { x: 0, y: 500 }, 20), line({ x: 300, y: 0 }, { x: 300, y: 500 }, 20)] };
const shown = reading => reading.readings.find(item => item.id === reading.recommended);
const names = reading => shown(reading).parts.map(part => part.name);

// ---- reading

test('copied wedges read as petals, dots and rays from the centre out, not as six wedges', () => {
  const strips = wedges();
  const reading = readArtwork(strips, layersOf(strips));
  assert.equal(reading.radial, true);
  assert.equal(reading.fold, 6);
  assert.equal(reading.recommended, 'shape');
  assert.deepEqual(names(reading), ['Centre', '6 petals', '6 dots', '6 rays', 'Border']);
  assert.deepEqual(shown(reading).parts.map(part => part.role), ['heart', 'field', 'accent', 'accent', 'frame']);
  assert.deepEqual(shown(reading).parts.at(-1).flow, { kind: 'around', centre: { x: 500, y: 500 }, repeats: 6 });
});

test('a file with named layers is taken at its word, with the names made readable', () => {
  const strips = named();
  const reading = readArtwork(strips, layersOf(strips));
  assert.equal(reading.recommended, 'layers');
  assert.deepEqual(names(reading), ['Centre', 'Inner petals', 'Ring', 'Outer petals', 'Border']);
  assert.equal(reading.fold, 8);
  assert.equal(describeParts(shown(reading).parts), 'Centre, inner petals, ring, outer petals and border');
});

test('a landscape has no centre: its light climbs, and the moon is its heart', () => {
  const strips = tree();
  const reading = readArtwork(strips, layersOf(strips));
  assert.equal(reading.radial, false);
  assert.deepEqual(names(reading), ['Hills', 'Trunk', 'Branches', 'Moon']);
  assert.equal(shown(reading).parts.find(part => part.role === 'heart').name, 'Moon');
  assert.deepEqual(shown(reading).parts.find(part => part.name === 'Branches').flow, { kind: 'straight', angle: 270 });
});

test('many rings gather into a few', () => {
  const reading = readArtwork(rings());
  assert.deepEqual(names(reading), ['Centre', 'Inner rings', 'Middle rings', 'Outer rings', 'Border']);
});

test('names a drawing program makes up are not names', () => {
  for (const name of ['Layer 2', 'Layer_12', '<Group>', 'g14', 'wedge-0', 'GPIO 16', 'path3', 'Path 7 copy', '12']) assert.equal(isRealName(name.replace(/[<>]/g, '')), false, name);
  for (const name of ['Petals', 'Inner_petals', 'Moon', 'Layer of leaves', 'Ring light']) assert.equal(isRealName(name), true, name);
});

test('every reading of every piece holds each strip exactly once, in at most eight parts, with one heart or only a field', () => {
  for (const [key, make] of Object.entries(PIECES)) {
    const strips = make();
    const reading = readArtwork(strips, layersOf(strips));
    assert.ok(reading.readings.some(item => item.id === reading.recommended), key);
    for (const { id, parts } of reading.readings) {
      assert.deepEqual(parts.flatMap(part => part.stripIds).sort(), strips.map(item => item.id).sort(), `${key} ${id}`);
      assert.ok(parts.length <= 8, `${key} ${id}`);
      assert.equal(parts.filter(part => part.role === 'heart').length, parts.length > 1 ? 1 : 0, `${key} ${id}`);
      assert.ok(parts.some(part => part.role === 'field'), `${key} ${id}`);
      assert.equal(new Set(parts.map(part => part.name)).size, parts.length, `${key} ${id} names`);
    }
  }
});

test('nothing to read is null, and strips without a layer or a shape still read', () => {
  assert.equal(readArtwork([]), null);
  assert.equal(readArtwork([{ id: 'a', pixels: [] }]), null);
  assert.equal(readArtwork([{ id: 'a', pixels: [{ x: 1, y: 1 }] }]).readings[0].parts.length, 1);
});

test('a few hundred strips read quickly', () => {
  const strips = Array.from({ length: 24 }, (_, i) => Array.from({ length: 20 }, (_, k) => circle(5, 6, {}, polar(100 + k * 20, i / 24)))).flat();
  const from = performance.now();
  assert.equal(readArtwork(strips).fold >= 8, true);
  assert.ok(performance.now() - from < 3000);
});

// ---- composing

const each = visit => {
  for (const [key, make] of Object.entries(PIECES)) {
    const strips = make();
    const reading = readArtwork(strips, layersOf(strips));
    for (const { id, parts } of reading.readings) for (const mood of SHOW_MOODS) for (const seed of [0, 1, 2, 5]) visit({ label: `${key}/${id}/${mood.id}/${seed}`, strips, parts, mood, seed });
  }
};

test('every mood keeps to colours that sit well together', () => {
  for (const mood of SHOW_MOODS) for (const [role, ramp] of Object.entries(mood.ramps)) assert.ok(paletteIsTasteful(ramp), `${mood.id} ${role}`);
});

test('the same seed gives the same show, another seed another one', () => {
  const { parts } = shown(readArtwork(wedges()));
  const plan = seed => JSON.stringify([...planShow({ parts, moodId: 'golden', seed }).recipes]);
  assert.equal(plan(3), plan(3));
  assert.notEqual(plan(0), plan(1));
});

test('a show moves slowly, never goes out, and is brightest at Full glow', () => {
  each(({ label, strips, parts, mood, seed }) => {
    if (seed > 1) return;
    const plan = planShow({ parts, moodId: mood.id, seed });
    for (const { recipe } of plan.recipes.values()) for (const layer of recipe.layers) {
      assert.ok(layer.source.node === 'solid' || Math.abs(layer.source.speed) <= 0.08, `${label} speed`);
      assert.notEqual(layer.source.node, 'hash-sparkle', `${label}: hard flicker`);
    }
    const lights = pictureLights(strips, parts, { maxLights: 200 });
    const level = index => {
      let sum = 0; let least = Infinity;
      for (const t of [0, 7, 19, 31, 47]) {
        const out = paintComp(lights, plan, index, t, new Float32Array(lights.count * 3));
        for (let i = 0; i < lights.count; i += 1) { const peak = Math.max(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]); sum += peak; least = Math.min(least, peak); }
      }
      return { mean: sum, least };
    };
    const levels = plan.comps.map((_, index) => level(index));
    assert.ok(levels.every(item => item.least > 2), `${label} an LED goes out`);
    assert.ok(levels[3].mean > levels[0].mean && levels[3].mean > levels[5].mean, `${label} full glow`);
  });
});

test('light that goes round a part has no seam where the end meets the start', () => {
  each(({ label, parts, mood, seed }) => {
    const plan = planShow({ parts, moodId: mood.id, seed });
    for (const comp of plan.comps) for (const part of parts) {
      if (part.flow?.kind !== 'around') continue;
      for (const layer of plan.recipes.get(comp.cells[part.id].key).recipe.layers) {
        assert.ok(layer.source.node === 'solid' || (layer.source.node === 'wave' && Number.isInteger(layer.source.frequency)), label);
      }
    }
  });
});

test('a show is a new arrangement of six comps and leaves the others alone', () => {
  const strips = named();
  const before = normalizeGroupings(null, strips);
  const { parts } = shown(readArtwork(strips, layersOf(strips)));
  const { state, groupingId, playlist } = applyShow({ state: before, plan: planShow({ parts, moodId: 'hearth' }), minutes: 15 });
  assert.deepEqual(state.groupings[0], before.groupings[0]);
  const grouping = state.groupings.find(item => item.id === groupingId);
  assert.equal(grouping.name, 'Hearth');
  assert.deepEqual(grouping.layers.map(layer => layer.name), parts.map(part => part.name));
  assert.deepEqual(columnsOf(grouping).map(column => column.name), ['First light', 'Opening', 'In bloom', 'Full glow', 'Drifting', 'Last light']);
  assert.deepEqual(playlist.map(entry => entry.label), columnsOf(grouping).map(column => column.name));
  // Reading it back from a saved project changes nothing.
  assert.deepEqual(normalizeGroupings(JSON.parse(JSON.stringify(state)), strips), state);
  const kept = normalizeCardPlaylist(playlist, { allowEmpty: true, groupingIds: [groupingId], groupings: state });
  assert.deepEqual(kept.map(entry => [entry.id, entry.dwellSeconds, entry.columnId]), playlist.map(entry => [entry.id, entry.dwellSeconds, entry.columnId]));
  // A second one of the same mood gets a name of its own.
  const again = applyShow({ state, plan: planShow({ parts, moodId: 'hearth', seed: 1 }), minutes: 15 });
  assert.equal(again.state.groupings.at(-1).name, 'Hearth 2');
});

test('a show lasts as long as asked and never plays one comp twice running', () => {
  const strips = named();
  const { parts } = shown(readArtwork(strips));
  for (const minutes of [5, 15, 60, 180]) {
    const { playlist } = applyShow({ state: normalizeGroupings(null, strips), plan: planShow({ parts, moodId: 'golden' }), minutes });
    const total = playlist.reduce((sum, entry) => sum + entry.dwellSeconds, 0) / 60;
    assert.ok(Math.abs(total - minutes) < 0.6, `${minutes}: ${total}`);
    assert.equal(playlist.length, showOrder(minutes).length);
    assert.ok(playlist.length <= 16);
    playlist.forEach((entry, i) => {
      assert.notEqual(entry.columnId, playlist[(i + 1) % playlist.length].columnId);
      assert.ok(entry.fade.ms <= entry.dwellSeconds * 500, 'a fade leaves half the Moment to look at');
    });
  }
});

test('a part scattered over the wiring is divided so each card part holds its runs', () => {
  const strips = wedges();
  const { parts } = shown(readArtwork(strips));
  const { state } = applyShow({ state: normalizeGroupings(null, strips), plan: planShow({ parts, moodId: 'water' }), wiringOrder: strips.map(item => item.id), maxRuns: 4 });
  const petals = state.groupings.at(-1).layers.filter(layer => layer.name.startsWith('6 petals'));
  assert.deepEqual(petals.map(layer => [layer.name, layer.children.length]), [['6 petals', 4], ['6 petals (2)', 2]]);
  assert.deepEqual(petals[0].look, petals[1].look);
  assert.deepEqual(petals[0].flow, petals[1].flow);
});

// ---- on the card

const CARD = { symmetrySides: 1, layerArrangements: 1, lookZoneSets: 1, layerFlow: 1, layerRecipes: 1, timeline: 1, configFileStore: 1, largeTables: 1 };
test('a whole evening of any mood is played by the card itself: one layout, few recipes, room to spare', () => {
  for (const make of [wedges, named, tree, rings]) {
    const strips = make();
    const { parts } = shown(readArtwork(strips, layersOf(strips)));
    for (const mood of SHOW_MOODS) {
      const plan = planShow({ parts, moodId: mood.id, seed: 2 });
      const { state, playlist } = applyShow({ state: normalizeGroupings(null, strips), plan, minutes: 180, wiringOrder: strips.map(item => item.id) });
      assert.ok(customSwatches(state).length <= 24, 'swatches');
      const { config, runtimePackage } = prepareCardDeployment({
        projectId: 'piece', projectName: 'Piece', projectRevision: 1, strips, patchBoard: createDefaultPatchBoard(strips), wiring: makeDefaultWiring(strips),
        groupings: state, standaloneController: { playlist, controls: { playlist: { enabled: true, end: 'repeat' } } },
      }, { capabilities: CARD });
      assert.equal(config.zoneSets, undefined, 'all six comps share one layout');
      assert.equal(config.zones.length, parts.length);
      assert.ok(config.zones.every(zone => zone.patternId.startsWith('built:')));
      assert.ok(config.recipes.length <= 12, `${config.recipes.length} recipes`);
      assert.ok(config.flows.length <= 8);
      assert.ok(prepareCardStoragePayload(runtimePackage, { maxBytes: 65536 }).bytes < 60000);
    }
  }
});

test('a drawing of many paths is counted by its layers, not its paths, and refused in words when it still has too many', () => {
  const strips = wedges();
  assert.ok(strips.length > 12);
  const build = groupings => prepareCardDeployment({
    projectId: 'piece', projectName: 'Piece', projectRevision: 1, strips, patchBoard: createDefaultPatchBoard(strips), wiring: makeDefaultWiring(strips), groupings, standaloneController: {},
  });
  assert.throws(() => build(undefined), /20 separate parts and a card plays up to 12/);
  let loose = normalizeGroupings(null, strips);
  loose = { ...loose, groupings: loose.groupings.map(grouping => ({ ...grouping, layers: [] })) };
  assert.throws(() => build(loose), /12/);
  const { state } = applyShow({ state: normalizeGroupings(null, strips), plan: planShow({ parts: shown(readArtwork(strips)).parts, moodId: 'golden' }) });
  assert.doesNotThrow(() => build(state));
});
