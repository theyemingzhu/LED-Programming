import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { compileWiring } from './wiringCompiler.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { cardSaveProjectFromSnapshot } from './cardSaveProject.js';
import { deriveDraftDifference, summarizeWiringProblems, LAYOUT_PINS_ROUTE } from './cardDraftDifference.js';

const capabilities = CARD_HARDWARE_CAPABILITIES;
const strips = ['Ring 1', 'Ring 2', 'Ring 3'].map((name, index) => ({
  id: `strip-${index + 1}`, name, pixelCount: 10, pixels: Array.from({ length: 10 }, (_, i) => ({ x: i, y: index })),
}));
const run = id => ({ id, type: 'strip', source: { stripId: id, from: 0, to: 9 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
const goodWiring = { version: 1, locked: false, verified: false, outputs: [{ id: 'o1', name: 'One', pin: 18, runIds: ['strip-1', 'strip-2', 'strip-3'] }], runs: strips.map(strip => run(strip.id)) };
const compiled = compileWiring({ wiring: goodWiring, strips, capabilities });
const base = { strips, wiring: goodWiring, compiledWiring: compiled, installedOutputs: [{ pin: 18, pixels: 30 }] };

const pins = [[16, [155]], [15, [33, 11, 32, 26, 25]], [18, [33, 11, 32, 25, 25]], [21, []], [17, [145]]];
function draftForReview() {
  const strips = [], runs = [];
  const outputs = pins.map(([pin, lengths]) => ({
    id: 'o' + pin, pin,
    runIds: lengths.map((pixelCount, index) => {
      const id = 's' + pin + '-' + index;
      strips.push({ id, name: id, pixelCount, pixels: Array.from({ length: pixelCount }, (_, x) => ({ x, y: pin })) });
      runs.push({ id, type: 'strip', source: { stripId: id, from: 0, to: pixelCount - 1 },
        directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
      return id;
    }),
  }));
  strips.push({ ...strips[0], id: 'twin', twinOf: strips[0].id });
  const wiring = { version: 1, locked: false, verified: false, outputs, runs };
  const patchBoard = { dataWireCount: 5, dataWireCountNeedsReview: false, physicalLocked: false };
  const compiledWiring = compileWiring({ wiring, strips });
  return { wiring, strips, patchBoard, compiledWiring };
}

test('the save review compares the four populated outputs actually packed for a 553-pixel draft', () => {
  const draft = draftForReview();
  const { compiledWiring } = draft;
  const project = cardSaveProjectFromSnapshot({ id: 'draft', name: 'Sample', layout: draft },
    { compiledWiring, projectRevision: 1, projectFingerprint: 'a'.repeat(32) });
  const { config } = buildCardRuntimePackageFromProject(project);
  assert.equal(config.led.pixels, 553);
  assert.deepEqual(config.led.outputs.map(o => [o.pin, o.pixels]), [[16, 155], [15, 127], [18, 126], [17, 145]]);
  const result = deriveDraftDifference({ ...project, installedOutputs: config.led.outputs });
  assert.equal(result.saveable, true);
  assert.equal(result.lights.text, '553 on GPIO 15, GPIO 16, GPIO 17, GPIO 18, unchanged');
  assert.equal(result.lights.layoutSame, true);
  assert.equal(result.lights.rewire.staged, false);
  assert.equal(compiledWiring.outputs.length, 5);
  assert.deepEqual(draft.wiring.outputs[3].runIds, []);
  assert.equal(draft.strips.length, 13);
  assert.equal(draft.strips.reduce((total, strip) => total + strip.pixelCount, 0), 708);
});

test('unused pins do not mask a missing or invalid light count or a wiring error', () => {
  const draft = draftForReview();
  const { compiledWiring } = draft;
  const spare = compiledWiring.outputs[3];
  const check = outputs => deriveDraftDifference({ ...draft, compiledWiring: { ...compiledWiring, outputs },
    installedOutputs: compiledWiring.outputs.filter(output => output.pixels > 0) });
  for (const outputs of [[spare], [], [...compiledWiring.outputs, { pin: 22, count: -2 }],
    compiledWiring.outputs.map(output => output.pin === 21 ? { ...output, pixels: 1 } : output)]) {
    const result = check(outputs);
    assert.equal(result.saveable, false);
    assert.doesNotMatch(result.lights.text, /unchanged/);
    assert.ok(result.problemSentence);
  }
  const wiring = { ...draft.wiring, outputs: draft.wiring.outputs.map(output => output.pin === 21 ? { ...output, pin: 16 } : output) };
  const invalid = deriveDraftDifference({ ...draft, wiring, compiledWiring: compileWiring({ ...draft, wiring }) });
  assert.equal(invalid.saveable, false);
  assert.match(invalid.problemSentence, /Two outputs use the same pin/);
});

test('saveable draft with different sections names both sides in plain words', () => {
  const result = deriveDraftDifference({ ...base, zones: [{ id: 'all', label: 'Whole piece' }] });
  assert.equal(result.known, true);
  assert.equal(result.saveable, true);
  assert.equal(result.sections.known, true);
  assert.equal(result.sections.differs, true);
  assert.equal(result.sections.card, '1 (Whole piece)');
  assert.equal(result.sections.draft, '3 (Ring 1, Ring 2, Ring 3)');
  assert.equal(result.lights.text, '30 on GPIO 18, unchanged');
});

test('matching sections do not differ', () => {
  const zones = compiled.zones.map(zone => ({ id: zone.id, label: zone.label, ranges: zone.ranges }));
  const result = deriveDraftDifference({ ...base, zones });
  assert.equal(result.sections.known, true);
  assert.equal(result.sections.differs, false);
});

test('zones not read is "not known", not a difference', () => {
  const result = deriveDraftDifference({ ...base, zones: null });
  assert.equal(result.saveable, true);
  assert.equal(result.sections.known, false);
  assert.equal(result.sections.differs, false);
});

test('changed lights and pins are stated', () => {
  assert.equal(deriveDraftDifference({ ...base, installedOutputs: [{ pin: 18, pixels: 41 }] }).lights.text, '41 → 30 on GPIO 18');
  assert.equal(deriveDraftDifference({ ...base, installedOutputs: [{ pin: 16, pixels: 30 }] }).lights.text, '30 on GPIO 16 → 30 on GPIO 18');
  assert.equal(deriveDraftDifference({ ...base, installedOutputs: null }).lights.text, 'Card count unknown. The project in Studio has 30 lights on GPIO 18');
});

test('drifted wiring is not saveable, groups errors once, and never throws', () => {
  const drifted = { ...goodWiring, outputs: [], runs: strips.map(strip => run(strip.id)) };
  const badCompiled = compileWiring({ wiring: drifted, strips: [], capabilities });
  assert.equal(badCompiled.ok, false);
  const result = deriveDraftDifference({ strips: [], wiring: drifted, compiledWiring: badCompiled, installedOutputs: [{ pin: 18, pixels: 41 }], zones: [{ id: 'all', label: 'Whole piece' }] });
  assert.equal(result.known, true);
  assert.equal(result.saveable, false);
  assert.equal(result.sections.known, false);
  assert.equal(result.problems.length, 1);
  assert.match(result.problems[0], /^3 strips have no data pin$/);
  assert.doesNotMatch(result.problemSentence, /missing strip/);
  assert.match(result.problemSentence, /The card has 41 lights on GPIO 18\.$/);
});

test('stripCount makes "N of M"', () => {
  const lines = summarizeWiringProblems([
    { code: 'run-unassigned', runId: 'a' }, { code: 'run-unassigned', runId: 'b' },
    { code: 'source-strip-missing', runId: 'a' }, { code: 'output-count' },
  ], { stripCount: 3 });
  assert.deepEqual(lines, ['2 of 3 strips have no data pin']);
});

test('garbage input returns known:false instead of throwing', () => {
  const result = deriveDraftDifference({ strips: 7, wiring: 'x', compiledWiring: { ok: true, outputs: [{ count: 3, pin: 18 }], get errors() { throw new Error('boom'); } }, zones: 'nope' });
  assert.equal(result.known, false);
  assert.equal(result.saveable, false);
  assert.doesNotThrow(() => deriveDraftDifference());
  assert.doesNotThrow(() => deriveDraftDifference(null));
});

test('layout fix route is the pin-specs panel', () => {
  assert.equal(LAYOUT_PINS_ROUTE, '#screen=layout&mode=draw&panel=specs');
});

test('"unchanged" is never said when the card holds a different order, cuts, direction or per-pin counts', () => {
  const two = compileWiring({
    wiring: { ...goodWiring, outputs: [
      { id: 'o1', name: 'One', pin: 18, runIds: ['strip-1', 'strip-2'] },
      { id: 'o2', name: 'Two', pin: 17, runIds: ['strip-3'] },
    ] },
    strips, capabilities,
  });
  const seg = (id, count, direction = 'forward') => ({ id, count, direction });
  const same = [
    { id: 'o1', pin: 18, pixels: 20, segments: [seg('strip-1', 10), seg('strip-2', 10)] },
    { id: 'o2', pin: 17, pixels: 10, segments: [seg('strip-3', 10)] },
  ];
  const text = installedOutputs => deriveDraftDifference({ strips, wiring: goodWiring, compiledWiring: two, installedOutputs, capabilities: { directionSavesDirectly: 1 } }).lights.text;
  assert.equal(text(same), '30 on GPIO 17, GPIO 18, unchanged');
  // Counts swapped between the two pins: same total, same pins.
  assert.match(text([{ ...same[0], pixels: 10, segments: [seg('strip-1', 10)] }, { ...same[1], pixels: 20, segments: [seg('strip-3', 10), seg('x', 10)] }]), /→/);
  // Same pins and counts, the strips on the first output run in another order.
  assert.match(text([{ ...same[0], segments: [seg('strip-2', 10), seg('strip-1', 10)] }, same[1]]), /cut or ordered differently/);
  // Cut in a different place.
  assert.match(text([{ ...same[0], segments: [seg('strip-1', 20)] }, same[1]]), /cut or ordered differently/);
  // A strip running the other way.
  assert.match(text([{ ...same[0], segments: [seg('strip-1', 10), seg('strip-2', 10, 'reverse')] }, same[1]]), /runs the other way/);
  // Outputs listed in a different order.
  assert.match(text([same[1], same[0]]), /different order/);
});
