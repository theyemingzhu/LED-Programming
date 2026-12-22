import test from 'node:test';
import assert from 'node:assert/strict';
import { SHAPE_STORE_KEY, findPlayerShape, rememberPlayerShape } from './playerShape.js';

const memory = (seed = {}) => {
  const items = new Map(Object.entries(seed));
  return { getItem: key => (items.has(key) ? items.get(key) : null), setItem: (key, value) => items.set(key, String(value)) };
};
const project = (id = 'My Piece') => ({ id, layout: { strips: [{ id: 's1', pixels: Array.from({ length: 80 }, (_, i) => ({ x: i, y: i % 7 })) }] } });

test('a loaded version is remembered for its card and only for that project', () => {
  const storage = memory();
  assert.equal(rememberPlayerShape('lw-a', project(), storage), true);
  const shape = findPlayerShape({ cardId: 'lw-a', projectId: 'my-piece', storage });
  assert.equal(shape.points.length, 48);
  assert.ok(shape.hash);
  assert.equal(findPlayerShape({ cardId: 'lw-a', projectId: 'another', storage }), null);
  assert.equal(findPlayerShape({ cardId: 'lw-b', projectId: 'my-piece', storage }), null);
  assert.equal(findPlayerShape({ cardId: 'lw-a', projectId: '', storage }), null);
});

test('a project Studio saved on this phone gives the shape', () => {
  for (const seed of [
    { lw_autosave_v3: JSON.stringify(project()) },
    { lw_project_library_v1: JSON.stringify({ records: [{ project: project() }] }) },
  ]) assert.ok(findPlayerShape({ cardId: 'lw-a', projectId: 'my-piece', storage: memory(seed) }));
});

test('no drawn lights or unreadable storage means no shape', () => {
  assert.equal(rememberPlayerShape('lw-a', { id: 'x', layout: { strips: [] } }, memory()), false);
  assert.equal(findPlayerShape({ cardId: 'lw-a', projectId: 'x', storage: memory({ [SHAPE_STORE_KEY]: '{bad', lw_autosave_v3: 'null' }) }), null);
});
