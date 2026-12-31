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
    cardSave: { status: 'idle' }, keeping: {}, keepsItself: false, previewCue: false, holdPreviewSave: false,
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

test('a Studio-only look cannot offer a save, a card switch or setup', () => {
  const local = { editingProjectOnly: true, keepsItself: true, pieceHasLook: true };
  for (const connected of [false, true]) {
    const html = render({ ...local, connected, useFollow: () => ({ state: '' }) });
    assert.match(html, /disabled=""[^>]*>Studio only<\/button>/);
    assert.match(html, /This Lab design stays in Studio and Patterns/);
    assert.doesNotMatch(html, /Save to Spirit|Piece not connected|On the piece|Set up |stores this design/);
  }
  const blank = { ...local, connected: false, useSyncExternalStore: () => ({ cardBlank: true, host: 'empty.local' }) };
  assert.match(render(blank), /disabled=""[^>]*>Studio only<\/button>/);
  for (const view of [local, blank]) {
    assert.match(render({ ...view, lightCheckState: () => 'light-test' }), /Checking the lights/);
    assert.match(render({ ...view, storing: true }), /Keeping it on the piece/);
  }
  const off = render({ ...local, following: 'lights-off' });
  assert.match(off, /Lights are off/);
  assert.match(off, /disabled=""[^>]*>Studio only<\/button>/);
});

test('a pending frame cannot hide a disconnect, light test or save in progress', () => {
  const late = { keepsItself: true, pieceIsOurs: true, useFollow: () => ({ state: 'reconnecting' }), keeping: { frameDelayed: true } };
  assert.match(render(late), /Waiting for the card/);
  assert.match(render({ ...late, keeping: {} }), /Reconnecting/);
  assert.match(render({ ...late, connected: false }), /Reconnecting/);
  assert.match(render({ ...late, lightCheckState: () => 'light-test' }), /Checking the lights/);
  assert.match(render({ ...late, storing: true }), /Keeping it on the piece/);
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

// Render the actual installation chip with the props supplied by Patterns.
// A comp changes the document. A native section changes the preview only,
// so the remainder of that document can still match the installed copy.
function chipText(relationship, overrides = {}) {
  const chip = source('../SetupJourneyChip.jsx').replace(/^import .*$/gm, '')
    .replace('export function SetupJourneyChip', 'function SetupJourneyChip').replace('export default SetupJourneyChip;', '');
  const chipStart = patterns.indexOf('<SetupJourneyChip ');
  const chipSlot = patterns.slice(chipStart, patterns.indexOf('/>', chipStart) + 2);
  const local = patterns.indexOf('const pendingInstall = pendingSaveRef.current;');
  const state = local < 0 ? '' : patterns.slice(local, patterns.indexOf('const keepsItself =', local));
  const link = { card: { id: 'one' }, readiness: { cardId: 'one', projectId: 'art' } };
  const values = {
    React, useSetupJourney: () => ({}),
    deriveCardSessionView: () => ({ capabilities: { installedControl: true }, draft: { relationship } }),
    cardLink: link, cardLifecycle: {}, currentProject: { id: 'art' }, projectId: 'art', liveCardId: 'one',
    projectLifecycle: { generation: 2, editedRevision: 1 }, active: true, connected: true, switchingCard: false,
    keeping: { waiting: true }, pieceIsOurs: true, storing: false, cardSave: { status: 'idle' },
    hasChangedAssignments: relationship === 'matches', pendingSaveRef: { current: null }, ...overrides,
  };
  const jsx = chip + '\nconst Slot = () => {' + state + 'return (' + chipSlot + ');};';
  const { code } = transformSync(jsx, { loader: 'jsx' });
  const Slot = Function(...Object.keys(values), code + '\nreturn Slot;')(...Object.values(values));
  return renderToStaticMarkup(React.createElement(Slot)).replace(/<[^>]*>/g, '');
}

test('the installed chip identifies strip-only playback without hiding a pending save or a mismatch', () => {
  const partial = {
    deriveCardSessionView: () => ({ capabilities: { installedControl: true }, draft: { relationship: 'matches', partial: true } }),
    keeping: {}, hasChangedAssignments: false,
  };
  assert.equal(chipText('matches', partial), 'On the card · Partial copy');
  assert.equal(chipText('matches', { ...partial, keeping: { waiting: true } }), 'Save pending');
  assert.equal(chipText('matches', { ...partial, cardLifecycle: { projectIdRelationship: 'different' } }), 'Card holds another project');
});

test('a delay names what this save is waiting for only while the same project has control', () => {
  const keeping = { waiting: true, waitingFor: 'card' };
  assert.equal(chipText('matches', { keeping }), 'Save waits for card');
  assert.equal(chipText('differs', { keeping: { waitingFor: 'preview' } }), 'Save waits for preview');
  assert.equal(chipText('matches', { keeping, storing: true }), 'Saving changes…');
  assert.equal(chipText('differs', { keeping, switchingCard: true }), 'Draft kept separately');
  assert.equal(chipText('differs', { keeping, pieceIsOurs: false }), 'Draft kept separately');
  assert.equal(chipText('differs', { keeping, cardLifecycle: { projectIdRelationship: 'different' } }), 'Card holds another project');
});

test('both whole-piece and section previews show the pending save instead of a separate draft or an installed look', () => {
  assert.deepEqual([chipText('differs'), chipText('matches')], ['Save pending', 'Save pending']);
  assert.equal(chipText('differs', { storing: true, keeping: {} }), 'Saving changes…');
  const write = { keeping: {}, pieceIsOurs: false, storing: true, cardSave: { status: 'pending' } };
  const receipt = { cardId: 'one', projectId: 'art', generation: 2, projectRevision: 1 };
  const sent = change => chipText('differs', { ...write, pendingSaveRef: { current: { ...receipt, ...change } } });
  assert.equal(sent({}), 'Saving changes…');
  for (const changed of [{ cardId: 'two' }, { projectId: 'other' }, { generation: 3 }, { projectRevision: 0 }]) {
    assert.equal(sent(changed), 'Draft kept separately');
  }
  assert.equal(chipText('matches', { keeping: {} }), 'Not saved yet');
  assert.equal(chipText('matches', { keeping: {}, hasChangedAssignments: false }), 'On the card · Installed project');
  assert.equal(chipText('differs', { keeping: {}, pieceIsOurs: false }), 'Draft kept separately');
  assert.equal(chipText('differs', { switchingCard: true }), 'Draft kept separately');
  assert.equal(chipText('differs', { cardLifecycle: { projectIdRelationship: 'different' } }), 'Card holds another project');
});
