import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import React from 'react';
import { normalizeCardCustomerControls } from './cardCustomerControls.js';

// Run the drawer's real selector with card data, without opening a connection.
const drawer = readFileSync(new URL('../components/card/CardControlDrawer.jsx', import.meta.url), 'utf8');
const helpers = drawer.slice(drawer.indexOf('function percent('), drawer.indexOf('export function CardControlDrawer'));
const select = drawer.slice(drawer.indexOf('<select aria-label="Pattern"'), drawer.indexOf('</select>') + 9);
const { code } = transformSync(helpers + '\nconst picker = (view, runControl, mutationDisabled) => (' + select + ');', { loader: 'jsx' });
const picker = new Function('React', code + '\nreturn picker;')(React);

function choices(labels, currentId) {
  const patterns = labels.map((label, i) => ({ id: 'saved-' + i, label }));
  const view = normalizeCardCustomerControls({ zones: [{ id: 'all' }] }, { patterns, currentId });
  const commands = [];
  const { props } = picker(view, patch => commands.push(patch), false);
  const options = React.Children.toArray(props.children).filter(React.isValidElement).map(option => option.props);
  assert.deepEqual(view.patterns.map(pattern => pattern.label), labels);
  assert.deepEqual(commands, []);
  return { options, props, commands };
}

test('the drawer distinguishes repeated looks by card position without changing any control ID', () => {
  const labels = ['Plasma', 'Ocean', 'Fire', 'Plasma', 'Ocean', 'Fire', 'Fire', 'Current sections'];
  const { options, props, commands } = choices(labels, 'saved-5');
  assert.deepEqual(options.map(option => option.children), [
    'Plasma · 1', 'Ocean · 2', 'Fire · 3', 'Plasma · 4', 'Ocean · 5', 'Fire · 6', 'Fire · 7', 'Current sections',
  ]);
  assert.deepEqual(options.map(option => option.value), labels.map((_, i) => 'saved-' + i));
  assert.equal(props.value, 'saved-5');
  props.onChange({ target: options[6] });
  assert.deepEqual(commands, [{ patternId: 'saved-6' }]);
});

test('unique titles stay unchanged and a playing preview never shifts the saved positions', () => {
  const titles = ['Aurora', 'Fire'];
  assert.deepEqual(choices(titles, 'saved-0').options.map(option => option.children), titles);
  const { options, props } = choices(['Fire', 'Fire', 'Fire · 1'], 'plasma');
  assert.equal(props.value, '');
  assert.equal(options[0].value, '');
  assert.equal(options[2].children, 'Fire · 2');
  assert.equal(options[3].children, 'Fire · 1');
  assert.equal(new Set(options.slice(1).map(option => option.children)).size, 3);
});
