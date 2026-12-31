import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beginToolPlayback } from '../components/layout/hooks/layoutToolPress.js';
import { useFollowStopped } from '../components/layout/hooks/useFollowStopped.js';
import { useFollowRetry } from '../components/layout/hooks/useFollowRetry.js';
import { captureCompPress, compReplayKey } from './compReplay.js';
import { editorLeads } from '../lib/editorControl.js';
import { guardSwitchedEditor, resumeEditor, useEditorPaused } from '../lib/installedLook.js';
import { selectedTestTarget, testGrantLoss, testGrantMatches, testTarget } from '../lib/lightTestSession.js';
import { followOf, getFollow, usePublishFollow } from '../lib/followState.js';
import { lightsHeld, suspendLights } from '../lib/lightsHold.js';
import { lightsStateOf, liveStreamProblem } from '../lib/lightsStateLine.js';
import { wiringGuardFor } from '../lib/cardWiringMatch.js';

// Both modules are plain functions. Exercise their actual React effects and
// cleanup in memory, substituting the card, transport and page context.
function load(path, names, imports) {
  const body = readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^(import |export \{).*$/gm, '').replace(/^export /gm, '');
  const bindings = { ...React, ...imports };
  return Function(...Object.keys(bindings), '"use strict";\n' + body + '\nreturn {' + names + '};')(...Object.values(bindings));
}

async function playing(t, { passive = false, replacement = false } = {}) {
  // CompCardPreview returns null. It never draws or needs a real document.
  const document = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
  const previous = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT];
  Object.assign(globalThis, { window: { document, HTMLIFrameElement: class {} }, document, IS_REACT_ACT_ENVIRONMENT: true });
  let root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  const unmount = async () => { if (root) await act(async () => root.unmount()); root = null; };
  t.after(async () => {
    await unmount();
    [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT] = previous;
  });

  const id = 'lw-010203040516', projectId = 'mandala';
  const outputs = [{ pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }];
  const paired = { id, pickerSelectionId: 'chosen' };
  const link = { expectedCard: paired, card: { id }, validatedBootId: 'one', host: 'lightweaver.local',
    state: 'connected-direct', transport: 'direct', operationGeneration: 4,
    readiness: { cardId: id, projectId, outputs, commandReady: true, bootId: 'one', projectRevision: 3 } };
  const state = { control: { state: 'free', generation: 3 }, switching: false, requests: 0, claim: null };
  const control = () => state.control;
  const owned = () => control().state === 'owned';
  const request = async (_, options) => {
    assert.equal(options.test, true);
    state.requests++;
    state.control = { state: 'owned', reason: 'test', generation: 4 };
    return { ok: true };
  };
  const subscribe = () => () => {};
  const director = {
    subscribe, getFrontScreen: () => 'pattern', statusFor: () => null, whenSettled: async () => {}, forget() {},
    claim(entry) {
      assert.equal(state.claim, null);
      state.claim = entry;
      return { release({ immediate }) { assert.equal(immediate, true); state.claim = null; }, setSource() {} };
    },
  };
  const common = { useEditorController: control, useCheckingLights: () => false, editorLeads };
  const stream = load('../components/layout/hooks/useLiveFrameStream.js',
    'useLiveFrameStream, claimLiveStream, releaseLiveStream, useLiveStreamOwner', {
      ...common, document, subscribeCardLink: subscribe, subscribeCardSwitch: subscribe,
      getCardLinkState: () => link, cardSwitchPending: () => state.switching, checkingFirstLights: () => false,
      getLightsDirector: () => director, getCardController: control, canControlCard: owned,
      selectedTestTarget, testGrantLoss, testGrantMatches, testTarget,
      beginToolPlayback: (target, source) => beginToolPlayback(target, source, request, owned, control),
    });
  const { CompCardPreview } = load('./CompCardPreview.jsx', 'CompCardPreview', {
    ...common, ...stream, useEditorPaused, useFollowPower: () => '', useFollowRetry, useFollowStopped,
    compFrameReader: () => pixels => pixels, wiringGuardFor, lightsHeld, followOf, usePublishFollow,
    liveStreamProblem, lightsStateOf, compReplayKey,
    captureCompPress: (event, options) => captureCompPress(event, options, () => ({ link, paired, control: control() })),
  });
  const segments = [], replayRef = { current: null }, frame = { current: { segments, pixels: 'first' } };
  const props = { segments, frame, compiled: { outputs }, cardLink: link, permitted: true, projectId,
    holding: { current: false }, replayRef, replayScope: '1/0/g1/c1', source: 'By GPIO · Plasma' };
  const render = previewError => act(async () => {
    root.render(React.createElement(CompCardPreview, { ...props, previewError }));
  });
  if (replacement) {
    state.control = { state: 'owned', reason: 'take', generation: 4 };
    state.lifecycle = { generation: 1 };
    const check = guardSwitchedEditor(link, () => state.lifecycle, control);
    state.lifecycle = { generation: 2, editedRevision: 0 };
    check();
    state.edit = () => resumeEditor(id, projectId);
    t.after(state.edit);
  }
  await render(null);
  assert.equal(state.requests, 0);
  if (passive) return { state, render };
  await act(async () => replayRef.current({ isTrusted: true, type: 'click' }));
  assert.equal(state.claim.getFrame(), 'first');
  assert.equal(state.claim.validate(), true);
  assert.equal(editorLeads(control()), false);
  const pause = async () => {
    frame.current = null;
    await render({ waiting: true });
    assert.equal(state.claim, null, 'do not repeat the last picture while the renderer is late');
    assert.equal(getFollow().state, 'preview-waiting');
  };
  const fresh = async () => {
    frame.current = { segments, pixels: 'fresh' };
    if (root) await render(null);
    assert.equal(state.requests, 1, 'an audition never asks again');
  };
  return { state, pause, fresh, render, unmount };
}

