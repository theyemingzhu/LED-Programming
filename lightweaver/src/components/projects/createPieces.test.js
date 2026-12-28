import assert from 'node:assert/strict';
import test from 'node:test';
import { createPiecesInOrder } from './createPieces.js';

test('each artwork in a batch saves its own project ID', async () => {
  const made = [];
  const library = { createArtwork(row) { made.push(row); return { ok: true }; } };
  const pieces = [{ name: 'Tree', position: 0, projectId: 'tree' }, { name: 'Mandala', position: 1, projectId: 'mandala' }];
  await createPiecesInOrder(library, { placeId: 'studio', pieces });
  assert.deepEqual(made.map(row => row.projectId), ['tree', 'mandala']);
});

test('a missing assignment blocks the whole batch before its first write', async () => {
  const made = [];
  const library = { createArtwork(row) { made.push(row); return { ok: true }; } };
  const pieces = [{ name: 'Tree', position: 0, projectId: 'tree' }, { name: 'Mandala', position: 1, projectId: '' }];
  const result = await createPiecesInOrder(library, { placeId: 'studio', pieces });
  assert.equal(result.ok, false);
  assert.equal(result.failed, 'Mandala');
  assert.deepEqual(made, []);
});
