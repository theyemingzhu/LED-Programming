import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_PAGES, homePageFromHash, withHomePage, withoutHome } from './homeRoute.js';

test('Home includes Account and the legacy people route', () => {
  assert.deepEqual(HOME_PAGES, ['recent', 'online', 'device', 'files', 'artworks', 'cards', 'account', 'people', 'archived']);
});

test('reads the page from the hash', () => {
  assert.equal(homePageFromHash('#screen=layout&home=online'), 'online');
  assert.equal(homePageFromHash('#home=files&screen=card'), 'files');
  assert.equal(homePageFromHash('#screen=layout'), '');
  assert.equal(homePageFromHash(''), '');
  assert.equal(homePageFromHash('#v3'), '');
  assert.equal(homePageFromHash('#screen=layout&home=nonsense'), 'recent');
  assert.equal(homePageFromHash('#screen=layout&home='), 'recent');
});

test('adds, changes and removes the param, keeping other params', () => {
  const open = withHomePage('#screen=card&section=overview', 'cards');
  assert.equal(open, '#screen=card&section=overview&home=cards');
  assert.equal(withHomePage(open, 'people'), '#screen=card&section=overview&home=people');
  assert.equal(withoutHome(open), '#screen=card&section=overview');
  assert.equal(withHomePage('', 'recent'), '#home=recent');
  assert.equal(withHomePage('#screen=layout', 'bogus'), '#screen=layout&home=recent');
  assert.equal(withoutHome('#home=recent'), '');
  assert.equal(withoutHome('#screen=layout'), '#screen=layout');
});
