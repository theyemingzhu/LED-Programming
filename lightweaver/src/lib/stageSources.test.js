import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGE_SOURCES, initialStageSources, reduceStageSources, stageSourceSentence } from './stageSources.js';

const tap = (state, ...ids) => ids.reduce((s, id) => reduceStageSources(s, { type: 'toggle', id }), state);
const onList = state => Object.keys(state.on).filter(id => state.on[id]);

test('the sources in order, Hands alone on at the start', () => {
  assert.deepEqual(STAGE_SOURCES.map(source => source.name), ['Hands', 'Music', 'Voice', 'Room', 'Breath']);
  const state = initialStageSources();
  assert.deepEqual(onList(state), ['hands']);
  assert.equal(state.panel, null);
  assert.equal(stageSourceSentence(state), '');
});

test('Hands can never be turned off; tapping it closes a panel', () => {
  const state = tap(initialStageSources(), 'music', 'hands');
  assert.deepEqual(onList(state), ['hands', 'music']);
  assert.equal(state.panel, null);
});

test('a chip turns on and opens, shows its panel again, then turns off and closes', () => {
  let state = tap(initialStageSources(), 'music');
  assert.equal(state.panel, 'music');
  state = tap(state, 'voice');
  assert.equal(state.panel, 'voice');
  state = tap(state, 'music');
  assert.equal(state.panel, 'music');
  assert.equal(state.on.music, true);
  state = tap(state, 'music');
  assert.equal(state.on.music, false);
  assert.equal(state.panel, null);
});

test('Music and Room share the microphone', () => {
  const room = tap(initialStageSources(), 'music', 'room');
  assert.deepEqual(onList(room), ['hands', 'room']);
  assert.equal(stageSourceSentence(room), 'Music was switched off, because Room listens to the same microphone.');
  const music = tap(room, 'music');
  assert.deepEqual(onList(music), ['hands', 'music']);
});

test('Breath turns Music and Room off, and they turn Breath off; Voice stays', () => {
  const breath = tap(initialStageSources(), 'voice', 'music', 'breath');
  assert.deepEqual(onList(breath), ['hands', 'voice', 'breath']);
  assert.match(stageSourceSentence(breath), /^Music was switched off, because Breath/);
  const room = tap(breath, 'room');
  assert.deepEqual(onList(room), ['hands', 'voice', 'room']);
  assert.equal(stageSourceSentence(room), 'Breath was switched off, because Room would change the brightness too.');
  assert.equal(stageSourceSentence(tap(room, 'voice')), '');
});

test('panel shows only a source that is on, and never changes what is on', () => {
  const state = tap(initialStageSources(), 'music', 'voice');
  const shown = reduceStageSources(state, { type: 'panel', id: 'music' });
  assert.equal(shown.panel, 'music');
  assert.deepEqual(shown.on, state.on);
  assert.equal(reduceStageSources(state, { type: 'panel', id: 'room' }).panel, null);
  assert.equal(reduceStageSources(state, { type: 'panel', id: null }).panel, null);
});
