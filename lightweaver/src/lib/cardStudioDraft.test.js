import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmCardStudioDraft, readCardStudioDraft, writeCardStudioDraft } from './cardStudioDraft.js';
import { createDefaultProject } from './projectModel.js';

test('card draft recovery is scoped to a tab, card, project and verified repository head', () => {
  const previousStorage = globalThis.sessionStorage;
  const memory = new Map();
  globalThis.sessionStorage = {
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: key => memory.delete(key),
  };
  try {
    const cardId = 'lw-a1b2c3d4e5f6';
    const project = createDefaultProject();
    const previous = { projectId: project.id, contentHash: 'a'.repeat(64) };
    const verified = { ...previous, contentHash: 'b'.repeat(64) };
    const edited = { ...project, name: 'Newer draft in this tab' };
    assert.equal(writeCardStudioDraft(cardId, previous, project), true);
    assert.equal(readCardStudioDraft('lw-111111111111'), null);
    assert.equal(writeCardStudioDraft(cardId, { ...previous, projectId: 'other-project' }, edited), false);
    assert.equal(readCardStudioDraft(cardId).baseHead, previous.contentHash);

    assert.equal(writeCardStudioDraft(cardId, previous, edited), true);
    confirmCardStudioDraft(cardId, verified, verified, project);
    assert.equal(readCardStudioDraft(cardId).baseHead, previous.contentHash, 'an unrelated acknowledgement cannot advance the draft');
    confirmCardStudioDraft(cardId, previous, verified, project);
    assert.equal(readCardStudioDraft(cardId).baseHead, verified.contentHash, 'newer edits follow this tab’s verified save');
    assert.equal(readCardStudioDraft(cardId).project.name, edited.name);
    confirmCardStudioDraft(cardId, verified, verified, edited);
    assert.equal(readCardStudioDraft(cardId), null);
  } finally {
    if (previousStorage) globalThis.sessionStorage = previousStorage;
    else delete globalThis.sessionStorage;
  }
});
