import test from 'node:test';
import assert from 'node:assert/strict';
import { getSharedCardLink, reduceCardLink } from './cardLink.js';
import { canControlCard, controllerForCommand, observeCardController, requestCardControl } from './cardController.js';
import { prepareEditorSave } from './editorControl.js';

test('a comp save in progress accepts this window’s verified layout backup, never a new controller or installation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = 'lw-112233445566';
  const before = {
    host: 'lightweaver.local', state: 'connected-direct', transport: 'direct', operationGeneration: 2, disconnectGeneration: 0,
    card: { id }, expectedCard: { id, pickerSelectionId: 'pick' }, validatedBootId: 'boot-1',
    readiness: { cardId: id, bootId: 'boot-1', buildId: 'build', projectId: 'wings', projectFingerprint: 'before',
      projectRevision: 1, projectHead: 'before', capabilities: { controllerLease: 1 },
      controller: { active: false, busy: false, generation: 0 } },
  };
  let current = before;
  t.mock.method(getSharedCardLink(), 'getState', () => current);
  assert.equal(await prepareEditorSave(current, true), null, 'a timer cannot claim an idle card');
  const own = { active: true, busy: false, generation: 1, expiresInMs: 15000 };
  const claim = await requestCardControl(before, { screen: 'Layout', editor: true,
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, cardId: id, bootId: 'boot-1', controller: own }) }),
  });
  assert.equal(claim.ok, true);
  current = { ...before, readiness: { ...before.readiness, controller: own } };
  observeCardController(current);
  const stillOurs = await prepareEditorSave(current);
  assert.equal(stillOurs(), true);
  const copy = { ...current.readiness, host: current.host, operationGeneration: current.operationGeneration,
    disconnectGeneration: 0, verifiedHead: 'a'.repeat(64) };
  const commit = await controllerForCommand(current, '/api/projects/commit');
  commit.accepted({ expectedHead: copy.projectHead, contentHash: copy.verifiedHead });
  const verified = reduceCardLink(current, { type: 'layout-backup-verified', copy });
  current = verified;
  observeCardController(current);
  assert.equal(canControlCard(current), true);
  assert.equal(stillOurs(), true, 'only the card copy changed while recording the overlay');
  assert.equal((await prepareEditorSave(before, true))(), true, 'the same grant remains valid after a verified backup');
  for (const change of [{ layoutBackup: null }, { host: 'other.local' }, { operationGeneration: 3 },
    { disconnectGeneration: 1 }, { expectedCard: { id, pickerSelectionId: 'new pick' } },
    { card: { id: 'lw-112233445577' } }, { state: 'revalidating' },
    ...[{ projectId: 'elsewhere' }, { projectRevision: 2 }, { projectFingerprint: 'changed' }, { bootId: 'boot-2' },
      { projectHead: 'b'.repeat(64) }, { buildId: 'different' }].map(status => ({ readiness: { ...verified.readiness, ...status } }))]) {
    current = { ...verified, ...change };
    assert.equal(stillOurs(), false, JSON.stringify(change));
  }
  current = { ...verified, readiness: { ...verified.readiness, controller: { ...own, generation: 2 } } };
  observeCardController(current);
  assert.equal(stillOurs(), false);
  assert.equal(await prepareEditorSave(current, true), null, 'a timer cannot reclaim control');
});
