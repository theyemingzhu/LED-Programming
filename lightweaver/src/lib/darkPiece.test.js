import assert from 'node:assert/strict';
import test from 'node:test';

import {
  brownoutCount, dismissWeakPower, helpWords, likelyCause, noteRoom, noteWithTries, NOTE_MAX, plugSentence, readHelpHash, reportTitle, sentWithIt, triesFor, weakPowerDismissed, weakPowerMark,
} from './darkPiece.js';

test('two facts give the likely cause', () => {
  assert.match(likelyCause({ saw: 'dark', answered: false }), /no power is reaching it/);
  assert.match(likelyCause({ saw: 'dark', answered: true }), /The card has power/);
  assert.match(likelyCause({ saw: 'dark', answered: null }), /could not ask the card/);
  assert.match(likelyCause({ saw: 'part', answered: true }), /loose wire/);
  assert.equal(reportTitle({ name: 'Lotus', saw: 'dark' }), 'Lotus is dark');
  assert.equal(reportTitle({ name: null, saw: 'weak' }), 'A piece keeps losing power');
});

test('the send screen says only what was really found', () => {
  assert.equal(sentWithIt({ saw: 'dark', answered: false, restarted: true }), 'Dark after restarting its power. Not answering this phone. Your email, so the maker can reply.');
  assert.equal(sentWithIt({ saw: 'part', answered: null }, { asksEmail: true }), 'Only part of it is lit.');
});

test('what to try: another socket only while the card is silent, and it goes in the note', () => {
  assert.deepEqual(triesFor(true), ['cords', 'restart']);
  assert.deepEqual(triesFor(false), ['cords', 'restart', 'socket']);
  assert.deepEqual(triesFor(null), ['cords', 'restart', 'socket']);
  assert.equal(noteWithTries(' It flickered ', true), 'It flickered\nTried another socket.');
  assert.equal(noteWithTries('', false), '');
  assert.equal(noteWithTries('x'.repeat(noteRoom(true)), true).length, NOTE_MAX);
  assert.match(sentWithIt({ saw: 'dark', answered: false, restarted: true, socket: true }), /^Dark after restarting its power and trying another socket\. Not answering/);
});

test('the plug note reads as part of the sentence, and is left out when unset', () => {
  assert.equal(plugSentence(' Low on the right. '), 'Its plug is low on the right.');
  assert.equal(plugSentence(''), '');
});

test('the warning needs two power losses, and "Not now" lasts until the next crash', () => {
  const log = (total, ...reasons) => ({ total, records: reasons.map(reason => ({ reason })) });
  assert.equal(weakPowerMark(log(1, 'brownout', 'panic'), 'lw-1'), '');
  assert.equal(brownoutCount(log(3, 'brownout', 'brownout')), 2);
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const mark = weakPowerMark(log(3, 'brownout', 'brownout'), 'lw-1');
  dismissWeakPower(mark, storage);
  assert.equal(weakPowerDismissed(mark, storage), true);
  assert.equal(weakPowerDismissed(weakPowerMark(log(4, 'brownout', 'brownout'), 'lw-1'), storage), false);
});

test('the plate link keeps a valid plate and plain words only', () => {
  assert.deepEqual(readHelpHash('#screen=help&plate=AR-AUUXBZ9X&name=Lotus'), { plate: 'AR-AUUXBZ9X', name: 'Lotus' });
  assert.deepEqual(readHelpHash('#screen=help&plate=bad&name=%3Cb%3EHi'), { plate: '', name: 'bHi' });
  assert.equal(readHelpHash('#screen=pieces&plate=AR-AUUXBZ9X'), null);
  assert.equal(readHelpHash(''), null);
});

test('no words name anyone, and a piece with no name still reads well', () => {
  assert.equal(helpWords('').back.headline, 'Your piece is back.');
  assert.doesNotMatch(JSON.stringify(helpWords('Lotus')), /Adrian|—/);
});
