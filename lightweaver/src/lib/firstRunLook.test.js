import assert from 'node:assert/strict';
import test from 'node:test';
import * as looks from './firstRunLook.js';
import { createProjectLifecycle } from './projectLifecycle.js';
import { buildLivePreviewControlPayload, requireLivePreviewAcknowledgement } from './cardLiveControl.js';

const id = 'lw-012345678901';
const host = 'lotus.local';
const status = { cardId: id, bootId: 'live', projectId: 'lotus', projectRevision: 0, projectFingerprint: '', commandReady: true };
const link = { state: 'connected-direct', transport: 'direct', host, card: { id }, validatedBootId: 'live', operationGeneration: 4, readiness: status };
const pick = { id: 'fire', label: 'Fire' };
const optimistic = { view: { look: { patternId: pick.id, brightness: 0.9 }, patterns: [pick], blackout: false },
  command: { id: 19, patch: { patternId: pick.id } } };

function rig(options = {}) {
  const calls = [];
  let active = true, selected = link;
  const run = () => looks.playFirstRunLook({ link, host, optimistic, current: () => active }, {
    getLink: () => selected,
    claim: async target => {
      calls.push('claim');
      assert.equal(target, link);
      if (options.denied) throw Object.assign(new Error('Another window has control.'), { reason: 'controller-held' });
      return { check() {}, confirm: pattern => { assert.equal(pattern, pick); calls.push('confirm'); } };
    },
    handoff: async (piece, send) => {
      calls.push('handoff');
      assert.equal(piece.projectId, status.projectId);
      if (options.changed) selected = options.changed;
      return send();
    },
    push: async (look, control) => {
      calls.push('write');
      assert.equal(control.expectedCardId, id);
      assert.equal(control.expectedBootId, status.bootId);
      assert.equal(control.autoDiscover, false);
      assert.equal(control.previewStillCurrent(), true);
      assert.equal('brightness' in buildLivePreviewControlPayload(look, control), false);
      if (options.error) throw options.error;
      if (options.left) active = false;
      return requireLivePreviewAcknowledgement({ ok: true, cardId: id, appliedPatternId: pick.id, ...options.reply }, look, control);
    },
    readBack: async (_look, control) => {
      calls.push('read');
      assert.equal(control.expectedBootId, status.bootId);
      return options.readBack;
    },
  });
  return { run, calls };
}

const installed = { ...status, app: 'Lightweaver', provisioningContractVersion: 1, configSchemaVersion: 1,
  capabilitiesVersion: 2, firmwareVersion: '1.1.29', buildId: 'a'.repeat(40), runtimePhase: 'ready',
  knownGoodProject: true, configValid: true, safeMode: false, playbackReady: true, outputReady: true,
  provisionalSetup: false, currentPatternId: 'aurora' };
const paired = { id, address: host, firmwareVersion: installed.firmwareVersion, buildId: installed.buildId };
const legacy = { ...link, expectedCard: paired, readiness: installed };
const starter = { link: legacy, paired, project: { id: 'starter', layout: { starterPending: true } },
  projectLifecycle: createProjectLifecycle(), targetId: 'all', control: { state: 'free' } };

test('a trusted starter tile can play one compiled pattern without altering the editor or card settings', async () => {
  for (const [patternId, readiness] of [['plasma', installed], ['aurora', { ...installed,
    projectId: 'lightweaver-bench-discovery-v1', projectRevision: 1, currentPatternId: 'blackout' }]]) {
    const context = { ...starter, link: { ...legacy, readiness } };
    const before = structuredClone(context);
    const calls = [];
    const key = looks.starterPatternKey(context, patternId);
    assert.ok(key);
    await looks.playStarterPattern({ link: context.link, patternId, current: () => key === looks.starterPatternKey(context, patternId) }, {
      getLink: () => context.link,
      claim: async () => {
        calls.push('claim');
        return { check() {}, confirm: p => calls.push(p.id) };
      },
      handoff: async (piece, send) => {
        assert.equal(piece.projectId, readiness.projectId);
        return send();
      },
      push: async (look, options) => {
        calls.push('post');
        assert.equal(options.previewStillCurrent(), true);
        assert.equal(options.expectedBootId, readiness.bootId);
        assert.equal(options.pinTransport, true);
        assert.equal(options.autoDiscover, false);
        assert.deepEqual(buildLivePreviewControlPayload(look, options), { patternId, syncZones: true, cancelStream: true });
        return requireLivePreviewAcknowledgement({ ok: true, cardId: id, appliedPatternId: patternId }, look, options);
      },
    });
    assert.deepEqual(calls, ['claim', 'post', patternId]);
    assert.deepEqual(context, before);
  }
});

