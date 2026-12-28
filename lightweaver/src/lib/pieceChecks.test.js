import assert from 'node:assert/strict';
import test from 'node:test';

import { groupState, nextCheck, nextSentence, pieceCheckGroups } from './pieceChecks.js';

const CARD = 'lw-b0fe81f61b44';
const summary = { leds: 140, strips: 3, gpios: [18] };
const release = { buildNumber: 3424 };
const artwork = changes => ({
  id: 'a1', name: 'Low Sun', cardId: CARD, registryCode: null, latestRevision: 4, installedRevision: 4, buildNumber: 3424, ...changes,
});
const groups = (changes = {}, checks = null, rest = {}) => pieceCheckGroups({ artwork: artwork(changes), summary, release, checks, ...rest });
const row = (list, id) => list.flatMap(group => group.rows).find(item => item.id === id);
const stored = results => ({ own: [], claimed: [], results: { a1: results } });

test('a missing installation report asks for a check even when the card and project names match', () => {
  const list = groups({ latestRevision: 121, projectTitle: 'Low Sun', installedRevision: null, publishedRevision: null,
    seenAt: '2026-12-22T10:00:00.000Z' });
  const looks = row(list, 'looks');
  assert.equal(looks.done, false);
  assert.equal(looks.action, 'card');
  assert.equal(looks.title, 'Version on the card');
  assert.equal(looks.detail, 'No installation has been reported for this piece.');
  assert.equal(nextSentence(list), 'Next: check the version on the card');
});

test('the build checks tick themselves', () => {
  const built = groups();
  assert.equal(built[0].complete, true);
  assert.equal(row(built, 'lights').detail, '140 lights on 3 strips');
  assert.equal(row(groups({}, null, { summary: null }), 'lights').done, false);
  assert.equal(row(groups({}, null, { summary: { ...summary, gpios: [] } }), 'lights').done, false);
  assert.equal(row(built, 'looks').detail, 'Version 4 reported installed. It matches the online project.');
  assert.equal(row(groups({ installedRevision: 3 }), 'looks').detail, 'Version 3 reported installed. The online project is at version 4.');
  assert.equal(row(groups({ installedRevision: 5 }), 'looks').detail, 'Version 5 reported installed. The online project is at version 4.');
  assert.equal(row(groups({ latestRevision: null }), 'looks').detail, 'Version 4 reported installed.');
  assert.equal(nextSentence(groups({ latestRevision: null })), 'Next: check the version on the card');
  assert.equal(row(groups({ installedRevision: null }), 'looks').done, false);
  assert.equal(row(groups({ buildNumber: 3300 }), 'update').done, false);
  assert.equal(row(groups({}, null, { release: null }), 'update').done, false);
});

test('a look at the strips stops counting when the strips change', () => {
  const looked = stored({ strips: { done: true, detail: { leds: 140, strips: 3 }, updatedAt: '2026-12-22T10:00:00.000Z' } });
  assert.equal(row(groups({}, looked), 'strips').done, true);
  const changed = pieceCheckGroups({ artwork: artwork(), summary: { ...summary, leds: 141 }, release, checks: looked });
  assert.equal(row(changed, 'strips').done, false);
  assert.match(row(changed, 'strips').detail, /changed since/);
});

test('an overnight result belongs to the card it ran on', () => {
  const passed = stored({ overnight: { done: true, detail: { phase: 'passed', cardId: CARD, ranMs: 34800000 } } });
  assert.equal(row(groups({}, passed), 'overnight').done, true);
  assert.equal(row(groups({ cardId: 'lw-aaaaaaaaaaaa' }, passed), 'overnight').done, false);
  assert.equal(row(groups({ cardId: null }, stored({ overnight: { done: true, detail: { phase: 'passed' } } })), 'overnight').done, false);
});

test('a printed card counts for the name and plate it was printed with', () => {
  const printed = stored({ card: { done: true, detail: { name: 'Low Sun', plate: 'AR-7K2M9QXP' } } });
  assert.equal(row(groups({ registryCode: 'AR-7K2M9QXP' }, printed), 'card').done, true);
  assert.equal(row(groups({}, printed), 'card').done, false);
  assert.equal(row(groups({ registryCode: 'AR-7K2M9QXP', name: 'High Sun' }, printed), 'card').done, false);
});

test('your own checks sit with the tests, and the owner ticks from the registry', () => {
  const list = groups({}, { own: [{ id: 'own-1', label: 'Oil the wood' }], claimed: ['a1'], results: { a1: { 'own-1': { done: true } } } });
  assert.equal(list[1].rows.at(-1).title, 'Oil the wood');
  assert.equal(list[1].rows.at(-1).done, true);
  assert.equal(row(list, 'owner').done, true);
});

test('what is next, and the strip of three', () => {
  const start = groups();
  assert.equal(nextSentence(start), 'Next: check each strip');
  assert.deepEqual(start.map(group => groupState(group, start)), ['done', 'now', 'later']);
  const all = groups({ registryCode: 'AR-7K2M9QXP' }, {
    own: [], claimed: ['a1'], results: { a1: {
      strips: { done: true, detail: { leds: 140, strips: 3 } },
      overnight: { done: true, detail: { phase: 'passed', cardId: CARD, ranMs: 1 } },
      card: { done: true, detail: { name: 'Low Sun', plate: 'AR-7K2M9QXP' } },
    } },
  });
  assert.equal(nextCheck(all), null);
  assert.equal(nextSentence(all), 'Ready. Everything is done.');
  assert.deepEqual(all.map(group => groupState(group, all)), ['done', 'done', 'done']);
});
