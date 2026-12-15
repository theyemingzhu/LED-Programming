import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  currentSoundLevels, pushSoundLevels, resetSoundStore, sampleSound, setSoundSource, soundSourceInfo, subscribeSoundSource,
} from './soundLevelStore.js';
import { testSoundLevels } from './soundReaction.js';

beforeEach(() => resetSoundStore());

describe('sound level store', () => {
  it('rests with no source', () => {
    sampleSound(0);
    const out = sampleSound(500);
    assert.equal(out.presence, 0);
    assert.deepEqual(out.levels, { bass: 0, mid: 0, hi: 0 });
    assert.deepEqual(soundSourceInfo(), { kind: null, testKind: null });
  });
  it('plays the test sound itself and reports it for a meter', () => {
    setSoundSource({ kind: 'test', testKind: 'beat' });
    sampleSound(0);
    const out = sampleSound(100);
    assert.deepEqual(out.levels, testSoundLevels('beat', 0.1));
    assert.deepEqual(currentSoundLevels(), out.levels);
    assert.ok((out.presence) > (0));
  });
  it('ticks once per distinct time', () => {
    setSoundSource({ kind: 'test', testKind: 'music' });
    sampleSound(0);
    const a = sampleSound(100);
    assert.equal(sampleSound(100), a);
    assert.ok((sampleSound(200).presence) > (a.presence));
  });
  it('follows the microphone levels', () => {
    setSoundSource({ kind: 'mic' });
    pushSoundLevels({ bass: 0.8, mid: 0.1, hi: 0 });
    sampleSound(0);
    const out = sampleSound(60);
    assert.equal(out.levels.bass, 0.8);
    assert.ok((out.quick[0]) > (0.4));
    setSoundSource({ kind: null });
    assert.deepEqual(sampleSound(120).levels, { bass: 0, mid: 0, hi: 0 });
  });
  it('tells listeners when the source changes, not when it stays', () => {
    const seen = [];
    const off = subscribeSoundSource(info => seen.push(info));
    setSoundSource({ kind: 'test', testKind: 'room' });
    setSoundSource({ kind: 'test', testKind: 'room' });
    setSoundSource({ kind: 'mic' });
    off();
    setSoundSource({ kind: null });
    assert.deepEqual(seen, [{ kind: 'test', testKind: 'room' }, { kind: 'mic', testKind: null }]);
  });
});
