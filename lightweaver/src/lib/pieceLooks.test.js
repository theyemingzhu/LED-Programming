import assert from 'node:assert/strict';
import test from 'node:test';

import { brightnessPercent, lookTiles, pieceShape, remoteStatusLine, sliderToBrightness } from './pieceLooks.js';
import { pieceFromReads } from './placeSession.js';

test('a look is drawn with the pattern of its first zone, else by its own id', () => {
  const piece = {
    currentLookId: 'b',
    looks: [{ id: 'a', name: 'Ember', patternIds: ['aurora', 'drift'] }, { id: 'b', name: 'Drift', patternIds: [] }, { id: 'c', name: 'Old' }],
  };
  assert.deepEqual(lookTiles(piece).map(tile => [tile.id, tile.drawId, tile.selected]), [
    ['a', 'aurora', false], ['b', 'b', true], ['c', 'c', false],
  ]);
});

test('the card read keeps each look zone pattern ids', () => {
  const piece = pieceFromReads({ id: 'art', name: 'Lotus', cardId: 'lw-1' }, 'x.local',
    { cardId: 'lw-1' },
    { patterns: [{ id: 'l1', label: 'Ember', zones: [{ id: 'z', patternId: 'aurora' }, { id: 'y', patternId: '' }] }, { id: 'l2', label: 'Plain' }] },
    null);
  assert.deepEqual(piece.looks, [
    { id: 'l1', name: 'Ember', patternIds: ['aurora'] },
    { id: 'l2', name: 'Plain', patternIds: [] },
  ]);
});

test('the shape fits the placed lights, and nothing placed gives no shape', () => {
  const strips = [{ id: 's', pixels: Array.from({ length: 10 }, (_, i) => ({ x: i * 10, y: i * 5 })) }];
  const shape = pieceShape(strips);
  assert.equal(shape.points.length, 10);
  assert.ok(shape.hash.startsWith('10:'));
  assert.deepEqual(pieceShape([]).points, []);
  assert.deepEqual(pieceShape(null).points, []);
});

test('brightness is a whole percent under the ceiling', () => {
  assert.equal(brightnessPercent({ brightness: 0.456, ceiling: 1 }), 46);
  assert.equal(brightnessPercent({ brightness: 0.9, ceiling: 0.5 }), 50);
  assert.equal(brightnessPercent({ brightness: null }), null);
  assert.equal(sliderToBrightness(80), 0.8);
  assert.equal(sliderToBrightness(400), 1);
});

test('the status line speaks plainly', () => {
  assert.equal(remoteStatusLine({ finding: true }), 'Looking for your piece on this Wi-Fi');
  assert.equal(remoteStatusLine({ piece: { reachable: true } }), 'On this Wi-Fi');
  assert.equal(remoteStatusLine({ piece: { reachable: false } }), 'Your piece was not found on this Wi-Fi.');
  assert.equal(remoteStatusLine({ sentence: 'Hello', piece: { reachable: true } }), 'Hello');
});
