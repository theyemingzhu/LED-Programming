import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getNormBounds, normalizedPatternPoint } from './frameEngine.js';
import { buildShapeMap, parseShapeMap } from './cardShapeMap.js';
import {
  dropIndex, foundSentence, orderPieces, pictureProblems, pieceOutline, pieceSpot, placeMembers, placeTarget, positionChanges, readPlaceSet, sameWallPlace, sharedLook, spotLabel, togetherLine,
  wallClockPlan, wallLayout, wallPlaces, wallSentence, wallShapeMaps, writePlaceSet,
} from './placeSet.js';
import { RIPPLE_STEP_MS } from './placeRipple.js';
import { WALL_SPARK_LOOKS, lookPicture, pieceDrawing, wallColors } from './wallPicture.js';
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

test('the sentence says what the wall really plays, and which piece keeps it from one picture', () => {
  const done = name => ({ name, status: 'changed' });
  const old = { name: 'C', status: 'needs-update' };
  assert.equal(wallSentence([done('A'), done('B'), done('C')], 'one', { picture: true }), 'Playing one picture across the 3 pieces.');
  assert.equal(wallSentence([done('A'), done('B'), { name: 'C', status: 'failed' }], 'one', { picture: true }),
    'Playing one picture on 2 of 3. C did not answer.');
  const update = names => ({ problems: names.map(name => ({ name, why: 'update' })) });
  assert.equal(wallSentence([done('A'), done('B')], 'one', update(['A', 'B'])),
    'Playing left to right. One picture across the pieces needs a card update.');
  assert.equal(wallSentence([done('A'), done('B'), done('C')], 'one', update(['C'])),
    'Playing left to right. One picture across the pieces needs a card update on C.');
  // A piece that was just named is not named twice.
  assert.equal(wallSentence([done('A'), done('B'), old], 'one', update(['C'])), 'Playing left to right on 2 of 3. C needs a card update first.');
  assert.equal(wallSentence([done('A'), done('B'), old], 'one', update(['A', 'B', 'C'])),
    'Playing left to right on 2 of 3. C needs a card update first. One picture across the pieces needs a card update on A and B.');
  assert.equal(wallSentence([done('A'), done('B')], 'one', { problems: [{ name: 'A', why: 'places' }] }),
    'Playing left to right. To join one picture, save A to its card once more.');
  assert.equal(wallSentence([done('A'), done('B')], 'one', { problems: [{ name: 'B', why: 'drawing' }] }),
    'Playing left to right. The drawing of B could not be read, so there is no one picture yet.');
  assert.equal(wallSentence([done('A'), done('B')], 'one', { problems: [{ name: 'A', why: 'look' }, { name: 'B', why: 'look' }] }),
    'Playing left to right. This look cannot be one picture across the pieces.');
  assert.equal(wallSentence([{ name: 'A', status: 'needs-update' }, { name: 'B', status: 'needs-update' }], 'one'),
    'Not playing left to right yet. A and B need a card update first.');
  assert.equal(wallSentence([done('A'), done('B')], 'same'), '2 pieces are in step.');
  assert.equal(wallSentence([], 'one'), '');
});

