import test from 'node:test';
import assert from 'node:assert/strict';
import * as projectStorageApi from './projectStorage.js';

import {
  AUTOSAVE_QUARANTINE_STORAGE_KEY,
  PROJECT_LIFECYCLE_STORAGE_KEY,
  clearAutosaveQuarantine,
  createProjectLibraryRecord,
  deleteProjectLibraryRecord,
  duplicateProjectLibraryRecord,
  isProjectLibrarySaveBlocked,
  PROJECT_LIBRARY_BACKUP_STORAGE_KEY,
  PROJECT_LIBRARY_STORAGE_KEY,
  quarantineAutosavePayload,
  readActiveProjectLibraryRecordId,
  readAutosaveQuarantine,
  readAutosaveStorageLimited,
  readProjectLifecycleRecord,
  readRestorableProjectJson,
  listProjectLibraryRecords,
  readStorageJsonWithBackup,
  saveCurrentProjectToLibrary,
  saveProjectLibraryRecord,
  setProjectLibrarySaveBlocked,
  writeProjectLifecycleRecord,
  writeStorageJsonWithBackup,
  writeActiveProjectLibraryRecordId,
} from './projectStorage.js';
import { createDefaultProject, migrateProject, resolveStartupProject } from './projectModel.js';
import { normalizePatchBoard } from './patchBoard.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

test('recent projects share one immutable snapshot only for exact current bytes in this session', () => {
  const storage = memoryStorage();
  const other = memoryStorage();
  const saved = createProjectLibraryRecord(createDefaultProject(), { id: 'ring', now: 30 });
  const put = (target, record) => target.setItem(PROJECT_LIBRARY_STORAGE_KEY, JSON.stringify({ records: [record] }));
  put(storage, saved);
  put(other, saved);
  let current = true;
  const read = projectStorageApi.createRecentProjectReader(() => current);
  const first = read({ storage });
  assert.deepEqual(first, listProjectLibraryRecords({ storage }));
  assert.equal(read({ storage }), first);
  assert.throws(() => { first[0].project.layout.strips[0].id = 'renamed'; }, TypeError);
  assert.throws(() => first.pop(), TypeError);
  const writable = listProjectLibraryRecords({ storage });
  writable[0].project.layout.strips[0].id = 'separate';
  assert.notEqual(first[0].project.layout.strips[0].id, 'separate');
  // A different browser store or a new session never inherits this snapshot.
  assert.notEqual(read({ storage: other }), first);
  assert.notEqual(read({ storage }), first, 'only the latest snapshot survives');
  assert.notEqual(projectStorageApi.createRecentProjectReader()({ storage }), read({ storage }));
  saved.project.layout.svgText = '<svg>changed without changing ID or timestamps</svg>';
  put(storage, saved);
  const changed = read({ storage });
  assert.equal(changed[0].project.layout.svgText, saved.project.layout.svgText);
  assert.equal(read({ storage }), changed);
  current = false;
  assert.deepEqual(read({ storage }), []);
  current = true;
  assert.notEqual(read({ storage }), changed);
  storage.removeItem(PROJECT_LIBRARY_STORAGE_KEY);
  assert.deepEqual(read({ storage }), []);
});

test('recent projects recheck both copies on damage, restoration, access loss and deletion', () => {
  const storage = memoryStorage();
  const read = projectStorageApi.createRecentProjectReader();
  const encoded = id => JSON.stringify([createProjectLibraryRecord(createDefaultProject(), { id, now: 4 })]);
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, encoded('first'));
  storage.setItem(PROJECT_LIBRARY_BACKUP_STORAGE_KEY, encoded('backup'));
  assert.equal(read({ storage })[0].id, 'first');
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, '{broken');
  assert.equal(read({ storage })[0].id, 'backup');
  storage.setItem(PROJECT_LIBRARY_BACKUP_STORAGE_KEY, encoded('new backup'));
  assert.equal(read({ storage })[0].id, 'new backup');
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, encoded('restored'));
  assert.equal(read({ storage })[0].id, 'restored');
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, 'null');
  assert.deepEqual(read({ storage }), [], 'legible empty primary still wins');
  storage.removeItem(PROJECT_LIBRARY_STORAGE_KEY);
  assert.equal(read({ storage })[0].id, 'new backup');
  storage.getItem = () => { throw Error('denied'); };
  assert.deepEqual(read({ storage }), []);
});

test('large or oversized recent lists do a normal read without cloning or pinning the library', t => {
  const storage = memoryStorage();
  const read = projectStorageApi.createRecentProjectReader();
  const clone = t.mock.method(globalThis, 'structuredClone');
  const row = createProjectLibraryRecord(createDefaultProject(), { id: 'first', now: 5 });
  for (const rows of [Array.from({ length: 32 }, (_, i) => ({ ...row, id: 'item-' + i })),
    [{ ...row, project: { ...row.project, layout: { ...row.project.layout, svgText: ' '.repeat(256 * 1024) } } }]]) {
    storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, JSON.stringify({ records: rows }));
    const first = read({ storage });
    assert.equal(first.length, rows.length);
    assert.notEqual(read({ storage }), first);
    assert.ok(!clone.mock.calls.some(({ arguments: [arg] }) => Array.isArray(arg) && arg[0]?.project));
  }
});

test('card handoff retains the exact draft in its originating tab without changing a peer', () => {
  const original = memoryStorage();
  const peer = memoryStorage();
  const project = { ...createDefaultProject(), name: 'Original tab draft' };
  const peerProject = { ...project, name: 'Newer peer draft' };
  assert.equal(projectStorageApi.writeOnlineCardHandoffDraft(project, original), true);
  assert.equal(projectStorageApi.writeOnlineCardHandoffDraft(peerProject, peer), true);
  assert.deepEqual(projectStorageApi.readOnlineCardHandoffDraft(original), project);
  assert.deepEqual(projectStorageApi.readOnlineCardHandoffDraft(peer), peerProject);
});

