import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, evalPixel } from './patterns.js';
import {
  SIGNATURE_BANK_VERSION, SIGNATURE_GROUPS, SIGNATURE_PATTERNS, isSignaturePatternId, signaturePatternCode,
} from './signaturePatterns.js';
import {
  SIGNATURE_AXES, SIGNATURE_BLENDS, SIGNATURE_FLAGS, SIGNATURE_KINDS, SIGNATURE_LAYER_FIELDS, SIGNATURE_LIMITS, signatureLayerRow,
} from './signatureEngine.js';
import { BANK2_PATTERN_BY_ID } from './cardPatternBank2.js';
import { cardBankPreviewId, configPlaysSignature } from './cardBankPatterns.js';
import {
  CARD_PATTERN_BANK, PRESET_CARD_PATTERN_BANK, bankPreviewPatternId, cardPlaysOwnPattern,
  getCardPatternById, getCardPatternLiveId, getCardPatternRuntimeId, noteConnectedCardPatternBank, orderedCardPatterns, withCardPatternBank,
} from './cardPatternBank.js';
import { DEFAULT_CARD_PATTERN_BANK } from './cardRuntimeContract.js';
import { getNormBounds, renderPixelFrame, compilePattern } from './frameEngine.js';
import { getPatternById } from './patternRegistry.js';
import { paceOf } from './patternPace.js';
import { planCardPalettes, recolouredPreviewId } from './lookPalette.js';
import { resolveShapeMapForProject, runtimeConfigReadsPlaces } from './shapePatternNative.js';
import { REAL_PATTERN_BY_ID } from '../v3/v3-data.js';

const IDS = SIGNATURE_PATTERNS.map(pattern => pattern.id);
const code = new Map();
const fnOf = id => {
  if (!code.has(id)) {
    const { fn, error } = compile(signaturePatternCode(id));
    assert.equal(error, null, id);
    code.set(id, fn);
  }
  return code.get(id);
};

// Three rings of a round piece and two rows of a panel, or the same lights with no known place.
const PLACED = [];
for (const [radius, count] of [[0.12, 14], [0.3, 30], [0.47, 44]]) {
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    PLACED.push([0.5 + radius * Math.cos(angle), 0.5 + radius * Math.sin(angle), i / (count - 1)]);
  }
}
for (const y of [0.05, 0.95]) for (let i = 0; i < 24; i += 1) PLACED.push([i / 23, y, i / 23]);
const LINE = Array.from({ length: 90 }, (_, i) => [-1, -1, i / 89]);

function frame(id, t, lights = PLACED, params = {}) {
  const fn = fnOf(id);
  return lights.flatMap(([x, y, u], i) => {
    const c = evalPixel(fn, i, x, y, t, 0, lights.length, [], 0, 0, params, 's', u);
    return [c.r, c.g, c.b];
  });
}
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const meanDiff = (a, b) => mean(a.map((value, i) => Math.abs(value - b[i])));

test('the collection: about forty looks, each named once, within the limits the card holds', () => {
  assert.ok(IDS.length >= 40, `${IDS.length} looks`);
  assert.equal(new Set(IDS).size, IDS.length);
  assert.equal(new Set(SIGNATURE_PATTERNS.map(pattern => pattern.label)).size, IDS.length);
  assert.equal(new Set(CARD_PATTERN_BANK.map(pattern => pattern.id)).size, CARD_PATTERN_BANK.length, 'no id is used by another bank');
  const labels = CARD_PATTERN_BANK.map(pattern => pattern.label.toLowerCase());
  for (const pattern of SIGNATURE_PATTERNS) {
    assert.match(pattern.id, /^[a-z]+(-[a-z]+)*$/);
    assert.equal(labels.filter(label => label === pattern.label.toLowerCase()).length, 1, `${pattern.label} is one name`);
    assert.ok(SIGNATURE_GROUPS.includes(pattern.group), pattern.id);
    assert.ok(pattern.description.length > 20 && !pattern.description.includes('\u2014'), pattern.id);
    assert.ok(pattern.palette.length >= 2 && pattern.palette.length <= SIGNATURE_LIMITS.palette, pattern.id);
    assert.ok(pattern.layers.length >= 1 && pattern.layers.length <= SIGNATURE_LIMITS.layers, pattern.id);
    for (const layer of pattern.layers) {
      assert.ok(SIGNATURE_KINDS.includes(layer.kind) && SIGNATURE_BLENDS.includes(layer.blend), pattern.id);
      for (const axis of ['axis', 'mAxis', 'cAxis']) assert.ok(SIGNATURE_AXES.includes(layer[axis]), `${pattern.id} ${axis}`);
      for (const flag of layer.flags) assert.ok(SIGNATURE_FLAGS[flag], `${pattern.id} ${flag}`);
      for (const key of Object.keys(layer)) assert.ok(SIGNATURE_LAYER_FIELDS.includes(key), `${pattern.id} has a number the card does not read: ${key}`);
      assert.ok(signatureLayerRow(layer).every(Number.isFinite), pattern.id);
      if (layer.kind === 'burst') assert.ok(layer.scale <= SIGNATURE_LIMITS.bursts, pattern.id);
      if (layer.kind === 'motes') assert.ok(layer.scale <= SIGNATURE_LIMITS.motes, pattern.id);
      assert.ok(layer.seed >= 0 && layer.seed < 65000, pattern.id);
    }
  }
});

