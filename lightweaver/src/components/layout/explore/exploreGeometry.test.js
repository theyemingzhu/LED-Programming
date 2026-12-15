import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExploreGeometry, fitBox } from './exploreGeometry.js';
import { normalizeGroupings, activeGrouping } from '../../../lib/groupings.js';

const line = (id, n, x0, y0) => ({ id, pixels: Array.from({ length: n }, (_, i) => ({ x: x0 + i * 2, y: y0 })) });
const strips = [line('a', 10, 0, 0), line('b', 10, 0, 20), line('c', 400, 0, 40)];
const grouping = activeGrouping(normalizeGroupings({ groupings: [{ id: 'g', seeded: true, layers: [
  { id: 'l1', children: [{ stripId: 'a' }, { stripId: 'b' }] }, { id: 'l2', children: [{ stripId: 'c' }] }] }] }, strips));

test('a layer is one run across its strips, progress counted along the whole run', () => {
  const geometry = buildExploreGeometry({ strips, grouping, targets: [{ kind: 'layer', id: 'l1' }] });
  assert.equal(geometry.runs.length, 1);
  const { dots, total } = geometry.runs[0];
  assert.equal(total, 20);
  assert.equal(dots[0].p, 0);
  assert.equal(dots[19].p, 1);
  assert.equal(dots[10].y, 20, 'the second strip continues the run');
  assert.equal(dots[10].p, 10 / 19);
  assert.ok(geometry.rest.length > 100 && geometry.rest.length <= 220, 'lights outside the scope are kept dim');
});

test('big runs are thinned but keep both ends and true progress', () => {
  const geometry = buildExploreGeometry({ strips, grouping, targets: [{ kind: 'layer', id: 'l2' }], maxDots: 100 });
  const { dots } = geometry.runs[0];
  assert.ok(dots.length <= 102);
  assert.equal(dots[0].index, 0);
  assert.equal(dots.at(-1).index, 399);
  assert.equal(dots.at(-1).p, 1);
});

test('a strip target is a run of its own and the box fits the tile', () => {
  const geometry = buildExploreGeometry({ strips, grouping, targets: [{ kind: 'strip', id: 'b' }] });
  assert.equal(geometry.runs[0].total, 10);
  const fit = fitBox(geometry.box, 200, 100, 10);
  assert.ok(fit.scale > 0);
  assert.ok(geometry.box.x * fit.scale + fit.ox >= 9.9);
});
