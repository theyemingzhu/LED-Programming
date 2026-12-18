import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BANK2_KINDS, BANK2_LIMITS, BANK2_PATTERNS, PATTERN_BANK_VERSION,
  bank2PatternCode, bank2PreviewId, bank2PreviewSettleSeconds, cardPatternBankLevel, cardPlaysPatternBank2,
} from './cardPatternBank2.js';
import {
  CARD_PATTERN_BANK, PRESET_CARD_PATTERN_BANK, WARM_CARD_PATTERNS, bankPreviewPatternId, getCardPatternFingerprint, cardPlaysOwnPattern, getCardPatternById, getCardPatternLiveId,
  getCardPatternRuntimeId, noteConnectedCardPatternBank, withCardPatternBank,
} from './cardPatternBank.js';
import { DEFAULT_CARD_PATTERN_BANK } from './cardRuntimeContract.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { REAL_PATTERN_BY_ID } from '../v3/v3-data.js';
import { resolvePreviewPatternId } from './patternPiecePreview.js';
import { getPatternById } from './patternRegistry.js';
import { compile, evalPixel } from './patterns.js';
import { paceOf, runtimePatternId } from './patternPace.js';

const LIGHTS = 80;
const WARM = BANK2_PATTERNS.filter(pattern => pattern.warm);
const compiled = new Map();
function frame(id, t, lights = LIGHTS) {
  if (!compiled.has(id)) {
    const { fn, error } = compile(bank2PatternCode(id));
    assert.equal(error, null, id);
    compiled.set(id, fn);
  }
  const out = new Float64Array(lights * 3);
  for (let i = 0; i < lights; i += 1) {
    const c = evalPixel(compiled.get(id), i, 0, 0, t, 0, lights, [], 0, 0, {}, 's', i / (lights - 1));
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
      if (layer.kind === 'flames') {
        assert.ok(layer.scale >= 1 && layer.aux > 0 && layer.aux <= 1 && layer.drift >= 0 && layer.drift <= 1, `${pattern.id} flames`);
        assert.ok(layer.evolve > 0 && layer.evolve <= 2.5, `${pattern.id}: a flame flickers, it does not strobe`);
        assert.equal(layer.floor, 0, `${pattern.id}: a flame fades to nothing at its edge`);
      }
      assert.ok(Number.isInteger(layer.fade) && layer.fade >= 0 && layer.fade <= 255, `${pattern.id} fade is whole minutes`);
      if (pattern.bank < 3) assert.ok(layer.kind !== 'flames' && layer.fade === 0 && !layer.flags.includes('gust'), `${pattern.id}: bank 2 uses nothing bank 3 added`);
    }
  }
});

