import assert from 'node:assert/strict';
import test from 'node:test';

import { artworkStatus, artworkVersionText, seenAgo } from './artworkStatus.js';

const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const ago = ms => new Date(NOW - ms).toISOString();

test('an online report records a contact, even when no online version or installation was recorded', () => {
  const piece = { name: 'Tree', projectTitle: 'Tree', latestRevision: 121, publishedRevision: null, installedRevision: null };
  assert.equal(artworkStatus({ ...piece, seenAt: ago(3 * 3600 * 1000) }, NOW),
    'No version sent online · Last online report 3 hours ago');
  assert.equal(artworkStatus({ ...piece, seenAt: ago(60 * 1000) }, NOW),
    'No version sent online · Last online report 1 minute ago');
});

test('online availability and reported installation are independent, including a newer install', () => {
  assert.equal(artworkVersionText({ publishedRevision: null, installedRevision: null }), 'No version sent online');
  assert.equal(artworkVersionText({ publishedRevision: null, installedRevision: 4 }), 'Version 4 reported installed · No version sent online');
  assert.equal(artworkVersionText({ publishedRevision: 11, installedRevision: null }), 'Online version 11 ready');
  assert.equal(artworkVersionText({ publishedRevision: 12, installedRevision: 12 }), 'Online version 12 reported installed');
  assert.equal(artworkVersionText({ publishedRevision: 11, installedRevision: 9 }), 'Version 9 reported installed · Online version 11 ready');
  assert.equal(artworkVersionText({ publishedRevision: 9, installedRevision: 11 }), 'Version 11 reported installed · Online version 9');
  assert.equal(artworkVersionText(undefined), 'No version sent online');
});

test('seen time is relative to the now that is passed in', () => {
  assert.equal(seenAgo(ago(10 * 1000), NOW), 'Last online report just now');
  assert.equal(seenAgo(ago(60 * 1000), NOW), 'Last online report 1 minute ago');
  assert.equal(seenAgo(ago(45 * 60 * 1000), NOW), 'Last online report 45 minutes ago');
  assert.equal(seenAgo(ago(3 * 3600 * 1000), NOW), 'Last online report 3 hours ago');
  assert.equal(seenAgo(ago(3600 * 1000), NOW), 'Last online report 1 hour ago');
  assert.equal(seenAgo(ago(2 * 86400 * 1000), NOW), 'Last online report 2 days ago');
  assert.equal(seenAgo(ago(-5000), NOW), 'Last online report just now');
  assert.equal(seenAgo(null, NOW), '');
  assert.equal(seenAgo('not a date', NOW), '');
  assert.equal(seenAgo(ago(3600 * 1000), new Date(NOW)), 'Last online report 1 hour ago');
});

test('the status line joins version and seen time, and never claims the card is online', () => {
  const base = { publishedRevision: 11, installedRevision: 9 };
  assert.equal(artworkStatus({ ...base, seenAt: ago(3 * 3600 * 1000) }, NOW), 'Version 9 reported installed · Online version 11 ready · Last online report 3 hours ago');
  assert.equal(artworkStatus({ publishedRevision: null, installedRevision: null, seenAt: null }, NOW), 'No version sent online');
  assert.equal(artworkStatus({ publishedRevision: 12, installedRevision: 12, seenAt: ago(60 * 1000) }, NOW), 'Online version 12 reported installed · Last online report 1 minute ago');
  assert.doesNotMatch(artworkStatus({ ...base, seenAt: ago(1000) }, NOW), /online(?! version| report)|offline|connected/i);
});
