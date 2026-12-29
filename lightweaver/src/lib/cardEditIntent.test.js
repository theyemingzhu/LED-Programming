import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cardEditTarget,
  cardEditTargetChanged,
  clearAbandonedCardEditIntent,
  isCardEditIntentAbandoned,
  markCardEditIntentAbandoned,
  readCardEditIntent,
  searchWithoutCardEditIntent,
  syncCardEditIntent,
} from './cardEditIntent.js';

function connectedCard(id, projectId) {
  return {
    state: 'connected-direct', card: { id },
    readiness: { cardId: id, projectId, bootId: 'original' },
  };
}

test('a failed edit cannot be granted to another card, even with the same installed project', () => {
  const search = '?cardBridge=1&editPattern=fire';
  const original = connectedCard('lw-111111111111', 'tree');
  assert.equal(readCardEditIntent(search, original), 'pattern:fire');
  markCardEditIntentAbandoned('pattern:fire');
  try {
    assert.equal(readCardEditIntent(search, connectedCard('lw-222222222222', 'mandala')), '');
    assert.equal(readCardEditIntent(search, connectedCard('lw-222222222222', 'tree')), '');
    assert.equal(isCardEditIntentAbandoned('pattern:fire'), true);
    assert.equal(readCardEditIntent(search, original), 'pattern:fire');
  } finally {
    clearAbandonedCardEditIntent();
  }
});

test('an editLook handoff survives reconnecting the same card, but not replacing its project', () => {
  const search = '?editLook=warm-night';
  const card = connectedCard('lw-111111111111', 'tree');
  assert.equal(readCardEditIntent(search, card), 'look:warm-night');
  assert.equal(readCardEditIntent(search, { state: 'revalidating' }), 'look:warm-night');
  assert.equal(readCardEditIntent(search, { ...card, readiness: { ...card.readiness, bootId: 'next' } }), 'look:warm-night');
  assert.equal(readCardEditIntent(search, connectedCard(card.card.id, 'mandala')), '');
});

test('switching clears only the failed card edit, keeping the active route and unrelated parameters', () => {
  const a = connectedCard('lw-111111111111', 'tree');
  const b = connectedCard('lw-222222222222', 'mandala');
  const location = new URL('https://studio.invalid/studio/?cardBridge=1&editPattern=fire&editLook=backup#screen=card&section=overview');
  const replacements = [];
  const page = { location, history: { state: { entry: 7 }, replaceState(state, title, url) {
    replacements.push({ state, url });
    location.href = new URL(url, location).href;
  } } };
  syncCardEditIntent(a, { page, fresh: true });
  markCardEditIntentAbandoned('pattern:fire');
  syncCardEditIntent({ state: 'connecting', expectedCard: b.card }, { page });
  syncCardEditIntent(a, { page });
  assert.equal(isCardEditIntentAbandoned('pattern:fire'), true);
  assert.deepEqual(replacements, []);
  syncCardEditIntent(b, { page });
  assert.deepEqual(replacements, [{ state: { entry: 7 }, url: '/studio/?cardBridge=1#screen=card&section=overview' }]);
  assert.equal(isCardEditIntentAbandoned('pattern:fire'), false);
  assert.equal(readCardEditIntent(location.search, b), '');
  location.searchParams.set('editPattern', 'fire');
  syncCardEditIntent(b, { page, fresh: true });
  assert.equal(readCardEditIntent(location.search, b), 'pattern:fire');
  assert.equal(readCardEditIntent(location.search, a), '');
});

