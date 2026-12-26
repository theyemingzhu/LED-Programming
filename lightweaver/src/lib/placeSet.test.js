import test from 'node:test';
import assert from 'node:assert/strict';
import { getNormBounds, normalizedPatternPoint } from './frameEngine.js';
import { parseShapeMap } from './cardShapeMap.js';
import {
  dropIndex, foundSentence, orderPieces, pieceSpot, positionChanges, readPlaceSet, sharedLook, spotLabel,
  wallClockPlan, wallLayout, wallSentence, wallShapeMaps, writePlaceSet,
} from './placeSet.js';
import { RIPPLE_STEP_MS } from './placeRipple.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

// A square outline traced by `count` lights, `side` drawing units long.
const square = (id, side = 400, count = 40, at = 0) => ({
  id,
  pixels: Array.from({ length: count }, (_, index) => {
    const along = (index / count) * 4; const edge = Math.floor(along); const part = (along - edge) * side;
    return [{ x: at + part, y: at }, { x: at + side, y: at + part }, { x: at + side - part, y: at + side }, { x: at, y: at + side - part }][edge];
  }),
});
const spanOf = lights => [Math.min(...lights.map(light => light.x)), Math.max(...lights.map(light => light.x))];
const wiringOf = strip => compileWiring({ wiring: makeDefaultWiring([strip]), strips: [strip] });

const piece = (id, extra = {}) => ({
  artworkId: id, name: id.toUpperCase(), reachable: true, sharedClock: true,
  looks: [{ id: `${id}-1`, name: 'Ember' }, { id: `${id}-2`, name: 'Drift' }], currentLookId: `${id}-1`, ...extra,
});

test('pieces hang by position, then name, and three of them are left, middle and right', () => {
  const ordered = orderPieces([{ name: 'C', position: 2 }, { name: 'B', position: 0 }, { name: 'A', position: 0 }]);
  assert.deepEqual(ordered.map(item => item.name), ['A', 'B', 'C']);
  assert.deepEqual([0, 1, 2].map(index => spotLabel(pieceSpot(index, 3))), ['1 · Left', '2 · Middle', '3 · Right']);
  assert.deepEqual([0, 1].map(index => spotLabel(pieceSpot(index, 2))), ['1', '2']);
  assert.equal(spotLabel(pieceSpot(3, 4)), '4');
});

test('a new order saves only the positions that change, and leaves other pieces of the place alone', () => {
  // Position 1 belongs to a piece with no card, which is not in the list.
  const pieces = [{ id: 'a', name: 'A', position: 0 }, { id: 'b', name: 'B', position: 2 }, { id: 'c', name: 'C', position: 3 }];
  assert.deepEqual(positionChanges(pieces, ['b', 'a', 'c']), [{ id: 'b', position: 0, before: 2 }, { id: 'a', position: 2, before: 0 }]);
  assert.deepEqual(positionChanges(pieces, ['a', 'b', 'c']), []);
  // Pieces that all say 0 are numbered from the left.
  const flat = pieces.map(item => ({ ...item, position: 0 }));
  assert.deepEqual(positionChanges(flat, ['c', 'a', 'b']), [{ id: 'a', position: 1, before: 0 }, { id: 'b', position: 2, before: 0 }]);
  // A list that does not name every piece saves nothing.
  assert.deepEqual(positionChanges(pieces, ['b', 'a']), []);
});

test('a dragged piece lands by where its middle is', () => {
  const middles = [100, 300, 500];
  assert.equal(dropIndex(middles, 0, 120), 0);
  assert.equal(dropIndex(middles, 0, 310), 1);
  assert.equal(dropIndex(middles, 0, 900), 2);
  assert.equal(dropIndex(middles, 2, 50), 0);
});

test('the wall keeps the true sizes of the pieces and places them left to right with a gap', () => {
  const wall = wallLayout([
    { id: 'a', strips: [square('s', 400)], pxPerMm: 1 },
    { id: 'b', strips: [square('s', 400, 40, 1000)], pxPerMm: 2 },   // drawn elsewhere, half the size
    { id: 'c', strips: [square('s', 400)], pxPerMm: 1 },
  ]);
  assert.deepEqual(wall.pieces.map(item => Math.round(item.box.w)), [400, 200, 400]);
  assert.deepEqual(wall.pieces.map(item => Math.round(item.box.x)), [0, 480, 760]);
  // The small one is level with the middle of the others.
  assert.equal(Math.round(wall.pieces[1].box.y), 100);
  assert.equal(wall.width, 1160);
  const [a, b, c] = wall.pieces.map(item => spanOf(item.lights));
  assert.equal(a[0], 0);
  assert.ok(a[1] < b[0] && b[1] < c[0]);
  assert.ok(Math.abs(c[1] - 1) < 1e-9);
  // One range for both axes: the wall is wide, so y stays well under 1.
  assert.ok(Math.max(...wall.pieces[0].lights.map(light => light.y)) < 0.35);
});

test('the lights are where the renderer finds them, also on a strip that plays back flipped', () => {
  const flipped = { ...square('s', 400), pathPlaybackFlipped: true };
  const wall = wallLayout([{ id: 'a', strips: [square('s', 400)], pxPerMm: 1 }, { id: 'b', strips: [flipped], pxPerMm: 1 }]);
  const all = wall.pieces.flatMap(item => item.strips.flatMap(strip => strip.pts));
  assert.deepEqual(wall.pieces.flatMap(item => item.lights), all.map(pt => normalizedPatternPoint(pt, wall.bounds)));
  assert.deepEqual([getNormBounds(all).minX, getNormBounds(all).range], [wall.bounds.minX, wall.bounds.range]);
  assert.ok(wall.pieces[1].lights.every(light => light.x > 0.5), 'the flipped piece stays on its own side');
});

