import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoundSourceControl, nextTestKind } from './soundSourceControl.js';

function harness({ result = { ok: true } } = {}) {
  const calls = { sources: [], levels: [], engines: [] };
  const control = createSoundSourceControl({
    applySource: source => calls.sources.push(source),
    applyLevels: levels => calls.levels.push(levels),
    createEngine: options => {
      const engine = { stopped: 0, options, start: async () => result, stop() { this.stopped += 1; } };
      calls.engines.push(engine);
      return engine;
    },
  });
  return { control, calls };
}

test('the test sound cycles Beat, Music, Room, then off', () => {
  assert.equal(nextTestKind(null), 'beat');
  assert.equal(nextTestKind('beat'), 'music');
  assert.equal(nextTestKind('music'), 'room');
  assert.equal(nextTestKind('room'), null);
});

test('cycleTest walks the kinds and ends silent', () => {
  const { control, calls } = harness();
  const seen = [];
  for (let i = 0; i < 4; i += 1) { control.cycleTest(); seen.push(control.getState().mode + ':' + control.getState().testKind); }
  assert.deepEqual(seen, ['test:beat', 'test:music', 'test:room', 'off:null']);
  assert.deepEqual(calls.sources.at(-1), { kind: null });
});

test('the microphone feeds levels and stops the test sound', async () => {
  const { control, calls } = harness();
  control.setTest('beat');
  await control.startMic();
  assert.equal(control.getState().mode, 'mic');
  assert.equal(control.getState().testKind, null);
  calls.engines[0].options.onBands({ bass: 0.5, mid: 0.2, hi: 0.1, energy: 1 });
  assert.deepEqual(calls.levels, [{ bass: 0.5, mid: 0.2, hi: 0.1 }]);
});

test('starting the test sound releases the microphone', async () => {
  const { control, calls } = harness();
  await control.startMic();
  control.setTest('room');
  assert.equal(calls.engines[0].stopped, 1);
  assert.equal(control.getState().mode, 'test');
});

test('a refused microphone shows the engine sentence and rests', async () => {
  const { control, calls } = harness({ result: { ok: false, message: "Studio can't hear: the microphone was not allowed." } });
  await control.startMic();
  assert.equal(control.getState().mode, 'off');
  assert.equal(control.getState().error, "Studio can't hear: the microphone was not allowed.");
  assert.deepEqual(calls.sources.at(-1), { kind: null });
});

test('starting twice opens one microphone; release lets go and tells subscribers', async () => {
  const { control, calls } = harness();
  let heard = 0;
  control.subscribe(() => { heard += 1; });
  await control.startMic();
  await control.startMic();
  assert.equal(calls.engines.length, 1);
  control.release();
  assert.equal(calls.engines[0].stopped, 1);
  assert.equal(control.getState().mode, 'off');
  assert.ok(heard >= 2);
});

test('a stop while the browser is still asking wins over the late answer', async () => {
  const { control, calls } = harness();
  const pending = control.startMic();
  control.stopMic();
  await pending;
  assert.equal(control.getState().mode, 'off');
  assert.equal(calls.engines[0].stopped, 1);
});

test('getState keeps the same object until something changes', () => {
  const { control } = harness();
  const first = control.getState();
  control.setTest(null);
  assert.equal(control.getState(), first);
});
