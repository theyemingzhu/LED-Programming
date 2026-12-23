import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { prepareClientLoad } from '../client/clientProjectLoad.js';
import { normalizeBuiltPattern, renderBuiltPattern } from './builtPattern.js';
import { ownerCollection, OWNER_FEELINGS } from './ownerCollection.js';
import { OWNER_MOVEMENTS, OWNER_PALETTES, makeName, makeRecipe, normalizeMake, paletteFromPair, surpriseMake } from './ownerMake.js';
import {
  EMPTY_OWNER_SET, adoptCardPlaylist, noteSent, addCollectionLook, applyOwnerSet, differenceWords, durationWords, keepMadeLook, makerEntries, moveItem, newPlaylist,
  normalizeOwnerSet, orderLooks, ownerLooks, pieceDifference, putBackLook, removeLook, removedMakerLooks, renameLook, resetLooks,
} from './ownerSet.js';

const project = JSON.parse(readFileSync(new URL('../../tests/fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const capabilities = { layerRecipes: 1, layerFlow: 1, patternBank: 3, largeTables: 1, configFileStore: 1 };
const limits = { looks: 64, zones: 32, rangesPerZone: 12, playlistEntries: 32, recipeSlots: 80, configStorageBytes: 65536 };
const status = { cardId: 'lw-1', buildId: 'b', projectRevision: 3, capabilities, limits };
const current = { cardId: 'lw-1', capabilities, limits, piece: { id: project.id }, led: {}, outputs: [] };
const configFor = async (value, own = capabilities) => (await prepareClientLoad({
  project: value, status: { ...status, capabilities: own }, current: { ...current, capabilities: own }, fromStudio: true,
})).payload.config;
const make = { colors: OWNER_PALETTES[3].colors, movement: 'waves', size: 45, pace: 35 };
const ids = looks => looks.map(look => look.id);

test('an empty set is the piece as it arrived, and its looks carry the ids the card installs', async () => {
  assert.equal(applyOwnerSet(project, normalizeOwnerSet(null)), project);
  assert.deepEqual(normalizeOwnerSet({}), JSON.parse(JSON.stringify(EMPTY_OWNER_SET)));
  assert.deepEqual(ids(makerEntries(project)), ids((await configFor(project)).looks));
  // The save puts the project's default look first; the list says so too.
  const other = structuredClone(project);
  other.devices.standaloneController.defaultLook.patternId = 'ocean';
  assert.equal(pieceDifference(ownerLooks(other, normalizeOwnerSet({})), (await configFor(other)).looks.map(({ id, label }) => ({ id, name: label }))).same, true);
});

test('added, made, renamed, removed and reordered looks reach the card, and the wiring does not change', async () => {
  const before = JSON.stringify(project);
  let set = addCollectionLook(project, normalizeOwnerSet({}), 'deep-sea', 'Deep sea');
  const made = keepMadeLook(project, set, { make, name: 'Dusk waves' });
  set = removeLook(made.set, 'combo-twinkle');
  set = renameLook(set, 'fire', '  My\nfire ');
  set = orderLooks(set, [made.id, 'fire']);
  const config = await configFor(applyOwnerSet(project, set));
  const arrived = await configFor(project);
  const looks = ownerLooks(project, set);
  assert.deepEqual(config.looks.map(({ id, label }) => [id, label]), looks.map(({ id, name }) => [id, name]));
  assert.equal(looks[0].id, made.id);
  assert.equal(looks[1].name, 'My fire');
  assert.ok(!ids(looks).includes('combo-twinkle') && ids(looks).includes('deep-sea'));
  assert.equal(config.recipes.length, 1);
  assert.ok(config.looks[0].zones.every(zone => zone.patternId === config.recipes[0].id));
  for (const key of ['led', 'outputs', 'zones', 'piece', 'wiringDigest']) assert.deepEqual(config[key], arrived[key], key);
  assert.equal(JSON.stringify(project), before);
  await assert.rejects(configFor(applyOwnerSet(project, set), { ...capabilities, layerRecipes: 0 }));
});

test('taking a maker look off can be undone, adding it again from the collection puts it back, and reset keeps playlists of maker looks', () => {
  let set = removeLook(normalizeOwnerSet({}), 'fire');
  assert.deepEqual(ids(removedMakerLooks(project, set)), ['fire']);
  assert.deepEqual(ids(ownerLooks(project, putBackLook(set, 'fire'))), ids(makerEntries(project)));
  set = addCollectionLook(project, normalizeOwnerSet({}), 'tide', 'Tide');
  assert.equal(addCollectionLook(project, set, 'tide', 'Tide'), set);
  set = newPlaylist(set, { lookIds: ['tide', 'fire'] }).set;
  set = newPlaylist(set, { lookIds: ['tide'] }).set;
  assert.deepEqual(set.playlists.map(item => item.name), ['Evening', 'Evening 2']);
  const reset = resetLooks(project, set);
  assert.deepEqual(reset.added, []);
  assert.deepEqual(reset.playlists.map(item => item.entries.map(entry => entry.lookId)), [['fire']]);
});

test('changing a made look keeps its place in the order and in playlists', () => {
  const first = keepMadeLook(project, normalizeOwnerSet({}), { make, name: 'Mine' });
  let set = orderLooks(first.set, [first.id, 'fire']);
  set = newPlaylist(set, { lookIds: [first.id] }).set;
  const next = keepMadeLook(project, set, { make: { ...make, pace: 90 }, name: 'Mine', replaces: first.id });
  assert.notEqual(next.id, first.id);
  assert.equal(next.set.added.length, 1);
  assert.equal(next.set.order[0], next.id);
  assert.equal(next.set.playlists[0].entries[0].lookId, next.id);
});

test('a set from outside is cut down to what it may hold', () => {
  const set = normalizeOwnerSet({
    layout: { strips: [] }, wiring: {}, order: ['a', 'a', '<x>'], added: [{ id: 'x', name: 'X', make: { ...make, colors: ['red'] } }, { id: 'y', name: '' }, { id: 'z', name: 'Z', patternId: 'tide', brightness: 9 }],
    playlists: [{ id: 'p', name: 'P', fadeMs: 1e9, entries: Array.from({ length: 40 }, () => ({ lookId: 'z', seconds: 0 })) }], playing: 'nope',
  });
  assert.deepEqual(Object.keys(set).sort(), ['added', 'names', 'order', 'playing', 'playlists', 'removed', 'sent', 'version']);
  assert.deepEqual(set.order, ['a']);
  assert.deepEqual(set.added, [{ id: 'z', name: 'Z', patternId: 'tide' }]);
  assert.equal(set.playlists[0].entries.length, 16);
  assert.deepEqual([set.playlists[0].entries[0].seconds, set.playlists[0].fadeMs, set.playing], [1, 10000, null]);
});

test('what the piece holds is compared by look, name and order', () => {
  const held = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  assert.equal(pieceDifference(held, held).same, true);
  assert.equal(differenceWords(pieceDifference([{ id: 'b', name: 'B' }, { id: 'a', name: 'A' }], held)), 'New order');
  assert.equal(differenceWords(pieceDifference([{ id: 'a', name: 'Z' }, { id: 'c', name: 'C' }], held)), '1 to add, 1 to take off, 1 renamed');
  assert.deepEqual(moveItem([1, 2, 3], 0, 2), [2, 3, 1]);
  assert.equal(durationWords(300 * 4), '20 minutes');
  assert.equal(durationWords(5400), '1 hour 30 min');
});

test('every choice in Make is a pattern the card can play, never dark and never flashing', () => {
  for (const { colors } of OWNER_PALETTES) for (const { id: movement } of OWNER_MOVEMENTS) for (const pace of [0, 100]) for (const size of [0, 100]) {
    const recipe = makeRecipe({ colors, movement, size, pace });
    assert.ok(normalizeBuiltPattern(recipe), `${movement} ${pace} ${size}`);
    let last = null; let peak = 0; let jump = 0;
    for (let t = 0; t < 12; t += 0.04) {
      const bytes = renderBuiltPattern(recipe, 60, t);
      const mean = bytes.reduce((sum, value) => sum + value, 0) / bytes.length;
      peak = Math.max(peak, mean);
      if (last !== null) jump = Math.max(jump, Math.abs(mean - last));
      last = mean;
    }
    assert.ok(peak > 8, `${colors[1]} ${movement} pace ${pace} size ${size} is dark: ${peak}`);
    assert.ok(jump < 12, `${colors[1]} ${movement} pace ${pace} size ${size} jumps: ${jump}`);
  }
});

test('surprise never repeats itself, names stay unique, and two colors make a palette', () => {
  let from = make;
  for (let seed = 1; seed < 40; seed += 1) {
    const next = surpriseMake(seed, from);
    assert.deepEqual(normalizeMake(next), { ...next, colors: [...next.colors] });
    assert.notEqual(next.movement, from.movement);
    from = next;
  }
  assert.equal(makeName(make, ['dusk waves']), 'Dusk waves 2');
  const pair = paletteFromPair('#ff8800', '#0055ff');
  assert.ok(normalizeMake({ ...make, colors: pair }));
  assert.equal(pair[1], '#ff8800');
  assert.equal(pair[3], '#0055ff');
});

test('the collection offers only what this card plays as itself', () => {
  const all = ownerCollection();
  assert.equal(all.length, OWNER_FEELINGS.flatMap(feeling => feeling.looks).length);
  assert.equal(ownerCollection({ patternBank: 3 }).length, all.length);
  assert.ok(ownerCollection({}).length < all.length);
});

test('a playlist changed at the piece is taken over, and nothing changed here is lost', () => {
  const held = (generation, revision, entries, fadeMs = 2000) => ({ generation, revision, fadeMs, entries: entries.map(([patternId, dwellSeconds]) => ({ patternId, dwellSeconds })) });
  const start = newPlaylist(normalizeOwnerSet({}), { name: 'Slow', lookIds: ['fire', 'aurora'] });
  const sent = noteSent({ ...start.set, playing: start.id }, { id: start.id, revision: 'r1' });
  // What was put there, a card that does not count, and a list no person saved: nothing to take over.
  assert.equal(adoptCardPlaylist(sent, held(1, 'r1', [['fire', 60]])), sent);
  assert.equal(adoptCardPlaylist(sent, { revision: 'r2', fadeMs: 0, entries: [{ patternId: 'fire', dwellSeconds: 60 }] }), sent);
  assert.equal(adoptCardPlaylist(sent, held(0, 'r2', [['fire', 60]])), sent);
  assert.equal(adoptCardPlaylist(sent, null), sent);
  // Changed there only: the same playlist changes, once.
  const taken = adoptCardPlaylist(sent, held(2, 'r2', [['aurora', 60], ['fire', 120]]));
  assert.deepEqual(taken.playlists, [{ id: start.id, name: 'Slow', fadeMs: 2000, entries: [{ lookId: 'aurora', seconds: 60 }, { lookId: 'fire', seconds: 120 }] }]);
  assert.equal(adoptCardPlaylist(taken, held(2, 'r2', [['aurora', 60], ['fire', 120]])), taken);
  assert.deepEqual(normalizeOwnerSet(taken), taken);
  // Changed on both: both are kept.
  const edited = { ...sent, playlists: [{ ...sent.playlists[0], fadeMs: 9000 }] };
  const both = adoptCardPlaylist(edited, held(2, 'r2', [['aurora', 60]]));
  assert.deepEqual(both.playlists.map(item => item.name), ['Slow', 'From the piece']);
  assert.equal(both.playlists[0].fadeMs, 9000);
  assert.equal(both.playing, both.playlists[1].id);
  // Made at the piece: it is added. The same list twice is one playlist.
  const first = adoptCardPlaylist(normalizeOwnerSet({}), held(1, 'r9', [['fire', 60]]));
  assert.equal(first.playlists.length, 1);
  assert.equal(adoptCardPlaylist({ ...first, sent: null }, held(1, 'r9', [['fire', 60]])).playlists.length, 1);
});