test('card handoff refuses navigation storage when the draft does not read back', () => {
  const storage = { getItem() { return null; }, setItem() {} };
  assert.equal(projectStorageApi.writeOnlineCardHandoffDraft(createDefaultProject(), storage), false);
});

function controlledLockManager() {
  const queue = [];
  return {
    request(name, options, callback) {
      assert.equal(name, 'lightweaver-project-library-save-v1');
      assert.deepEqual(options, { mode: 'exclusive' });
      return new Promise((resolve, reject) => {
        queue.push({ callback, name, options, reject, resolve });
      });
    },
    pending() {
      return queue.length;
    },
    async runNext() {
      const entry = queue.shift();
      assert.ok(entry, 'expected a queued lock request');
      try {
        entry.resolve(await entry.callback());
      } catch (error) {
        entry.reject(error);
      }
      await Promise.resolve();
    },
  };
}

test('saves project snapshots and lists them newest first', () => {
  const storage = memoryStorage();
  const first = createProjectLibraryRecord({ ...createDefaultProject(), name: 'First' }, { id: 'a', now: 1000 });
  const second = createProjectLibraryRecord({ ...createDefaultProject(), name: 'Second' }, { id: 'b', now: 2000 });

  saveProjectLibraryRecord(first, { storage });
  saveProjectLibraryRecord(second, { storage });

  assert.deepEqual(listProjectLibraryRecords({ storage }).map(record => record.name), ['Second', 'First']);
});

test('updates an existing saved project without changing createdAt', () => {
  const storage = memoryStorage();
  const first = createProjectLibraryRecord({ ...createDefaultProject(), name: 'Original' }, { id: 'a', now: 1000 });
  saveProjectLibraryRecord(first, { storage });

  saveProjectLibraryRecord({ ...first, name: 'Renamed', project: { ...first.project, name: 'Renamed' } }, { storage, now: 3000 });

  const [record] = listProjectLibraryRecords({ storage });
  assert.equal(record.name, 'Renamed');
  assert.equal(record.createdAt, 1000);
  assert.equal(record.updatedAt, 3000);
});

test('duplicates and deletes saved project records', () => {
  const storage = memoryStorage();
  const first = createProjectLibraryRecord({ ...createDefaultProject(), name: 'Original' }, { id: 'a', now: 1000 });
  saveProjectLibraryRecord(first, { storage });

  const copy = duplicateProjectLibraryRecord('a', { storage, id: 'b', now: 2000 });
  assert.equal(copy.name, 'Original copy');
  assert.notEqual(copy.project.id, first.project.id);
  assert.match(copy.project.id, /^lwproj-/);
  assert.deepEqual(listProjectLibraryRecords({ storage }).map(record => record.id), ['b', 'a']);

  deleteProjectLibraryRecord('a', { storage });
  assert.deepEqual(listProjectLibraryRecords({ storage }).map(record => record.id), ['b']);
});

test('a card copy cannot evict the oldest saved project at the browser limit', async () => {
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  for (let i = 0; i < projectStorageApi.PROJECT_LIBRARY_LIMIT; i++) {
    const original = { ...createDefaultProject(), id: 'project-' + i, name: 'Original ' + i };
    saveProjectLibraryRecord(createProjectLibraryRecord(original, { id: 'record-' + i, now: i + 1 }), { storage });
  }
  writeActiveProjectLibraryRecordId('record-0', { storage });
  const before = listProjectLibraryRecords({ storage });
  const backup = storage.getItem(PROJECT_LIBRARY_BACKUP_STORAGE_KEY);
  const copy = { ...createDefaultProject(), id: 'from-card', name: 'Partial copy',
    origin: { kind: 'card-partial', cardId: 'lw-123456abcdef', at: 90 } };
  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(copy, {
    storage, lockManager, id: 'card-record', now: 100,
  });
  await lockManager.runNext();
  assert.deepEqual(await pending, { ok: false, reason: 'library-full' });
  assert.throws(() => saveProjectLibraryRecord(createProjectLibraryRecord(copy), { storage }), /library is full/i);
  assert.deepEqual(listProjectLibraryRecords({ storage }), before);
  assert.equal(storage.getItem(PROJECT_LIBRARY_BACKUP_STORAGE_KEY), backup);
  assert.equal(readActiveProjectLibraryRecordId({ storage }), 'record-0');
  // Updating the saved original in place does not need a new slot.
  const original = before.find(record => record.id === 'record-0');
  saveProjectLibraryRecord(original, { storage, now: 101 });
  const after = listProjectLibraryRecords({ storage });
  assert.equal(after[0].id, 'record-0');
  assert.equal(after.length, before.length);
});

test('guarded duplication preserves every record when the last slot fills while waiting', async () => {
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const addRecord = index => saveProjectLibraryRecord(
    createProjectLibraryRecord({ ...createDefaultProject(), name: `Preview project ${index}` }, { id: `record-${index}`, now: index + 1 }),
    { storage },
  );
  const limit = projectStorageApi.PROJECT_LIBRARY_LIMIT;
  for (let index = 0; index < limit - 1; index += 1) addRecord(index);

  const original = projectStorageApi.readProjectLibraryRecordSnapshot('record-0', { storage });
  const pending = projectStorageApi.duplicateProjectLibraryRecordGuarded(original, { storage, lockManager });
  assert.equal(lockManager.pending(), 1);
  addRecord(limit - 1);
  const fullLibrary = listProjectLibraryRecords({ storage });
  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'library-full' });
  assert.equal(fullLibrary.length, limit);
  assert.deepEqual(listProjectLibraryRecords({ storage }), fullLibrary);
});

