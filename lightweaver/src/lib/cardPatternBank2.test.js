import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BANK2_KINDS, BANK2_LIMITS, BANK2_PATTERNS, PATTERN_BANK_VERSION,
  bank2PatternCode, bank2PreviewId, cardPlaysPatternBank2,
} from './cardPatternBank2.js';
import {
  CARD_PATTERN_BANK, bankPreviewPatternId, cardPlaysOwnPattern, getCardPatternById, getCardPatternLiveId,
  getCardPatternRuntimeId, noteConnectedCardPatternBank, withCardPatternBank,
} from './cardPatternBank.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { resolvePreviewPatternId } from './patternPiecePreview.js';
import { getPatternById } from './patternRegistry.js';
import { compile, evalPixel } from './patterns.js';
import { paceOf, runtimePatternId } from './patternPace.js';

const LIGHTS = 80;
const compiled = new Map();
function frame(id, t) {
  if (!compiled.has(id)) {
    const { fn, error } = compile(bank2PatternCode(id));
    assert.equal(error, null, id);
    compiled.set(id, fn);
  }
  const out = new Float64Array(LIGHTS * 3);
  for (let i = 0; i < LIGHTS; i += 1) {
    const c = evalPixel(compiled.get(id), i, 0, 0, t, 0, LIGHTS, [], 0, 0, {}, 's', i / (LIGHTS - 1));
    out[i * 3] = c.r; out[i * 3 + 1] = c.g; out[i * 3 + 2] = c.b;
  }
  return out;
}
const meanDiff = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

test('at least 25 names are patterns of their own, inside the engine limits', () => {
  assert.ok(BANK2_PATTERNS.length >= 25, `${BANK2_PATTERNS.length} patterns`);
  assert.equal(new Set(BANK2_PATTERNS.map(pattern => pattern.id)).size, BANK2_PATTERNS.length, 'ids are unique');
  for (const pattern of BANK2_PATTERNS) {
    assert.ok(pattern.palette.length >= 2 && pattern.palette.length <= BANK2_LIMITS.palette, `${pattern.id} palette`);
    assert.ok(pattern.layers.length >= 1 && pattern.layers.length <= BANK2_LIMITS.layers, `${pattern.id} layers`);
    for (const layer of pattern.layers) {
      assert.ok(BANK2_KINDS.includes(layer.kind), `${pattern.id} kind`);
      if (layer.kind === 'comets') assert.ok(layer.scale <= BANK2_LIMITS.comets && layer.evolve > 0 && layer.drift !== 0, `${pattern.id} comets`);
      if (layer.kind === 'sparks') assert.ok(layer.evolve >= 2, `${pattern.id}: a spark takes at least 2 s, so nothing strobes`);
      if (layer.kind === 'cells') assert.equal(layer.floor, 0, `${pattern.id}: a pane fades to nothing at its edge`);
    }
  }
});

test('every bank 2 name keeps its id and its older pattern as the fallback', () => {
  const structures = new Set();
  for (const pattern of BANK2_PATTERNS) {
    const card = getCardPatternById(pattern.id);
    assert.ok(card, `${pattern.id} is in the card bank`);
    assert.equal(card.preset, pattern.fallback, `${pattern.id} fallback`);
    assert.equal(card.nativeBank, PATTERN_BANK_VERSION);
    assert.notEqual(getCardPatternById(card.preset)?.nativeBank, PATTERN_BANK_VERSION, `${pattern.id} falls back to a first-bank pattern`);
    assert.equal(getCardPatternRuntimeId(pattern.id), pattern.fallback, 'with no card named, the name resolves as before');
    structures.add(JSON.stringify([pattern.palette, pattern.layers.map(({ seed, ...layer }) => layer)]));
  }
  assert.equal(structures.size, BANK2_PATTERNS.length, 'no two names are the same pattern');
  const aliases = CARD_PATTERN_BANK.filter(pattern => pattern.preset && pattern.preset !== pattern.id && !pattern.nativeBank);
  assert.ok(aliases.length > 0 && aliases.every(pattern => getCardPatternRuntimeId(pattern.id) === pattern.preset));
});

