import test from 'node:test';
import assert from 'node:assert/strict';
import { isWaitingForCard, openCardWindow, sendCardWindow, stopWaitingForCard } from './cardWaitPage.js';

const card = () => ({ closed: false, location: { href: '/card-wait.html' } });
const tick = (ms = 15) => new Promise(resolve => setTimeout(resolve, ms));

test('reserving a named card window paints only a new, empty first document', () => {
  const calls = [];
  let target;
  const win = { performance: { timeOrigin: 1_000, now: () => 50 }, open: (...args) => { calls.push(args); return target; } };
  const empty = () => ({ style: {}, childNodes: [], setAttribute() {}, append(...nodes) { this.childNodes.push(...nodes); } });
  const reserve = () => {
    assert.equal(openCardWindow(win, '', 'card-window', 'popup'), target);
    assert.deepEqual(calls.splice(0), [['', 'card-window', 'popup']]);
  };
  for (const change of [
    t => { t.opener = {}; },
    t => { t.performance.timeOrigin = 1_049; },
    t => { t.history.length = 2; },
    t => { t.location.href = 'https://studio.example/'; },
    t => { t.document.title = 'Already open'; },
    t => { t.document.head.append({}); },
    t => { t.document.body.append({}); },
    t => { Object.defineProperty(t, 'location', { get() { throw new Error('cross-origin'); } }); },
  ]) {
    const doc = { title: '', documentElement: empty(), head: empty(), body: empty(), createElement: empty };
    target = { opener: win, location: { href: 'about:blank' }, history: { length: 1 }, performance: { timeOrigin: 1_051 },
      document: doc, matchMedia: () => ({ matches: true }) };
    change(target);
    const before = JSON.stringify(doc);
    reserve();
    assert.equal(JSON.stringify(doc), before);
  }
  target = null;
  reserve();
  target = win;
  reserve();
});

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
