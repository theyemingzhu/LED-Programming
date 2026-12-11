import assert from 'node:assert/strict';
import test from 'node:test';

import { artworkStatus, artworkVersionText, seenAgo } from './artworkStatus.js';

const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const ago = ms => new Date(NOW - ms).toISOString();

test('version text follows the contract wording', () => {
  assert.equal(artworkVersionText({ publishedRevision: null, installedRevision: null }), 'not sent yet');
  assert.equal(artworkVersionText({ publishedRevision: null, installedRevision: 4 }), 'not sent yet');
  assert.equal(artworkVersionText({ publishedRevision: 11, installedRevision: null }), 'version 11 ready');
  assert.equal(artworkVersionText({ publishedRevision: 12, installedRevision: 12 }), 'version 12');
  assert.equal(artworkVersionText({ publishedRevision: 11, installedRevision: 9 }), 'version 9 on the card, version 11 ready');
  assert.equal(artworkVersionText({ publishedRevision: 9, installedRevision: 11 }), 'version 11 on the card');
  assert.equal(artworkVersionText(undefined), 'not sent yet');
});

test('seen time is relative to the now that is passed in', () => {
  assert.equal(seenAgo(ago(10 * 1000), NOW), 'seen just now');
  assert.equal(seenAgo(ago(60 * 1000), NOW), 'seen 1 minute ago');
  assert.equal(seenAgo(ago(45 * 60 * 1000), NOW), 'seen 45 minutes ago');
  assert.equal(seenAgo(ago(3 * 3600 * 1000), NOW), 'seen 3 hours ago');
  assert.equal(seenAgo(ago(3600 * 1000), NOW), 'seen 1 hour ago');
  assert.equal(seenAgo(ago(2 * 86400 * 1000), NOW), 'seen 2 days ago');
  assert.equal(seenAgo(ago(-5000), NOW), 'seen just now');
  assert.equal(seenAgo(null, NOW), '');
  assert.equal(seenAgo('not a date', NOW), '');
  assert.equal(seenAgo(ago(3600 * 1000), new Date(NOW)), 'seen 1 hour ago');
});

test('the status line joins version and seen time, and never claims the card is online', () => {
  const base = { publishedRevision: 11, installedRevision: 9 };
  assert.equal(artworkStatus({ ...base, seenAt: ago(3 * 3600 * 1000) }, NOW), 'version 9 on the card, version 11 ready, seen 3 hours ago');
  assert.equal(artworkStatus({ publishedRevision: null, installedRevision: null, seenAt: null }, NOW), 'not sent yet');
  assert.equal(artworkStatus({ publishedRevision: 12, installedRevision: 12, seenAt: ago(60 * 1000) }, NOW), 'version 12, seen 1 minute ago');
  assert.doesNotMatch(artworkStatus({ ...base, seenAt: ago(1000) }, NOW), /online|offline/i);
});