test('a card gets the names as themselves only when it reports patternBank 2', () => {
  assert.equal(cardPlaysPatternBank2({ patternBank: 2 }), true);
  assert.equal(cardPlaysPatternBank2({ patternBank: 1 }), false);
  assert.equal(cardPlaysPatternBank2(null), false);
  assert.equal(cardPlaysOwnPattern('jellyfish', { patternBank: 2 }), true);
  assert.equal(cardPlaysOwnPattern('jellyfish', {}), false);
  assert.equal(cardPlaysOwnPattern('glitch', { patternBank: 2 }), false);
  const project = cardCapabilities => buildCardRuntimePackageFromProject({
    projectName: 'Bank',
    standaloneController: { defaultLook: { patternId: 'jellyfish' }, controls: { encoder: { patternCycleIds: ['jellyfish', 'deep-sea', 'glitch'] } } },
    ...(cardCapabilities ? { cardCapabilities } : {}),
  }).config;
  const older = project(null);
  assert.deepEqual(older.looks.map(look => [look.id, look.preset]), [['jellyfish', 'ocean'], ['deep-sea', 'ocean'], ['glitch', 'matrix']]);
  assert.equal(older.zones[0].patternId, 'ocean');
  assert.deepEqual(project({ shapePatterns: 1 }), older, 'a card without bank 2 gets the same config as before');
  const newer = project({ patternBank: 2 });
  assert.deepEqual(newer.looks.map(look => [look.id, look.preset]), [['jellyfish', 'jellyfish'], ['deep-sea', 'deep-sea'], ['glitch', 'matrix']]);
  assert.equal(newer.zones[0].patternId, 'jellyfish');
  assert.deepEqual(newer.patterns.filter(pattern => pattern.id === 'jellyfish').map(pattern => pattern.preset), ['jellyfish']);
  assert.equal(newer.startupPatternId, older.startupPatternId, 'look ids do not change');
  assert.equal(getCardPatternRuntimeId('jellyfish'), 'ocean', 'the card named for one build does not leak into the next');
  assert.throws(() => withCardPatternBank({ patternBank: 2 }, () => { throw new Error('stop'); }), /stop/);
  assert.equal(getCardPatternRuntimeId('jellyfish'), 'ocean');
});

test('previews, live controls and pace follow the connected card', () => {
  try {
    noteConnectedCardPatternBank(null);
    assert.equal(bankPreviewPatternId('jellyfish'), null);
    assert.notEqual(resolvePreviewPatternId('jellyfish'), bank2PreviewId('jellyfish'));
    assert.equal(getCardPatternLiveId('jellyfish'), 'ocean');
    assert.equal(runtimePatternId('jellyfish'), 'ocean');
    const before = paceOf('jellyfish', 1);
    noteConnectedCardPatternBank({ patternBank: 2 });
    assert.equal(resolvePreviewPatternId('jellyfish'), 'lw2-jellyfish');
    assert.equal(resolvePreviewPatternId('ocean'), 'ocean');
    assert.equal(getCardPatternLiveId('jellyfish'), 'jellyfish');
    assert.equal(getCardPatternLiveId('glitch'), 'matrix');
    assert.equal(runtimePatternId('jellyfish'), 'jellyfish');
    const after = paceOf('jellyfish', 1);
    assert.ok(after.seconds > before.seconds * 4, 'the bank 2 pattern is much slower than the loop it replaces');
    assert.equal(after.gallerySpeed, 1, 'already at gallery pace at 1x');
    const entry = getPatternById('lw2-jellyfish');
    assert.equal(entry.code, bank2PatternCode('jellyfish'));
    assert.equal(getPatternById('lw2-not-a-pattern'), null);
  } finally {
    noteConnectedCardPatternBank(null);
  }
});

test('every pattern is lit, calm from frame to frame, and does not come round again', () => {
  for (const pattern of BANK2_PATTERNS) {
    assert.ok(pattern.pace.cycle >= (pattern.pace.kind === 'sparkle' ? 2 : 6), `${pattern.id} pace`);
    const start = frame(pattern.id, 1000);
    assert.ok(Math.max(...start) >= 60, `${pattern.id} is lit`);
    // 6 s at the card's 30 frames a second: no channel of any light jumps.
    let previous = start;
    let jump = 0;
    for (let k = 1; k <= 180; k += 1) {
      const next = frame(pattern.id, 1000 + k / 30);
      for (let i = 0; i < next.length; i += 1) jump = Math.max(jump, Math.abs(next[i] - previous[i]));
      previous = next;
    }
    assert.ok(jump <= 36, `${pattern.id} jumps ${jump} in one frame`);
    // No repeat: a minute, ten minutes, an hour, a day and a week later the
    // picture is a different one (a loop would come back to within rounding).
    let moved = 0;
    for (const later of [60, 97, 240, 600, 3600, 86400, 604800]) {
      const diff = meanDiff(start, frame(pattern.id, 1000 + later));
      assert.ok(diff > 0.25, `${pattern.id} is back where it was after ${later} s (${diff})`);
      moved = Math.max(moved, diff);
    }
    assert.ok(moved > 4, `${pattern.id} barely changes (${moved})`);
  }
});