test('every look is lit, calm from frame to frame, never a loop, with and without known places', () => {
  for (const { id, quiet, pace } of SIGNATURE_PATTERNS) {
    assert.ok(pace.kind === 'travel' || pace.cycle >= 3, `${id} pace`);
    for (const lights of [PLACED, LINE]) {
      const where = lights === LINE ? 'line' : 'placed';
      for (let k = 0; k < 20; k += 1) {
        const picture = frame(id, 1000 + k * 41.3, lights);
        assert.ok(Math.max(...picture) >= 12, `${id} is dark at ${1000 + k * 41.3} s (${where})`);
      }
      let previous = frame(id, 1000, lights);
      let jump = 0;
      for (let k = 1; k <= 150; k += 1) {
        const next = frame(id, 1000 + k / 30, lights);
        for (let i = 0; i < next.length; i += 1) jump = Math.max(jump, Math.abs(next[i] - previous[i]));
        previous = next;
      }
      assert.ok(jump <= 36, `${id} jumps ${jump} in one frame (${where})`);
    }
    const start = frame(id, 1000);
    let moved = 0;
    for (const later of [60, 97, 240, 600, 3600, 86400, 604800]) {
      const diff = meanDiff(start, frame(id, 1000 + later));
      assert.ok(diff > 0.25, `${id} is back where it was after ${later} s (${diff})`);
      moved = Math.max(moved, diff);
    }
    assert.ok(moved > (quiet ? 0.5 : 4), `${id} barely changes (${moved})`);
  }
});

test('no two looks are the same picture', () => {
  const pictures = SIGNATURE_PATTERNS.map(({ id }) => [1000, 1090, 1300].flatMap(t => frame(id, t)));
  pictures.forEach((a, i) => pictures.slice(i + 1).forEach((b, k) => {
    assert.ok(meanDiff(a, b) > 8, `${IDS[i]} and ${IDS[i + 1 + k]} look alike (${meanDiff(a, b).toFixed(1)})`);
  }));
});

test('places matter: a ring is one brightness, fire is brighter at the bottom', () => {
  // Heartwood off its wobble would be exact rings; the singing bowl has no wobble at all.
  const ring = Array.from({ length: 24 }, (_, i) => [0.5 + 0.3 * Math.cos(i), 0.5 + 0.3 * Math.sin(i), i / 23]);
  const bowl = frame('singing-bowl', 1003, ring).filter((_, i) => i % 3 === 0);
  assert.ok(Math.max(...bowl) - Math.min(...bowl) <= 2, 'the ring is even');
  const row = y => Array.from({ length: 20 }, (_, i) => [i / 19, y, i / 19]);
  const over = (y, params) => mean(Array.from({ length: 12 }, (_, k) => mean(frame('woodfire', 1000 + k * 17, row(y), params))));
  assert.ok(over(0.95) > over(0.1) * 3, 'flames stand at the bottom');
  // On a wide piece the bottom is the piece's own bottom edge, not the square's.
  const wide = { pieceWidth: 1, pieceHeight: 0.4 };
  assert.ok(over(0.38, wide) > over(0.04, wide) * 3, 'flames stand at the bottom of a wide piece');
});

test('the frame engine tells a look the proportions of the piece', () => {
  const pts = [{ x: 0, y: 0, p: 0 }, { x: 200, y: 0, p: 0.5 }, { x: 200, y: 50, p: 1 }];
  assert.deepEqual(getNormBounds(pts), { minX: 0, minY: 0, range: 200, width: 1, height: 0.25 });
  const id = cardBankPreviewId('woodfire');
  const { pixels } = renderPixelFrame({ t: 1000, strips: [{ id: 'a', pts, brightness: 1, speed: 1 }], patternId: id, activeFn: compilePattern(id), paletteNorm: [] });
  const want = frame('woodfire', 1000, [[0, 0, 0], [1, 0, 0.5], [1, 0.25, 1]], { pieceWidth: 1, pieceHeight: 0.25 });
  assert.deepEqual(pixels.flatMap(c => [c.r, c.g, c.b]), want);
});

