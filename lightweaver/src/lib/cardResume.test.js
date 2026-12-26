import test from 'node:test';
import assert from 'node:assert/strict';

import { artworkReportBody } from './artworkSend.js';
import { normalizeCardReadiness } from './cardReadiness.js';
import { cleanResume, resumeTakeover } from './cardResume.js';

const CARD = 'lw-b0fe81f61b44';
const kept = { look: 'aurora', brightness: 0.4, state: 'paused' };
const fresh = { cardId: CARD, resumeSupported: true, resume: null };

test('a report is taken only when all of it fits', () => {
  assert.deepEqual(cleanResume({ ...kept, extra: 1 }), kept);
  assert.deepEqual(cleanResume({ ...kept, brightness: 0.40004 }), kept);
  assert.deepEqual(cleanResume({ look: null, brightness: 1, state: 'playing' }), { look: '', brightness: 1, state: 'playing' });
  for (const bad of [null, undefined, [], 'aurora', { ...kept, state: 'asleep' }, { ...kept, brightness: '0.4' },
    { ...kept, brightness: 1.1 }, { ...kept, brightness: NaN }, { ...kept, look: 'x'.repeat(65) }]) {
    assert.equal(cleanResume(bad), null);
  }
});

test('a new card in the piece carries on where the old one was', () => {
  assert.deepEqual(resumeTakeover({ artwork: { resume: kept }, readiness: fresh, cardId: CARD }), { resume: kept, expectedCardId: CARD });
});

test('the whole status of the card is read as well as the short form', () => {
  const status = { cardId: CARD, capabilities: { resumeState: 1 }, resume: null };
  assert.deepEqual(resumeTakeover({ artwork: { resume: kept }, readiness: status, cardId: CARD }).resume, kept);
  assert.equal(resumeTakeover({ artwork: { resume: kept }, readiness: { ...status, capabilities: {} }, cardId: CARD }), null);
});

test('a new card is lit, whatever the old one was', () => {
  assert.equal(resumeTakeover({ artwork: { resume: { ...kept, state: 'off' } }, readiness: fresh, cardId: CARD }).resume.state, 'playing');
  assert.equal(resumeTakeover({ artwork: { resume: { ...kept, brightness: 0 } }, readiness: fresh, cardId: CARD }).resume.brightness, 1);
});

test('nothing is sent when it is not needed or not known', () => {
  const none = (artwork, readiness, cardId = CARD) => assert.equal(resumeTakeover({ artwork, readiness, cardId }), null);
  none({ resume: kept }, { ...fresh, resume: { ...kept, look: 'fire' } });
  none({ resume: kept }, { cardId: CARD });
  none({ resume: kept }, null);
  none({ resume: kept }, { ...fresh, cardId: 'lw-000000000001' });
  none({ resume: kept }, fresh, '');
  none({ resume: null }, fresh);
  none({}, fresh);
  none(null, fresh);
  none({ resume: 'aurora' }, fresh);
});

test('the card answer is read only from a card that says it keeps this', () => {
  const status = { cardId: CARD, capabilities: { resumeState: 1 }, resume: kept };
  assert.deepEqual(normalizeCardReadiness(status).resume, kept);
  assert.equal(normalizeCardReadiness(status).resumeSupported, true);
  assert.equal(normalizeCardReadiness({ ...status, resume: null }).resume, null);
  const older = normalizeCardReadiness({ ...status, capabilities: {} });
  assert.equal('resume' in older, false);
  assert.equal('resumeSupported' in older, false);
});

test('the seen report carries it only when a person has chosen something', () => {
  assert.deepEqual(artworkReportBody({ readiness: { ...fresh, resume: kept } }), { resume: kept });
  assert.deepEqual(artworkReportBody({ readiness: fresh }), {});
});
