import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dmxAddressForPixel,
  pixelsFromPatchBoard,
  remapFrameToPatchBoard,
  toDmxCsv,
  pixelsFromStrips,
  toCSV,
  toFastLED,
  toWLEDLedmap,
  toCoordinateMap,
  toWLEDIndexMap,
  ledMapPixels,
  LED_MAP_FORMATS,
} from './export.js';

const strips = [{
  id: 'outer',
  name: 'Outer',
  pixelCount: 5,
  pixels: Array.from({ length: 5 }, (_, i) => ({ x: i, y: 0, index: i })),
}];

test('pixelsFromPatchBoard follows physical patch order for ledmap export', () => {
  const board = {
    physicalLocked: true,
    chains: [{ id: 'main', name: 'Main physical strip', rowIds: ['b', 'off', 'a'] }],
    groups: [],
    patches: [
      { id: 'a', name: 'Start', source: { type: 'strip', stripId: 'outer', startLed: 0, endLed: 1 }, output: { mode: 'normal' }, playback: {} },
      { id: 'b', name: 'Reverse end', source: { type: 'strip', stripId: 'outer', startLed: 4, endLed: 2 }, output: { mode: 'normal' }, playback: {} },
      { id: 'off', name: 'Off 2 LEDs', source: { type: 'off', ledCount: 2 }, output: { mode: 'off' }, playback: {} },
    ],
  };

  const pixels = pixelsFromPatchBoard(board, strips);

  assert.deepEqual(pixels.map(px => px.sourceLed), [4, 3, 2, null, null, 0, 1]);
  assert.equal(JSON.parse(toWLEDLedmap(pixels, { normalize: false })).n, 7);
});

test('WLED physical map output is byte-identical when only Kaleidoscope metadata changes', () => {
  const pixels = strips[0].pixels.map((pixel, sourceLed) => ({ ...pixel, stripId: 'outer', sourceLed }));
  const before = toWLEDLedmap(pixels, { normalize: false });
  const withMetadata = strips.map(strip => ({
    ...strip,
    kaleidoscope: { enabled: true, pointCount: 2, startLed: 1, offsets: [0, 0] },
  }));
  assert.equal(withMetadata[0].pixels, strips[0].pixels);
  assert.equal(toWLEDLedmap(pixels, { normalize: false }), before);
  assert.doesNotMatch(before, /kaleidoscope|reflection/i);
});

test('coordinate-map JSON, CSV, and FastLED headers ignore Kaleidoscope metadata byte-for-byte', () => {
  const plain = pixelsFromStrips(strips);
  const mapped = pixelsFromStrips(strips.map(strip => ({
    ...strip,
    kaleidoscope: { enabled: true, pointCount: 2, startLed: 1, offsets: [0, 0] },
  })));
  assert.equal(toWLEDLedmap(mapped), toWLEDLedmap(plain));
  assert.equal(toCSV(mapped), toCSV(plain));
  assert.equal(toFastLED(mapped), toFastLED(plain));
});

test('remapFrameToPatchBoard emits frame colors in mapped order and black for off blocks', () => {
  const patchPixels = [
    { stripId: 'outer', sourceLed: 4 },
    { stripId: 'outer', sourceLed: 2 },
    { inactive: true, stripId: null, sourceLed: null },
    { stripId: 'outer', sourceLed: 0 },
  ];
  const frame = [
    { r: 1, g: 0, b: 0 },
    { r: 2, g: 0, b: 0 },
    { r: 3, g: 0, b: 0 },
    { r: 4, g: 0, b: 0 },
    { r: 5, g: 0, b: 0 },
  ];

  assert.deepEqual(remapFrameToPatchBoard(frame, patchPixels, strips), [
    { r: 5, g: 0, b: 0 },
    { r: 3, g: 0, b: 0 },
    { r: 0, g: 0, b: 0 },
    { r: 1, g: 0, b: 0 },
  ]);
});

