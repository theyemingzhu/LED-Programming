import test from 'node:test';
import assert from 'node:assert/strict';
import { artworkListRequests, replaceListedArtwork } from './artworkList.js';

const before = { id: 'lotus', projectId: 'p', cardId: 'old', installedRevision: 1, cardAddress: '192.168.1.44' };
const after = { id: 'lotus', projectId: 'p', cardId: 'new', installedRevision: null, cardAddress: null };
const tree = { id: 'tree', projectId: 't', cardId: 'sky' };

test('the confirmed replacement survives a failed refresh and a late earlier list', () => {
  const scope = { active: true };
  const requests = artworkListRequests(scope);
  const current = { scope, loaded: true, places: [], artworks: [before, tree] };
  const checkVersions = requests.beginRead();
  const accept = requests.beginUpdate(before.id);
  assert.equal(accept(after), true);
  const changed = replaceListedArtwork(current, scope, after);
  const refresh = requests.beginRead();
  // No result from that refresh. The old check still must not apply.
  assert.equal(checkVersions(), false);
  assert.equal(refresh(), true);
  assert.deepEqual(changed.artworks, [after, tree]);
  assert.deepEqual(current.artworks, [before, tree]);
  assert.equal(changed.places, current.places);
});

test('a newer confirmed change wins only for its own row', () => {
  const requests = artworkListRequests({ active: true });
  const earlier = requests.beginUpdate(before.id);
  const separate = requests.beginUpdate(tree.id);
  const later = requests.beginUpdate(before.id);
  assert.equal(later(after), true);
  assert.equal(earlier(before), false);
  assert.equal(separate(tree), true);
  const valid = requests.beginUpdate(before.id);
  const wrong = requests.beginUpdate(before.id);
  assert.equal(wrong(tree), false);
  assert.equal(valid(after), true);
});

test('an older sign-in or a row that is gone cannot be put back by a delayed response', () => {
  const scope = { active: true };
  const requests = artworkListRequests(scope);
  const check = requests.beginRead();
  const accept = requests.beginUpdate(before.id);
  scope.active = false;
  assert.equal(check(), false);
  assert.equal(accept(after), false);
  const next = { active: true };
  const current = { scope: next, loaded: true, artworks: [before] };
  assert.equal(replaceListedArtwork(current, scope, after), current);
  assert.equal(replaceListedArtwork(current, next, tree), current);
});

test('a confirmed send and load survive a lost list and a late seen report', () => {
  const scope = { active: true };
  const requests = artworkListRequests(scope);
  const initial = { scope, loaded: true, artworks: [before, tree] };
  const sent = { ...before, publishedRevision: 2, publishedAt: '2026-12-25T02:00:00Z' };
  const installed = { ...sent, installedRevision: 2, installedAt: '2026-12-25T02:05:00Z', seenAt: '2026-12-25T02:05:00Z' };
  const load = requests.beginUpdate(before.id, 'install');
  const seen = requests.beginUpdate(before.id, 'seen');
  const published = replaceListedArtwork(initial, scope, sent, 'publish');
  const newer = { ...before, seenAt: '2026-12-25T02:10:00Z' };
  assert.equal(seen(newer), true);
  const reported = replaceListedArtwork(published, scope, newer, 'seen');
  assert.equal(load(installed), true);
  const loaded = replaceListedArtwork(reported, scope, installed, 'install');
  assert.deepEqual(loaded.artworks, [{ ...installed, seenAt: newer.seenAt }, tree]);
  assert.deepEqual(replaceListedArtwork(loaded, scope, before, 'seen').artworks, loaded.artworks);
});

test('reordered reports cannot clear or override a confirmed replacement', () => {
  const scope = { active: true };
  const requests = artworkListRequests(scope);
  const replace = requests.beginUpdate(before.id);
  const older = requests.beginUpdate(before.id, 'install');
  const newer = requests.beginUpdate(before.id, 'install');
  assert.equal(newer(before), true);
  assert.equal(older(before), false);
  assert.equal(replace(after), true);
  const current = { scope, loaded: true, artworks: [after, tree] };
  for (const kind of ['seen', 'install', 'publish']) {
    assert.equal(replaceListedArtwork(current, scope, before, kind), current);
    assert.equal(replaceListedArtwork(current, scope, { ...after, projectId: 'other' }, kind), current);
  }
});
