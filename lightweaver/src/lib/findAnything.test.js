import test from 'node:test';
import assert from 'node:assert/strict';
import { FIND_TOOLS, findAnything, findPatterns } from './findAnything.js';
import { REAL_PATTERNS } from '../v3/v3-data.js';
import { studioViewFromHash } from './studioRoute.js';

const ids = found => found.commands.map(item => item.id);

test('a tool is found by what a person needs, from any page', () => {
  assert.equal(ids(findAnything({ query: 'dead light' }))[0], 'file-find-fault');
  assert.equal(ids(findAnything({ query: 'video' }))[0], 'file-film');
  assert.equal(ids(findAnything({ query: 'brain' }))[0], 'file-breathe');
  assert.ok(findAnything({ query: 'dead light' }).commands[0].where.includes('File'));
});

test('on its own page the menu command runs, once in the list', () => {
  const run = () => {};
  const menus = [{ label: 'File', items: [{ id: 'file-find-fault', label: 'Find a dead light…', run }, { id: 'file-info', label: 'Installation info', run }] }];
  const found = findAnything({ query: 'dead light', menus });
  assert.deepEqual(ids(found), ['file-find-fault']);
  assert.equal(found.commands[0].item.run, run);
  assert.deepEqual(ids(findAnything({ query: 'installation', menus })), ['file-info']);
});

test('patterns by name, by feel and by mood', () => {
  assert.equal(findPatterns(REAL_PATTERNS, 'ocean')[0].id, 'ocean');
  assert.ok(findPatterns(REAL_PATTERNS, 'slow warm').length >= 4);
  assert.ok(findPatterns(REAL_PATTERNS, 'candlelit temple').length >= 1);
  assert.equal(findPatterns(REAL_PATTERNS, 'xqzv').length, 0);
});

test('your comps and layers, and nothing for nothing', () => {
  const found = findAnything({ query: 'petal', comps: [{ name: 'In bloom' }], layers: [{ id: 'l1', name: 'Petals' }, { id: 'l2', name: 'Heart' }] });
  assert.deepEqual(found.layers.map(layer => layer.id), ['l1']);
  assert.deepEqual(findAnything({ query: '  ' }).commands, []);
});

test('every tool opens on a page that exists', () => {
  for (const tool of FIND_TOOLS) assert.ok(['card', 'layout', 'pattern'].includes(studioViewFromHash(tool.hash, { screenKeys: ['card', 'layout', 'pattern'], fallbackView: 'other' })), tool.hash);
});
