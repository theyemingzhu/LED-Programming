import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryProjectFileStore, fileAccessSupported, fileEntryForProject, forgetProjectFile, listProjectFiles,
  pickAndWriteNewProjectFile, pickProjectFileToOpen, readRememberedProjectFile, rememberProjectFile,
  writeRememberedProjectFile, PROJECT_FILES_CHANGED_EVENT,
} from './projectFileHandles.js';

function fakeHandle(name, { permission = 'granted', grantOnRequest = true, id = name, fail = null } = {}) {
  const handle = {
    kind: 'file', name, id, written: '', permission,
    async queryPermission() { return handle.permission; },
    async requestPermission() { if (grantOnRequest) handle.permission = 'granted'; return handle.permission; },
    async isSameEntry(other) { return other?.id === handle.id; },
    async getFile() {
      if (fail) throw Object.assign(new Error('gone'), { name: fail });
      return { name, text: async () => handle.written };
    },
    async createWritable() {
      return { write: async text => { handle.written = text; }, close: async () => {} };
    },
  };
  return handle;
}

test('support needs both pickers and IndexedDB', () => {
  assert.equal(fileAccessSupported({ showSaveFilePicker() {}, showOpenFilePicker() {}, indexedDB: {} }), true);
  assert.equal(fileAccessSupported({ showSaveFilePicker() {}, indexedDB: {} }), false);
});

test('remembers, lists newest first, and forgets', async () => {
  const store = createMemoryProjectFileStore();
  const a = await rememberProjectFile(fakeHandle('a.lw.json'), { projectId: 'p1', projectName: 'A', savedAt: 100 }, { store });
  await rememberProjectFile(fakeHandle('b.lw.json'), { projectId: 'p2', projectName: 'B', openedAt: 200 }, { store });
  const list = await listProjectFiles({ store });
  assert.deepEqual(list.map(entry => entry.fileName), ['b.lw.json', 'a.lw.json']);
  assert.equal(list[0].handle, undefined, 'the handle stays private');
  assert.equal(list[1].projectName, 'A');
  await forgetProjectFile(a.key, { store });
  assert.deepEqual((await listProjectFiles({ store })).map(entry => entry.fileName), ['b.lw.json']);
});

test('the same file is one entry (isSameEntry), and a new save updates it', async () => {
  const store = createMemoryProjectFileStore();
  const first = await rememberProjectFile(fakeHandle('a.lw.json', { id: 'same' }), { projectId: 'p1', savedAt: 100 }, { store });
  const second = await rememberProjectFile(fakeHandle('renamed-view.lw.json', { id: 'same' }), { projectId: 'p1', openedAt: 300 }, { store });
  assert.equal(first.key, second.key);
  assert.equal(second.savedAt, 100);
  assert.equal(second.openedAt, 300);
  assert.equal((await listProjectFiles({ store })).length, 1);
  await rememberProjectFile(fakeHandle('a.lw.json', { id: 'other' }), { projectId: 'p1' }, { store });
  assert.equal((await listProjectFiles({ store })).length, 2);
});

test('without isSameEntry it dedupes by file name and project', async () => {
  const store = createMemoryProjectFileStore();
  const plain = name => ({ kind: 'file', name, getFile: async () => ({}) });
  await rememberProjectFile(plain('a.lw.json'), { projectId: 'p1' }, { store });
  await rememberProjectFile(plain('a.lw.json'), { projectId: 'p1' }, { store });
  await rememberProjectFile(plain('a.lw.json'), { projectId: 'p2' }, { store });
  assert.equal((await listProjectFiles({ store })).length, 2);
});

test('finds the most recent entry for a project', async () => {
  const store = createMemoryProjectFileStore();
  await rememberProjectFile(fakeHandle('old.lw.json'), { projectId: 'p1', savedAt: 100 }, { store });
  await rememberProjectFile(fakeHandle('new.lw.json'), { projectId: 'p1', openedAt: 500 }, { store });
  assert.equal((await fileEntryForProject('p1', { store })).fileName, 'new.lw.json');
  assert.equal(await fileEntryForProject('nope', { store }), null);
  assert.equal(await fileEntryForProject('', { store }), null);
});

test('reading asks permission and reports why it failed', async () => {
  const store = createMemoryProjectFileStore();
  const ok = fakeHandle('ok.lw.json', { permission: 'prompt' });
  ok.written = '{"a":1}';
  const entry = await rememberProjectFile(ok, { projectId: 'p1' }, { store });
  const read = await readRememberedProjectFile(entry.key, { store });
  assert.equal(read.ok, true);
  assert.equal(await read.file.text(), '{"a":1}');
  assert.equal(read.handle, ok);

  const denied = await rememberProjectFile(fakeHandle('no.lw.json', { permission: 'prompt', grantOnRequest: false }), { projectId: 'p2' }, { store });
  assert.deepEqual(await readRememberedProjectFile(denied.key, { store }), { ok: false, reason: 'denied' });

  const gone = await rememberProjectFile(fakeHandle('gone.lw.json', { fail: 'NotFoundError' }), { projectId: 'p3' }, { store });
  assert.equal((await readRememberedProjectFile(gone.key, { store })).reason, 'missing');

  const broken = await rememberProjectFile(fakeHandle('bad.lw.json', { fail: 'SomethingError' }), { projectId: 'p4' }, { store });
  const bad = await readRememberedProjectFile(broken.key, { store });
  assert.equal(bad.reason, 'error');
  assert.ok(bad.error);

  assert.deepEqual(await readRememberedProjectFile('unknown', { store }), { ok: false, reason: 'missing' });
});

