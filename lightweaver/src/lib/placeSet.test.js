import test from 'node:test';
import assert from 'node:assert/strict';
import { getNormBounds, normalizedPatternPoint } from './frameEngine.js';
import { parseShapeMap } from './cardShapeMap.js';
import {
  dropIndex, foundSentence, orderPieces, pieceSpot, placeMembers, placeTarget, positionChanges, readPlaceSet, sharedLook, spotLabel, togetherLine,
  wallClockPlan, wallLayout, wallSentence, wallShapeMaps, writePlaceSet,
} from './placeSet.js';
import { RIPPLE_STEP_MS } from './placeRipple.js';
import { pieceDrawing, wallColors } from './wallPicture.js';
import { mandalaProject, treeProject } from '../../tests/harness/wallShapes.js';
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

test('pieces hang by position, then name; two are left and right, three have a middle, more have numbers', () => {
  const ordered = orderPieces([{ name: 'C', position: 2 }, { name: 'B', position: 0 }, { name: 'A', position: 0 }]);
  assert.deepEqual(ordered.map(item => item.name), ['A', 'B', 'C']);
  assert.deepEqual([0, 1, 2].map(index => spotLabel(pieceSpot(index, 3))), ['1 · Left', '2 · Middle', '3 · Right']);
  assert.deepEqual([0, 1].map(index => spotLabel(pieceSpot(index, 2))), ['1 · Left', '2 · Right']);
  assert.deepEqual([0, 1, 2, 3].map(index => spotLabel(pieceSpot(index, 4))), ['1', '2', '3', '4']);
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

test('who a press is for is kept for each place, and starts at all', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  assert.deepEqual(readPlaceSet('p1', storage), { target: 'all', play: 'one' });
  writePlaceSet('p1', { target: 'a2', play: 'same' }, storage);
  assert.deepEqual(readPlaceSet('p1', storage), { target: 'a2', play: 'same' });
  assert.deepEqual(readPlaceSet('p2', storage), { target: 'all', play: 'one' });
  assert.deepEqual([...kept.keys()], ['lightweaver.placeSet.v1:p1']);
  kept.set('lightweaver.placeSet.v1:p3', '{not json');
  assert.deepEqual(readPlaceSet('p3', storage), { target: 'all', play: 'one' });
  // The note an earlier build left held a lock. Either way it reads as all, and the way of playing stays.
  kept.set('lightweaver.placeSet.v1:p4', JSON.stringify({ locked: true, play: 'same' }));
  kept.set('lightweaver.placeSet.v1:p5', JSON.stringify({ locked: false, play: 'one' }));
  assert.deepEqual(readPlaceSet('p4', storage), { target: 'all', play: 'same' });
  assert.deepEqual(readPlaceSet('p5', storage), { target: 'all', play: 'one' });
});

test('a chosen piece that has left the place falls back to all, and one piece alone is always the one', () => {
  const artworks = [{ id: 'a' }, { id: 'b' }];
  assert.equal(placeTarget('b', artworks), 'b');
  assert.equal(placeTarget('gone', artworks), 'all');
  assert.equal(placeTarget('all', artworks), 'all');
  assert.equal(placeTarget('all', [{ id: 'a' }]), 'a');
});

test('storage that refuses changes nothing but the memory of it', () => {
  const storage = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.deepEqual(readPlaceSet('p', storage), { target: 'all', play: 'one' });
  assert.deepEqual(writePlaceSet('p', { target: 'a', play: 'one' }, storage), { target: 'a', play: 'one' });
});

// Any two pieces: a tree of branching strips and a round mandala of rings.
test('a tree and a mandala keep their true sizes, and one picture is drawn across both', () => {
  const drawn = [treeProject(), mandalaProject()].map(project => pieceDrawing(project));
  assert.deepEqual(drawn.map(drawing => drawing.count), [554, 300]);
  const wall = wallLayout([{ id: 'tree', ...drawn[0] }, { id: 'mandala', ...drawn[1] }]);
  // The tree is 900 mm wide and 1200 mm tall, the mandala 600 mm across, and they are drawn at different scales.
  assert.deepEqual(wall.pieces.map(item => [Math.round(item.box.w), Math.round(item.box.h)]), [[900, 1200], [600, 600]]);
  assert.equal(Math.round(wall.pieces[1].box.y), 300, 'the smaller piece hangs level with the middle of the taller one');
  assert.deepEqual(wall.pieces.map(item => item.lights.length), [554, 300]);
  const [tree, mandala] = wall.pieces.map(item => spanOf(item.lights));
  assert.ok(tree[1] < mandala[0], 'the pieces do not overlap');

  const picture = { patternId: 'aurora', palette: ['#ff0000', '#00ff00', '#0000ff'] };
  const one = wallColors({ wall, one: picture, t: 5 });
  assert.deepEqual(one.map(list => list.length), [554, 300]);
  assert.ok(one.every(list => list.some(([r, g, b]) => r + g + b > 0)), 'both pieces are lit');
  // One picture: the same light plays something else when its piece hangs alone.
  const apart = wallColors({ wall, pictures: [picture, picture], t: 5 });
  assert.notDeepEqual(one[0], apart[0]);
  assert.notDeepEqual(one[1], apart[1]);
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

test('the linked pieces come from the list of the place, else from where the pieces hang', () => {
  const art = (id, position) => ({ id, name: id, position });
  const place = [art('c', 2), art('a', 0), art('b', 1)];
  const ids = link => { const { linked, own } = placeMembers(place, link); return [linked, own].map(list => list.map(item => item.id).join('')); };
  assert.deepEqual(ids(null), ['abc', '']);
  assert.deepEqual(ids({ linked: null }), ['abc', '']);
  assert.deepEqual(ids({ linked: ['c', 'a'] }), ['ca', 'b']);
  // Unknown and doubled ids are skipped; a piece with nobody beside it is on its own.
  assert.deepEqual(ids({ linked: ['gone', 'b', 'b', 'a'] }), ['ba', 'c']);
  assert.deepEqual(ids({ linked: ['b', 'gone'] }), ['', 'abc']);
  assert.deepEqual(ids({ linked: [] }), ['', 'abc']);
  // A place with one piece has nothing to link.
  assert.deepEqual(placeMembers([art('a', 0)], { linked: [] }), { linked: [art('a', 0)], own: [] });
  assert.equal(togetherLine(place), '3 pieces play together');
  assert.equal(togetherLine(place, { linked: ['a', 'c'] }), '2 pieces play together');
  assert.equal(togetherLine(place, { linked: ['a'] }), '');
  assert.equal(togetherLine([art('a', 0)]), '');
});