test('every bank 2 name keeps its id and its older pattern as the fallback', () => {
  const structures = new Set();
  for (const pattern of BANK2_PATTERNS) {
    const card = getCardPatternById(pattern.id);
    assert.ok(card, `${pattern.id} is in the card bank`);
    assert.equal(card.preset, pattern.fallback, `${pattern.id} fallback`);
    assert.equal(card.nativeBank, pattern.bank);
    assert.ok(pattern.bank >= 2 && pattern.bank <= PATTERN_BANK_VERSION, `${pattern.id} bank`);
    assert.ok(getCardPatternById(card.preset) && !getCardPatternById(card.preset).nativeBank, `${pattern.id} falls back to a first-bank pattern`);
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

test('the 22 warm patterns are new names in the bank, filed as warm', () => {
  assert.equal(PATTERN_BANK_VERSION, 3);
  assert.equal(WARM.length, 22);
  assert.deepEqual(WARM_CARD_PATTERNS.map(pattern => pattern.id), WARM.map(pattern => pattern.id));
  assert.deepEqual([...new Set(WARM.map(pattern => pattern.group))], ['Candlelight', 'Fireside', 'Golden light', 'Night']);
  const older = new Set(['candle', 'ember', 'fire', 'warm-fade', 'sunset', 'lava']);
  for (const pattern of WARM) {
    assert.equal(pattern.bank, 3);
    assert.ok(older.has(pattern.fallback), `${pattern.id} falls back to a warm pattern every card plays (${pattern.fallback})`);
    const card = getCardPatternById(pattern.id);
    assert.equal(card.label, pattern.label);
    assert.ok(card.description.length > 10 && !/[—–]/.test(card.label + card.description), pattern.id);
    assert.equal(REAL_PATTERN_BY_ID.get(pattern.id).cat, 'warm', `${pattern.id} is listed under Warm`);
    assert.equal(REAL_PATTERN_BY_ID.get(pattern.id).requiresCapabilityLevel, 3);
    assert.ok(getCardPatternFingerprint(pattern.id).tags.includes('warm'));
    assert.equal(getPatternById(bank2PreviewId(pattern.id)).label, pattern.label);
  }
  assert.equal(getCardPatternById('candle-draught').label, 'Candle in a draught');
  // Chosen by name only: the default set a project gets is what it was.
  assert.ok(!DEFAULT_CARD_PATTERN_BANK.some(pattern => pattern.ownName) && !PRESET_CARD_PATTERN_BANK.some(pattern => pattern.ownName));
  assert.ok(DEFAULT_CARD_PATTERN_BANK.some(pattern => pattern.id === 'jellyfish'));
});

test('a warm id goes only to a card that reports patternBank 3', () => {
  assert.equal(cardPatternBankLevel(null), 1);
  assert.equal(cardPatternBankLevel({ patternBank: 1 }), 1);
  assert.equal(cardPatternBankLevel({ patternBank: 2 }), 2);
  assert.equal(cardPatternBankLevel({ patternBank: 3 }), 3);
  assert.equal(cardPatternBankLevel({ patternBank: 9 }), 3);
  assert.equal(cardPlaysPatternBank2({ patternBank: 3 }), true);
  assert.equal(cardPlaysOwnPattern('hearth', { patternBank: 2 }), false);
  assert.equal(cardPlaysOwnPattern('hearth', { patternBank: 3 }), true);
  assert.equal(cardPlaysOwnPattern('jellyfish', { patternBank: 3 }), true);
  const ids = ['jellyfish', ...WARM.map(pattern => pattern.id)];
  const project = cardCapabilities => buildCardRuntimePackageFromProject({
    projectName: 'Warm',
    standaloneController: { defaultLook: { patternId: 'bedtime' }, controls: { encoder: { patternCycleIds: ids } } },
    ...(cardCapabilities ? { cardCapabilities } : {}),
  }).config;
  const sent = config => JSON.stringify(config);
  const presets = config => Object.fromEntries(config.looks.map(look => [look.id, look.preset]));
  const fallbacks = { jellyfish: 'ocean', ...Object.fromEntries(WARM.map(pattern => [pattern.id, pattern.fallback])) };
  const none = project(null);
  assert.deepEqual(presets(none), fallbacks);
  for (const pattern of WARM) assert.ok(!sent(none).includes(`"preset":"${pattern.id}"`) && !sent(none).includes(`"patternId":"${pattern.id}"`), pattern.id);
  const bank2 = project({ patternBank: 2 });
  assert.deepEqual(presets(bank2), { ...fallbacks, jellyfish: 'jellyfish' });
  assert.equal(bank2.zones[0].patternId, 'ember', 'Bedtime on a bank 2 card is Ember');
  for (const pattern of WARM) assert.ok(!sent(bank2).includes(`"preset":"${pattern.id}"`) && !sent(bank2).includes(`"patternId":"${pattern.id}"`), `${pattern.id} never reaches a bank 2 card as a pattern`);
  const bank3 = project({ patternBank: 3 });
  assert.deepEqual(presets(bank3), Object.fromEntries(ids.map(id => [id, id])));
  assert.equal(bank3.zones[0].patternId, 'bedtime');
  assert.equal(bank3.looks.find(look => look.id === 'candle-draught').label, 'Candle in a draught');
  assert.equal(getCardPatternRuntimeId('hearth'), 'ember', 'outside a build the name resolves to what every card plays');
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
    // A warm name is new: with no card Studio shows the pattern itself (and
    // still sends nothing but the fallback); a bank 2 card shows what it plays.
    noteConnectedCardPatternBank(null);
    assert.equal(resolvePreviewPatternId('hearth'), 'lw2-hearth');
    assert.equal(runtimePatternId('hearth'), 'hearth');
    assert.equal(getCardPatternLiveId('hearth'), 'ember');
    noteConnectedCardPatternBank({ patternBank: 2 });
    assert.equal(bankPreviewPatternId('hearth'), null);
    assert.equal(resolvePreviewPatternId('hearth'), 'ember');
    assert.equal(runtimePatternId('hearth'), 'ember');
    assert.equal(getCardPatternLiveId('hearth'), 'ember');
    assert.equal(resolvePreviewPatternId('jellyfish'), 'lw2-jellyfish');
    noteConnectedCardPatternBank({ patternBank: 3 });
    assert.equal(resolvePreviewPatternId('hearth'), 'lw2-hearth');
    assert.equal(getCardPatternLiveId('hearth'), 'hearth');
    assert.equal(paceOf('hearth', 1).gallerySpeed, 1);
  } finally {
    noteConnectedCardPatternBank(null);
  }
});

test('every pattern is lit, calm from frame to frame, and does not come round again', () => {
  for (const pattern of BANK2_PATTERNS) {
    assert.ok(pattern.pace.cycle >= (pattern.pace.kind === 'sparkle' ? 2 : 6), `${pattern.id} pace`);
    // A pattern that fades is looked at while it is still young.
    const t0 = bank2PreviewSettleSeconds(pattern) > 0 ? 60 : 1000;
    const start = frame(pattern.id, t0);
    // `quiet` (Night light, Tea lights, Oil lamp): dim or nearly still on purpose.
    assert.ok(Math.max(...start) >= (pattern.quiet ? 20 : 60), `${pattern.id} is lit`);
    // 6 s at the card's 30 frames a second: no channel of any light jumps.
    let previous = start;
    let jump = 0;
    for (let k = 1; k <= 180; k += 1) {
      const next = frame(pattern.id, t0 + k / 30);
      for (let i = 0; i < next.length; i += 1) jump = Math.max(jump, Math.abs(next[i] - previous[i]));
      previous = next;
    }
    assert.ok(jump <= 36, `${pattern.id} jumps ${jump} in one frame`);
    // No repeat: a minute, ten minutes, an hour, a day and a week later the
    // picture is a different one (a loop would come back to within rounding).
    let moved = 0;
    for (const later of [60, 97, 240, 600, 3600, 86400, 604800]) {
      const diff = meanDiff(start, frame(pattern.id, t0 + later));
      assert.ok(diff > 0.25, `${pattern.id} is back where it was after ${later} s (${diff})`);
      moved = Math.max(moved, diff);
    }
    assert.ok(moved > (pattern.quiet ? 0.5 : 4), `${pattern.id} barely changes (${moved})`);
  }
});

test('warm patterns stay warm: red leads, blue stays well under it, in every light of every frame', () => {
  // Through a 30 minute fade and long after, on short and long runs.
  const times = [0, 3.3, 61, 240, 600.5, 900, 1500, 1790, 1801, 2500, 3600, 86400.2, 604800];
  for (const pattern of WARM) {
    let peak = 0;
    for (const lights of [40, 80, 300]) {
      for (const t of times) {
        const picture = frame(pattern.id, t, lights);
        for (let i = 0; i < picture.length; i += 3) {
          const r = picture[i]; const g = picture[i + 1]; const b = picture[i + 2];
          peak = Math.max(peak, r);
          assert.ok(b <= r * 0.5 + 1, `${pattern.id}: blue ${b} against red ${r} (light ${i / 3} of ${lights}, ${t} s)`);
          assert.ok(g <= r * 0.82 + 1, `${pattern.id}: green ${g} against red ${r}, too pale or too green (light ${i / 3} of ${lights}, ${t} s)`);
        }
      }
    }
    if (pattern.id === 'night-light') assert.ok(peak <= 60, `Night light peaks at ${peak}`);
    if (pattern.id === 'tea-lights') assert.ok(peak <= 150, `Tea lights peak at ${peak}`);
  }
});

test('Bedtime dims to off and stays off; Fire to embers settles and stays embers', () => {
  const mean = (id, t) => frame(id, t).reduce((sum, value) => sum + value, 0) / (LIGHTS * 3);
  assert.equal(bank2PreviewSettleSeconds(BANK2_PATTERNS.find(pattern => pattern.id === 'bedtime')), 2400);
  assert.equal(bank2PreviewSettleSeconds(BANK2_PATTERNS.find(pattern => pattern.id === 'hearth')), 0);
  const bedtime = [0, 300, 900, 1500, 1740].map(t => mean('bedtime', t));
  assert.ok(bedtime[0] > 60, 'Bedtime starts lit');
  for (let i = 1; i < bedtime.length; i += 1) assert.ok(bedtime[i] < bedtime[i - 1], `Bedtime is dimmer at step ${i}`);
  assert.ok(bedtime[2] < bedtime[0] * 0.4 && bedtime[4] < 2, 'half way it is well under half; at 29 minutes it is nearly out');
  for (const t of [1800, 1801, 2000, 2399]) assert.equal(Math.max(...frame('bedtime', t)), 0, `Bedtime is off at ${t} s`);
  // Studio has no look start: its preview runs the fade again after 40 minutes.
  assert.ok(mean('bedtime', 2400) > 60);
  const fire = [0, 900, 1800, 2300].map(t => mean('fire-to-embers', t));
  assert.ok(fire[1] < fire[0] && fire[2] < fire[0] * 0.5 && fire[3] < fire[0] * 0.5, 'the fire settles');
  assert.ok(fire[2] > 8 && fire[3] > 8, 'and the embers stay');
  // No step in any light while it fades: 20 s at 30 frames a second, near the end.
  let previous = frame('bedtime', 1700); let jump = 0;
  for (let k = 1; k <= 600; k += 1) {
    const next = frame('bedtime', 1700 + k / 30);
    for (let i = 0; i < next.length; i += 1) jump = Math.max(jump, Math.abs(next[i] - previous[i]));
    previous = next;
  }
  assert.ok(jump <= 2, `Bedtime steps by ${jump} while fading`);
});
