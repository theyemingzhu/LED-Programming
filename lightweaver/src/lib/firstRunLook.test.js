import assert from 'node:assert/strict';
import test from 'node:test';
import { playFirstRunLook } from './firstRunLook.js';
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
  const run = () => playFirstRunLook({ link, host, optimistic, current: () => active }, {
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