test('guarded duplication refuses a full library without Web Locks', async () => {
  const storage = memoryStorage();
  const limit = projectStorageApi.PROJECT_LIBRARY_LIMIT;
  for (let index = 0; index < limit; index += 1) {
    saveProjectLibraryRecord(
      createProjectLibraryRecord({ ...createDefaultProject(), name: `Project ${index}` }, { id: `record-${index}`, now: index + 1 }),
      { storage },
    );
  }
  const before = listProjectLibraryRecords({ storage });
  const expected = projectStorageApi.readProjectLibraryRecordSnapshot('record-0', { storage });
  const copy = await projectStorageApi.duplicateProjectLibraryRecordGuarded(expected, { storage, lockManager: {} });
  assert.deepEqual(copy, { ok: false, reason: 'library-full' });
  assert.deepEqual(listProjectLibraryRecords({ storage }), before);
});

test('renameProjectLibraryRecordGuarded renames record and project under the save lock with readback', async () => {
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const first = createProjectLibraryRecord({ ...createDefaultProject(), name: 'Original' }, { id: 'a', now: 1000 });
  saveProjectLibraryRecord(first, { storage });

  const pending = projectStorageApi.renameProjectLibraryRecordGuarded('a', '  Renamed Piece  ', { storage, lockManager, now: 2000 });
  assert.equal(lockManager.pending(), 1);
  await lockManager.runNext();
  const result = await pending;

  assert.equal(result.ok, true);
  const [record] = listProjectLibraryRecords({ storage });
  assert.equal(record.name, 'Renamed Piece');
  assert.equal(record.project.name, 'Renamed Piece');
  assert.equal(record.project.id, first.project.id);
  assert.equal(record.createdAt, 1000);
  assert.equal(record.updatedAt, 2000);
});

test('renameProjectLibraryRecordGuarded refuses empty names and missing records', async () => {
  const storage = memoryStorage();
  const lockManager = controlledLockManager();

  assert.deepEqual(
    await projectStorageApi.renameProjectLibraryRecordGuarded('a', '   ', { storage, lockManager }),
    { ok: false, reason: 'invalid-name' },
  );
  assert.equal(lockManager.pending(), 0);

  const pending = projectStorageApi.renameProjectLibraryRecordGuarded('missing', 'New name', { storage, lockManager });
  await lockManager.runNext();
  assert.deepEqual(await pending, { ok: false, reason: 'record-missing' });
});

test('fails instead of reporting a save when browser storage is unavailable', () => {
  const record = createProjectLibraryRecord(createDefaultProject(), { id: 'a', now: 1000 });

  assert.throws(
    () => saveProjectLibraryRecord(record, { storage: null }),
    /storage is unavailable/,
  );
});

test('saveCurrentProjectToLibrary updates the active project record', () => {
  const storage = memoryStorage();
  const activeProject = { ...createDefaultProject(), name: 'Active' };
  const first = saveCurrentProjectToLibrary(activeProject, {
    storage,
    id: 'active-record',
    now: 1000,
  });

  assert.equal(readActiveProjectLibraryRecordId({ storage }), 'active-record');
  assert.equal(first.name, 'Active');

  const updated = saveCurrentProjectToLibrary({ ...activeProject, name: 'Active revised' }, {
    storage,
    now: 2000,
  });

  assert.equal(updated.id, 'active-record');
  assert.equal(updated.createdAt, 1000);
  assert.equal(updated.updatedAt, 2000);
  assert.deepEqual(listProjectLibraryRecords({ storage }).map(record => record.name), ['Active revised']);

  writeActiveProjectLibraryRecordId('', { storage });
  const fresh = saveCurrentProjectToLibrary({ ...createDefaultProject(), name: 'Fresh' }, {
    storage,
    id: 'fresh-record',
    now: 3000,
  });
  assert.equal(fresh.id, 'fresh-record');
  assert.deepEqual(listProjectLibraryRecords({ storage }).map(record => record.name), ['Fresh', 'Active revised']);
});

test('a stale active record can never be overwritten by a different project id', () => {
  const storage = memoryStorage();
  const previous = { ...createDefaultProject(), id: 'previous-project', name: 'Previous project' };
  const next = { ...createDefaultProject(), id: 'next-project', name: 'Next project' };
  const previousRecord = saveCurrentProjectToLibrary(previous, {
    storage,
    id: 'previous-record',
    now: 1000,
  });

  const nextRecord = saveCurrentProjectToLibrary(next, { storage, now: 2000 });

  assert.equal(previousRecord.id, 'previous-record');
  assert.notEqual(nextRecord.id, previousRecord.id);
  assert.equal(readActiveProjectLibraryRecordId({ storage }), nextRecord.id);
  assert.deepEqual(
    listProjectLibraryRecords({ storage }).map(record => [record.project.id, record.name]),
    [['next-project', 'Next project'], ['previous-project', 'Previous project']],
  );
});

test('a global safety block stops every current-project browser library save', () => {
  const storage = memoryStorage();
  setProjectLibrarySaveBlocked(true);
  try {
    assert.equal(isProjectLibrarySaveBlocked(), true);
    assert.throws(
      () => saveCurrentProjectToLibrary(createDefaultProject(), { storage }),
      /blocked until a safe project destination is established/,
    );
    assert.deepEqual(listProjectLibraryRecords({ storage }), []);
  } finally {
    setProjectLibrarySaveBlocked(false);
  }
  assert.equal(isProjectLibrarySaveBlocked(), false);
});

test('guarded concurrent saves serialize and preserve both distinct project records', async () => {
  assert.equal(typeof projectStorageApi.saveCurrentProjectToLibraryGuarded, 'function');
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const firstProject = { ...createDefaultProject(), id: 'project-a', name: 'Project A' };
  const secondProject = { ...createDefaultProject(), id: 'project-b', name: 'Project B' };

  const firstSave = projectStorageApi.saveCurrentProjectToLibraryGuarded(firstProject, {
    storage, lockManager, id: 'record-a', now: 1000,
  });
  const secondSave = projectStorageApi.saveCurrentProjectToLibraryGuarded(secondProject, {
    storage, lockManager, id: 'record-b', now: 2000,
  });

  assert.equal(lockManager.pending(), 2);
  await lockManager.runNext();
  await lockManager.runNext();
  assert.equal((await firstSave).ok, true);
  assert.equal((await secondSave).ok, true);
  assert.deepEqual(
    listProjectLibraryRecords({ storage }).map(record => record.project.id).sort(),
    ['project-a', 'project-b'],
  );
});

