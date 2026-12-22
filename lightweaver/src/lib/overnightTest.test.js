import assert from 'node:assert/strict';
import test from 'node:test';

import { OVERNIGHT_MS, advanceOvernight, overnightFacts, overnightWords, ranFor, startOvernight } from './overnightTest.js';

const CARD = 'lw-b0fe81f61b44';
const NOW = Date.UTC(2026, 11, 22, 18, 0);
const HOUR = 3600000;
const status = changes => ({ cardId: CARD, bootId: 'boot-1', uptimeMs: 5000, resetReason: 3, lastCrash: null, ...changes });
const facts = changes => overnightFacts(status(changes), CARD);
const crash = (sequence, reason) => ({
  sequence, reason, resetReason: 9, phase: 'idle', task: '', uptimeMs: 1000, freeHeap: 1, minFreeHeap: 1, pc: '0x00000000', backtrace: [],
});
const running = () => advanceOvernight(startOvernight(facts(), NOW), facts({ bootId: 'boot-2', resetReason: 1, uptimeMs: 20000 }), NOW + 60000);

test('facts come only from the right card, and only when the card says enough', () => {
  assert.equal(overnightFacts(status({ cardId: 'lw-aaaaaaaaaaaa' }), CARD), null);
  assert.equal(overnightFacts(status({ uptimeMs: undefined }), CARD), null);
  assert.equal(overnightFacts(status({ resetReason: undefined }), CARD), null);
  assert.equal(overnightFacts(null, CARD), null);
  assert.equal(facts().crashes, 0);
});

test('waiting stays waiting until the card has really lost power', () => {
  const asked = startOvernight(facts(), NOW);
  assert.equal(advanceOvernight(asked, facts({ uptimeMs: 9000 }), NOW), asked);
  const saved = advanceOvernight(asked, facts({ bootId: 'boot-2', resetReason: 3 }), NOW);
  assert.equal(saved.phase, 'waiting');
  assert.match(overnightWords(saved).detail, /did not lose power/);
  assert.equal(advanceOvernight(saved, facts({ bootId: 'boot-3', resetReason: 1 }), NOW).phase, 'running');
});

test('a full night on one start-up passes, and a short one does not yet', () => {
  const record = running();
  assert.equal(record.startedAt, NOW + 40000);
  const same = ms => facts({ bootId: 'boot-2', resetReason: 1, uptimeMs: ms });
  assert.equal(advanceOvernight(record, same(OVERNIGHT_MS - 1), NOW), record);
  const passed = advanceOvernight(record, same(9 * HOUR + 40 * 60000), NOW + 10 * HOUR);
  assert.equal(passed.phase, 'passed');
  assert.equal(overnightWords(passed).title, 'On for 9 h 40 min without a restart');
  // A result stands: a later restart is not part of this test.
  assert.equal(advanceOvernight(passed, facts({ bootId: 'boot-9' }), NOW + 30 * HOUR), passed);
});

test('a restart in the night fails, with when and why', () => {
  const morning = NOW + 14 * HOUR;
  const at = NOW + 9 * HOUR;
  const again = changes => advanceOvernight(running(), facts({ bootId: 'boot-3', uptimeMs: morning - at, ...changes }), morning);
  const words = record => overnightWords(record, morning, () => '03:10').title;
  const dipped = again({ resetReason: 9, lastCrash: crash(1, 'brownout') });
  assert.equal(dipped.restartedAt, at);
  assert.equal(words(dipped), 'It restarted at 03:10 because the power dipped');
  assert.equal(words(again({ resetReason: 1 })), 'It restarted at 03:10 because it lost power');
  assert.match(words(again({ resetReason: 3 })), /it was restarted/);
  assert.match(words(again({ resetReason: 4, lastCrash: crash(1, 'panic') })), /software stopped/);
});

test('an old crash is not blamed for a new restart', () => {
  const old = crash(4, 'brownout');
  const asked = startOvernight(facts({ lastCrash: old }), NOW);
  const record = advanceOvernight(asked, facts({ bootId: 'b2', resetReason: 1, lastCrash: old }), NOW);
  assert.equal(advanceOvernight(record, facts({ bootId: 'b3', resetReason: 1, lastCrash: old }), NOW).cause, 'power');
});

test('another card never moves a test on', () => {
  const record = running();
  const other = overnightFacts(status({ cardId: 'lw-aaaaaaaaaaaa', bootId: 'x' }), 'lw-aaaaaaaaaaaa');
  assert.equal(advanceOvernight(record, other, NOW), record);
});

test('words', () => {
  assert.equal(ranFor(59 * 60000), '59 min');
  assert.match(overnightWords(null).title, /Pull the plug/);
  const record = running();
  assert.match(overnightWords(record, NOW, () => '02:01').detail, /after 02:01/);
  assert.match(overnightWords(record, NOW + 12 * HOUR).detail, /had its night/);
});
