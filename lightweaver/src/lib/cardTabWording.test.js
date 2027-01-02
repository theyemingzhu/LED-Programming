import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cardFooterNeedsSave, cardReportedLedCount, deriveCardLifecycle } from './cardLifecycle.js';
import { deriveCardSessionView } from './cardSessionView.js';
import * as bar from './cardTabs.js';
import { CHIP_FRESH_MS, chipFirmware } from './cardChipFirmware.js';

// Render the actual tab and its open menu together, without mounting any transport.
const source = file => readFileSync(new URL('../components/card/' + file, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '');
const tabs = source('CardTabs.jsx').replace("const [openId, setOpenId] = useState('')", 'const [openId, setOpenId] = useState(openTabId)');
const { code } = transformSync(tabs + '\n' + source('CardTabMenu.jsx'), { loader: 'jsx' });

function render(project, { live = true, selected = true } = {}) {
  const tab = { id: 'oxygen', displayName: 'Oxygen', piece: 'Tree', projectId: 'tree', isLive: live, dot: 'on', status: 'Connected' };
  const id = live ? tab.id : 'other';
  const link = { state: 'connected-direct', card: { id }, validatedBootId: 'boot', readiness: {
    cardId: id, bootId: 'boot', runtimePhase: 'ready', commandReady: true, playbackReady: true, outputReady: true,
    knownGoodProject: true, projectId: 'tree', projectRevision: 1, projectFingerprint: 'abc', projectName: 'Tree',
  } };
  const open = { id: 'tree', revision: 1, fingerprint: 'abc', ...project };
  const lifecycle = deriveCardLifecycle({ link, project: open });
  const session = deriveCardSessionView({ link, lifecycle, project: open });
  const deps = {
    ...React, React, ...bar, CHIP_FRESH_MS, chipFirmware, cardFooterNeedsSave, cardReportedLedCount, openTabId: tab.id,
    useCardTabs: () => ({ tabs: [tab], edited: selected ? tab : null, liveId: id, connected: true, artworks: [] }),
    useLiveCardMenu: () => ({ cardLink: link, summary: { project: { state: 'matches', line: 'Tree is on this card' } } }),
    useProject: () => ({ projectId: 'tree' }), useFoundCard: () => ({}), useOptionalCloudLibrary: () => null,
    useLayoutEffect: () => {}, useSyncExternalStore: () => false, subscribePieceSetup: null, checkingJoinedPieceId: null,
    subscribeCardControllers: null, hasControllerRows: null, useLiveStreamOwner: () => false, useLiveStreamFollowing: () => false,
    createPortal: element => element, document: {}, isCardTransportConnected: () => true, controllerMenuScope: () => id,
    ControllerMenu: () => null, CardStatusControl: () => null, usePlaceAbove: () => null, useDismiss: () => {},
  };
  const CardTabs = Function(...Object.keys(deps), code + '\nreturn CardTabs;')(...Object.values(deps));
  return renderToStaticMarkup(React.createElement(CardTabs, {
    link, lifecycle: { ...lifecycle, label: 'Connected' }, session, surface: 'card-control', actions: { manage: true },
  }));
}

function checkEditing(html, words) {
  assert.deepEqual([html.match(/title="Oxygen: Connected\. Tree is on it\. ([^"]*)"/)?.[1],
    html.match(/<p>(You are editing [^<]*)<\/p>/)?.[1]], [words, words]);
}

test('the pencil alone never claims the open draft matches what is on the card', () => {
  for (const project of [{ revision: 2 }, { fingerprint: 'def' }, { liveFingerprint: 'def', syncedFingerprint: 'abc' }]) {
    const html = render(project);
    checkEditing(html, 'You are editing a draft in Studio.');
    assert.match(html, /<p>Tree is on this card<\/p>/);
    assert.match(html, /data-testid="card-menu-controls"/);
  }
});

test('a verified copy keeps the installed wording and a partial copy is identified', () => {
  checkEditing(render({}), 'You are editing it.');
  const origin = { kind: 'card-partial', cardId: 'oxygen' };
  checkEditing(render({ origin }), 'You are editing a partial copy.');
  checkEditing(render({ origin, revision: 2 }), 'You are editing a draft in Studio.');
  assert.doesNotMatch(render({ layout: { starterPending: true } }), /You are editing/);
});

test('another tab cannot borrow the live match or lose its switch action', () => {
  checkEditing(render({}, { live: false }), 'You are editing a draft in Studio.');
  const inactive = render({}, { live: false, selected: false });
  assert.doesNotMatch(inactive, /You are editing/);
  assert.match(inactive, /Press to edit Tree\./);
  assert.match(inactive, /data-testid="card-menu-edit"/);
});
