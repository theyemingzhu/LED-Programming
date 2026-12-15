import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIENT_LISTEN_HELP, cardTakesPlayerSound, createClientListening } from './clientSound.js';

test('today\'s cards never take sound from the player page', () => {
  assert.equal(cardTakesPlayerSound({ soundLevels: 1 }), false);
  assert.equal(cardTakesPlayerSound({ clientSoundLevels: 1 }), false);
  assert.equal(cardTakesPlayerSound(null), false);
  assert.equal(cardTakesPlayerSound({ soundLevels: 1, clientSoundLevels: 1 }), true);
});

test('the help sentence is plain', () => {
  assert.equal(CLIENT_LISTEN_HELP, 'The lights follow the room while this page stays open.');
});

function rig({ result = { ok: true }, wake = true } = {}) {
  const log = { pumped: [], meter: [], locks: 0, released: 0, engine: null, pump: null };
  const listening = createClientListening({
    transport: 'bridge',
    send: async () => {},
    createEngine: options => {
      log.engine = { options, stopped: 0, start: async () => result, stop() { this.stopped += 1; } };
      return log.engine;
    },
    createPump: () => {
      log.pump = { started: 0, stopped: 0, push: bands => log.pumped.push(bands), start() { this.started += 1; }, stop() { this.stopped += 1; } };
      return log.pump;
    },
    requestWakeLock: async () => { if (!wake) throw new Error('no'); log.locks += 1; return { release: async () => { log.released += 1; } }; },
    onMeter: bands => log.meter.push(bands),
  });
  return { listening, log };
}

test('listening starts the pump, keeps the screen awake, and feeds the meter', async () => {
  const { listening, log } = rig();
  assert.deepEqual(await listening.start(), { ok: true });
  assert.equal(log.pump.started, 1);
  assert.equal(log.locks, 1);
  log.engine.options.onBands({ bass: 0.4, mid: 0.1, hi: 0.2, energy: 0.3 });
  assert.equal(log.pumped.length, 1);
  assert.equal(log.meter[0].bass, 0.4);
  assert.equal(listening.running, true);
});

test('stopping releases the microphone, the pump and the screen lock', async () => {
  const { listening, log } = rig();
  await listening.start();
  listening.stop();
  assert.equal(log.engine.stopped, 1);
  assert.equal(log.pump.stopped, 1);
  await Promise.resolve();
  assert.equal(log.released, 1);
  assert.equal(listening.running, false);
  assert.deepEqual(log.meter.at(-1), { bass: 0, mid: 0, hi: 0 });
});

test('a refused microphone gives the engine sentence and sends nothing', async () => {
  const { listening, log } = rig({ result: { ok: false, message: "Studio can't hear: the microphone was not allowed." } });
  assert.deepEqual(await listening.start(), { ok: false, message: "Studio can't hear: the microphone was not allowed." });
  assert.equal(log.pump.started, 0);
  assert.equal(listening.running, false);
});

test('a screen that cannot be kept awake does not stop the listening', async () => {
  const { listening } = rig({ wake: false });
  assert.deepEqual(await listening.start(), { ok: true });
  assert.equal(listening.running, true);
});

test('a stop while the wake lock is on its way releases the lock when it arrives', async () => {
  let released = 0;
  let give;
  const listening = createClientListening({
    createEngine: () => ({ start: async () => ({ ok: true }), stop() {} }),
    send: async () => {},
    transport: 'http',
    createPump: () => ({ start() {}, stop() {}, push() {} }),
    requestWakeLock: () => new Promise(resolve => { give = resolve; }),
  });
  const started = listening.start();
  await new Promise(resolve => setTimeout(resolve, 0));
  listening.stop();
  give({ release: async () => { released += 1; } });
  const result = await started;
  assert.equal(result.ok, false);
  assert.equal(released, 1);
  assert.equal(listening.running, false);
});