test('each card gets a pattern it can play: its own, the closest of its bank, or a first-bank one', () => {
  const playable = new Set(PRESET_CARD_PATTERN_BANK.map(pattern => pattern.preset || pattern.id));
  for (const { id, near, fallback, bank } of SIGNATURE_PATTERNS) {
    assert.equal(bank, SIGNATURE_BANK_VERSION);
    assert.ok(playable.has(fallback) && !BANK2_PATTERN_BY_ID.has(fallback), `${id} fallback ${fallback}`);
    assert.ok(BANK2_PATTERN_BY_ID.has(near), `${id} near ${near}`);
    const sent = capabilities => withCardPatternBank(capabilities, () => getCardPatternRuntimeId(id));
    assert.equal(sent({ patternBank: 4 }), id);
    assert.equal(sent({ patternBank: 3 }), near);
    assert.equal(sent(null), fallback);
    assert.equal(sent({ patternBank: 2 }), BANK2_PATTERN_BY_ID.get(near).bank === 2 ? near : fallback);
    assert.equal(cardPlaysOwnPattern(id, { patternBank: 3 }), false);
  }
  assert.equal(withCardPatternBank({ patternBank: 3 }, () => orderedCardPatterns(['honeycomb'])[0].preset), 'moroccan-lantern');
  assert.ok(!DEFAULT_CARD_PATTERN_BANK.some(pattern => isSignaturePatternId(pattern.id)), 'chosen by name only');
});

test('Studio shows the look itself with no card, and what an older card plays once it is connected', () => {
  try {
    noteConnectedCardPatternBank(null);
    assert.equal(bankPreviewPatternId('honeycomb'), 'lw2-honeycomb');
    assert.equal(getPatternById('lw2-honeycomb').code, signaturePatternCode('honeycomb'));
    assert.equal(paceOf('honeycomb').seconds, 24);
    noteConnectedCardPatternBank({ patternBank: 3 });
    assert.equal(bankPreviewPatternId('honeycomb'), 'lw2-moroccan-lantern');
    assert.equal(getCardPatternLiveId('honeycomb'), 'moroccan-lantern');
    noteConnectedCardPatternBank({ patternBank: 4 });
    assert.equal(bankPreviewPatternId('honeycomb'), 'lw2-honeycomb');
    assert.equal(getCardPatternLiveId('honeycomb'), 'honeycomb');
    noteConnectedCardPatternBank({});
    assert.equal(bankPreviewPatternId('honeycomb'), null);
    assert.equal(getCardPatternLiveId('honeycomb'), 'warm-fade');
  } finally {
    noteConnectedCardPatternBank(null);
  }
  const listed = REAL_PATTERN_BY_ID.get('honeycomb');
  assert.equal(listed.cat, 'signature');
  assert.equal(listed.mood, 'shape');
  assert.equal(listed.requiresCapabilityLevel, 4);
  assert.equal(getCardPatternById('honeycomb').label, 'Honeycomb');
});

test('other colors: the preview and the card both take them', () => {
  const stops = ['#04181a', '#2f8a78', '#dcf2d8'];
  const id = recolouredPreviewId('honeycomb', { id: 'sea', stops });
  assert.equal(getPatternById(id).code, signaturePatternCode('honeycomb', stops));
  assert.notEqual(getPatternById(id).code, signaturePatternCode('honeycomb'));
  const plan = planCardPalettes({ zones: [{ patternId: 'honeycomb', palette: stops }], looks: [], capabilities: { lookPalette: 1 } });
  assert.equal(plan.zones[0].palette, 1);
  assert.equal(plan.palettes.length, 1);
});

test('the save brings the position table only for a card that plays the collection', async () => {
  for (const config of [
    { zones: [{ patternId: 'jade' }] }, { looks: [{ preset: 'jade' }] }, { looks: [{ zones: [{ patternId: 'jade' }] }] },
    { zoneSets: [[{ patternId: 'jade' }]] }, { timeline: { cues: [{ look: { patternId: 'jade' } }] } },
  ]) assert.ok(configPlaysSignature(config) && runtimeConfigReadsPlaces(config), JSON.stringify(config));
  assert.equal(runtimeConfigReadsPlaces({ zones: [{ patternId: 'zen' }], looks: [{ preset: 'zen' }] }), false);
  const input = { standaloneController: { playlist: [{ patternId: 'jade' }] }, strips: [{}], compiledWiring: { ok: true } };
  const build = async () => ({ sha256: 'a'.repeat(64), count: 1, bytes: new Uint8Array(1) });
  assert.equal(await resolveShapeMapForProject({ ...input, capabilities: { patternBank: 3 } }, { build }), null);
  assert.equal((await resolveShapeMapForProject({ ...input, capabilities: { patternBank: 4 } }, { build })).count, 1);
});
