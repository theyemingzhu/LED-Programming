import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelOfSamples, openStageMic } from './stageMic.js';
import { MIC_REFUSED_MESSAGE, MIC_UNAVAILABLE_MESSAGE } from './liveAudioBands.js';

const sine = rms => Float32Array.from({ length: 2048 }, (_, i) => rms * Math.SQRT2 * Math.sin((i * Math.PI * 2 * 10) / 2048));

test('silence is 0, ordinary speech is about 0.3 to 0.6, and loud sound stops at 1', () => {
  assert.equal(levelOfSamples(new Float32Array(2048)), 0);
  assert.equal(levelOfSamples([]), 0);
  assert.ok(Math.abs(levelOfSamples(sine(0.06)) - 0.3) < 0.01);
  assert.ok(Math.abs(levelOfSamples(sine(0.12)) - 0.6) < 0.01);
  assert.equal(levelOfSamples(sine(0.5)), 1);
});

test('it reads the analyser and stop releases the track and the context', async () => {
  const log = [];
  const track = { stop: () => log.push('track') };
  class Context {
    sampleRate = 48000;
    createMediaStreamSource() { return { connect() {}, disconnect: () => log.push('source') }; }
    createAnalyser() { return { getFloatTimeDomainData: out => out.set(sine(0.1)) }; }
    close() { log.push('closed'); return Promise.resolve(); }
  }
  const mic = await openStageMic({ getUserMedia: async () => ({ getTracks: () => [track] }), AudioContextCtor: Context });
  assert.equal(mic.ok, true);
  const heard = mic.read();
  assert.equal(heard.sampleRate, 48000);
  assert.ok(Math.abs(heard.level - 0.5) < 0.01);
  mic.stop();
  assert.deepEqual(log, ['source', 'track', 'closed']);
  assert.equal(mic.read(), null);
});

test('a refusal is a plain sentence and leaves no context open', async () => {
  let closed = 0;
  class Context { close() { closed += 1; return Promise.resolve(); } }
  const refused = await openStageMic({ getUserMedia: async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); }, AudioContextCtor: Context });
  assert.deepEqual([refused.ok, refused.message], [false, MIC_REFUSED_MESSAGE]);
  assert.equal(closed, 1);
  const none = await openStageMic({ getUserMedia: undefined, AudioContextCtor: Context });
  assert.equal(none.message, MIC_UNAVAILABLE_MESSAGE);
});