test('guarded save rejects a stale same-project record without overwriting newer content', async () => {
  assert.equal(typeof projectStorageApi.saveCurrentProjectToLibraryGuarded, 'function');
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const original = { ...createDefaultProject(), id: 'shared-project', name: 'Original' };
  saveCurrentProjectToLibrary(original, { storage, id: 'shared-record', now: 1000 });

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(
    { ...original, name: 'Tab A edit' },
    { storage, lockManager, adoptCurrentAssociation: true, now: 3000 },
  );
  saveProjectLibraryRecord(createProjectLibraryRecord(
    { ...original, name: 'Tab B edit' },
    { id: 'shared-record', now: 2000 },
  ), { storage, now: 2000 });

  await lockManager.runNext();
  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(listProjectLibraryRecords({ storage })[0].name, 'Tab B edit');
});

test('guarded save rejects a caller-held association after another tab already saved a newer revision', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'sequential-project', name: 'Original' };
  saveCurrentProjectToLibrary(project, { storage, id: 'sequential-record', now: 1000 });
  const tabAAssociation = projectStorageApi.readProjectLibraryRecordSnapshot('sequential-record', { storage });
  saveCurrentProjectToLibrary({ ...project, name: 'Tab B newer save' }, { storage, now: 2000 });
  const lockManager = controlledLockManager();

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(
    { ...project, name: 'Tab A stale save' },
    { storage, lockManager, expectedAssociationSnapshot: tabAAssociation, now: 3000 },
  );
  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(listProjectLibraryRecords({ storage })[0].name, 'Tab B newer save');
});

test('guarded save rejects a caller-held association whose record was deleted', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'deleted-project', name: 'Before deletion' };
  saveCurrentProjectToLibrary(project, { storage, id: 'deleted-record', now: 1000 });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot('deleted-record', { storage });
  deleteProjectLibraryRecord('deleted-record', { storage });
  const lockManager = controlledLockManager();

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(project, {
    storage, lockManager, expectedAssociationSnapshot, now: 2000,
  });
  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.deepEqual(listProjectLibraryRecords({ storage }), []);
});

test('guarded save rejects an association token whose record ID does not match its record', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'mismatched-project', name: 'Original' };
  saveCurrentProjectToLibrary(project, { storage, id: 'mismatched-record', now: 1000 });
  const valid = projectStorageApi.readProjectLibraryRecordSnapshot('mismatched-record', { storage });
  const expectedAssociationSnapshot = { ...valid, recordId: 'different-record' };
  const lockManager = controlledLockManager();

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(
    { ...project, name: 'Must not save' },
    { storage, lockManager, expectedAssociationSnapshot, now: 2000 },
  );
  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(listProjectLibraryRecords({ storage })[0].name, 'Original');
});

test('guarded save without an association token creates a distinct record instead of adopting an existing same-project pointer', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'unadopted-project', name: 'Existing revision' };
  const existing = saveCurrentProjectToLibrary(project, { storage, id: 'unadopted-record', now: 1000 });
  const lockManager = controlledLockManager();

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(
    { ...project, name: 'Independent save' },
    { storage, lockManager, now: 2000 },
  );
  await lockManager.runNext();
  const result = await pending;

  assert.equal(result.ok, true);
  assert.notEqual(result.record.id, existing.id);
  assert.deepEqual(
    listProjectLibraryRecords({ storage }).map(record => record.name).sort(),
    ['Existing revision', 'Independent save'],
  );
});

test('guarded save captures an immutable project snapshot before waiting for the lock', async () => {
  assert.equal(typeof projectStorageApi.saveCurrentProjectToLibraryGuarded, 'function');
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const project = { ...createDefaultProject(), id: 'immutable-project', name: 'Captured name' };

  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(project, {
    storage, lockManager, id: 'immutable-record', now: 1000,
  });
  project.name = 'Mutated after capture';
  await lockManager.runNext();

  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.record.name, 'Captured name');
  assert.equal(Object.isFrozen(result.projectSnapshot), true);
  assert.equal(
    projectStorageApi.sameProjectLibraryRecordSnapshot(
      result.associationSnapshot,
      projectStorageApi.readProjectLibraryRecordSnapshot(result.record.id, { storage }),
    ),
    true,
  );
});

test('guarded save fails closed when safe browser locking is unavailable', async () => {
  assert.equal(typeof projectStorageApi.saveCurrentProjectToLibraryGuarded, 'function');
  const storage = memoryStorage();

  const result = await projectStorageApi.saveCurrentProjectToLibraryGuarded(createDefaultProject(), {
    storage,
    lockManager: {},
  });

  assert.deepEqual(result, { ok: false, reason: 'locking-unavailable' });
  assert.deepEqual(listProjectLibraryRecords({ storage }), []);
});

test('guarded save verifies exact storage readback before acknowledging success', async () => {
  assert.equal(typeof projectStorageApi.saveCurrentProjectToLibraryGuarded, 'function');
  const base = memoryStorage();
  const storage = {
    ...base,
    setItem(key, value) {
      if (key === PROJECT_LIBRARY_STORAGE_KEY || key === PROJECT_LIBRARY_BACKUP_STORAGE_KEY) return;
      base.setItem(key, value);
    },
  };
  const lockManager = controlledLockManager();
  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(createDefaultProject(), {
    storage, lockManager, id: 'unacknowledged-record', now: 1000,
  });

  await lockManager.runNext();
  assert.deepEqual(await pending, { ok: false, reason: 'browser-readback-failed' });
});