test('a direct link waits for the first known destination, and a refusal stays only on that destination', () => {
  const search = '?editPattern=aurora';
  const card = connectedCard('lw-333333333333', 'tree');
  const bridge = { ...card, state: 'connected-bridge', readiness: { cardId: card.card.id, piece: { id: 'tree' } } };
  assert.equal(readCardEditIntent(search, { state: 'connecting' }), 'pattern:aurora');
  assert.equal(readCardEditIntent(search, bridge), 'pattern:aurora');
  assert.equal(readCardEditIntent(search, card), 'pattern:aurora');
  const origin = cardEditTarget(bridge);
  assert.equal(cardEditTargetChanged(origin, cardEditTarget(card)), false);
  assert.equal(cardEditTargetChanged(origin, cardEditTarget({ ...card, state: 'revalidating' })), false);
  assert.equal(cardEditTargetChanged(origin, cardEditTarget(connectedCard(card.card.id, 'moon'))), true);
  assert.equal(cardEditTargetChanged(origin, cardEditTarget(connectedCard('lw-222222222222', 'tree'))), true);
});

test('the intent is whatever the owner asked the card to open', () => {
  assert.equal(readCardEditIntent('?editPattern=aurora'), 'pattern:aurora');
  assert.equal(readCardEditIntent('?editLook=warm-drift'), 'look:warm-drift');
  assert.equal(readCardEditIntent('?editPattern=aurora&editLook=warm-drift'), 'pattern:aurora');
  assert.equal(readCardEditIntent('?cardHost=lightweaver.local'), '');
  assert.equal(readCardEditIntent(''), '');
  assert.equal(readCardEditIntent('?editPattern=%20%20'), '');
});

test('an abandoned intent is remembered outside any component, because both screens remount', () => {
  // This is the circuit breaker. Patterns fails to claim, returns to the card,
  // and every once-only guard either screen owns is reset by the remount — so
  // the memory of the failure has to live somewhere neither of them can clear
  // by being rebuilt.
  clearAbandonedCardEditIntent();
  assert.equal(isCardEditIntentAbandoned('pattern:aurora'), false);

  markCardEditIntentAbandoned('pattern:aurora');
  assert.equal(isCardEditIntentAbandoned('pattern:aurora'), true);

  // Only that intent. Asking for something else is a new request, not a retry.
  assert.equal(isCardEditIntentAbandoned('pattern:ocean'), false);
  assert.equal(isCardEditIntentAbandoned('look:warm-drift'), false);
  // And "no intent at all" is never abandoned, whatever is remembered.
  assert.equal(isCardEditIntentAbandoned(''), false);
  assert.equal(isCardEditIntentAbandoned(null), false);

  clearAbandonedCardEditIntent();
  assert.equal(isCardEditIntentAbandoned('pattern:aurora'), false);
});

test('a later intent replaces the remembered one rather than accumulating', () => {
  markCardEditIntentAbandoned('pattern:aurora');
  markCardEditIntentAbandoned('look:warm-drift');
  assert.equal(isCardEditIntentAbandoned('look:warm-drift'), true);
  assert.equal(isCardEditIntentAbandoned('pattern:aurora'), false);
  clearAbandonedCardEditIntent();
});

test('the intent survives in the URL, so loading the project by hand still honours it', () => {
  // Deliberately NOT stripped on failure: `?editPattern=ocean` is still what
  // the owner came for. Only the automatic hand-over is suppressed.
  markCardEditIntentAbandoned('pattern:ocean');
  assert.equal(readCardEditIntent('?editPattern=ocean'), 'pattern:ocean');
  clearAbandonedCardEditIntent();
});

test('an honoured intent is removed so a reload cannot replay it', () => {
  assert.equal(searchWithoutCardEditIntent('?editPattern=aurora'), '');
  assert.equal(
    searchWithoutCardEditIntent('?cardHost=lightweaver.local&editPattern=aurora'),
    '?cardHost=lightweaver.local',
  );
  assert.equal(searchWithoutCardEditIntent('?editLook=warm-drift&v=3'), '?v=3');
  // Nothing to remove reports so, rather than rewriting the URL for nothing.
  assert.equal(searchWithoutCardEditIntent('?v=3'), null);
  assert.equal(searchWithoutCardEditIntent(''), null);
});
