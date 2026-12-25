import assert from 'node:assert/strict';
import test from 'node:test';
import { getCardPatternById } from './cardPatternBank.js';
import { hexToRgb, normalizeBuiltPattern } from './builtPattern.js';
import { isCardBankPatternId } from './cardBankPatterns.js';
import { rgbToHsl } from './exploreGenerator.js';
import { closeExplore, dropTile, keepTile, swatchesBefore, tryTile } from './exploreSession.js';
import { customSwatches, normalizeGroupings, resolveLook } from './groupings.js';
import { MOOD_EXAMPLES, MOOD_PALETTES, moodLookIds, moodPaletteIds, readMood } from './moodReader.js';
import { moodPalettes, moodSentence, moodWall } from './moodWall.js';

const wallFor = (text, options) => moodWall(readMood(text), options);
const top = (list, n = 3) => list.slice(0, n).map(entry => entry.id);

test('every look and palette the word list names exists, and palettes run dark to bright', () => {
  for (const id of moodLookIds()) assert.ok(isCardBankPatternId(id) && getCardPatternById(id), id);
  for (const id of moodPaletteIds()) assert.ok(MOOD_PALETTES[id], id);
  for (const [id, { colors }] of Object.entries(MOOD_PALETTES)) {
    assert.equal(colors.length, 5, id);
    const light = colors.map(hex => rgbToHsl(hexToRgb(hex)).l);
    assert.ok(light[0] <= 0.17, `${id} starts dark`);
    assert.ok(Math.max(...light) >= 0.52, `${id} has a bright end`);
  }
});

test('two ideas are both in the answer: a candlelit temple at dusk', () => {
  const mood = readMood('Candlelit temple at dusk');
  assert.deepEqual(mood.known, ['candlelit', 'temple', 'dusk']);
  assert.deepEqual(mood.unknown, []);
  assert.deepEqual(top(mood.palettes, 2), ['candle', 'dusk']);
  assert.ok(mood.pace < 0 && mood.light < 0);
  const [mix] = moodPalettes(mood);
  assert.equal(mix.colors[0], MOOD_PALETTES.dusk.colors[0]);
  assert.equal(mix.colors[4], MOOD_PALETTES.candle.colors[4]);
  const looks = moodWall(mood).map(tile => tile.patternId).filter(Boolean);
  assert.ok(looks.includes('temple-lattice') && looks.includes('votive-wall'), looks.join());
});

test('plurals, endings, hyphens, capitals and one slip of the finger are read', () => {
  for (const [text, word] of [['FIREFLIES', 'forest'], ['snowy mountains', 'frost'], ['candle-lit', 'candle'], ['meditaton', 'violet'], ["the sea's edge", 'sea'], ['leaves', 'forest'], ['a glimmering sunsett', 'sunset'], ['northern lights', 'aurora']]) {
    assert.equal(readMood(text)?.palettes[0]?.id, word, text);
  }
  assert.equal(readMood('northern lights').unknown.length, 0);
});

test('no and not take an idea away', () => {
  const plain = readMood('christmas'); const without = readMood('christmas, no red');
  assert.ok(plain.palettes.some(entry => entry.id === 'ruby'));
  assert.ok(!without.palettes.some(entry => entry.id === 'ruby'));
  assert.ok(without.known.includes('no red'));
  assert.ok(readMood('party, not too bright').light < readMood('party').light);
  assert.ok(!readMood('stars without sparkle').moves.some(entry => entry.id === 'sparks'));
  for (const tile of wallFor('fire, no red')) assert.ok(!tile.name.includes('Ruby') && !tile.name.includes('Ember '), tile.name);
});

test('unknown words are named, and a sentence of only unknown words is null', () => {
  assert.equal(moodSentence(readMood('calm zorbing')), 'Read as: calm. Not known yet: zorbing.');
  for (const text of ['', '   ', 'zorbing', '!!!', null, 'the room']) assert.equal(readMood(text), null);
});

test('a wall is full, seeded, lit, slow and without twins', () => {
  for (const text of [...MOOD_EXAMPLES, 'calm', 'bright', 'red', 'fire, no red', 'joyful party, lively', 'ghost', 'no blue', 'slow']) {
    const wall = wallFor(text);
    assert.equal(wall.length, 15, text);
    assert.equal(new Set(wall.map(tile => tile.id)).size, 15, `${text}: ids`);
    assert.equal(new Set(wall.map(tile => tile.name.toLowerCase())).size, 15, `${text}: names`);
    assert.deepEqual(wall, wallFor(text));
    for (const tile of wall) {
      assert.ok(normalizeBuiltPattern(tile.recipe), tile.name);
      if (!tile.patternId) for (const layer of tile.recipe.layers) assert.ok(Math.abs(layer.source.speed) <= 0.16, tile.name);
    }
  }
  const next = new Set(wallFor('calm sea', { turn: 1 }).map(tile => tile.id));
  assert.ok(wallFor('calm sea').filter(tile => next.has(tile.id)).length < 5, 'the next turn is another set');
});

test('a connected card is only offered what it plays as shown', () => {
  const older = wallFor('candlelit temple at dusk', { capabilities: { patternBank: 3 } });
  assert.equal(older.length, 15);
  for (const tile of older) if (tile.patternId) { assert.equal(getCardPatternById(tile.patternId).nativeBank <= 3, true, tile.name); assert.equal(tile.stops, null, tile.name); }
  assert.ok(older.some(tile => tile.patternId));
  assert.ok(wallFor('candlelit temple', { capabilities: {} }).every(tile => !tile.patternId));
});

test('a bank tile is tried, kept and dropped like a generated one, and an older swatch is left alone', () => {
  const start = normalizeGroupings({ version: 3, activeId: 'g', groupings: [{ id: 'g', name: 'A', layers: [{ id: 'l1', name: 'One', children: [{ stripId: 'a' }] }] }] }, [{ id: 'a' }]);
  const groupingId = start.groupings[0].id;
  const targets = [{ kind: 'layer', id: start.groupings[0].layers[0].id }];
  const wall = wallFor('candlelit temple at dusk');
  const recoloured = wall.find(tile => tile.stops);
  const own = wall.find(tile => tile.patternId && !tile.stops);
  for (const tile of [recoloured, own]) {
    const tried = tryTile(start, groupingId, targets, tile);
    const look = resolveLook(tried.state, { swatchId: tried.swatchId });
    assert.equal(look.patternId, tile.patternId);
    assert.deepEqual(look.palette || null, tile.stops);
    assert.equal(customSwatches(tried.state)[0].name, tile.name);
    assert.equal(keepTile(tried.state, tile).swatchId, tried.swatchId, 'the same tile is one swatch');
    assert.equal(customSwatches(dropTile(tried.state, tile.id)).length, 0);
    const kept = keepTile(start, tile).state;
    const closed = closeExplore(kept, groupingId, [{ ...targets[0], swatchId: null, on: true }], { visited: [tile.id], before: swatchesBefore(kept) });
    assert.equal(customSwatches(closed).length, 1, 'a swatch from before the visit stays');
  }
});