test('a remembered handle re-used for another project cannot receive the old project', async () => {
  const store = createMemoryProjectFileStore();
  const handle = fakeHandle('copy.lw.json', { permission: 'prompt' });
  const entry = await rememberProjectFile(handle, { projectId: 'a' }, { store });
  const replacement = await rememberProjectFile(handle, { projectId: 'b' }, { store });
  assert.equal(entry.key, replacement.key);
  const result = await writeRememberedProjectFile(entry.key, 'old', { store, projectId: 'a' });
  assert.deepEqual(result, { ok: false, reason: 'changed' });
  assert.equal(handle.permission, 'prompt');
  assert.equal(handle.written, '');
});

test('a permission prompt cannot authorize a different file association', async () => {
  const store = createMemoryProjectFileStore();
  const handle = fakeHandle('copy.lw.json', { permission: 'prompt' });
  const entry = await rememberProjectFile(handle, { projectId: 'a' }, { store });
  handle.requestPermission = async () => {
    await rememberProjectFile(handle, { projectId: 'b' }, { store });
    return 'granted';
  };
  const result = await writeRememberedProjectFile(entry.key, 'old', { store, projectId: 'a' });
  assert.deepEqual(result, { ok: false, reason: 'changed' });
  assert.equal(handle.written, '');
});

test('writing asks for readwrite, writes, and updates savedAt', async () => {
  const store = createMemoryProjectFileStore();
  const handle = fakeHandle('w.lw.json', { permission: 'prompt' });
  const entry = await rememberProjectFile(handle, { projectId: 'p1', savedAt: 1 }, { store });
  const result = await writeRememberedProjectFile(entry.key, '{"x":2}', { store, projectId: 'p1' });
  assert.equal(result.ok, true);
  assert.equal(handle.written, '{"x":2}');
  assert.ok(result.entry.savedAt > 1);
  assert.equal((await fileEntryForProject('p1', { store })).savedAt, result.entry.savedAt);
  assert.equal((await writeRememberedProjectFile('unknown', 'x', { store })).reason, 'missing');
  const denied = await rememberProjectFile(fakeHandle('d.lw.json', { permission: 'prompt', grantOnRequest: false }), { projectId: 'p2' }, { store });
  assert.equal((await writeRememberedProjectFile(denied.key, 'x', { store })).reason, 'denied');
});

test('every change announces itself', async () => {
  const store = createMemoryProjectFileStore();
  let count = 0;
  const listener = () => { count += 1; };
  globalThis.addEventListener?.(PROJECT_FILES_CHANGED_EVENT, listener);
  const had = typeof globalThis.dispatchEvent === 'function';
  const entry = await rememberProjectFile(fakeHandle('e.lw.json'), { projectId: 'p1' }, { store });
  await writeRememberedProjectFile(entry.key, 'x', { store });
  await forgetProjectFile(entry.key, { store });
  globalThis.removeEventListener?.(PROJECT_FILES_CHANGED_EVENT, listener);
  if (had) assert.equal(count, 3);
});

test('save picker writes and remembers; cancel and unsupported are reasons', async () => {
  const store = createMemoryProjectFileStore();
  const handle = fakeHandle('picked.lw.json');
  let options = null;
  const win = { showSaveFilePicker: async opts => { options = opts; return handle; } };
  const result = await pickAndWriteNewProjectFile({
    suggestedName: 'piece.lw.json', text: '{"ok":true}', meta: { projectId: 'p1', projectName: 'Piece' }, win, store,
  });
  assert.equal(result.ok, true);
  assert.equal(handle.written, '{"ok":true}');
  assert.equal(result.fileName, 'picked.lw.json');
  assert.equal(result.fileName, result.entry.fileName);
  assert.equal(result.entry.projectName, 'Piece');
  assert.equal(options.suggestedName, 'piece.lw.json');
  assert.deepEqual(options.types[0].accept, { 'application/json': ['.lw.json'] });
  assert.equal((await fileEntryForProject('p1', { store })).key, result.entry.key);

  const cancel = await pickAndWriteNewProjectFile({
    text: 'x', win: { showSaveFilePicker: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } }, store,
  });
  assert.deepEqual(cancel, { ok: false, reason: 'cancelled', error: cancel.error });
  assert.equal((await pickAndWriteNewProjectFile({ text: 'x', win: {}, store })).reason, 'unsupported');
  const failing = { showSaveFilePicker: async () => ({ createWritable: async () => { throw new Error('disk'); } }) };
  assert.equal((await pickAndWriteNewProjectFile({ text: 'x', win: failing, store })).reason, 'error');
});

test('a save receipt uses the picked name even when remembering fails, or the suggestion if unnamed', async () => {
  const save = (name, store) => pickAndWriteNewProjectFile({
    suggestedName: 'suggestion.lw.json',
    win: { showSaveFilePicker: async () => fakeHandle(name) },
    store,
  });
  const picked = await save('Custom Copy (2).lw.json', { async put() { throw new Error('storage full'); } });
  assert.equal(picked.entry, null);
  assert.equal(picked.fileName, 'Custom Copy (2).lw.json');
  const unnamed = await save('', createMemoryProjectFileStore());
  assert.equal(unnamed.fileName, 'suggestion.lw.json');
  assert.equal(unnamed.entry.fileName, unnamed.fileName);
});

test('open picker returns the file and handle', async () => {
  const handle = fakeHandle('open.lw.json');
  const win = { showOpenFilePicker: async () => [handle] };
  const result = await pickProjectFileToOpen({ win });
  assert.equal(result.ok, true);
  assert.equal(result.handle, handle);
  const cancel = await pickProjectFileToOpen({ win: { showOpenFilePicker: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } } });
  assert.equal(cancel.reason, 'cancelled');
  assert.equal((await pickProjectFileToOpen({ win: {} })).reason, 'unsupported');
});