test('guarded save accepts the exact JSON readback when optional project fields are undefined', async () => {
  const storage = memoryStorage();
  const lockManager = controlledLockManager();
  const project = createDefaultProject();
  project.layout.svgText = undefined;
  const pending = projectStorageApi.saveCurrentProjectToLibraryGuarded(project, {
    storage, lockManager, id: 'json-round-trip-record', now: 1000,
  });

  await lockManager.runNext();
  const result = await pending;

  assert.equal(result.ok, true);
  assert.equal(result.record.id, 'json-round-trip-record');
  assert.equal(result.associationSnapshot.record.project.layout.svgText, null);
});

test('guarded association stores only the exact caller-held record revision', async () => {
  assert.equal(typeof projectStorageApi.associateProjectLibraryRecordGuarded, 'function');
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'association-project', name: 'Association target' };
  saveCurrentProjectToLibrary(project, { storage, id: 'association-record', now: 1000 });
  writeActiveProjectLibraryRecordId('', { storage });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'association-record',
    { storage },
  );
  const lockManager = controlledLockManager();

  const pending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  await lockManager.runNext();
  const result = await pending;

  assert.equal(result.ok, true);
  assert.equal(readActiveProjectLibraryRecordId({ storage }), 'association-record');
  assert.equal(
    projectStorageApi.sameProjectLibraryRecordSnapshot(
      result.associationSnapshot,
      expectedAssociationSnapshot,
    ),
    true,
  );
});

test('stale tab cleanup cannot clear a newer guarded association to the same record', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'shared-association-project', name: 'Shared target' };
  saveCurrentProjectToLibrary(project, { storage, id: 'shared-association-record', now: 1000 });
  writeActiveProjectLibraryRecordId('', { storage });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'shared-association-record',
    { storage },
  );
  const lockManager = controlledLockManager();

  const firstPending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  await lockManager.runNext();
  const first = await firstPending;

  const secondPending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  await lockManager.runNext();
  const second = await secondPending;
  assert.equal(second.ok, true);
  assert.notEqual(second.associationOwnershipToken, first.associationOwnershipToken);

  const staleCleanup = projectStorageApi.clearProjectLibraryAssociationGuarded({
    recordId: first.associationSnapshot.recordId,
    ownershipToken: first.associationOwnershipToken,
  }, { storage, lockManager });
  await lockManager.runNext();

  assert.deepEqual(await staleCleanup, { ok: false, reason: 'ownership-changed' });
  assert.equal(readActiveProjectLibraryRecordId({ storage }), 'shared-association-record');
});

test('guarded association rejects a record changed while its lock request is queued', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'queued-association-project', name: 'Before queue' };
  saveCurrentProjectToLibrary(project, { storage, id: 'queued-association-record', now: 1000 });
  writeActiveProjectLibraryRecordId('', { storage });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'queued-association-record',
    { storage },
  );
  const lockManager = controlledLockManager();
  const pending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  saveProjectLibraryRecord(createProjectLibraryRecord(
    { ...project, name: 'Changed before lock' },
    { id: 'queued-association-record', now: 2000 },
  ), { storage, now: 2000 });

  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(readActiveProjectLibraryRecordId({ storage }), '');
});

test('guarded association rejects a record deleted while its lock request is queued', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'deleted-association-project' };
  saveCurrentProjectToLibrary(project, { storage, id: 'deleted-association-record', now: 1000 });
  writeActiveProjectLibraryRecordId('', { storage });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'deleted-association-record',
    { storage },
  );
  const lockManager = controlledLockManager();
  const pending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  deleteProjectLibraryRecord('deleted-association-record', { storage });

  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(readActiveProjectLibraryRecordId({ storage }), '');
});

test('guarded association detects deletion during the active-pointer write', async () => {
  const base = memoryStorage();
  let deleteDuringAssociation = false;
  const storage = {
    ...base,
    setItem(key, value) {
      base.setItem(key, value);
      if (key === projectStorageApi.PROJECT_ACTIVE_RECORD_STORAGE_KEY && deleteDuringAssociation) {
        deleteDuringAssociation = false;
        deleteProjectLibraryRecord('interleaved-association-record', { storage: base });
      }
    },
  };
  const project = { ...createDefaultProject(), id: 'interleaved-association-project' };
  saveCurrentProjectToLibrary(project, { storage, id: 'interleaved-association-record', now: 1000 });
  writeActiveProjectLibraryRecordId('', { storage });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'interleaved-association-record',
    { storage },
  );
  const lockManager = controlledLockManager();
  deleteDuringAssociation = true;

  const pending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );
  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-conflict' });
  assert.equal(readActiveProjectLibraryRecordId({ storage }), '');
});

test('guarded association reports a failed active-pointer readback', async () => {
  const base = memoryStorage();
  const storage = {
    ...base,
    setItem(key, value) {
      if (key !== projectStorageApi.PROJECT_ACTIVE_RECORD_STORAGE_KEY) base.setItem(key, value);
    },
  };
  const project = { ...createDefaultProject(), id: 'unacknowledged-association-project' };
  saveCurrentProjectToLibrary(project, { storage, id: 'unacknowledged-association-record', now: 1000 });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'unacknowledged-association-record',
    { storage },
  );
  const lockManager = controlledLockManager();
  const pending = projectStorageApi.associateProjectLibraryRecordGuarded(
    expectedAssociationSnapshot,
    { storage, lockManager },
  );

  await lockManager.runNext();

  assert.deepEqual(await pending, { ok: false, reason: 'browser-readback-failed' });
});

test('guarded association fails closed when safe browser locking is unavailable', async () => {
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'unlocked-association-project' };
  saveCurrentProjectToLibrary(project, { storage, id: 'unlocked-association-record', now: 1000 });
  const expectedAssociationSnapshot = projectStorageApi.readProjectLibraryRecordSnapshot(
    'unlocked-association-record',
    { storage },
  );

  assert.deepEqual(
    await projectStorageApi.associateProjectLibraryRecordGuarded(expectedAssociationSnapshot, {
      storage,
      lockManager: {},
    }),
    { ok: false, reason: 'locking-unavailable' },
  );
});

