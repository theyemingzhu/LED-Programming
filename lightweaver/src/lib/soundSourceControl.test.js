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

test('a microphone left on in a hidden tab is released after 60 seconds, and coming back in time keeps it', async () => {
  const listeners = {};
  const doc = { hidden: false, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const timers = [];
  let cleared = 0;
  const engines = [];
  const control = createSoundSourceControl({
    applySource: () => {}, applyLevels: () => {}, doc,
    createEngine: () => { const e = { stopped: 0, start: async () => ({ ok: true }), stop() { this.stopped += 1; } }; engines.push(e); return e; },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => { cleared += 1; },
  });
  await control.startMic();
  doc.hidden = true; listeners.visibilitychange();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 60000);
  // Back before the minute is up: the timer is cancelled and the microphone stays.
  doc.hidden = false; listeners.visibilitychange();
  assert.equal(cleared, 1);
  assert.equal(control.getState().mode, 'mic');
  // Hidden again and the minute passes: released.
  doc.hidden = true; listeners.visibilitychange();
  timers[1].fn();
  assert.equal(control.getState().mode, 'off');
  assert.equal(engines[0].stopped, 1);
});

test('a test sound is not released when the tab hides', () => {
  const listeners = {};
  const doc = { hidden: true, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const timers = [];
  const control = createSoundSourceControl({ applySource: () => {}, applyLevels: () => {}, doc, setTimer: fn => { timers.push(fn); return 1; }, clearTimer: () => {} });
  control.setTest('beat');
  listeners.visibilitychange();
  assert.equal(timers.length, 0);
  assert.equal(control.getState().mode, 'test');
});

function inputHarness({ result = { ok: true } } = {}) {
  const calls = { sources: [], levels: [], engines: [] };
  let hiddenFn = null;
  const doc = { hidden: false, addEventListener: (_, fn) => { hiddenFn = fn; } };
  let timer = null;
  const control = createSoundSourceControl({
    applySource: source => calls.sources.push(source),
    applyLevels: levels => calls.levels.push(levels),
    createEngine: options => ({ options, start: async () => result, stop() {} }),
    createOtherEngine: (mode, options) => {
      const engine = { mode, options, stopped: 0, start: async () => result, stop() { this.stopped += 1; } };
      calls.engines.push(engine);
      return engine;
    },
    doc,
    setTimer: fn => { timer = fn; return 1; },
    clearTimer: () => { timer = null; },
  });
  return { control, calls, doc, hide: () => { doc.hidden = true; hiddenFn(); }, fire: () => timer?.() };
}

test('any input feeds the same three levels and is live to the store', async () => {
  const { control, calls } = inputHarness();
  await control.startInput('brain');
  assert.equal(control.getState().mode, 'brain');
  assert.deepEqual(calls.sources.at(-1), { kind: 'mic' });
  calls.engines[0].options.onBands({ bass: 0.1, mid: 0.7, hi: 0.2, energy: 0.3 });
  assert.deepEqual(calls.levels.at(-1), { bass: 0.1, mid: 0.7, hi: 0.2 });
  control.stop();
  assert.equal(control.getState().mode, 'off');
  assert.equal(calls.engines[0].stopped, 1);
});

test('a file input remembers the file name, and a new file replaces the old', async () => {
  const { control, calls } = inputHarness();
  await control.startInput('file', { file: { name: 'Night tide.mp3' } });
  assert.equal(control.getState().label, 'Night tide.mp3');
  await control.startInput('file', { file: { name: 'Rain.mp4' } });
  assert.equal(calls.engines[0].stopped, 1);
  assert.equal(control.getState().label, 'Rain.mp4');
});

test('an input that fails shows its sentence and rests', async () => {
  const { control } = inputHarness({ result: { ok: false, message: 'The headband did not connect.' } });
  await control.startInput('brain');
  assert.deepEqual(control.getState(), { mode: 'off', testKind: null, error: 'The headband did not connect.', label: '' });
});

test('a lost headband stops the input with its sentence', async () => {
  const { control, calls } = inputHarness();
  await control.startInput('brain');
  calls.engines[0].options.onLost('The headband disconnected.');
  assert.equal(control.getState().mode, 'off');
  assert.equal(control.getState().error, 'The headband disconnected.');
});

test('the camera is let go in a hidden tab; Drift keeps going', async () => {
  const camera = inputHarness();
  await camera.control.startInput('camera');
  camera.hide();
  camera.fire();
  assert.equal(camera.control.getState().mode, 'off');
  const drift = inputHarness();
  await drift.control.startInput('drift');
  drift.hide();
  drift.fire();
  assert.equal(drift.control.getState().mode, 'drift');
});

test('a sound input folds the kick into the bass; a generated one does not', async () => {
  let clock = 0;
  const make = mode => {
    const levels = [];
    let feed = null;
    const control = createSoundSourceControl({
      applySource: () => {},
      applyLevels: value => levels.push(value),
      now: () => clock,
      createEngine: options => { feed = options.onBands; return { start: async () => ({ ok: true }), stop() {} }; },
      createOtherEngine: (_mode, options) => { feed = options.onBands; return { start: async () => ({ ok: true }), stop() {} }; },
    });
    return { control, levels, start: () => control.startInput(mode), send: bands => feed(bands) };
  };
  const drive = async mode => {
    const run = make(mode);
    await run.start();
    clock = 0;
    for (let i = 0; i < 30 * 8; i += 1) {
      clock = i * (1000 / 30);
      const phase = ((clock / 1000) % 0.5) / 0.5;
      run.send({ bass: 0.15 + 0.7 * Math.exp(-14 * phase), mid: 0.2, hi: 0.1 });
    }
    return run;
  };
  const mic = await drive('mic');
  assert.ok(mic.control.getBeat().hits > 8, 'hears the beat off the microphone');
  assert.ok(mic.control.getBeat().bpm >= 115 && mic.control.getBeat().bpm <= 125);
  const drift = await drive('drift');
  assert.equal(drift.control.getBeat().hits, 0);
  mic.control.stop();
  assert.equal(mic.control.getBeat().hits, 0, 'stopping clears the beat');
});
