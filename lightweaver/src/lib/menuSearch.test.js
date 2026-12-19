import test from 'node:test';
import assert from 'node:assert/strict';
import { searchMenus } from './menuSearch.js';

const run = () => {};
const menus = [
  { id: 'view', label: 'View', items: [{ id: 'zoom-in', label: 'Zoom in', run }, { sep: true }, { heading: 'Interface brightness' }, { id: 'dark', label: 'Dark', run }] },
  { id: 'object', label: 'Object', items: [{ id: 'flip-h', label: 'Flip horizontal', run }, { id: 'no-run', label: 'Flip later' }] },
];

test('finds commands by every typed word, in menu order, and skips separators and headings', () => {
  assert.deepEqual(searchMenus(menus, 'flip').map(r => r.item.id), ['flip-h']);
  assert.deepEqual(searchMenus(menus, 'ZOOM').map(r => r.item.id), ['zoom-in']);
  assert.deepEqual(searchMenus(menus, 'view dark').map(r => r.menu), ['View']);
  assert.deepEqual(searchMenus(menus, '   '), []);
  assert.deepEqual(searchMenus(menus, 'brightness'), []);
});
