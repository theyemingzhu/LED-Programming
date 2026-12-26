import test from 'node:test';
import assert from 'node:assert/strict';
import { shownTwins, twinRuns, lineLights, withTwinSegments } from './stripTwins.js';
import { createProjectPreviewStrip } from './previewVisuals.js';
import { renderTileShapePixels, tileShapePoints } from './patternTileShape.js';
import { tilePiece } from './carvedTile.js';
import { pieceDrawing, wallColors } from './wallPicture.js';
import { wallLayout } from './placeSet.js';
import { pictureLights } from './showPicture.js';
import { buildExploreGeometry } from '../components/layout/explore/exploreGeometry.js';

const line = (id, count, at, extra = {}) => ({ id, name: id, pixelCount: count, pixels: Array.from({ length: count }, (_, i) => at(i)), ...extra });
const right = line('right', 60, i => ({ x: 60 + i, y: i * 2 }));
const trunk = line('trunk', 30, i => ({ x: 50, y: i * 4 }));
const twin = line('twin', 60, i => ({ x: 40 - i, y: i * 2 }), { twinOf: 'right' });
const strips = [right, twin, trunk];

test('a twin is drawn unless it or its source is hidden', () => {
  assert.deepEqual(shownTwins(strips).map(strip => strip.id), ['twin']);
  assert.deepEqual(shownTwins(strips, { twin: true }), []);
  assert.deepEqual(shownTwins(strips, { right: true }), []);
});

test('each twin light names the light it copies, also when the source is cut into parts', () => {
  const part = (id, from, to) => ({ id, targetId: id, palette: [id], pixels: right.pixels.slice(from, to).map((pixel, i) => ({ ...pixel, stripId: 'right', sourceLed: from + i })) });
  const segments = [part('low', 0, 20), part('high', 20, 60)];
  const runs = twinRuns(segments, [twin], lineLights);
  assert.deepEqual(runs.map(run => [run.line, run.lights.length]), [[0, 20], [1, 40]]);
  assert.deepEqual(runs[1].lights[0], { x: 20, y: 40, from: 0 });
  const drawn = withTwinSegments(segments, [twin]);
  assert.deepEqual(drawn.slice(2).map(segment => segment.targetId), ['low', 'high']);
  assert.equal(withTwinSegments(segments, []), segments);
});

test('the owner\'s picture shows the twin with the same light, and the lights are not counted twice', () => {
  const preview = createProjectPreviewStrip({ strips });
  assert.equal(preview.pts.length, 90);
  assert.equal(preview.twins.length, 60);
  const points = tileShapePoints(preview.pts, { max: 40, twins: preview.twins });
  const copies = points.filter(point => point.of !== undefined);
  assert.ok(points.length - copies.length === 40 && copies.length > 20);
  const pixels = renderTileShapePixels({ patternId: 'aurora', palette: ['#ff0000', '#0000ff'], points });
  points.forEach((point, i) => { if (point.of !== undefined) assert.deepEqual(pixels[i], pixels[point.of]); });
  // The real lights keep the colours they had without a twin beside them.
  const alone = tileShapePoints(createProjectPreviewStrip({ strips: [right, trunk] }).pts, { max: 40 });
  assert.deepEqual(alone.map(point => point.p), points.slice(0, 40).map(point => point.p));
});

test('a pattern tile holds the twin\'s side of the piece', () => {
  const preview = createProjectPreviewStrip({ strips });
  const piece = tilePiece(preview.pts, { twins: preview.twins });
  const copies = piece.points.filter(point => point.of !== undefined);
  assert.equal(copies.length, 60);
  assert.ok(Math.min(...copies.map(point => point.x)) === 0);
  copies.forEach(copy => assert.equal(piece.points[copy.of].i, copy.i - 90));
});

test('on a wall of pieces the twin shows its source\'s colours', () => {
  const drawing = pieceDrawing({ layout: { strips } });
  assert.equal(drawing.count, 90);
  const wall = wallLayout([{ id: 'a', ...drawing }, { id: 'b', ...drawing }]);
  const picture = { patternId: 'aurora', palette: ['#ff0000', '#0000ff'] };
  for (const lit of [wallColors({ wall, pictures: [picture, picture], t: 2 }), wallColors({ wall, one: picture, t: 2 })]) {
    lit.forEach((colors, index) => {
      assert.equal(colors.length, wall.pieces[index].lights.length);
      assert.deepEqual(colors.slice(90), colors.slice(0, 60));
    });
  }
  assert.equal(pieceDrawing({ layout: { strips, hidden: { right: true } } }).strips.length, 1);
});

test('show pictures and Explore tiles draw the twin with its source\'s light', () => {
  const lights = pictureLights(strips, [{ id: 'p', stripIds: ['trunk', 'right'] }]);
  assert.equal(lights.count, 150);
  const { points } = lights.groups[0];
  points.slice(90).forEach((point, i) => assert.deepEqual(point, points[30 + i]));
  const { runs: [run], rest } = buildExploreGeometry({ strips, targets: [{ kind: 'strip', id: 'right' }] });
  assert.equal(run.twins.length, 60);
  assert.deepEqual(run.twins[5], { x: 35, y: 10, of: 5 });
  assert.equal(rest.length, 30);
});
