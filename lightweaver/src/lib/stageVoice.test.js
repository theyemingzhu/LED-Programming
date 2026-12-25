import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from './exploreGenerator.js';
import { normalizeMake } from './ownerMake.js';
import { detectPitch, voiceMake, voiceSentence, voiceTraits } from './stageVoice.js';

const sine = (hz, rate, loud = 0.5) => Float32Array.from({ length: 2048 }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / rate));
const frames = (count, at) => Array.from({ length: count }, (_, i) => at(i));

const lowHum = frames(120, i => ({ level: 0.4 + 0.01 * Math.sin(i / 5), pitchHz: 110 + Math.sin(i / 7) }));
const highHum = frames(120, i => ({ level: 0.65 + 0.01 * Math.sin(i / 5), pitchHz: 340 + 2 * Math.sin(i / 7) }));
// About 4 bursts a second, pitch jumping about.
const laugh = frames(120, i => ({ level: i % 7 < 3 ? 0.8 : 0.1, pitchHz: i % 7 < 3 ? [220, 320, 260, 380][Math.floor(i / 7) % 4] : null }));
const silence = frames(120, () => ({ level: 0.02, pitchHz: null }));

test('finds the pitch of a sine within 3 percent', () => {
  for (const rate of [44100, 48000]) {
    for (const hz of [110, 220, 440]) {
      const found = detectPitch(sine(hz, rate), rate);
      assert.ok(found && Math.abs(found - hz) / hz < 0.03, `${hz} at ${rate}: ${found}`);
    }
  }
});

test('silence and noise have no pitch', () => {
  const random = mulberry32(11);
  assert.equal(detectPitch(new Float32Array(2048), 48000), null);
  assert.equal(detectPitch(sine(220, 48000, 0.002), 48000), null);
  for (let n = 0; n < 5; n += 1) {
    assert.equal(detectPitch(Float32Array.from({ length: 2048 }, () => random() * 1.2 - 0.6), 48000), null);
  }
});

test('traits tell the voices apart', () => {
  const [low, high, fun, none] = [lowHum, highHum, laugh, silence].map(list => voiceTraits(list));
  assert.ok(low.heard && high.heard && fun.heard && !none.heard);
  assert.ok(low.pitch < 0.3 && high.pitch > 0.8);
  assert.ok(low.steadiness > 0.95 && high.steadiness > 0.95 && fun.steadiness < 0.4);
  assert.ok(high.brightness > low.brightness);
  assert.ok(low.liveliness < 0.05 && high.liveliness < 0.05);
  assert.equal(fun.liveliness, 1);
  assert.equal(voiceTraits([]).heard, false);
  assert.equal(voiceTraits(lowHum.slice(0, 20)).heard, false);
});

test('each voice makes its own calm look in the shape Make uses', () => {
  const [low, high, fun] = [lowHum, highHum, laugh].map(list => voiceMake(voiceTraits(list)));
  assert.equal(new Set([low, high, fun].map(make => JSON.stringify(make))).size, 3);
  assert.equal(low.movement, 'waves');
  assert.equal(fun.movement, 'sparkle');
  assert.ok(low.size > high.size);
  assert.ok(low.pace < fun.pace);
  assert.deepEqual(voiceMake(voiceTraits(lowHum)), low);
  for (const pitch of [0, 0.25, 0.5, 0.75, 1]) {
    for (const [steadiness, liveliness] of [[1, 0], [0, 0], [0, 1], [1, 1]]) {
      const make = voiceMake({ pitch, steadiness, liveliness, brightness: 0.5, heard: true });
      assert.deepEqual(normalizeMake(make), make);
      assert.ok(make.pace <= 66);
    }
  }
});

test('one plain sentence', () => {
  const say = list => voiceSentence(voiceTraits(list));
  assert.equal(say(lowHum), 'A low, steady voice: slow, deep waves.');
  assert.equal(say(highHum), 'A high, bright voice: fine shimmer.');
  assert.equal(say(laugh), 'A laugh: light that jumps.');
  assert.equal(say(silence), 'I could not hear you. Hold the button and hum for a few seconds.');
});