test('an owned replacement makes no passive frame claim before the next edit', async t => {
  const { state, render } = await playing(t, { passive: true, replacement: true });
  for (const error of [null, { waiting: true }, null]) {
    assert.equal(state.claim, null);
    await render(error);
  }
  assert.equal(state.claim, null);
  assert.equal(getFollow().state, 'paused');
  await act(async () => state.edit());
  assert.equal(state.claim.getFrame(), 'first');
  assert.equal(state.claim.validate(), true);
  assert.equal(state.requests, 0, 'the switch and the edit take no new grant');
});

test('an unowned draft remains a viewer during local renderer delays', async t => {
  const { state, render } = await playing(t, { passive: true });
  for (const delay of [true, false, true, false]) {
    await render(delay ? { waiting: true } : null);
    assert.equal(getFollow().state, 'viewing');
    assert.equal(state.claim, null);
    assert.equal(state.requests, 0);
  }
  await render('Pattern preview stopped');
  assert.equal(getFollow().state, 'preview-stopped');
});

test('one 800ms delayed frame pauses an armed comp replay until the next fresh picture', async t => {
  const { state, pause, fresh } = await playing(t);
  await wait(550);
  await pause();
  await wait(250);
  assert.equal(state.claim, null);
  await fresh();
  assert.equal(state.claim?.getFrame(), 'fresh');
  assert.equal(state.claim.validate(), true);
  assert.equal(state.control.reason, 'test');
});

for (const interruption of ['lost control', 'switch', 'stop', 'unmount', 'terminal error']) {
  test('a waiting replay ends on ' + interruption, async t => {
    const { state, pause, fresh, render, unmount } = await playing(t);
    await pause();
    if (interruption === 'stop') await act(() => suspendLights('stop'));
    if (interruption === 'unmount') await unmount();
    if (interruption === 'terminal error') await render('Pattern preview stopped');
    if (interruption === 'lost control' || interruption === 'switch') {
      const previous = state.control;
      if (interruption === 'lost control') state.control = { state: 'other', generation: 5 };
      else state.switching = true;
      await render({ waiting: true });
      state.switching = false;
      state.control = previous;
    }
    await fresh();
    assert.equal(state.claim, null);
  });
}
