import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Render the control panel's actual receipt without starting a director,
// controller or transport. An accepted frame can be less than a second old
// while the next picture is already late.
const menu = readFileSync(new URL('./ControllerMenu.jsx', import.meta.url), 'utf8');
const { code } = transformSync(menu.slice(menu.indexOf('function FrameTimes'), menu.indexOf('export function ControllerMenu')),
  { loader: 'jsx' });
function render(state, patch = {}) {
  const frame = { cardId: 'one', projectId: 'piece', bootId: 'boot', ackAt: 9450, changedAt: 9450,
    screen: 'pattern', level: 'screen', ...patch };
  const values = { React, useState: () => [10000], useEffect() {}, Date: { now: () => 10000 },
    getFrameEvidence: () => frame, useFollow: () => ({ who: 'patterns', state }) };
  const Timer = Function(...Object.keys(values), code + '\nreturn FrameTimes;')(...Object.values(values));
  return renderToStaticMarkup(React.createElement(Timer,
    { id: 'one', status: { bootId: 'boot', projectId: 'piece' }, grantedAt: 9000 }));
}

test('the control panel distinguishes a recent previous picture while Patterns waits or starts', () => {
  for (const state of ['preview-waiting', 'starting', 'preview-stopped', 'reconnecting']) {
    assert.match(render(state), /Previous picture/);
  }
  assert.match(render('follows'), /Last frame accepted 0s ago · Picture changed 0s ago/);
  assert.doesNotMatch(render('follows'), /Previous picture/);
  assert.doesNotMatch(render('preview-waiting', { level: 'test' }), /Previous picture/);
  for (const patch of [{ cardId: 'other' }, { bootId: 'prior' }, { projectId: 'other' }, { ackAt: 8500 }]) {
    assert.equal(render('preview-waiting', patch), '');
  }
});
