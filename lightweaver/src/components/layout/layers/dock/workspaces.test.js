import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ESSENTIALS, WORKSPACES_KEY, canDelete, cleanName, deleteWorkspace, emptyWorkspaces, essentialsSnapshot, nameProblem, normaliseWorkspaces,
  readWorkspaces, saveWorkspace, snapshotFor, switchWorkspace, workspaceNames, writeWorkspaces,
} from './workspaces.js';
import { closePanel, defaultDock, floatPanel } from './panelDock.js';

const memory = () => { const map = new Map(); return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)) }; };
const custom = () => closePanel(floatPanel(defaultDock(), 'layers', { x: 10, y: 10, w: 300, h: null }), 'advanced');

test('Essentials is the default dock and is always there', () => {
  const none = emptyWorkspaces();
  assert.equal(none.active, ESSENTIALS);
  assert.deepEqual(workspaceNames(none), [ESSENTIALS]);
  assert.deepEqual(snapshotFor(none, ESSENTIALS), { dock: defaultDock(), sideW: 0 });
  assert.deepEqual(essentialsSnapshot().dock, defaultDock());
});

test('names are tidied, and Essentials or an empty name cannot be saved', () => {
  assert.equal(cleanName('  Wide   view '), 'Wide view');
  assert.equal(cleanName('x'.repeat(80)).length, 32);
  assert.equal(nameProblem('   '), 'Type a name.');
  assert.match(nameProblem('essentials'), /built in/);
  assert.equal(nameProblem('Wide view'), null);
  const base = emptyWorkspaces();
  assert.equal(saveWorkspace(base, 'Essentials', custom(), 0), base);
  assert.equal(saveWorkspace(base, '  ', custom(), 0), base);
});

test('saving keeps the whole dock and the side width, and makes the workspace current', () => {
  const saved = saveWorkspace(emptyWorkspaces(), 'Wide view', custom(), 480);
  assert.equal(saved.active, 'Wide view');
  assert.deepEqual(workspaceNames(saved), [ESSENTIALS, 'Wide view']);
  assert.deepEqual(snapshotFor(saved, 'Wide view'), { dock: custom(), sideW: 480 });
  // A copy: changing the state afterwards does not change what was saved.
  const state = custom();
  const copy = saveWorkspace(emptyWorkspaces(), 'A', state, 0);
  state.closed.layers = true;
  assert.equal(snapshotFor(copy, 'A').dock.closed.layers, undefined);
  // Saving under the same name replaces it.
  const again = saveWorkspace(saved, 'Wide view', defaultDock(), 0);
  assert.deepEqual(snapshotFor(again, 'Wide view'), { dock: defaultDock(), sideW: 0 });
});

test('a side width outside the allowed range is the default width', () => {
  assert.equal(snapshotFor(saveWorkspace(emptyWorkspaces(), 'A', defaultDock(), 100), 'A').sideW, 0);
  assert.equal(snapshotFor(saveWorkspace(emptyWorkspaces(), 'A', defaultDock(), 900), 'A').sideW, 0);
  assert.equal(snapshotFor(saveWorkspace(emptyWorkspaces(), 'A', defaultDock(), NaN), 'A').sideW, 0);
});

test('switching and resetting read the saved snapshot; an unknown name changes nothing', () => {
  const saved = saveWorkspace(emptyWorkspaces(), 'Wide view', custom(), 480);
  const essentials = switchWorkspace(saved, ESSENTIALS);
  assert.equal(essentials.active, ESSENTIALS);
  assert.equal(switchWorkspace(essentials, 'Wide view').active, 'Wide view');
  assert.equal(switchWorkspace(essentials, 'Nope'), essentials);
  assert.equal(snapshotFor(essentials, 'Nope'), null);
});

test('deleting a saved workspace falls back to Essentials when it was current; Essentials stays', () => {
  const saved = saveWorkspace(saveWorkspace(emptyWorkspaces(), 'A', custom(), 0), 'B', defaultDock(), 0);
  assert.equal(canDelete(saved, 'A'), true);
  assert.equal(canDelete(saved, ESSENTIALS), false);
  assert.equal(deleteWorkspace(saved, ESSENTIALS), saved);
  const afterCurrent = deleteWorkspace(saved, 'B');
  assert.equal(afterCurrent.active, ESSENTIALS);
  assert.deepEqual(workspaceNames(afterCurrent), [ESSENTIALS, 'A']);
  const afterOther = deleteWorkspace(saved, 'A');
  assert.equal(afterOther.active, 'B');
});

test('storage round trips and distrusts what it reads', () => {
  const storage = memory();
  assert.deepEqual(readWorkspaces(storage), emptyWorkspaces());
  const saved = saveWorkspace(emptyWorkspaces(), 'Wide view', custom(), 480);
  writeWorkspaces(storage, saved);
  assert.deepEqual(readWorkspaces(storage), saved);
  storage.setItem(WORKSPACES_KEY, '{not json');
  assert.deepEqual(readWorkspaces(storage), emptyWorkspaces());
  const messy = normaliseWorkspaces({ active: 'Gone', saved: { Essentials: { dock: {} }, ' pad ': { dock: {} }, Ok: { dock: { order: ['advanced', 'bogus'] }, sideW: 500 }, Bad: 'x' } });
  assert.deepEqual(Object.keys(messy.saved), ['Ok']);
  assert.equal(messy.active, ESSENTIALS);
  assert.equal(messy.saved.Ok.dock.order.at(-1), 'advanced');
  assert.equal(messy.saved.Ok.sideW, 500);
});

test('a workspace remembers a full-width Timeline, and one without it says nothing', () => {
  const wide = saveWorkspace(emptyWorkspaces(), 'Timing', defaultDock(), 0, true);
  assert.equal(snapshotFor(wide, 'Timing').timeWide, true);
  assert.equal(normaliseWorkspaces(JSON.parse(JSON.stringify(wide))).saved.Timing.timeWide, true);
  assert.equal('timeWide' in snapshotFor(wide, ESSENTIALS), false);
});