test('record snapshot helpers compare exact frozen record revision and content', () => {
  assert.equal(typeof projectStorageApi.readProjectLibraryRecordSnapshot, 'function');
  assert.equal(typeof projectStorageApi.sameProjectLibraryRecordSnapshot, 'function');
  const storage = memoryStorage();
  const project = { ...createDefaultProject(), id: 'snapshot-project', name: 'First revision' };
  saveCurrentProjectToLibrary(project, { storage, id: 'snapshot-record', now: 1000 });
  const first = projectStorageApi.readProjectLibraryRecordSnapshot('snapshot-record', { storage });
  const same = projectStorageApi.readProjectLibraryRecordSnapshot('snapshot-record', { storage });
  saveCurrentProjectToLibrary({ ...project, name: 'Second revision' }, { storage, now: 2000 });
  const changed = projectStorageApi.readProjectLibraryRecordSnapshot('snapshot-record', { storage });

  assert.equal(first.recordId, 'snapshot-record');
  assert.equal(first.record.updatedAt, 1000);
  assert.equal(Object.isFrozen(first.record.project), true);
  assert.equal(projectStorageApi.sameProjectLibraryRecordSnapshot(first, same), true);
  assert.equal(projectStorageApi.sameProjectLibraryRecordSnapshot(first, changed), false);
});

test('project library reads the backup copy when the primary entry is corrupt', () => {
  const storage = memoryStorage();
  const record = createProjectLibraryRecord({ ...createDefaultProject(), name: 'Recoverable' }, {
    id: 'recoverable-record',
    now: 1000,
  });

  saveProjectLibraryRecord(record, { storage });
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, '{"records":');

  const recovered = listProjectLibraryRecords({ storage });
  assert.deepEqual(recovered.map(item => item.id), ['recoverable-record']);
  assert.ok(storage.getItem(PROJECT_LIBRARY_BACKUP_STORAGE_KEY), 'save should maintain a project library backup');
});

test('a conditional recovery write preserves an independently changed backup', () => {
  const storage = memoryStorage();
  const primary = JSON.stringify({ name: 'Base' });
  const backup = JSON.stringify({ name: 'New recovery copy' });
  storage.setItem('current', primary);
  storage.setItem('backup', backup);

  const saved = writeStorageJsonWithBackup('current', 'backup', { name: 'Pending' }, {
    storage,
    expectedCopies: { primary, backup: primary },
  });

  assert.equal(saved, false);
  assert.equal(storage.getItem('current'), primary);
  assert.equal(storage.getItem('backup'), backup);
});

test('a conditional recovery write skips mirroring if another writer supersedes its primary', () => {
  const storage = memoryStorage();
  const previous = JSON.stringify({ name: 'Base' });
  const newer = JSON.stringify({ name: 'Newer other tab' });
  storage.setItem('current', previous);
  storage.setItem('backup', previous);
  const realSetItem = storage.setItem;
  storage.setItem = (key, value) => {
    realSetItem(key, value);
    if (key === 'current') {
      realSetItem('current', newer);
      realSetItem('backup', newer);
    }
  };
  let mirrored = false;

  const saved = writeStorageJsonWithBackup('current', 'backup', { name: 'Pending' }, {
    storage,
    expectedCopies: { primary: previous, backup: previous },
    onMirrored: () => { mirrored = true; },
  });

  assert.equal(saved, false);
  assert.equal(mirrored, false);
  assert.equal(storage.getItem('current'), newer);
  assert.equal(storage.getItem('backup'), newer);
});

test('readRestorableProjectJson restores the primary copy without a failure', () => {
  const storage = memoryStorage();
  const project = createDefaultProject();
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', project, { storage });

  const result = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(result.restoredFrom, 'primary');
  assert.equal(result.payload.id, project.id);
  assert.equal(result.failure, null);
});

test('readRestorableProjectJson falls back to the backup with no failure when the primary is corrupt', () => {
  const storage = memoryStorage();
  const project = createDefaultProject();
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', project, { storage });
  storage.setItem('lw_autosave_v3', '{broken json');

  const result = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(result.restoredFrom, 'backup');
  assert.equal(result.payload.id, project.id);
  assert.equal(result.failure, null, 'the backup restores successfully');
  assert.equal(result.primaryFailure.reason, 'parse-error', 'the unreadable primary remains available to preserve before autosave rewrites it');
});

