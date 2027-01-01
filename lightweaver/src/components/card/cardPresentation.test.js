import test from 'node:test';
import assert from 'node:assert/strict';
import { projectCopyTarget, cardToolBackLabel } from './cardPresentation.js';

test('project copy emphasizes only the current card and boot', () => {
  const link = { card: { id: 'Neon' }, validatedBootId: 'now' };
  const live = { cardId: 'Neon', bootId: 'now' };
  assert.equal(projectCopyTarget(link, live), 'Neon');
  for (const stale of [null, { ...live, revoked: true }, { ...live, cardId: 'Oxygen' }, { ...live, bootId: 'old' }]) {
    assert.equal(projectCopyTarget(link, stale), '');
  }
  assert.equal(projectCopyTarget({}, live), '');
});

test('support tools respect their entry path and default to Support on direct links', () => {
  const recovery = { section: 'support', supportTool: 'recovery' };
  assert.equal(cardToolBackLabel(recovery, null), 'Back to Support');
  assert.equal(cardToolBackLabel(recovery, { section: 'overview' }), 'Back to Card');
  assert.equal(cardToolBackLabel({ section: 'support', supportTool: 'connection-log' }, recovery), 'Back to Recovery');
  assert.equal(cardToolBackLabel({ section: 'settings' }, { section: 'support', supportTool: 'guide' }), 'Back to install guide');
});