test('a piece with no known strips is an empty square, and a wall of only those still has a size', () => {
  const wall = wallLayout([{ id: 'a', strips: [square('s', 400)], pxPerMm: 1 }, { id: 'b', strips: null }]);
  assert.equal(wall.pieces[1].placeholder, true);
  assert.deepEqual([wall.pieces[1].box.w, wall.pieces[1].box.h], [400, 400]);
  assert.deepEqual(wall.pieces[1].lights, []);
  assert.ok(Math.max(...wall.pieces[0].lights.map(light => light.x)) < 0.5, 'the empty square keeps its room');
  const bare = wallLayout([{ id: 'a' }, { id: 'b' }]);
  assert.ok(bare.width > 0 && bare.height > 0);
  assert.deepEqual(wallLayout([]).pieces, []);
});

test('a hidden strip is not on the wall', () => {
  const wall = wallLayout([{ id: 'a', strips: [square('s'), { ...square('h', 9000), hidden: true }], pxPerMm: 1 }]);
  assert.equal(wall.pieces[0].box.w, 400);
});

test('the position tables put the left piece left of the middle one, and the middle left of the right', async () => {
  const pieces = ['a', 'b', 'c'].map(id => { const strip = square('s'); return { id, strips: [strip], pxPerMm: 1, compiledWiring: wiringOf(strip) }; });
  const maps = await wallShapeMaps(pieces);
  assert.deepEqual(maps.map(map => [map.id, map.count, map.inactive]), [['a', 40, 0], ['b', 40, 0], ['c', 40, 0]]);
  const [left, middle, right] = maps.map(map => spanOf(parseShapeMap(map.bytes).points));
  assert.ok(left[1] < middle[0] && middle[1] < right[0], JSON.stringify([left, middle, right]));
  assert.ok(left[0] === 0 && right[1] > 0.999);
  // The table is the wall's own light, in the same order.
  const light = wallLayout(pieces).pieces[1].lights[7];
  assert.ok(Math.abs(parseShapeMap(maps[1].bytes).points[7].x - light.x) < 1e-4);
  assert.deepEqual(await wallShapeMaps([{ id: 'a' }]), []);
});

test('the lock is kept for each place, and starts open', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  assert.deepEqual(readPlaceSet('p1', storage), { locked: false, play: 'one' });
  writePlaceSet('p1', { locked: true, play: 'same' }, storage);
  assert.deepEqual(readPlaceSet('p1', storage), { locked: true, play: 'same' });
  assert.deepEqual(readPlaceSet('p2', storage), { locked: false, play: 'one' });
  assert.deepEqual([...kept.keys()], ['lightweaver.placeSet.v1:p1']);
  kept.set('lightweaver.placeSet.v1:p3', '{not json');
  assert.deepEqual(readPlaceSet('p3', storage), { locked: false, play: 'one' });
});

test('storage that refuses changes nothing but the memory of it', () => {
  const storage = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.deepEqual(readPlaceSet('p', storage), { locked: false, play: 'one' });
  assert.deepEqual(writePlaceSet('p', { locked: true, play: 'one' }, storage), { locked: true, play: 'one' });
});

test('one picture gives each piece a later start than the one on its left; the same look starts together', () => {
  const pieces = [piece('a'), piece('b'), piece('c')];
  const one = wallClockPlan(pieces, 'one').map(entry => entry.clockMs);
  assert.deepEqual([one[0] - one[1], one[1] - one[2]], [RIPPLE_STEP_MS, RIPPLE_STEP_MS]);
  assert.equal(new Set(wallClockPlan(pieces, 'same').map(entry => entry.clockMs)).size, 1);
  assert.deepEqual(wallClockPlan([], 'one'), []);
});

test('the sentence never claims one seamless picture, and names who is left out', () => {
  const done = name => ({ name, status: 'changed' });
  assert.equal(wallSentence([done('A'), done('B'), done('C')], 'one'),
    'Playing left to right. A seamless picture across the pieces needs the next card update.');
  assert.equal(wallSentence([done('A'), done('B'), { name: 'C', status: 'needs-update' }], 'one'),
    'Playing left to right on 2 of 3. C needs a card update first. A seamless picture across the pieces needs the next card update.');
  assert.equal(wallSentence([{ name: 'A', status: 'needs-update' }, { name: 'B', status: 'needs-update' }], 'one'),
    'Not playing left to right yet. A and B need a card update first.');
  assert.equal(wallSentence([done('A'), done('B'), { name: 'C', status: 'not-found' }], 'one'),
    'Playing left to right on 2 of 3. C was not found on this network. A seamless picture across the pieces needs the next card update.');
  assert.equal(wallSentence([done('A'), done('B')], 'same'), '2 pieces are in step.');
  assert.equal(wallSentence([], 'one'), '');
});

test('what the wall plays, and how many pieces were found', () => {
  assert.equal(sharedLook([piece('a'), piece('b')]), 'Ember');
  assert.equal(sharedLook([piece('a'), piece('b', { currentLookId: 'b-2' })]), null);
  assert.equal(sharedLook([piece('a'), piece('b', { reachable: false, currentLookId: '' })]), 'Ember');
  assert.equal(sharedLook([piece('a', { currentLookId: 'gone' })]), null);
  assert.equal(sharedLook([]), null);
  assert.equal(foundSentence([piece('a'), piece('b', { reachable: false })]), '1 of 2 found');
});
