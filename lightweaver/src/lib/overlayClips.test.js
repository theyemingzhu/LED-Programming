import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_STORED_CLIPS, clipId, clipLibrary, clipName, clipsInProject, createClipStore } from './overlayClips.js';
import { buildOverlayMedia } from './overlayMedia.js';
import { overlayPicturePixels } from './overlayPicture.js';
import { normalizePlacedLook } from './placedLook.js';
import { clipTileSwatches, isPlacedSwatchOn, loopTileSwatches, placedLookFromSwatch } from './placedSwatches.js';

const clip = (name, rgb) => buildOverlayMedia({ name, width: 2, height: 2, delays: [100], frames: [Uint8Array.from({ length: 12 }, (_, i) => rgb[i % 3])] });
const brown = clip('wood.grain.mp4', [139, 90, 43]);
const blue = clip('sea.gif', [0, 60, 200]);
const memoryRows = () => {
  const rows = new Map();
  return { rows, list: async () => [...rows.values()], put: async row => { rows.set(row.id, row); }, remove: async id => { rows.delete(id); } };
};

test('the same frames are one clip, whatever the file is called', () => {
  assert.equal(clipId(brown), clipId({ ...brown, name: 'other.mp4' }));
  assert.notEqual(clipId(brown), clipId(blue));
  assert.equal(clipName(brown), 'wood.grain');
  assert.equal(clipName({}), 'Clip');
});

test('clips are kept in the browser, newest first, and come back on the next visit', async () => {
  const disk = memoryRows();
  let time = 0;
  const store = createClipStore({ rows: disk, now: () => (time += 1) });
  await store.add(brown);
  await store.add(blue);
  await store.add(brown); // added again: moves to the front, still once
  assert.deepEqual(store.getClips().map(item => item.media.name), ['wood.grain.mp4', 'sea.gif']);
  const next = createClipStore({ rows: disk });
  await next.load();
  assert.equal(next.getClips().length, 2);
  await next.remove(clipId(blue));
  assert.equal(disk.rows.size, 1);
});

test('the oldest clip makes room, and a browser that keeps nothing still works', async () => {
  const disk = memoryRows();
  let time = 0;
  const store = createClipStore({ rows: disk, now: () => (time += 1) });
  for (let i = 0; i <= MAX_STORED_CLIPS; i += 1) await store.add(clip(`${i}.gif`, [i, 0, 0]));
  assert.equal(store.getClips().length, MAX_STORED_CLIPS);
  assert.equal(disk.rows.size, MAX_STORED_CLIPS);
  assert.equal(disk.rows.has(clipId(clip('0.gif', [0, 0, 0]))), false);
  const broken = { list: async () => { throw new Error('no'); }, put: async () => { throw new Error('full'); }, remove: async () => { throw new Error('no'); } };
  const visit = createClipStore({ rows: broken });
  await visit.load();
  await visit.add(brown);
  assert.equal(visit.getClips().length, 1);
});

test('a clip the project uses is listed even when this browser never loaded it', () => {
  const groupings = { groupings: [{ id: 'g1', overlays: [
    { id: 'o1', picture: normalizePlacedLook({ mode: 'media', media: brown }) },
    { id: 'o2', picture: normalizePlacedLook({ mode: 'media', media: brown }) },
    { id: 'o3', picture: normalizePlacedLook({ mode: 'rings' }) },
  ] }] };
  const inProject = clipsInProject(groupings);
  assert.equal(inProject.length, 1);
  const list = clipLibrary([{ id: clipId(blue), media: blue, addedAt: 1 }], inProject);
  assert.deepEqual(list.map(item => [clipName(item.media), item.used]), [['sea', false], ['wood.grain', true]]);
});

test('a video tile changes only the picture: the frame stays, and its tile reads as on', () => {
  const [tile] = clipTileSwatches([{ id: clipId(brown), media: brown }]);
  const frame = { x: 5, y: 6, halfWidth: 7, halfHeight: 8, turn: 9 };
  const now = placedLookFromSwatch(normalizePlacedLook({ mode: 'loop', loop: 'fire', frame }), tile);
  assert.equal(now.mode, 'media');
  assert.deepEqual(now.frame, frame);
  assert.equal(isPlacedSwatchOn(now, tile), true);
  const fire = loopTileSwatches().find(item => item.id === 'loop-fire');
  assert.equal(isPlacedSwatchOn(now, fire), false);
  assert.equal(isPlacedSwatchOn(placedLookFromSwatch(now, fire), fire), true);
});

test('the picture behind the strips is the video itself, with its colour tones', () => {
  const picture = normalizePlacedLook({ mode: 'media', media: brown });
  const plain = overlayPicturePixels(picture, { width: 4, height: 2 });
  assert.deepEqual([...plain.data.slice(0, 4)], [139, 90, 43, 255]);
  const darker = overlayPicturePixels(picture, { width: 4, height: 2, effects: { bright: -0.5 } });
  assert.ok(darker.data[0] < 139);
});
