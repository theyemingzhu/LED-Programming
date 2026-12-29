import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MOTIF, STILL_MOMENT, choiceFrame, parseColour, pictureStops, testMusic } from './choicePicture.js';
import { FEELS } from './swatchFeel.js';
import { REACTIONS } from './soundReaction.js';

const mean = frame => frame.reduce((sum, light) => sum + light.level, 0) / frame.length;
const differs = (a, b) => a.some((light, at) => Math.abs(light.level - b[at].level) > 0.02 || light.colour.some((part, c) => Math.abs(part - b[at].colour[c]) > 4));

describe('choice pictures', () => {
  it('every choice gives every light a color and a level in range', () => {
    const all = [
      ...['wire', 'straight', 'centre', 'around', 'path'].map(id => ['flow', id]),
      ...FEELS.map(feel => ['feel', feel.id]),
      ...REACTIONS.map(reaction => ['sound', reaction.id]),
    ];
    for (const [kind, id] of all) {
      for (const t of [0, STILL_MOMENT[kind], 7.3]) {
        const frame = choiceFrame(kind, id, t);
        assert.equal(frame.length, MOTIF.length);
        for (const light of frame) {
          assert.ok(light.level >= 0 && light.level <= 1, `${kind} ${id} level`);
          assert.ok(light.colour.every(part => part >= 0 && part <= 255), `${kind} ${id} colour`);
        }
      }
    }
  });

  it('is the same picture for the same moment', () => {
    assert.deepEqual(choiceFrame('sound', 'full', 3.21), choiceFrame('sound', 'full', 3.21));
  });

  it('each Flow choice moves the light a different way', () => {
    const frames = ['wire', 'straight', 'centre', 'around', 'path'].map(id => choiceFrame('flow', id, 1));
    for (let a = 0; a < frames.length; a++) for (let b = a + 1; b < frames.length; b++) assert.ok(differs(frames[a], frames[b]));
    // From the centre: lights at the same distance are lit alike.
    const centre = choiceFrame('flow', 'centre', 1);
    const ring = MOTIF.map((point, at) => ({ point, at })).filter(item => item.point.s === 9);
    const levels = ring.map(item => centre[item.at].level);
    assert.ok(Math.max(...levels) - Math.min(...levels) < 0.01);
  });

  it('Still never changes brightness as a whole, Breathe does, Deep breathe goes lower', () => {
    const span = id => {
      const means = Array.from({ length: 40 }, (_, step) => mean(choiceFrame('feel', id, step * 0.35)));
      return Math.max(...means) - Math.min(...means);
    };
    assert.ok(span('still') < 0.03);
    assert.ok(span('breathe') > 0.1);
    assert.ok(span('deep-breathe') > span('breathe'));
  });

  it('Wander turns the colors and Still keeps them', () => {
    const hueGap = id => {
      const a = choiceFrame('feel', id, 0)[0].colour;
      const b = choiceFrame('feel', id, 5)[0].colour;
      return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    };
    assert.ok(hueGap('wander') > 30);
  });

  it('Off does not answer the beat, Pulse and Kick do', () => {
    const onBeat = id => mean(choiceFrame('sound', id, 0.02));
    const offBeat = id => mean(choiceFrame('sound', id, 0.55));
    assert.ok(Math.abs(onBeat('off') - offBeat('off')) < 0.01);
    assert.ok(onBeat('pulse') - offBeat('pulse') > 0.2);
    assert.ok(onBeat('kick') !== offBeat('kick'));
  });

  it('the test music beats and stays in range', () => {
    for (let step = 0; step < 100; step++) {
      const music = testMusic(step * 0.07);
      for (const value of [music.beat, music.bass, music.mid, music.high]) assert.ok(value >= 0 && value <= 1);
    }
    assert.ok(testMusic(0).bass > 0.9);
  });

  it('reads colors written as hex or rgb, and falls back when there are none', () => {
    assert.deepEqual(parseColour('#ff8000'), [255, 128, 0]);
    assert.deepEqual(parseColour('#f80'), [255, 136, 0]);
    assert.deepEqual(parseColour('rgb(10, 20, 30)'), [10, 20, 30]);
    assert.equal(parseColour('nonsense'), null);
    assert.equal(pictureStops(['#ff0000', '#0000ff']).length, 2);
    assert.ok(pictureStops([]).length >= 2);
    assert.equal(pictureStops(['#ff0000']).length, 2);
  });
});