test('starter playback excludes drafts, zones, custom or substituted patterns and unsafe targets', () => {
  const key = (patch, pattern = 'plasma') => looks.starterPatternKey({ ...starter, ...patch }, pattern);
  for (const change of [{ targetId: 'strip-1' }, { project: { id: 'real', layout: { starterPending: false } } },
    { projectLifecycle: createProjectLifecycle({ editedRevision: 1 }) },
    { projectLifecycle: createProjectLifecycle({ restored: true }) },
    { projectLifecycle: createProjectLifecycle({ persistence: { destination: 'file', revision: 0 } }) },
    { paired: null }, { paired: { ...paired, id: 'lw-000000000000' } }, { paired: { ...paired, address: 'wrong.local' } },
    { paired: { ...paired, exactWritesRequired: true } }, { control: { state: 'owned', busy: true } },
    ...['other', 'view', 'busy'].map(state => ({ control: { state } })),
    ...[{ validatedBootId: '' }, { expectedCard: null }, { requiresStableRevalidation: true }, { transport: 'bridge' },
      { state: 'revalidating' }, { handoffCorrelation: 'new' }].map(patch => ({ link: { ...legacy, ...patch } })),
    ...[{ knownGoodProject: false }, { provisionalSetup: true }, { provisionalSetup: undefined }, { projectId: '' },
      { projectId: 'starter' }, { productionJobId: 'job' }, { projectFingerprint: 'ab'.repeat(16) },
      { commandReady: false }, { playbackReady: false }, { safeMode: true }, { streaming: true }, { controller: { busy: true } },
      { outputSourceClass: 'external' }, { wiringProbation: { active: true } }, { wifi: { transitionPending: true } },
      { cardId: 'lw-000000000000' }, { bootId: 'later' }].map(patch => ({ link: { ...legacy, readiness: { ...installed, ...patch } } })),
  ]) assert.equal(key(change), '', JSON.stringify(change));
  for (const pattern of ['my-custom-look', 'gradient', 'blackout', '']) assert.equal(key({}, pattern), '');
  for (const change of [{ projectLifecycle: createProjectLifecycle({ generation: 1 }) },
    { link: { ...legacy, disconnectGeneration: 1 } }, { link: { ...legacy, readiness: { ...installed, projectRevision: 1 } } },
    { link: { ...legacy, operationGeneration: 5 } }]) assert.notEqual(key(change), key({}));
});

test('a switch, late rival or hidden editor during a starter claim cannot send or retry', async () => {
  for (const denied of [false, true]) {
    let current = true;
    const calls = [];
    const play = looks.playStarterPattern({ link: legacy, patternId: 'plasma', current: () => current }, {
      getLink: () => legacy,
      claim: async () => {
        calls.push('claim');
        if (denied) throw Object.assign(new Error('held'), { reason: 'controller-held' });
        current = false;
        return { check() {}, confirm: () => calls.push('confirmed') };
      },
      handoff: async (_piece, send) => send(),
      push: async () => calls.push('post'),
    });
    await assert.rejects(play, { reason: denied ? 'controller-held' : 'superseded' });
    assert.deepEqual(calls, ['claim']);
  }
});

test('an explicit guide tap claims once and confirms only the applied installed pattern', async () => {
  const { run, calls } = rig();
  assert.equal((await run()).appliedPatternId, pick.id);
  assert.deepEqual(calls, ['claim', 'handoff', 'write', 'confirm']);
});

test('another window, a changed selection or a closed guide cannot approve a first look', async () => {
  const denied = rig({ denied: true });
  await assert.rejects(denied.run(), { reason: 'controller-held' });
  assert.deepEqual(denied.calls, ['claim']);
  for (const changed of [
    { ...link, operationGeneration: 5 },
    { ...link, card: { id: 'lw-012345678902' } },
    { ...link, host: 'elsewhere.local' },
    { ...link, validatedBootId: 'later', readiness: { ...status, bootId: 'later' } },
    { ...link, readiness: { ...status, projectRevision: 1 } },
  ]) {
    const attempt = rig({ changed });
    await assert.rejects(attempt.run(), { reason: 'superseded' });
    assert.deepEqual(attempt.calls, ['claim', 'handoff']);
  }
  const left = rig({ left: true });
  await assert.rejects(left.run(), { reason: 'superseded' });
  assert.equal(left.calls.includes('confirm'), false);
});

test('the guide reads a lost reply on the same boot once and never resends', async () => {
  const error = Object.assign(new Error('timeout'), { reason: 'timeout' });
  const matched = rig({ error, readBack: { ok: true, appliedPatternId: pick.id, readBack: true } });
  assert.equal((await matched.run()).readBack, true);
  assert.deepEqual(matched.calls, ['claim', 'handoff', 'write', 'read', 'confirm']);
  const lost = rig({ error });
  await assert.rejects(lost.run(), { reason: 'installed-look-uncertain' });
  assert.deepEqual(lost.calls, ['claim', 'handoff', 'write', 'read']);
  for (const fields of [{ reply: { streamKept: true } }, { reply: { bootId: 'later' } },
    { error: Object.assign(new Error('busy'), { status: 409 }) }, { error: Object.assign(new Error('timeout'), { requestSent: false }) }]) {
    const refused = rig(fields);
    await assert.rejects(refused.run());
    assert.deepEqual(refused.calls, ['claim', 'handoff', 'write']);
  }
});