test('shared DMX address calculation rolls RGB pixels across Art-Net universes', () => {
  const options = {
    startUniverse: 7,
    startChannel: 504,
    channelsPerUniverse: 510,
    channelsPerPixel: 3,
    maxUniverse: 32767,
  };

  assert.deepEqual(dmxAddressForPixel(0, options), { universe: 7, channel: 504 });
  assert.deepEqual(dmxAddressForPixel(1, options), { universe: 7, channel: 507 });
  assert.deepEqual(dmxAddressForPixel(2, options), { universe: 8, channel: 0 });
  assert.throws(
    () => dmxAddressForPixel(2, { ...options, startUniverse: 32767 }),
    /universe.*range/i,
  );

  assert.equal(
    toDmxCsv([[{ r: 1, g: 2, b: 3 }, { r: 4, g: 5, b: 6 }]]),
    'frame,channel,value\n0,1,1\n0,2,2\n0,3,3\n0,4,4\n0,5,5\n0,6,6',
    'the existing flat DMX export remains 1-based',
  );
});

test('WLED ledmap is a grid of LED numbers that places every lit LED once', () => {
  const pixels = [
    { index: 0, x: 0, y: 0 }, { index: 1, x: 10, y: 0 },
    { index: 2, x: 10, y: 10 }, { index: 3, x: 0, y: 10 },
    { index: 4, x: 5, y: 5, inactive: true },
  ];
  const map = JSON.parse(toWLEDIndexMap(pixels));
  assert.equal(map.map.length, map.width * map.height);
  const placed = map.map.filter(value => value !== -1).sort();
  assert.deepEqual(placed, [0, 1, 2, 3]);
  assert.equal(map.map[0], 0);
  assert.equal(map.map[map.width * map.height - 1], 2);
});

test('WLED ledmap keeps LEDs that land on the same cell', () => {
  const pixels = Array.from({ length: 6 }, (_, index) => ({ index, x: 0, y: 0 }));
  const map = JSON.parse(toWLEDIndexMap(pixels));
  assert.deepEqual(map.map.filter(value => value !== -1).sort(), [0, 1, 2, 3, 4, 5]);
});

test('coordinate map keeps the artwork proportions when normalising', () => {
  const pixels = [{ index: 0, x: 0, y: 0 }, { index: 1, x: 200, y: 100 }];
  assert.deepEqual(JSON.parse(toCoordinateMap(pixels)).map, [[0, 0], [1, 0.5]]);
  assert.equal(toWLEDLedmap, toCoordinateMap);
});

test('FastLED header writes whole numbers as valid float literals', () => {
  const text = toFastLED([{ index: 0, x: 0, y: 0 }, { index: 1, x: 1, y: 0 }]);
  assert.match(text, /\{0\.0000f, 0\.0000f\}/);
  assert.match(text, /\{1\.0000f, 0\.0000f\}/);
  assert.doesNotMatch(text, /[^.\d]1f/);
});

test('LED map follows the wiring order when the wiring compiles, else the drawing order', () => {
  const drawn = ledMapPixels(null, strips);
  assert.equal(drawn.order, 'drawing');
  assert.equal(drawn.pixels.length, 5);
  const compiled = { ok: true, pixels: [
    { index: 0, stripId: 'outer', sourceLed: 4, x: 4, y: 0, inactive: false },
    { index: 1, stripId: null, sourceLed: null, x: 0, y: 0, inactive: true },
    { index: 2, stripId: 'outer', sourceLed: 3, x: 3, y: 0, inactive: false },
  ], runs: [] };
  const wired = ledMapPixels(compiled, strips);
  assert.equal(wired.order, 'wiring');
  assert.deepEqual(wired.pixels.map(px => [px.index, px.x]), [[0, 4], [1, 4], [2, 3]]);
  assert.equal(wired.pixels[1].inactive, true);
  for (const format of LED_MAP_FORMATS) assert.ok(format.make(wired.pixels).length > 0, format.key);
});
