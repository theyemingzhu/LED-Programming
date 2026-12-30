import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getSharedCardLink, reduceCardLink } from './cardLink.js';
import { canControlCard, controllerForCommand, getCardController, observeCardController, requestCardControl } from './cardController.js';
import { getLightsDirector } from './lightsDirector.js';
import { hasEditorInput, noteEditorRename, prepareEditorSave, registerEditorInput, takeEditorRename } from './editorControl.js';

test('only a current editor tab can receive trusted Undo and Redo after switching pages', t => {
  const id = 'lw-112233445567';
  const target = { card: { id }, readiness: { cardId: id, bootId: 'first', projectId: 'wings' } };
  t.mock.method(getSharedCardLink(), 'getState', () => target);
  const director = getLightsDirector();
  const previous = director.getFrontScreen();
  const doc = globalThis.document;
  const listeners = new Map();
  const tab = { dataset: { editorTab: 'layout' } };
  let dialog = false;
  globalThis.document = { activeElement: tab, hidden: false, querySelector: () => dialog,
    addEventListener(key, fn) { listeners.set(key, fn); }, removeEventListener() {} };
  director.setFrontScreen('layout');
  const clear = registerEditorInput('layout');
  t.after(() => {
    clear();
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
    director.setFrontScreen(previous);
  });
  const input = () => hasEditorInput(id, 'wings', 'layout');
  const press = (props = {}) => {
    listeners.get('keydown')({ type: 'keydown', target: tab, key: 'z', ctrlKey: true, isTrusted: true, ...props });
    return input();
  };
  listeners.get('click')({ type: 'click', isTrusted: true, target: tab });
  assert.equal(input(), false, 'passive page visit');
  for (const props of [{ isTrusted: false }, { key: 'a' }, { ctrlKey: false }, { altKey: true },
    { defaultPrevented: true }, { isComposing: true }, { target: { ...tab } }]) assert.equal(press(props), false);
  dialog = true;
  assert.equal(press(), false);
  dialog = false;
  director.setFrontScreen('pattern');
  assert.equal(press(), false);
  director.setFrontScreen('layout');
  assert.equal(press(), true);
  assert.equal(hasEditorInput(id, 'other', 'layout'), false);
  target.readiness.bootId = 'second';
  assert.equal(input(), false, 'an old shortcut must not survive a restart');
  assert.equal(press({ key: 'y', ctrlKey: false, metaKey: true }), true);
});

test('a committed top-bar rename counts once under an existing editor grant and cannot start one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = 'lw-112233445567';
  const target = {
    host: 'lightweaver.local', state: 'connected-direct', card: { id }, validatedBootId: 'boot',
    readiness: { cardId: id, bootId: 'boot', projectId: 'wings', capabilities: { controllerLease: 1 },
      controller: { active: false, busy: false, generation: 0 } },
  };
  t.mock.method(getSharedCardLink(), 'getState', () => target);
  const director = getLightsDirector();
  const before = director.getFrontScreen();
  director.setFrontScreen('layout');
  t.after(() => director.setFrontScreen(before));
  observeCardController(target);
  const source = readFileSync(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  const rename = source.slice(source.indexOf('  const commitRename ='), source.indexOf('  const action = ({ label, title, icon'));
  const commit = (cancel = false, nameDraft = 'Changed') => {
    const deps = { nameDraft, projectName: 'First', setNameDraft() {}, nameSettledRef: { current: false },
      onRenameProject() {}, noteEditorRename };
    // Enter commits before blur, Escape cancels before blur.
    new Function(...Object.keys(deps), rename + (cancel ? 'cancelRename();' : '') + 'commitRename({ isTrusted: true });')(...Object.values(deps));
  };
  const take = (name = 'Changed') => takeEditorRename(id, 'wings', 'layout', name);
  commit();
  assert.equal(take(), null);
  assert.equal(getCardController(id).state, 'free');
  const own = { active: true, busy: false, generation: 1, expiresInMs: 15000 };
  await requestCardControl(target, { editor: true, screen: 'Layout',
    fetchImpl: async () => Response.json({ ok: true, cardId: id, bootId: 'boot', controller: own }) });
  const generation = getCardController(id).generation;
  commit();
  assert.equal(hasEditorInput(id, 'wings', 'layout'), false, 'a rename cannot start a light test');
  assert.equal(takeEditorRename(id, 'other', 'layout', 'Changed'), null);
  assert.equal(takeEditorRename('lw-112233445566', 'wings', 'layout', 'Changed'), null);
  assert.equal(take(), generation);
  assert.equal(take(), null);
  commit(true);
  assert.equal(take(), null);
  commit(false, 'First');
  assert.equal(take('First'), null);
  noteEditorRename({ isTrusted: false }, 'Changed');
  assert.equal(take(), null);
  director.setFrontScreen('pattern');
  commit();
  assert.equal(take(), null);
  assert.equal(takeEditorRename(id, 'wings', 'pattern', 'Changed'), generation);
  director.setFrontScreen('layout');
  commit();
  assert.equal(take('Other'), null);
  observeCardController({ ...target, readiness: { ...target.readiness, controller: { ...own, generation: 2 } } });
  assert.equal(take(), null, 'another window took control');
});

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
