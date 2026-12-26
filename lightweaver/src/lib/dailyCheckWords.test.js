import assert from 'node:assert/strict';
import test from 'node:test';
import { cardSoftwareToSend, customerCheckLine, dailyCheckLines, dailyCheckRowLine, turnOnBlocker } from './dailyCheckWords.js';

const now = new Date(2026, 11, 27, 9, 0).getTime(); // a Sunday
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const check = changes => ({
  on: true, askedAt: at(27, 3, 41), nextAt: at(28, 3, 41), build: 3500, canSelfInstall: true, waiting: null, inTheWay: [], looks: 'none',
  software: null, softwareStatus: 'none', last: null, trouble: null, needsBuild: false, ...changes,
});
const waiting = changes => ({ kind: 'project', staged: false, switchAt: null, pieces: 1, revision: 12, ownLooks: false, ...changes });
const lines = (changes, options) => dailyCheckLines(check(changes), { published: 12, now, ...options });

test('when it last asked, and what comes tonight', () => {
  assert.deepEqual(dailyCheckLines({ on: false }), []);
  assert.deepEqual(lines(), ['Last asked today at 03:41.']);
  assert.deepEqual(lines({ waiting: waiting() }), ['Last asked today at 03:41.', 'Version 12 arrives tonight.']);
  assert.equal(lines({ waiting: waiting({ pieces: 3 }) })[1], 'Version 12 goes to all three tonight.');
  assert.equal(lines({ waiting: waiting({ pieces: 2, ownLooks: true }) })[1], 'The owner’s looks go to both tonight.');
  assert.equal(lines({ waiting: waiting({ kind: 'software', build: 3600 }) })[1], 'Card software 3600 arrives tonight.');
  // Its night is the maker's afternoon.
  assert.equal(lines({ waiting: waiting(), nextAt: at(27, 17, 30) })[1], 'Version 12 arrives today at 17:30.');
  assert.equal(lines({ waiting: waiting({ staged: true, switchAt: at(27, 9, 12) }) })[1], 'Version 12 starts today at 09:12.');
  assert.equal(lines({ askedAt: null, looks: 'unprepared' }).join(' '), 'It asks for the first time a few minutes after it is on. Version 12 follows after that.');
  assert.equal(lines({ looks: 'unprepared' }, { preparing: true })[1], 'Preparing version 12…');
});

test('who is in the way is named', () => {
  const left = { id: 'l', name: 'Left', why: 'silent', askedAt: at(22, 3, 40) };
  assert.equal(lines({ waiting: waiting({ pieces: 3 }), inTheWay: [left] })[1], 'Left has not asked since Tuesday, so the others are waiting.');
  assert.equal(lines({ waiting: waiting({ pieces: 2 }), inTheWay: [{ ...left, why: 'off' }] })[1], 'Left does not check once a day, so the other is waiting.');
  assert.equal(dailyCheckRowLine(check({ waiting: waiting({ pieces: 3 }), inTheWay: [left] }), { now }), 'Left has not asked since Tuesday, so the others are waiting.');
});

test('trouble, silence and refusals are said, the worst one in the list', () => {
  const silent = check({ askedAt: at(22, 3, 41), waiting: waiting() });
  assert.equal(dailyCheckRowLine(silent, { now, published: 12 }), 'Not heard since Tuesday. Check that it has power and Wi-Fi.');
  assert.match(dailyCheckRowLine(check({ trouble: 'lights' }), { now }), /lights did not start/);
  assert.equal(lines({ looks: 'problem', problem: 'wiring-changed' })[1], 'Version 12 changes how the lights are wired, so it does not go by itself. Load it with this piece connected.');
  assert.equal(lines({ looks: 'gave-up', last: { result: 'refused', kind: 'project', reason: 'no room', at: at(27, 3, 50) } })[1], 'This piece could not take version 12 (no room). It keeps what it had.');
  assert.equal(lines({ looks: 'holds', last: { result: 'installed', kind: 'project', reason: '', at: at(26, 3, 50) } })[1], 'What you sent arrived yesterday at 03:50.');
  assert.match(lines({ software: 3600, softwareStatus: 'replaced' }).at(-1), /newer one was released/);
});

test('every sentence is plain: no dash, no word that is not on the list', () => {
  const said = [];
  for (const problem of ['wiring-changed', 'recordings', 'different-project', 'card-unsupported', 'storage-full', 'invalid-project']) said.push(...lines({ looks: 'problem', problem }));
  for (const trouble of ['safe-mode', 'lights', 'power']) said.push(...lines({ trouble }));
  for (const why of ['silent', 'off', 'gave-up', 'resting', 'problem', 'unprepared']) said.push(...lines({ waiting: waiting({ pieces: 2 }), inTheWay: [{ name: 'Left', why, askedAt: null }] }));
  for (const sentence of said) {
    assert.doesNotMatch(sentence, /undefined|null|[–—]|install|token|sync|poll|offer|publish/i, sentence);
    assert.match(sentence, /[.…]$/);
  }
});

test('an owner of a piece sees one of two lines, or none', () => {
  assert.equal(customerCheckLine({ on: true, line: 'up-to-date' }), 'Up to date');
  assert.equal(customerCheckLine({ on: true, line: 'tonight' }), 'New looks arrive tonight');
  assert.equal(customerCheckLine({ on: true, line: null }), '');
  assert.equal(customerCheckLine({ on: false }), '');
});

test('card software is offered only when it is newer and the card can do it by itself', () => {
  assert.equal(cardSoftwareToSend(check(), { buildNumber: 3600 }), 3600);
  assert.equal(cardSoftwareToSend(check({ software: 3600 }), { buildNumber: 3600 }), 0);
  assert.equal(cardSoftwareToSend(check({ build: 3600 }), { buildNumber: 3600 }), 0);
  assert.equal(cardSoftwareToSend(check({ canSelfInstall: false }), { buildNumber: 3600 }), 0);
  assert.equal(cardSoftwareToSend({ on: false }, { buildNumber: 3600 }), 0);
  assert.equal(cardSoftwareToSend(check(), null), 0);
});

test('the switch turns on only beside the piece, over the direct connection', () => {
  const artwork = { cardId: 'lw-1' };
  const link = { state: 'connected-direct', readiness: { dailyCheck: { on: false } } };
  assert.equal(turnOnBlocker({ artwork, link, connectedCardId: 'lw-1' }), '');
  assert.match(turnOnBlocker({ artwork: { cardId: null }, link, connectedCardId: '' }), /no card/);
  assert.match(turnOnBlocker({ artwork, link, connectedCardId: 'lw-2' }), /^Connect this piece/);
  assert.match(turnOnBlocker({ artwork, link: { ...link, readiness: {} }, connectedCardId: 'lw-1' }), /card update/);
  assert.match(turnOnBlocker({ artwork, link: { ...link, state: 'connected-bridge' }, connectedCardId: 'lw-1' }), /directly/);
});
