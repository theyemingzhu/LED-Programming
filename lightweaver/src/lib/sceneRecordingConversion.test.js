import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSceneRecordings, sceneRecordingStatus, scenesNeedingRecording } from './sceneRecordingConversion.js';

const scene = (id, holdMs = 3000) => ({
  format: 'lightweaver-expression-scene', version: 1, id, name: `Scene ${id}`,
  defaults: {
    pattern: { rendererId: 'aurora', speed: 1 },
    color: { kind: 'card-controls', hueShift: 0, customHue: 32, customSaturation: 230, customBreathe: false,
      breatheLowerPct: 85, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false },
    intensity: { brightness: 0.8 },
  },
  steps: [{ id: 'a', label: 'A', holdMs, transitionFromPrevious: { mode: 'cut', durationMs: 0 }, assignments: [] }],
  loop: { mode: 'repeat' },
});
const asset = (id, payload) => ({
  id, label: id, source: { kind: 'expression-scene', payload },
  manifest: { lwseqSha256: 'a'.repeat(64) }, mediaRef: { kind: 'indexeddb-sha256', sha256: 'a'.repeat(64) },
});

test('a scene with a recording of exactly itself needs nothing; an edited one is recorded again', () => {
  const scenes = { scenes: [scene('one'), scene('two'), scene('three')] };
  const controller = { sequenceAssets: [asset('rec-one', scene('one')), asset('rec-two', scene('two', 9000))] };
  const status = sceneRecordingStatus(scenes, controller);
  assert.deepEqual(status.map(item => [item.id, item.state, item.assetId]), [
    ['one', 'recorded', 'rec-one'], ['two', 'changed', 'rec-two'], ['three', 'new', null],
  ]);
  assert.deepEqual(scenesNeedingRecording(scenes, controller).map(item => item.id), ['two', 'three']);
  assert.deepEqual(scenesNeedingRecording(null, controller), []);
});

test('recordings join the project and each gets one Moment at the end', () => {
  const prev = {
    sequenceAssets: [asset('old', scene('x'))],
    playlist: [{ id: 'p1', type: 'pattern', patternId: 'fire' }, { id: 'rec-a', type: 'pattern', patternId: 'ocean' }],
  };
  const recorded = { sequenceAssets: [asset('rec-a', scene('a')), asset('rec-b', scene('b')), asset('old', scene('x'))] };
  const { controller, added } = mergeSceneRecordings(prev, recorded, ['rec-a', 'rec-b']);
  assert.equal(added, 2);
  assert.deepEqual(controller.sequenceAssets.map(item => item.id), ['rec-a', 'rec-b', 'old']);
  assert.deepEqual(controller.playlist.map(item => [item.id, item.type, item.sequenceAssetId]), [
    ['p1', 'pattern', undefined], ['rec-a', 'pattern', undefined],
    ['rec-a-2', 'sequence', 'rec-a'], ['rec-b', 'sequence', 'rec-b'],
  ]);
  // Recording again replaces the media in place and adds no second Moment.
  const again = mergeSceneRecordings(controller, recorded, ['rec-b']);
  assert.equal(again.added, 0);
  assert.equal(again.controller.playlist.length, 4);
});
