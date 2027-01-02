import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { activeColumnId, columnsOf, hasColumns, removeColumn, renameColumn, selectColumn } from '../../../lib/compColumns.js';
import { keepComp } from '../../../lib/compLock.js';

// Render just the arrangement tabs and their toolbar, without mounting the editor.
const source = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const panel = source('./LayersPanel.jsx');
const comp = panel.slice(panel.indexOf('const openCompId ='), panel.indexOf('const inPlaylist ='));
const tabs = panel.slice(panel.indexOf('const compsFoot ='), panel.indexOf('const controlBar ='));
const hint = source('./EmptyHint.jsx').replace('export function', 'function');
const { code } = transformSync(`${hint}\nfunction Row() { ${comp}\n${tabs}\nreturn tabRow; }`, { loader: 'jsx' });

function render({ groupings: arrangements, activeId }) {
  const deps = {
    React, activeColumnId, columnsOf, hasColumns, grouping: arrangements.find(item => item.id === activeId),
    arrangements, arrangementCount: arrangements.length,
    shownIndexes: arrangements.map((_, i) => i), mode: 'arrange', hiddenN: 0, hideUses: false, useCounts: new Map(),
    tabsRef: null, renaming: null, menu: null, inPlaylist: false, compsUsingSwatch: new Set(), Icon: {},
    newComp: assert.fail, duplicateArrangement: assert.fail, toggleComp: assert.fail, layerTint: () => '', liftHandlers: () => ({}),
  };
  const Row = Function(...Object.keys(deps), code + '\nreturn Row;')(...Object.values(deps));
  const html = renderToStaticMarkup(React.createElement(Row));
  for (const button of ['grouping-add', 'grouping-comp', 'grouping-menu']) assert.ok(html.includes(`data-testid="${button}"`));
  return {
    tabs: [...html.matchAll(/class="arr-tab-name">([^<]+)</g)].map(match => match[1]),
    foot: html.match(/class="lyr-foot-count[^"]*" title="([^"]+)">([^<]+)</)?.slice(1),
    hint: html.includes('data-testid="comps-empty-new"') && html.includes('New arrangement'),
  };
}

test('one arrangement names its selected comp and invites a second only while it has one', () => {
  const original = { activeId: 'pins', groupings: [{ id: 'pins', name: 'By GPIO', layers: [] }] };
  const first = { tabs: ['By GPIO'], foot: undefined, hint: true };
  assert.deepEqual(render(original), first);
  const made = keepComp(original, 'pins');
  const named = renameColumn(made.state, 'pins', made.columnId, 'TEST');
  assert.deepEqual(render(named), { tabs: ['By GPIO'], foot: ['TEST', 'TEST'], hint: false });
  assert.deepEqual(render(selectColumn(named, 'pins', made.keptId)), { ...first, hint: false });
  assert.deepEqual(render(removeColumn(named, 'pins', made.columnId)), first);
  const second = { id: 'edges', name: 'Edges', layers: [] };
  assert.deepEqual(render({ activeId: second.id, groupings: [...named.groupings, second] }),
    { tabs: ['By GPIO', 'Edges'], foot: undefined, hint: false });
});
