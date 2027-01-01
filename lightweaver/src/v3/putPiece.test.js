import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React, { act, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { LOAD_VERSION_ROUTE } from '../lib/artworkSend.js';
import { currentCardSwitch } from '../lib/cardSwitch.js';
import { createProjectLifecycle, replaceProjectLifecycle } from '../lib/projectLifecycle.js';

// Use the real picker hook, switch lock and lifecycle. Supply the surrounding
// providers and the two independent direct status replies without a device.
const modules = {
  'ProjectContext.jsx': 'export const useProject = () => window.editor',
  'CloudLibraryContext.jsx': 'export const useOptionalCloudLibrary = () => null',
  'CardActionsProvider.jsx': 'export const useCardActions = () => window.actions',
  'CardTabsContext.jsx': 'export const CARD_LOOK_MS = 30000, useCardTabs = () => null',
  'CardPickup.jsx': 'export const useOpenCardProject = () => null, readInstalledBackup = null, guardStarterPickup = null, EMPTY_CARD_BACKUP = null',
  'cardLink.js': `export const getCardLinkState = () => window.link, isCardLinkConnected = () => true,
    projectAfterLayoutBackup = (_, expected) => expected, cardIdAtHand = () => window.link.card.id,
    disconnectCardLink = () => { window.disconnected = true; }`,
  'cardTransport.js': `export const probeKnownStation = async () => ({ connected: true, readiness: window.link.readiness }),
    probeCardTransport = null, interruptedStatusRead = () => false`,
};
const providers = registerHooks({
  resolve(specifier, context, next) {
    const source = context.parentURL?.endsWith('/v3/useFoundCard.js') && modules[specifier.split('/').at(-1)];
    return source ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) } : next(specifier, context);
  },
});
const { useFoundCard } = await import('./useFoundCard.js').finally(() => providers.deregister());

async function chooseAnother(t, change = '') {
  const document = { nodeType: 9, addEventListener() {} };
  const prior = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT];
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  const card = { id: 'neon', projectId: 'tree' };
  const readiness = { cardId: card.id, projectId: card.projectId, bootId: 'one', projectRevision: 1, projectFingerprint: 'a'.repeat(32), projectHead: '' };
  const starts = [];
  let putPiece, committed, replace, route = '#screen=pattern', current = createProjectLifecycle({ generation: 8 });
  Object.assign(globalThis, { document, IS_REACT_ACT_ENVIRONMENT: true, window: {
    document, HTMLIFrameElement: class {},
    link: { card, readiness, state: 'connected-direct', host: 'neon.invalid', validatedBootId: 'one' },
    location: { get hash() { return route; }, set hash(next) { starts.push({ ...committed, route: next }); } },
    actions: { saveBeforeSwitch: async () => ({ ok: true }), openPieceItem: async (_, checks) => {
      const project = { document: { id: 'mandala' } };
      if (change !== 'device') assert.ok(await checks.verifyBeforeApply(project));
      assert.ok(checks.canApply());
      current = replaceProjectLifecycle(current);
      const marker = { generation: current.generation, revision: current.editedRevision };
      const update = () => replace({ id: change === 'wrong id' ? 'tree' : 'mandala', lifecycle: current });
      if (change === 'early') flushSync(update);
      else if (change === 'unmount') root.render(null);
      else update();
      if (change === 'device') return { ok: true, project: project.document, marker };
      return { ok: true, project, marker };
    } },
  } });
  t.after(async () => {
    await act(async () => root.unmount());
    [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT] = prior;
  });
  function Menu() {
    const [view, setView] = useState({ id: 'tree', lifecycle: current });
    replace = setView;
    window.editor = { serializeProject: () => ({ id: view.id }), projectLifecycle: view.lifecycle, readProjectLifecycle: () => current,
      isProjectLifecycleMarkerCurrent: marker => marker?.generation === current.generation && marker.revision === current.editedRevision };
    useLayoutEffect(() => {
      committed = { id: view.id, generation: view.lifecycle.generation };
      if (committed.generation === 8) return;
      if (change === 'edit') current = { ...current, editedRevision: 1 };
      if (change === 'reopen') current = replaceProjectLifecycle(current);
      if (change === 'card') window.link = { ...window.link, card: { id: 'oxygen' } };
      if (change === 'boot') window.link = { ...window.link, readiness: { ...readiness, bootId: 'two' } };
      if (change === 'head') window.link = { ...window.link, readiness: { ...readiness, projectHead: 'c'.repeat(64) } };
      if (change === 'address') window.link = { ...window.link, host: 'other.invalid' };
      if (change === 'navigation') route = '#screen=layout';
    });
    putPiece = useFoundCard().putPiece;
    return null;
  }
  await act(async () => root.render(React.createElement(Menu)));
  let attempt;
  await act(async () => {
    const item = change === 'device' ? { source: 'device', raw: { project: { id: 'mandala' } } }
      : { source: 'online', raw: { embeddedProjectId: 'mandala' } };
    attempt = putPiece(card, item, { withoutCopy: true, expectedProject: readiness });
  });
  const result = await attempt;
  assert.equal(currentCardSwitch(), null);
  return { result, starts };
}

test('Choose another cannot start install with the outgoing project while its replacement is rendering', async t => {
  const { result, starts } = await chooseAnother(t);
  assert.equal(result.ok, true);
  assert.deepEqual(starts, [{ id: 'mandala', generation: 9, route: LOAD_VERSION_ROUTE }]);
});

for (const change of ['early', 'device']) {
  test('Choose another installs once with an ' + (change === 'early' ? 'early commit' : 'offline project'), async t => {
    const { result, starts } = await chooseAnother(t, change);
    assert.equal(result.ok, true);
    assert.deepEqual(starts, [{ id: 'mandala', generation: 9, route: LOAD_VERSION_ROUTE }]);
  });
}

for (const change of ['edit', 'reopen', 'wrong id', 'card', 'boot', 'head', 'address', 'navigation', 'unmount']) {
  test('Choose another cancels before install on a later ' + change, async t => {
    const { result, starts } = await chooseAnother(t, change);
    assert.equal(result.ok, false);
    assert.deepEqual(starts, []);
  });
}
