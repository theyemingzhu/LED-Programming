import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ownerGuidePages, ownerGuideSeenKey } from './ownerGuide.js';

const glossary = readFileSync(fileURLToPath(new URL('../../../docs/journeys/GLOSSARY.md', import.meta.url)), 'utf8');

// The phrases the glossary rejects, read the way tests/vocabulary.test.mjs reads them.
const glossaryBanned = glossary.split('\n')
  .filter(line => line.startsWith('|') && !/^\|\s*-/.test(line)).slice(1)
  .flatMap(row => [...(row.split('|')[3] || '').matchAll(/`([^`]+)`/g)].map(match => match[1]))
  .filter(phrase => !phrase.startsWith('='));

// Words this guide must never use on screen.
const BANNED_WORDS = [/\bpair/i, /\binstall/i, /\bsync/i, /\btoken/i, /\bscenes?\b/i, /\bkeeper/i, /\bpublish/i, /\bpoll/i, /\bgrant/i];

const EXPECTED = ['lights', 'changes', 'card', 'wifi'];

for (const blocked of [false, true]) {
  const label = blocked ? 'on an iPhone, iPad or Safari' : 'in a browser that can reach the piece';

  test(`the guide has four pages, each with two to six numbered steps, ${label}`, () => {
    const pages = ownerGuidePages({ blocked });
    assert.deepEqual(pages.map(page => page.id), EXPECTED);
    for (const page of pages) {
      assert.ok(page.title && page.tab, page.id);
      assert.ok(page.steps.length >= 2 && page.steps.length <= 6, `${page.id} has ${page.steps.length} steps`);
      for (const step of page.steps) assert.equal(typeof step, 'string');
      assert.equal(new Set(page.steps).size, page.steps.length, `${page.id} repeats a step`);
    }
  });

  test(`the guide uses no rejected words and no em dash, ${label}`, () => {
    for (const page of ownerGuidePages({ blocked })) {
      const text = [page.title, page.tab, page.intro, ...page.steps].join('\n');
      assert.ok(!/—|–/.test(text), `${page.id} has a dash that is not a hyphen`);
      for (const phrase of glossaryBanned) assert.ok(!text.includes(phrase), `${page.id} uses "${phrase}"`);
      for (const word of BANNED_WORDS) assert.ok(!word.test(text), `${page.id} matches ${word}`);
    }
  });
}

test('an iPhone, iPad or Safari gets the own-page steps and an open browser gets the grid steps, never both', () => {
  const open = ownerGuidePages({ blocked: false });
  const blocked = ownerGuidePages({ blocked: true });
  const lights = pages => pages.find(page => page.id === 'lights').steps.join('\n');
  assert.match(lights(open), /Press a look in the grid/);
  assert.doesNotMatch(lights(open), /own page/);
  assert.match(lights(blocked), /own page/);
  assert.doesNotMatch(lights(blocked), /in the grid/);
  // A step with no form for a browser is left out, not shown blank.
  assert.equal(blocked[0].steps.length, 5);
  assert.equal(open[0].steps.length, 6);
  const card = pages => pages.find(page => page.id === 'card').steps[0];
  assert.match(card(blocked), /This browser cannot reach the card/);
  assert.doesNotMatch(card(open), /cannot reach/);
  // Loading a version or a card update always names Chrome or Edge on the same Wi-Fi.
  for (const pages of [open, blocked]) {
    assert.match(pages.find(page => page.id === 'changes').steps[1], /Chrome or Edge/);
    assert.match(card(pages), /Chrome or Edge/);
  }
});

test('the default is the open browser', () => {
  assert.deepEqual(ownerGuidePages(), ownerGuidePages({ blocked: false }));
});

test('the guide quotes the exact labels the screens carry', () => {
  const text = ownerGuidePages().flatMap(page => [page.intro, ...page.steps]).join('\n');
  for (const label of [
    'Check for a new version', 'Load version 3', 'Update card', 'All together', 'Settings and updates', 'Carry on',
    'Start light test', 'The lights look correct', 'No, restore working setup', 'Start secure Wi-Fi update',
    'Change network', 'Save and join Wi-Fi', 'Lightweaver-',
  ]) assert.ok(text.includes(label), label);
});

test('the seen key names a hash of the account, never the email', () => {
  const key = ownerGuideSeenKey({ username: 'client', email: 'client@example.test' });
  assert.match(key, /^lightweaver\.ownerGuideSeen\.v1:[a-z0-9]+$/);
  assert.ok(!key.includes('client'));
  assert.equal(ownerGuideSeenKey({ username: 'Client' }), key);
  assert.notEqual(ownerGuideSeenKey({ username: 'someone-else' }), key);
  assert.equal(ownerGuideSeenKey({ email: 'a@b.test' }).includes('@'), false);
  assert.equal(ownerGuideSeenKey({}), '');
  assert.equal(ownerGuideSeenKey(null), '');
});
