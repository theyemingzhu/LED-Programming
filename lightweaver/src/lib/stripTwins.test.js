import assert from 'node:assert/strict';
import test from 'node:test';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { compileWiring } from './wiringCompiler.js';
import { prepareCardDeployment } from './cardDeployment.js';
import { normalizePatchBoard } from './patchBoard.js';
import { layoutInstallController } from './installController.js';
import { cardSaveProject } from './cardSaveProject.js';
import { createDefaultProject, migrateProject } from './projectModel.js';
import { reconcileWiringToStrips } from './wiringModel.js';
import { pixelsFromWiring, ledMapPixels } from './export.js';
import { applyMatrix } from './stripTransform.js';
import {
  isTwin, makeTwinStrip, physicalStrips, reflectLineFromDrag, reflectMatrix, twinLedCount, twinsOfStrip, withTwinFrames, withTwinIds,
} from './stripTwins.js';

const line = (id, name, y) => ({
  id, name, pixelCount: 10, x: 0, y: 0, pathData: `M 0 ${y} L 90 ${y}`, svgLength: 90,
  pixels: Array.from({ length: 10 }, (_, i) => ({ x: i * 10, y })),
});
const strips = [line('strip-1', 'Ring 1', 0), line('strip-2', 'Ring 2', 20)];
const runFor = id => ({ id, type: 'strip', source: { stripId: id, from: 0, to: 9 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
const wiring = {
  version: 1, locked: false, verified: false,
  outputs: [{ id: 'o1', name: 'One', pin: 18, runIds: ['strip-1'] }, { id: 'o2', name: 'Two', pin: 17, runIds: ['strip-2'] }],
  runs: strips.map(strip => runFor(strip.id)),
};
const patchBoard = { version: 1, dataWireCount: 2 };
const standaloneController = { defaultLook: { patternId: 'aurora' }, looks: [] };
const matrix = reflectMatrix({ x: 0, y: 0 }, 90);
const twin = makeTwinStrip(strips[0], matrix, { id: 'strip-3', name: 'Ring 1 twin' });

const deploy = list => {
  const compiled = compileWiring({ wiring, strips: list, capabilities: CARD_HARDWARE_CAPABILITIES });
  return prepareCardDeployment(cardSaveProject({
    projectId: 'p', projectName: 'P', projectRevision: 4, strips: list,
    patchBoard: normalizePatchBoard(patchBoard, list), wiring, compiledWiring: compiled,
    symSettings: { speed: 0.7 },
    standaloneController: layoutInstallController(standaloneController, compiled.outputs),
    palette: ['#ff0000', '#00ff00'],
  }), { cardId: 'lw-aabbccddeeff' });
};

test('reflect geometry: a vertical line through the origin mirrors x', () => {
  const m = reflectMatrix({ x: 0, y: 0 }, 90);
  const p = applyMatrix(m, { x: 30, y: 7 });
  assert.ok(Math.abs(p.x + 30) < 1e-9 && Math.abs(p.y - 7) < 1e-9);
});

test('reflect geometry: any line through a point keeps that point and swaps the sides', () => {
  const point = { x: 12, y: -5 };
  for (const angle of [0, 30, 45, 90, 135]) {
    const m = reflectMatrix(point, angle);
    const fixed = applyMatrix(m, point);
    assert.ok(Math.abs(fixed.x - point.x) < 1e-9 && Math.abs(fixed.y - point.y) < 1e-9, `fixed at ${angle}`);
    const q = { x: 40, y: 3 };
    const twice = applyMatrix(m, applyMatrix(m, q));
    assert.ok(Math.abs(twice.x - q.x) < 1e-9 && Math.abs(twice.y - q.y) < 1e-9, `involution at ${angle}`);
  }
  // 45 degrees maps (x, y) about the origin to (y, x).
  const swap = applyMatrix(reflectMatrix({ x: 0, y: 0 }, 45), { x: 3, y: 8 });
  assert.ok(Math.abs(swap.x - 8) < 1e-9 && Math.abs(swap.y - 3) < 1e-9);
});

test('the line from a drag: a click is vertical, Shift snaps to 0, 45 and 90', () => {
  const start = { x: 10, y: 10 };
  assert.equal(reflectLineFromDrag(start, start).angle, 90);
  assert.equal(reflectLineFromDrag(start, { x: 10.5, y: 10 }).dragged, false);
  assert.equal(reflectLineFromDrag(start, { x: 60, y: 14 }, { shift: true }).angle, 0);
  assert.equal(reflectLineFromDrag(start, { x: 60, y: 55 }, { shift: true }).angle, 45);
  assert.equal(reflectLineFromDrag(start, { x: 12, y: 80 }, { shift: true }).angle, 90);
  assert.ok(Math.abs(reflectLineFromDrag(start, { x: 60, y: 50 }).angle - Math.atan2(40, 50) * 180 / Math.PI) < 1e-9);
});

test('a twin keeps the source count and LED order, mirrored, and records twinOf', () => {
  assert.equal(twin.twinOf, 'strip-1');
  assert.equal(twin.pixelCount, 10);
  assert.equal(twin.pixels.length, 10);
  twin.pixels.forEach((px, i) => {
    assert.ok(Math.abs(px.x + strips[0].pixels[i].x) < 1e-9);
    assert.ok(Math.abs(px.y - strips[0].pixels[i].y) < 1e-9);
  });
  const again = makeTwinStrip(twin, matrix, { id: 'strip-4', name: 'again' });
  assert.equal(again.twinOf, 'strip-1', 'a twin of a twin follows the real strip');
  assert.deepEqual(physicalStrips([...strips, twin]), strips);
  assert.equal(physicalStrips(strips), strips, 'no twins: the very same array');
  assert.equal(twinLedCount([...strips, twin]), 10);
  assert.deepEqual(twinsOfStrip([...strips, twin], 'strip-1').map(t => t.id), ['strip-3']);
  assert.deepEqual(withTwinIds([...strips, twin], ['strip-1']).ids, ['strip-1', 'strip-3']);
});

test('twins are left out of the wiring compile', () => {
  const plain = compileWiring({ wiring, strips, capabilities: CARD_HARDWARE_CAPABILITIES });
  const withTwin = compileWiring({ wiring, strips: [...strips, twin], capabilities: CARD_HARDWARE_CAPABILITIES });
  assert.equal(withTwin.ok, true);
  assert.equal(withTwin.totalPixels, 20);
  assert.deepEqual(withTwin, plain);
  assert.equal(reconcileWiringToStrips(wiring, [...strips, twin]).runs.length, 2);
  assert.equal(pixelsFromWiring(wiring, [...strips, twin]).length, 20);
  assert.equal(ledMapPixels(plain, [...strips, twin]).pixels.length, ledMapPixels(plain, strips).pixels.length);
});

test('the card receives byte-identical config with and without a twin', () => {
  const before = deploy(strips);
  const after = deploy([...strips, twin]);
  assert.deepEqual(after.config, before.config);
  assert.equal(after.fingerprint, before.fingerprint);
  assert.equal(JSON.stringify(after.config), JSON.stringify(before.config));
  // And with no compiled wiring handed in, the build recompiles from the strips it is given.
  const raw = list => prepareCardDeployment(cardSaveProject({
    projectId: 'p', projectName: 'P', projectRevision: 4, strips: list, patchBoard: normalizePatchBoard(patchBoard, list), wiring,
    standaloneController, palette: ['#ff0000'],
  }), { cardId: 'lw-aabbccddeeff' });
  assert.deepEqual(raw([...strips, twin]).config, raw(strips).config);
});

test('twinOf survives normalise, save and load; wiring still names only real strips', () => {
  const project = createDefaultProject();
  project.layout.strips = [...strips, twin].map(strip => ({ ...strip }));
  project.layout.wiring = JSON.parse(JSON.stringify(wiring));
  project.layout.patchBoard = undefined;
  const loaded = migrateProject(JSON.parse(JSON.stringify(project)));
  const saved = loaded.layout.strips.find(strip => strip.id === 'strip-3');
  assert.equal(saved.twinOf, 'strip-1');
  assert.equal(isTwin(saved), true);
  assert.equal(loaded.layout.strips.length, 3);
  assert.ok(loaded.layout.wiring.runs.every(run => run.source.stripId !== 'strip-3'));
  const again = migrateProject(JSON.parse(JSON.stringify(loaded)));
  assert.equal(again.layout.strips.find(strip => strip.id === 'strip-3').twinOf, 'strip-1');
  assert.deepEqual(again.layout.wiring, loaded.layout.wiring);
});

test('a twin shows its source colours LED for LED', () => {
  const leds = Array.from({ length: 10 }, (_, i) => ({ r: i, g: 0, b: 0 }));
  const frame = new Map([['strip-1', { id: 'strip-1', leds }]]);
  const shown = withTwinFrames(frame, [...strips, twin]);
  assert.equal(shown.get('strip-3').leds, leds);
  assert.equal(withTwinFrames(frame, strips), frame);
});
