import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REACTIONS, DEFAULT_REACTION, isReactionId, normalizeReact, reactRecipe, reactBytes, reactFromBytes, sameReact,
  createSoundState, reactionEffect, testSoundLevels, TEST_SOUNDS, indexReactions, cardPlaysReactions, cardPlaysMotion, motionStyleOf,
  SOUND_REACTIONS_UPDATE_MESSAGE, reactAtStrength, reactStrength, reactStyle,
} from './soundReaction.js';

const r6 = value => {
  if (Array.isArray(value)) return value.map(r6);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, r6(v)]));
  return typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value;
};

function buildGolden() {
  // The five the firmware's copy of this file was cut from. Kick came later and
  // is the same bytes contract (a bass glow), so the shared numbers stay as they were.
  const ids = ['pulse', 'swell', 'bloom', 'sparkle', 'full'];
  const bytes = Object.fromEntries(ids.map(id => [id, reactBytes(id)]));
  const levelCases = [
    { quick: [1, 0, 0], slow: [0, 0, 0], presence: 1 },
    { quick: [0.5, 0.5, 0.5], slow: [0.25, 0.5, 0.75], presence: 1 },
    { quick: [0.2, 0.9, 0.4], slow: [0.2, 0.9, 0.4], presence: 0.5 },
    { quick: [1, 1, 1], slow: [1, 1, 1], presence: 1 },
  ];
  const effects = ids.flatMap(id => levelCases.map((state, at) => ({ id, case: at, state, effect: reactionEffect(bytes[id], state) })));
  const sequence = [
    [0, { bass: 1, mid: 0, hi: 0 }, true], [50, { bass: 1, mid: 0.5, hi: 0 }, true], [100, { bass: 1, mid: 0.5, hi: 1 }, true],
    [400, { bass: 0, mid: 0.5, hi: 1 }, true], [450, { bass: 0, mid: 0, hi: 0 }, true], [1000, { bass: 0, mid: 0, hi: 0 }, true],
    [1100, { bass: 0, mid: 0, hi: 0 }, false],
  ];
  const state = createSoundState();
  const followers = sequence.map(([nowMs, raw, alive]) => ({ nowMs, raw, alive, out: state.tick(nowMs, raw, alive) }));
  const tests = ['beat', 'music', 'room'].flatMap(kind => [0, 0.1, 0.25, 0.6, 1.7, 5.3].map(t => ({ kind, t, levels: testSoundLevels(kind, t) })));
  return r6({ bytes, effects, followers, tests });
}

