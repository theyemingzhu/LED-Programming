import assert from 'node:assert/strict';
import test from 'node:test';

import { inviteSignInGate, customerScreenKeys, groupPieces, isCustomerHome, pieceVersionLine } from './customerHome.js';
import { normalizeStudioView } from './studioRoute.js';

const customer = { status: 'authenticated', role: 'customer', mustChangePassword: false };

test('only a signed-in customer gets the plain home', () => {
  assert.equal(isCustomerHome(customer), true);
  for (const role of ['owner', 'worker']) assert.equal(isCustomerHome({ ...customer, role }), false);
  assert.equal(isCustomerHome({ ...customer, status: 'unauthenticated' }), false);
  assert.equal(isCustomerHome({ ...customer, status: 'loading' }), false);
  assert.equal(isCustomerHome(null), false);
  assert.equal(isCustomerHome({ ...customer, mustChangePassword: true }), false);
});

test('a shared link or assigned projects keep the Studio they have today', () => {
  assert.equal(isCustomerHome(customer, { pendingShare: true }), false);
  assert.equal(isCustomerHome(customer, { assignedProjectCount: 2, settled: true }), false);
  // Until the lists are in, the plain home is shown.
  assert.equal(isCustomerHome(customer, { assignedProjectCount: 0, settled: false }), true);
});

test('a strict customer route cannot reach a maker screen, even through an alias', () => {
  const options = { screenKeys: customerScreenKeys(false), fallbackView: 'pieces', strict: true };
  for (const name of ['layout', 'patterns', 'play', 'settings', 'flash', 'card', 'discovery']) {
    assert.equal(normalizeStudioView(name, options), 'pieces');
  }
  assert.equal(normalizeStudioView('pieces', options), 'pieces');
  assert.equal(normalizeStudioView('card', { ...options, screenKeys: customerScreenKeys(true) }), 'card');
  // Not strict: unchanged for everyone else.
  assert.equal(normalizeStudioView('flash', { screenKeys: ['layout'], fallbackView: 'layout' }), 'card');
});

test('pieces are grouped by place and described plainly', () => {
  const places = [{ id: 'p1', name: 'Austin' }, { id: 'p2', name: 'Berlin' }, { id: 'p3', name: 'Empty' }];
  const artworks = [
    { id: 'a2', name: 'Tree', placeId: 'p1', position: 1 },
    { id: 'a1', name: 'Lotus', placeId: 'p1', position: 0 },
    { id: 'a3', name: 'Moss', placeId: 'p2', position: 0 },
  ];
  const groups = groupPieces(places, artworks);
  assert.deepEqual(groups.map(group => group.place.name), ['Austin', 'Berlin']);
  assert.deepEqual(groups[0].artworks.map(artwork => artwork.name), ['Lotus', 'Tree']);
  assert.equal(pieceVersionLine({ publishedRevision: null }), 'Nothing sent yet');
  assert.equal(pieceVersionLine({ publishedRevision: 3 }), 'Version 3');
  assert.equal(pieceVersionLine({ publishedRevision: 2, publishedAt: '2026-12-11T00:00:00.000Z' }), 'Version 2, 11 Dec 2026');
});

test('a signed-out visitor following a pieces link gets the sign-in gate, nothing else does', () => {
  const out = { status: 'unauthenticated' };
  assert.equal(inviteSignInGate(out, '#screen=pieces&plate=AR-ABCD2345'), true);
  assert.equal(inviteSignInGate({ status: 'loading' }, '#screen=pieces'), true);
  assert.equal(inviteSignInGate({ status: 'error' }, '#screen=pieces&plate=AR-ABCD2345'), true);
  assert.equal(inviteSignInGate({ status: 'error' }, '#screen=layout'), false);
  assert.equal(inviteSignInGate(out, '#screen=layout'), false);
  assert.equal(inviteSignInGate(out, ''), false);
  assert.equal(inviteSignInGate(customer, '#screen=pieces'), false);
  assert.equal(inviteSignInGate(null, '#screen=pieces'), false);
});