test('startup opens the explicitly saved active project before an old backup when primary is invalid', () => {
  const storage = memoryStorage();
  const old = { ...createDefaultProject(), id: 'lwproj-old', name: 'Untitled Project' };
  const saved = { ...createDefaultProject(), id: 'lightweaver-bench-discovery-v1', name: 'GPIO 18 — 41 lights' };
  storage.setItem('lw_autosave_v3', '{invalid-primary');
  storage.setItem('lw_autosave_v3_backup', JSON.stringify(old));
  const record = saveProjectLibraryRecord(createProjectLibraryRecord(saved, { id: 'saved-card-project', now: 200 }), { storage });
  writeActiveProjectLibraryRecordId(record.id, { storage });
  const before = [storage.getItem('lw_autosave_v3'), storage.getItem('lw_autosave_v3_backup')];

  const selected = projectStorageApi.readPreferredStartupProject('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(selected.payload.id, saved.id);
  assert.equal(selected.payload.name, saved.name);
  assert.equal(selected.restoredFrom, 'library');
  assert.deepEqual([storage.getItem('lw_autosave_v3'), storage.getItem('lw_autosave_v3_backup')], before);

  storage.setItem('lw_autosave_v3', JSON.stringify({ ...saved, name: 'Latest unsaved edit' }));
  const current = projectStorageApi.readPreferredStartupProject('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(current.payload.name, 'Latest unsaved edit', 'a valid open autosave keeps precedence over an older explicit save');
  assert.equal(current.restoredFrom, 'primary');
});

test('autosave refuses a snapshot that startup could not restore and preserves both copies', () => {
  const storage = memoryStorage();
  const previous = { ...createDefaultProject(), id: 'previous', name: 'Saved work' };
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', previous, { storage });
  const duplicate = { ...previous, layout: { ...previous.layout,
    strips: [{ id: 'same' }, { id: 'same' }],
  } };
  assert.equal(projectStorageApi.writeRestorableProjectJsonWithBackup(
    'lw_autosave_v3', 'lw_autosave_v3_backup', duplicate, { storage },
  ), false);
  assert.equal(JSON.parse(storage.getItem('lw_autosave_v3')).name, 'Saved work');
  assert.equal(JSON.parse(storage.getItem('lw_autosave_v3_backup')).name, 'Saved work');
});

test('opening a saved library recovery copy defers automatic overwrite until an edit or replacement', () => {
  const defer = projectStorageApi.deferAutosaveForSavedLibraryRestore;
  assert.equal(defer(true, { generation: 0, editedRevision: 0 }), true);
  assert.equal(defer(true, { generation: 0, editedRevision: 1 }), false);
  assert.equal(defer(true, { generation: 1, editedRevision: 0 }), false);
  assert.equal(defer(false, { generation: 0, editedRevision: 0 }), false);
});

test('readRestorableProjectJson also restores a healthy backup behind a forward-version primary', () => {
  const storage = memoryStorage();
  const project = createDefaultProject();
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', project, { storage });
  storage.setItem('lw_autosave_v3', JSON.stringify({ version: 99, name: 'From the future' }));

  const result = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(result.restoredFrom, 'backup');
  assert.equal(result.failure, null);
});

test('readRestorableProjectJson reports a parse-error failure with the raw payload', () => {
  const storage = memoryStorage();
  storage.setItem('lw_autosave_v3', '{"version":3,"SENTINEL-TRUNCATED');
  storage.setItem('lw_autosave_v3_backup', '{also broken');

  const result = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(result.payload, null);
  assert.equal(result.restoredFrom, null);
  assert.equal(result.failure.reason, 'parse-error');
  assert.ok(result.failure.raw.includes('SENTINEL-TRUNCATED'), 'raw payload preserved verbatim');
});

test('readRestorableProjectJson classifies forward versions and invalid shapes', () => {
  const storage = memoryStorage();
  storage.setItem('lw_autosave_v3', JSON.stringify({ version: 99, sentinel: 'FUTURE' }));
  const forward = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(forward.failure.reason, 'unsupported-version');
  assert.ok(forward.failure.raw.includes('FUTURE'));

  storage.setItem('lw_autosave_v3', JSON.stringify({ hello: 'world' }));
  const invalid = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(invalid.failure.reason, 'invalid');
});

test('readRestorableProjectJson returns nothing at all for empty storage', () => {
  const storage = memoryStorage();
  assert.deepEqual(
    readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage }),
    { payload: null, restoredFrom: null, failure: null },
  );
});

test('quarantine stores one raw payload record and preserves the first until dismissed', () => {
  const storage = memoryStorage();
  const first = quarantineAutosavePayload('{"version":99,"sentinel":"FIRST-LOSS"', {
    reason: 'parse-error',
    now: 1000,
    storage,
  });
  assert.deepEqual(first, { at: 1000, reason: 'parse-error', payload: '{"version":99,"sentinel":"FIRST-LOSS"' });
  assert.deepEqual(readAutosaveQuarantine({ storage }), first);

  // A later failure must not overwrite the earlier (likely-real) user data.
  const second = quarantineAutosavePayload('junk', { reason: 'invalid', now: 2000, storage });
  assert.deepEqual(second, first, 'existing quarantine record wins');
  assert.equal(readAutosaveQuarantine({ storage }).payload.includes('FIRST-LOSS'), true);

  clearAutosaveQuarantine({ storage });
  assert.equal(readAutosaveQuarantine({ storage }), null);
  assert.equal(storage.getItem(AUTOSAVE_QUARANTINE_STORAGE_KEY), null);

  const third = quarantineAutosavePayload('junk', { reason: 'invalid', now: 3000, storage });
  assert.equal(third.reason, 'invalid');
  assert.equal(third.at, 3000);
});

test('quarantine tolerates missing storage and empty payloads', () => {
  assert.equal(quarantineAutosavePayload('data', { storage: null }), null);
  const storage = memoryStorage();
  assert.equal(quarantineAutosavePayload('', { storage }), null);
  assert.equal(quarantineAutosavePayload(undefined, { storage }), null);
  assert.equal(readAutosaveQuarantine({ storage }), null);
  storage.setItem(AUTOSAVE_QUARANTINE_STORAGE_KEY, '{corrupt');
  assert.equal(readAutosaveQuarantine({ storage }), null);
});

test('project lifecycle record round-trips and clears', () => {
  const storage = memoryStorage();
  assert.equal(readProjectLifecycleRecord({ storage }), null);

  const record = { version: 1, dirty: false, persistedDestination: 'browser', installed: false };
  assert.equal(writeProjectLifecycleRecord(record, { storage }), true);
  assert.deepEqual(readProjectLifecycleRecord({ storage }), record);

  assert.equal(writeProjectLifecycleRecord(null, { storage }), true);
  assert.equal(readProjectLifecycleRecord({ storage }), null);
  assert.equal(storage.getItem(PROJECT_LIFECYCLE_STORAGE_KEY), null);

  storage.setItem(PROJECT_LIFECYCLE_STORAGE_KEY, 'not-json');
  assert.equal(readProjectLifecycleRecord({ storage }), null);
});

test('generic JSON storage helpers recover from a corrupt primary snapshot', () => {
  const storage = memoryStorage();
  writeStorageJsonWithBackup('primary-json', 'backup-json', { ok: true, value: 42 }, { storage });
  storage.setItem('primary-json', '{broken');

  assert.deepEqual(readStorageJsonWithBackup('primary-json', 'backup-json', { storage }), {
    ok: true,
    value: 42,
  });
});

