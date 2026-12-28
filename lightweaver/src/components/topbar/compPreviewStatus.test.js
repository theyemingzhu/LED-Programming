import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Render the actual Patterns slot and status together. No transport or editor
// is mounted. The save child stands in for the existing guarded action.
const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const status = source('./PieceStatus.jsx').replace(/^import .*$/gm, '').replace('export function PieceStatus', 'function PieceStatus');
const patterns = source('../../v3/lw-pattern.jsx');
const start = patterns.indexOf('<PieceStatus testId="pattern-install-on-card"');
const slot = patterns.slice(start, patterns.indexOf('</PieceStatus>', start) + '</PieceStatus>'.length);
const { code } = transformSync(status + '\nconst Slot = () => (' + slot + ');', { loader: 'jsx' });

function render(overrides = {}) {
  const link = { card: { id: 'spirit' }, readiness: { projectId: 'mandala' }, state: 'connected-direct' };
  const values = {
    React, useId: React.useId, useSyncExternalStore: () => link, subscribeCardLink: null, getCardLinkState: null,
    useFollow: () => ({ state: 'follows' }), useEditorController: () => ({}), useCheckingLights: () => false,
    useCardTabs: () => null, useProject: () => ({}), subscribePinTest: null, lightCheckState: () => '',
    TakeBackButton: () => React.createElement('button', null, 'Take back'),
    SaveToCardButton: ({ disabled }) => React.createElement('button', { disabled }, 'Save to Spirit'),
    cardLink: link, projectId: 'mandala', comp: true, connected: true, pieceHasLook: false, pieceIsOurs: false,
    cardSave: { status: 'idle' }, keepsItself: false, previewCue: false, holdPreviewSave: false,
    colorOrderOpen: false, switchingCard: false, compPreviewError: null, storing: false, following: null,
    hasUnsavedLookChanges: true, cardBlackedOut: false, editingProjectOnly: false, handoffInvalid: false,
    stackInstallBlockerIds: null, installGate: { allowed: true }, installPreparing: false,
    savingLayoutCopy: false, currentSave: false, ...overrides,
  };
  const Slot = Function(...Object.keys(values), code + '\nreturn Slot;')(...Object.values(values));
  return renderToStaticMarkup(React.createElement(Slot));
}

test('a separate same-project comp is live but needs a deliberate save', () => {
  const html = render();
  assert.match(html, /data-follow="follows"/);
  assert.match(html, /Live preview only/);
  assert.match(html, /won’t save automatically/);
  assert.match(html, /<button>Save to Spirit<\/button>/);
  assert.doesNotMatch(html, /after two quiet minutes/);
});

test('ordinary storage and native playback keep their existing labels', () => {
  const automatic = render({ keepsItself: true, pieceIsOurs: true });
  assert.match(automatic, /The piece follows your screen/);
  assert.match(automatic, /after two quiet minutes/);
  assert.doesNotMatch(automatic, /Live preview only|Save to Spirit/);
  for (const override of [{ comp: false }, { projectId: 'another' }, { cardSave: { status: 'failed' } }]) {
    assert.match(render(override), /The piece follows your screen/);
  }
});

test('a separate comp never replaces a safety notice or unlocks a blocked save', () => {
  for (const state of ['preview-waiting', 'preview-stopped', 'paused', 'window', 'viewing', 'lights-off']) {
    const html = render({ following: state, installGate: { allowed: false } });
    assert.match(html, new RegExp('data-follow="' + state + '"'));
    assert.doesNotMatch(html, /Live preview only/);
    assert.match(html, /<button disabled="">Save to Spirit<\/button>/);
  }
  assert.match(render({ lightCheckState: () => 'light-test' }), /Checking the lights/);
  assert.match(render({ storing: true }), /Keeping it on the piece/);
});