describe('ready-made reactions', () => {
  it('lists off first and knows its ids', () => {
    assert.deepEqual(REACTIONS.map(r => r.id), ['off', 'pulse', 'kick', 'swell', 'bloom', 'sparkle', 'full']);
    assert.equal(DEFAULT_REACTION, 'off');
    assert.equal(isReactionId('pulse'), true);
    assert.equal(isReactionId('nope'), false);
  });
  it('gives the contract bytes for every ready-made reaction', () => {
    assert.equal(reactBytes('off'), null);
    assert.deepEqual(reactBytes('pulse'), [64, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    assert.deepEqual(reactBytes('kick'), [38, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
    assert.deepEqual(reactBytes('swell'), [64, 1, 115, 115, 115, 0, 0, 0, 0, 0, 0, 3]);
    assert.deepEqual(reactBytes('bloom'), [115, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 4]);
    assert.deepEqual(reactBytes('sparkle'), [128, 0, 0, 0, 255, 0, 0, 0, 0, 0, 255, 5]);
    assert.deepEqual(reactBytes('full'), [51, 0, 255, 102, 0, 0, 255, 0, 0, 0, 255, 6]);
  });
  it('normalizes ids and custom objects', () => {
    assert.equal(normalizeReact('off'), null);
    assert.equal(normalizeReact('bogus'), null);
    assert.equal(normalizeReact(null), null);
    assert.equal(normalizeReact('bloom'), 'bloom');
    assert.deepEqual(normalizeReact({ quiet: 40.4, slow: 1, bass: { to: 'glow', amount: 150 }, mid: { to: 'weird', amount: 50 } }),
      { quiet: 40, slow: false, bass: { to: 'glow', amount: 100 }, mid: { to: 'none', amount: 0 }, high: { to: 'none', amount: 0 } });
    assert.equal(normalizeReact({ quiet: 50, bass: { to: 'none', amount: 90 } }), null);
  });
  it('turns an id into a custom recipe and back into bytes', () => {
    assert.equal(reactRecipe('off'), null);
    assert.deepEqual(reactRecipe('pulse').bass, { to: 'glow', amount: 100 });
    // A custom copy of a ready-made one is the whole-zone kind: no movement byte.
    assert.equal(reactBytes(reactRecipe('full')).length, 11);
    assert.equal(motionStyleOf(reactBytes(reactRecipe('full'))), 0);
    assert.equal(motionStyleOf(reactBytes('full')), 6);
    assert.deepEqual(reactBytes({ quiet: 50, slow: true, bass: { to: 'white', amount: 20 } }), [128, 1, 0, 0, 0, 0, 0, 0, 51, 0, 0]);
    assert.deepEqual(reactBytes(reactFromBytes(reactBytes('full'))), reactBytes('full'));
    assert.equal(sameReact(reactFromBytes(reactBytes('sparkle')), 'sparkle'), true);
  });
  it('compares reactions by what they do', () => {
    assert.equal(sameReact('pulse', reactRecipe('pulse')), false, 'the custom copy does not move');
    assert.equal(sameReact('pulse', 'swell'), false);
    assert.equal(sameReact('off', null), true);
    assert.equal(sameReact('off', 'pulse'), false);
  });
});

describe('sound state', () => {
  it('rises fast, falls slower, and presence ramps in 1.5 s', () => {
    const state = createSoundState();
    const first = state.tick(0, { bass: 1 }, true);
    assert.equal(first.quick[0], 0);
    assert.equal(first.presence, 0);
    const up = state.tick(60, { bass: 1 }, true);
    assert.ok(Math.abs((up.quick[0]) - (1 - Math.exp(-1))) < 1e-6);
    assert.ok(Math.abs((up.presence) - (0.04)) < 1e-6);
    const down = state.tick(260, { bass: 0 }, true);
    assert.ok((down.quick[0]) < (up.quick[0]));
    const end = createSoundState();
    let out;
    for (let ms = 0; ms <= 3000; ms += 100) out = end.tick(ms, {}, true);
    assert.equal(out.presence, 1);
    for (let ms = 3100; ms <= 6100; ms += 100) out = end.tick(ms, {}, false);
    assert.equal(out.presence, 0);
  });
  it('caps dt at 250 ms and snaps a faded follower to zero', () => {
    const state = createSoundState();
    state.tick(0, { bass: 1 }, true);
    assert.ok(Math.abs((state.tick(100000, { bass: 1 }, true).presence) - (250 / 1500)) < 1e-6);
    let out;
    for (let ms = 100250; ms < 104000; ms += 250) out = state.tick(ms, { bass: 0 }, true);
    assert.equal(out.quick[0], 0);
  });
});

describe('reactionEffect', () => {
  const state = (quick, slow, presence) => ({ quick, slow, presence });
  it('is null with no presence or no bytes', () => {
    assert.equal(reactionEffect(reactBytes('pulse'), state([1, 1, 1], [1, 1, 1], 0)), null);
    assert.equal(reactionEffect(null, state([1, 1, 1], [1, 1, 1], 1)), null);
  });
  it('pulse rests at its quiet level and reaches full on a bass hit', () => {
    assert.equal(reactionEffect(reactBytes('pulse'), state([0, 0, 0], [0, 0, 0], 1)).brightScale, 64);
    assert.equal(reactionEffect(reactBytes('pulse'), state([1, 0, 0], [0, 0, 0], 1)).brightScale, 255);
    assert.equal(reactionEffect(reactBytes('pulse'), state([0, 0, 0], [0, 0, 0], 0.5)).brightScale, Math.round((1 + (64 / 255 - 1) * 0.5) * 255));
  });
  it('bloom turns colour and sparkle desaturates, slow reads the slow follower', () => {
    assert.deepEqual(reactionEffect(reactBytes('bloom'), state([0, 1, 0], [0, 0, 0], 1)), { brightScale: 255, hueShift: 42, satScale: 1 });
    assert.equal(reactionEffect(reactBytes('swell'), state([1, 1, 1], [0, 0, 0], 1)).brightScale, 64, 'slow does not read the quick levels');
    assert.ok(Math.abs((reactionEffect(reactBytes('sparkle'), state([0, 0, 1], [0, 0, 0], 1)).satScale) - (0.4)) < 1e-6);
  });
});

describe('test sound', () => {
  it('lists three kinds', () => assert.deepEqual(TEST_SOUNDS.map(s => s.id), ['beat', 'music', 'room']));
  it('is a pure function inside 0..1', () => {
    assert.deepEqual(testSoundLevels('beat', 0), { bass: 1, mid: 0.2, hi: 0.6 * Math.exp(-6) });
    for (const kind of ['beat', 'music', 'room']) {
      for (let t = 0; t < 30; t += 0.37) {
        const a = testSoundLevels(kind, t);
        assert.deepEqual(a, testSoundLevels(kind, t));
        for (const v of Object.values(a)) { assert.ok((v) >= (0)); assert.ok(v <= 1); }
      }
    }
    assert.deepEqual(testSoundLevels('nothing', 1), { bass: 0, mid: 0, hi: 0 });
  });
});

describe('card save helper', () => {
  it('indexes distinct recipes first come, at most 8', () => {
    const a = reactBytes('pulse');
    const b = reactBytes('bloom');
    const { lists, reactions } = indexReactions([[{ id: 'x', react: a }, { id: 'y' }], [{ id: 'z', react: b }, { id: 'w', react: a }]]);
    assert.deepEqual(reactions, [a.slice(0, 11), b.slice(0, 11)], 'a card that cannot move the sound gets eleven bytes');
    assert.deepEqual(indexReactions([[{ id: 'x', react: a }]], { motion: true }).reactions, [a]);
    assert.deepEqual(lists[0], [{ id: 'x', react: 1 }, { id: 'y' }]);
    assert.deepEqual(lists[1], [{ id: 'z', react: 2 }, { id: 'w', react: 1 }]);
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, react: [i, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0] }));
    const out = indexReactions([nine]);
    assert.equal((out.reactions).length, 8);
    assert.deepEqual(out.lists[0][8], { id: 'n8' });
  });
  it('gates on the capability', () => {
    assert.equal(cardPlaysReactions({ soundReactions: 1 }), true);
    assert.equal(cardPlaysMotion({ soundReactions: 1 }), false);
    assert.equal(cardPlaysMotion({ soundReactions: 2 }), true);
    assert.equal(cardPlaysReactions({}), false);
    assert.equal(cardPlaysReactions(null), false);
    assert.equal(SOUND_REACTIONS_UPDATE_MESSAGE, 'Update this card to react to sound.');
  });
});

describe('golden numbers shared with the firmware', () => {
  const path = new URL('./soundReaction.golden.json', import.meta.url);
  it('the checked-in JSON matches the implementation', () => {
    const golden = buildGolden();
    if (process.env.UPDATE_GOLDEN) writeFileSync(path, `${JSON.stringify(golden, null, 2)}\n`);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), golden);
  });
});

it('how strongly: full strength is the plain reaction, softer keeps its style and lifts the quiet level', () => {
  assert.equal(reactAtStrength('pulse', 100), 'pulse');
  const soft = normalizeReact(reactAtStrength('pulse', 50));
  assert.equal(reactStyle(soft), 'pulse');
  assert.equal(reactStrength(soft), 50);
  assert.ok(reactBytes(soft)[0] > reactBytes('pulse')[0]);
  assert.deepEqual(normalizeReact(JSON.parse(JSON.stringify(soft))), soft);
});
