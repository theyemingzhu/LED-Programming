import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendPowerRange } from '../../lib/powerRecommendation.js';
import { releaseSignal, discoveryConnectionHelp, projectCopyTarget, cardToolBackLabel, powerReadings, pinSelectionState } from './cardPresentation.js';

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

test('power estimates keep LED draw separate from supply sizes and wait for a count', () => {
  assert.deepEqual(powerReadings(null), { draw: 'Needs LED count', supply: '' });
  const range = recommendPowerRange({ ledCount: 41, milliampsPerPixel: 50 });
  assert.deepEqual(powerReadings(range), { draw: 'Most looks draw about 0.61 A, all white 2.05 A.', supply: '1 A to 3 A supply' });
});

test('offline strip checks offer a local route that this browser can use', () => {
  assert.match(discoveryConnectionHelp(true), /USB data cable/);
  assert.match(discoveryConnectionHelp(true), /same Wi-Fi/);
  assert.match(discoveryConnectionHelp(false), /same Wi-Fi/);
  assert.match(discoveryConnectionHelp(false), /computer/);
});

test('pin selection waits for a target, then shows the checking state until pins are known', () => {
  assert.equal(pinSelectionState('', false).showPins, false);
  assert.equal(pinSelectionState('', false).status, '');
  assert.equal(pinSelectionState('', true).showPins, false);
  assert.equal(pinSelectionState('card', false).status, 'Checking the available pins.');
  assert.equal(pinSelectionState('card', true).showPins, true);
  assert.equal(pinSelectionState('card', true).status, '');
});

test('release status only shows a pass for a finished successful check', () => {
  assert.equal(releaseSignal('idle', null).label, 'Not checked yet');
  assert.equal(releaseSignal('running', { ok: true }).tone, 'waiting');
  assert.equal(releaseSignal('done', { ok: true }).tone, 'ok');
  for (const outcome of [null, {}, { ok: false }]) {
    const result = releaseSignal('done', outcome);
    assert.equal(result.tone, 'warning');
    assert.match(result.label, /FAILED/);
  }
});
