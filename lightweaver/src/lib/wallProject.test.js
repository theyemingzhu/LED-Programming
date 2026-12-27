import assert from 'node:assert/strict';
import test from 'node:test';
import { readWallProject } from './wallProject.js';

const art = { id: 'a-tree', projectId: 'c-tree', cardId: 'lw-40402bad4f7c' };
const drawing = { id: 'p-tree', layout: { strips: [{ id: 1, pixels: [{ x: 1, y: 1 }] }] } };
const project = { id: 'c-tree', embeddedProjectId: drawing.id, revision: 4 };
const read = (result, permissions = {}) => readWallProject(art, { active: [project], allowed: true,
  client: { readProject: async () => result }, ...permissions });

test('an unpublished assigned wall piece previews only its verified active project, without opening or sending it', async () => {
  const saved = { ...project, document: drawing };
  assert.equal(await read(saved), drawing);
  for (const change of [{ id: 'c-other' }, { revision: 5 }, { document: { id: 'p-other' } }]) {
    assert.equal(await read({ ...saved, ...change }), null);
  }
  for (const change of [{ allowed: false }, { active: [] }, { active: [{ ...project, id: 'other' }] }]) {
    let requested = false;
    const client = { readProject: () => { requested = true; return saved; } };
    assert.equal(await readWallProject(art, { active: [project], allowed: true, ...change, client }), null);
    assert.equal(requested, false);
  }
});

test('published previews never substitute a private draft when the published read fails, changes, or is denied', async () => {
  const published = { ...art, publishedRevision: 2 };
  let privateReads = 0;
  const options = { active: [project], allowed: true, client: {
    readProject: () => { privateReads++; },
    readPublishedArtwork: async () => { throw new Error('Access denied'); },
  } };
  assert.equal(await readWallProject(published, options), null);
  options.client.readPublishedArtwork = async () => ({ artwork: { ...published, publishedRevision: 3 }, project: drawing });
  assert.equal(await readWallProject(published, options), null);
  options.client.readPublishedArtwork = async () => ({ artwork: published, project: drawing });
  assert.equal(await readWallProject(published, { ...options, allowed: false }), drawing);
  assert.equal(privateReads, 0);
});

test('a late drawing from an earlier assignment cannot render on the current wall', async () => {
  let permitted = true;
  const response = readWallProject(art, { active: [project], allowed: true, current: () => permitted,
    client: { readProject: async () => ({ ...project, document: drawing }) } });
  permitted = false;
  assert.equal(await response, null);
});
