import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_PAGES, homePageFromHash, homePieceFromHash, isStudioInvitationRoute, withHomePage, withHomePiece, withWall, withoutHome, withoutWall, wallPlaceFromHash } from './homeRoute.js';

test('Home includes Account and the legacy people route', () => {
  assert.deepEqual(HOME_PAGES, ['recent', 'online', 'device', 'files', 'artworks', 'cards', 'account', 'people', 'archived']);
});

test('Give access stays open on the Owner return from sign-in and leaves no action on another page', () => {
  const entry = '#screen=layout&home=account&give=admin';
  assert.ok(isStudioInvitationRoute(entry));
  const recipient = '#screen=layout&home=online&via=invitation';
  assert.ok(isStudioInvitationRoute(recipient));
  assert.equal(withoutHome(recipient), '#screen=layout');
  assert.equal(withHomePage(recipient, 'device'), '#screen=layout&home=device');
  assert.equal(isStudioInvitationRoute('#screen=layout&home=online'), false);
  assert.equal(isStudioInvitationRoute('#home=account'), false);
  assert.equal(withoutHome('#home=account&via=other'), '#via=other');
  assert.equal(withHomePage(entry, 'account'), entry);
  assert.equal(withHomePage(entry, 'online'), '#screen=layout&home=online');
  assert.equal(withoutHome(entry), '#screen=layout');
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

test('a piece page is part of the URL, and leaving the page drops it', () => {
  const hash = withHomePiece('#screen=layout&home=recent', 'a-1');
  assert.equal(hash, '#screen=layout&home=artworks&of=a-1');
  assert.equal(homePieceFromHash(hash), 'a-1');
  assert.equal(withHomePiece(hash, ''), '#screen=layout&home=artworks');
  assert.equal(withHomePage(hash, 'cards'), '#screen=layout&home=cards');
  assert.equal(withoutHome(hash), '#screen=layout');
  assert.equal(homePieceFromHash('#home=artworks&of=a%20b'), '');
  assert.equal(homePieceFromHash('#home=cards&of=a-1'), '');
});

test('the wall of a place is part of the URL over Artworks and places, and of nothing else', () => {
  const hash = withWall('#screen=layout&home=recent', 'place-1');
  assert.equal(hash, '#screen=layout&home=artworks&wall=place-1');
  assert.equal(wallPlaceFromHash(hash), 'place-1');
  assert.equal(withoutWall(hash), '#screen=layout&home=artworks');
  assert.equal(withHomePage(hash, 'cards'), '#screen=layout&home=cards');
  assert.equal(withoutHome(hash), '#screen=layout');
  assert.equal(wallPlaceFromHash('#screen=layout&wall=place-1'), '');
  assert.equal(wallPlaceFromHash('#home=artworks&wall=a%20b'), '');
});
