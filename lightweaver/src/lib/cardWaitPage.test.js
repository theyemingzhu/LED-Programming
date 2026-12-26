import test from 'node:test';
import assert from 'node:assert/strict';
import { isWaitingForCard, sendCardWindow, stopWaitingForCard } from './cardWaitPage.js';

const card = () => ({ closed: false, location: { href: '/card-wait.html' } });
const tick = (ms = 15) => new Promise(resolve => setTimeout(resolve, ms));

test('a card window stays on the dark page until the card answers, then moves once', async () => {
  const target = card();
  let up = false;
  let asked = 0;
  sendCardWindow(target, 'tree.local', 'http://tree.local/?a=1', { ask: true, pauseMs: 1, answers: async () => { asked += 1; return up; } });
  await tick();
  assert.ok(asked > 1);
  assert.equal(target.location.href, '/card-wait.html');
  assert.equal(isWaitingForCard(target), true);
  // A retry for the same card changes where it goes, never what is on screen.
  sendCardWindow(target, 'tree.local', 'http://tree.local/?a=2', { ask: true, answers: async () => assert.fail('a second question') });
  up = true;
  await tick();
  assert.equal(target.location.href, 'http://tree.local/?a=2');
  assert.equal(isWaitingForCard(target), false);
});

test('a newer address replaces the old wait, and a closed or stopped window goes nowhere', async () => {
  const target = card();
  sendCardWindow(target, 'old.local', 'http://old.local/', { ask: true, pauseMs: 1, answers: async () => { await tick(5); return true; } });
  sendCardWindow(target, 'new.local', 'http://new.local/', { ask: true, pauseMs: 1, answers: async () => true });
  await tick();
  assert.equal(target.location.href, 'http://new.local/');
  const stopped = card();
  sendCardWindow(stopped, 'tree.local', 'http://tree.local/', { ask: true, pauseMs: 1, answers: async () => { await tick(5); return true; } });
  stopWaitingForCard(stopped);
  const closed = card();
  sendCardWindow(closed, 'tree.local', 'http://tree.local/', { ask: true, pauseMs: 1, answers: async () => { await tick(5); return true; } });
  closed.closed = true;
  await tick();
  assert.equal(stopped.location.href, '/card-wait.html');
  assert.equal(closed.location.href, '/card-wait.html');
});

test('a browser that cannot be asked opens the card at once, as before', () => {
  const target = card();
  sendCardWindow(target, 'tree.local', 'http://tree.local/', { ask: false });
  assert.equal(target.location.href, 'http://tree.local/');
});