test('where each card hangs, put on its own position table, is exactly its part of the wall', async () => {
  const line = { id: 'line', pixels: Array.from({ length: 12 }, (_, index) => ({ x: 7 + index * 20, y: 50 })) };
  const walls = [
    [square('left'), square('middle', 250, 60, 90), square('right', 400, 44, -30)].map((strip, index) => ({ id: `${index}`, strips: [strip] })),
    [treeProject(), mandalaProject()].map((project, index) => ({ id: `${index}`, ...pieceOutline(project) })),
    [line, { ...line, id: 'other' }].map((strip, index) => ({ id: `${index}`, strips: [strip] })), // a wall with no height
  ];
  for (const made of walls) {
    const pieces = made.map(item => ({ ...item, compiledWiring: compileWiring({ wiring: makeDefaultWiring(item.strips), strips: item.strips }) }));
    const places = wallPlaces(pieces);
    const onWall = await wallShapeMaps(pieces);
    for (const item of pieces) {
      const place = places.get(item.id);
      const own = await buildShapeMap(item);
      const table = parseShapeMap(own.bytes).points;
      const expected = parseShapeMap(onWall.find(map => map.id === item.id).bytes).points;
      let far = 0;
      table.forEach((light, index) => {
        assert.equal(light.inactive, expected[index].inactive);
        if (light.inactive) return;
        far = Math.max(far, Math.abs(place.x + light.x * place.s - expected[index].x), Math.abs(place.y + light.y * place.s - expected[index].y));
      });
      assert.ok(far * 65535 < 1.6, `off by ${far * 65535} steps of the table`);
      // What the card checks before it says yes.
      const span = key => Math.max(...table.filter(light => !light.inactive).map(light => light[key]));
      assert.ok(place.x >= 0 && place.y >= 0 && place.s > 0 && place.s <= 1 && place.w > 0 && place.w <= 1 && place.h > 0 && place.h <= 1);
      assert.ok(place.x + place.s * span('x') <= place.w + 0.0005 && place.y + place.s * span('y') <= place.h + 0.0005);
    }
  }
  assert.equal(wallPlaces([{ id: 'a', strips: [square('a')] }, { id: 'b' }]).get('b'), null, 'a piece with no known drawing has no place');
});

test('a card that already says where it hangs is not told again, also through its rounding', () => {
  const place = wallPlaces([{ id: 'a', strips: [square('a')] }, { id: 'b', strips: [square('b')] }]).get('b');
  const said = Object.fromEntries(Object.entries(place).map(([key, value]) => [key, Math.fround(value)]));
  assert.equal(sameWallPlace(place, said), true);
  assert.equal(sameWallPlace(place, { ...said, x: said.x - 0.001 }), false);
  assert.equal(sameWallPlace(place, null), false);
  assert.equal(sameWallPlace(null, null), true);
});

test('what keeps a piece from joining one picture', () => {
  const ready = { wallPicture: true, placesReady: true };
  const places = new Map([['a', {}], ['b', {}], ['c', {}], ['d', null], ['e', {}]]);
  const pieces = [piece('a', ready), piece('b'), piece('c', { wallPicture: true }), piece('d', ready),
    piece('e', { ...ready, looks: [{ id: 'e-1', name: 'Ember', staysOwn: true }] }), piece('f', { reachable: false })];
  assert.deepEqual(pictureProblems(pieces, places).map(({ name, why }) => [name, why]), [['B', 'update'], ['C', 'places'], ['D', 'drawing'], ['E', 'look']]);
  assert.deepEqual(pictureProblems([piece('a', ready)], places), []);
});

test('the drawing on screen crosses the wall the way the cards do', () => {
  const header = readFileSync(new URL('../../../firmware/lightweaver-controller/src/LightweaverWallPicture.h', import.meta.url), 'utf8');
  const table = header.match(/kWallSparkLooks\[\] = \{([^}]+)\}/)[1].match(/"([^"]+)"/g).map(id => id.slice(1, -1));
  assert.deepEqual([...WALL_SPARK_LOOKS], table);

  // Two squares filled by rows, hung without a word between them.
  const filled = id => ({ id, pixels: Array.from({ length: 100 }, (_, index) => ({ x: (index % 10) * 20, y: Math.floor(index / 10) * 20 })) });
  const wall = wallLayout([{ id: 'a', strips: [filled('a')] }, { id: 'b', strips: [filled('b')] }]);
  const near = (one, other) => one.every((value, channel) => Math.abs(value - other[channel]) <= 1);
  for (const cardId of ['aurora', 'ocean', 'lava']) {
    const [left, right] = wallColors({ wall, one: lookPicture(null, { id: cardId, patternIds: [cardId] }), t: 8 });
    // One color for each step across, whatever the height: the wall's line.
    for (let index = 0; index < 90; index += 1) assert.ok(near(left[index], left[index + 10]), cardId);
    assert.ok(left.some((color, index) => !near(color, right[index])), `${cardId}: the second piece shows another part`);
  }
  // Single sparks stay single.
  const [sparks] = wallColors({ wall, one: lookPicture(null, { id: 'confetti', patternIds: ['confetti'] }), t: 8 });
  assert.ok(sparks.slice(0, 90).some((color, index) => !near(color, sparks[index + 10])));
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