// ── Storage-limited signal (defect C-1) ─────────────────────────────────────
// A quota-exceeded (or private-mode-refused) primary write must not throw
// past the caller, must not touch what was already stored under that key
// (real `setItem` never partially writes), and must be visible to a mounted
// panel via `readAutosaveStorageLimited` until a later write to that same key
// succeeds.

test('a quota-exceeded primary write reports failure without disturbing the existing copy', () => {
  const storage = memoryStorage();
  storage.setItem('lw_autosave_v3', JSON.stringify({ version: 3, name: 'Existing Good Copy' }));
  storage.setItem('lw_autosave_v3_backup', JSON.stringify({ version: 3, name: 'Existing Good Copy' }));

  const realSetItem = storage.setItem;
  let thrown = false;
  storage.setItem = (key, value) => {
    if (key === 'lw_autosave_v3' && !thrown) {
      thrown = true;
      const error = new Error('Quota exceeded');
      error.name = 'QuotaExceededError';
      throw error;
    }
    return realSetItem(key, value);
  };

  assert.equal(readAutosaveStorageLimited(), null);

  const saved = writeStorageJsonWithBackup(
    'lw_autosave_v3',
    'lw_autosave_v3_backup',
    { version: 3, name: 'New Edit Lost To Quota' },
    { storage },
  );
  assert.equal(saved, false);

  // Neither slot was touched — a quota-exceeded `setItem` never partially
  // writes, so the previous good copy is exactly what it was before.
  assert.deepEqual(JSON.parse(storage.getItem('lw_autosave_v3')), { version: 3, name: 'Existing Good Copy' });
  assert.deepEqual(JSON.parse(storage.getItem('lw_autosave_v3_backup')), { version: 3, name: 'Existing Good Copy' });

  const marker = readAutosaveStorageLimited();
  assert.equal(marker.key, 'lw_autosave_v3');
  assert.equal(marker.reason, 'quota');
  assert.ok(marker.at > 0);

  // A later write to the same key succeeding clears the marker again.
  const savedAfterRetry = writeStorageJsonWithBackup(
    'lw_autosave_v3',
    'lw_autosave_v3_backup',
    { version: 3, name: 'Retry Saved' },
    { storage },
  );
  assert.equal(savedAfterRetry, true);
  assert.equal(readAutosaveStorageLimited(), null);
  assert.equal(JSON.parse(storage.getItem('lw_autosave_v3')).name, 'Retry Saved');
});

test('a non-quota storage error still throws instead of being swallowed as storage-limited', () => {
  const storage = memoryStorage();
  storage.setItem = () => { throw new Error('some other failure'); };
  assert.throws(
    () => writeStorageJsonWithBackup('some-key', '', { a: 1 }, { storage }),
    /some other failure/,
  );
  assert.equal(readAutosaveStorageLimited(), null);
});

// ── Autosave round-trip: physical data-wire review flag ─────────────────────
// The autosave flush serializes `normalizePatchBoard(patchBoard, strips)` into
// the v3 keys; boot reads it back through readRestorableProjectJson and
// resolveStartupProject. Current-version projects must come back with the
// "Older project — confirm each strip's GPIO" flag exactly as saved.

const autosavePayloadFor = project => ({
  ...project,
  layout: {
    ...project.layout,
    patchBoard: normalizePatchBoard(project.layout.patchBoard, project.layout.strips),
  },
});

test('current-version autosave round-trip keeps the GPIO review flag clear', () => {
  const storage = memoryStorage();
  const project = createDefaultProject();
  assert.equal(project.layout.patchBoard.dataWireCountNeedsReview, false);

  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', autosavePayloadFor(project), { storage });
  const { payload, restoredFrom } = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  assert.equal(restoredFrom, 'primary');
  const booted = resolveStartupProject({ savedProject: payload });

  assert.equal(booted.layout.patchBoard.dataWireCountNeedsReview, false);
  assert.equal(booted.layout.patchBoard.dataWireCount, 1);
});

test('a dismissed GPIO review flag stays dismissed across autosave reloads', () => {
  const storage = memoryStorage();

  // Legacy-shaped save: no explicit data-wire count, no wiring, no configured
  // outputs — the one case migration legitimately flags for review.
  const legacyShaped = createDefaultProject();
  delete legacyShaped.layout.patchBoard.dataWireCount;
  delete legacyShaped.layout.patchBoard.dataWireCountNeedsReview;
  legacyShaped.layout.wiring = null;
  legacyShaped.devices.standaloneController.outputs =
    legacyShaped.devices.standaloneController.outputs.map(output => ({ ...output, pixels: 0 }));

  const firstBoot = migrateProject(JSON.parse(JSON.stringify(legacyShaped)));
  assert.equal(firstBoot.layout.patchBoard.dataWireCountNeedsReview, true);

  // "Looks right" dismissal, then the normal autosave flush + reload.
  firstBoot.layout.patchBoard = { ...firstBoot.layout.patchBoard, dataWireCountNeedsReview: false };
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', autosavePayloadFor(firstBoot), { storage });
  const { payload } = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  const secondBoot = resolveStartupProject({ savedProject: payload });

  assert.equal(secondBoot.layout.patchBoard.dataWireCountNeedsReview, false);

  // And it must remain dismissed on every later reload as well.
  writeStorageJsonWithBackup('lw_autosave_v3', 'lw_autosave_v3_backup', autosavePayloadFor(secondBoot), { storage });
  const third = readRestorableProjectJson('lw_autosave_v3', 'lw_autosave_v3_backup', { storage });
  const thirdBoot = resolveStartupProject({ savedProject: third.payload });
  assert.equal(thirdBoot.layout.patchBoard.dataWireCountNeedsReview, false);
});
