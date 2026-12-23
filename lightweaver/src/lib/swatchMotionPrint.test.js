import test from 'node:test';
import assert from 'node:assert/strict';
import { clearMotionPrintCache, motionPlayer, motionPrint, motionPrintCacheSize, PRINT_LIGHTS, PRINT_STEPS } from './swatchMotionPrint.js';

const lum = (data, at) => data[at] + data[at + 1] + data[at + 2];
const column = (print, step) => Array.from({ length: PRINT_LIGHTS }, (_, light) => lum(print.data, (light * PRINT_STEPS + step) * 4));
const diff = (a, b) => a.reduce((sum, value, at) => sum + Math.abs(value - b[at]), 0) / a.length;

test('a print is the pattern over time: lights down, time across', () => {
  const print = motionPrint({ patternId: 'rainbow', palette: ['#ff0000', '#00ff00', '#0000ff'] });
  assert.equal(print.width, PRINT_STEPS);
  assert.equal(print.height, PRINT_LIGHTS);
  assert.equal(print.data.length, PRINT_STEPS * PRINT_LIGHTS * 4);
  // Rainbow travels, so the first and a later moment differ.
  assert.ok(diff(column(print, 0), column(print, 12)) > 5);
});

test('patterns with alike colours get different prints', () => {
  const warm = ['#220300', '#b81905', '#ff5c05', '#ffd45a'];
  const a = motionPrint({ patternId: 'fire', palette: warm });
  const b = motionPrint({ patternId: 'scanner', palette: warm });
  let total = 0;
  for (let at = 0; at < a.data.length; at += 4) total += Math.abs(lum(a.data, at) - lum(b.data, at));
  assert.ok(total / (a.data.length / 4) > 30);
});

test('a sparse pattern is lifted so its streaks show; an unknown one has no print', () => {
  const comet = motionPrint({ patternId: 'comet', palette: ['#ffffff'] });
  assert.ok(comet && comet.gain > 1);
  assert.equal(motionPrint({ patternId: 'no-such-pattern', palette: [] }), null);
});

test('prints are cached by pattern, palette and speed', () => {
  clearMotionPrintCache();
  const first = motionPrint({ patternId: 'aurora', palette: ['#003311', '#00cc66'] });
  assert.equal(motionPrint({ patternId: 'aurora', palette: ['#003311', '#00cc66'] }), first);
  motionPrint({ patternId: 'aurora', palette: ['#003311', '#00cc66'], speed: 2 });
  assert.equal(motionPrintCacheSize(), 2);
});

test('the hover player gives one line of lights per moment, and it moves', () => {
  const play = motionPlayer({ patternId: 'rainbow', palette: ['#ff0000', '#0000ff'] });
  const a = Array.from(play(0));
  const b = Array.from(play(0.5));
  assert.equal(a.length, PRINT_LIGHTS * 4);
  assert.notDeepEqual(a, b);
  assert.equal(motionPlayer({ patternId: 'no-such-pattern' }), null);
});

test('a pattern is sorted by the colours it shows, not only its palette', async () => {
  const { shownColours } = await import('./swatchMotionPrint.js');
  const { swatchFamily } = await import('./swatchFamilies.js');
  // Rainbow draws its own hues whatever the palette says.
  assert.equal(swatchFamily(shownColours({ patternId: 'rainbow', palette: ['#ff5500', '#ff2200'] })), 'rainbow');
  assert.deepEqual(shownColours({ patternId: 'no-such-pattern', palette: ['#123456'] }), ['#123456']);
});

test('pictures follow the look the way the canvas does: hue shift moves even a pattern that draws its own colours', async () => {
  const { shownStops } = await import('./swatchMotionPrint.js');
  const { swatchFamily } = await import('./swatchFamilies.js');
  const plain = shownStops({ patternId: 'fire', palette: ['#330000', '#cc2200', '#ff6600'] });
  const shifted = shownStops({ patternId: 'fire', palette: ['#330000', '#cc2200', '#ff6600'], look: { hueShift: 85 } });
  assert.equal(swatchFamily(plain), 'warm');
  assert.notEqual(swatchFamily(shifted), 'warm');
  // A print and a gradient for the same look agree.
  const print = motionPrint({ patternId: 'fire', palette: ['#330000', '#cc2200', '#ff6600'], look: { hueShift: 85 } });
  let g = 0; let r = 0;
  for (let at = 0; at < print.data.length; at += 4) { r += print.data[at]; g += print.data[at + 1]; }
  assert.ok(g > r);
});

test('a look in other colours shows those colours, even on a bank pattern with its own', async () => {
  const { shownStops } = await import('./swatchMotionPrint.js');
  const { swatchFamily } = await import('./swatchFamilies.js');
  const blue = ['#001133', '#0044ff', '#66aaff'];
  assert.equal(swatchFamily(shownStops({ patternId: 'jellyfish', palette: ['#ff8800', '#ff0000'], look: { palette: { stops: blue } } })), 'cool');
});

