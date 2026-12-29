import test from 'node:test';
import assert from 'node:assert/strict';
import { compileProjectWiring } from './projectWiring.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { makeDefaultWiring } from './wiringModel.js';

const strips = Array.from({ length: 18 }, (_, i) => ({
  id: `s${i}`, name: `Path ${i + 1}`, pixelCount: 4, sourceLayerId: i < 9 ? 'a' : 'b',
  pixels: Array.from({ length: 4 }, (_, led) => ({ x: led + i * 10, y: 0 })),
}));
const wiring = makeDefaultWiring(strips);
const patchBoard = createDefaultPatchBoard(strips);

test('a drawing with more strips than a card has parts still fits, layer by layer', () => {
  const compiled = compileProjectWiring({ wiring, strips, patchBoard });
  assert.equal(compiled.ok, true);
  const { config } = buildCardRuntimePackageFromProject({ projectId: 'p', projectName: 'P', strips, patchBoard, wiring, compiledWiring: compiled, standaloneController: {} });
  assert.ok(config.zones.length <= 12);
  assert.equal(config.zones.flatMap(zone => zone.ranges).reduce((sum, range) => sum + range.count, 0), 72);
});

test('strips that play different looks are never joined; the sentence says what to do', () => {
  const mixed = { ...patchBoard, patches: patchBoard.patches.map((patch, i) => ({ ...patch, playback: { ...patch.playback, patternId: i % 2 ? 'ocean' : 'fire' } })) };
  const compiled = compileProjectWiring({ wiring, strips, patchBoard: mixed });
  assert.equal(compiled.ok, false);
  assert.match(compiled.errors[0].message, /18 separate parts and a card plays up to 12/);
});

test('a project that already fits is left exactly as it was', () => {
  const few = strips.slice(0, 3);
  assert.equal(compileProjectWiring({ wiring: makeDefaultWiring(few), strips: few }).groupings, undefined);
});
