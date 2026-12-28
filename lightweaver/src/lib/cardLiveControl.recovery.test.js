import assert from 'node:assert/strict';
import test from 'node:test';
import { getCardLinkState, getSharedCardLink, reportDirectCardStatus } from './cardLink.js';
import { observeCardController } from './cardController.js';
import { activateCardTransport, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { recoverCardLights } from './cardLiveControl.js';

async function recover(t, cardId, { change, rebootReply, afterReboot, retain, probe, onProbe } = {}) {
  // The fake card answers on each 1 ms tick. A slow test worker must not
  // consume the 110 ms restart window before the second answer arrives.
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const host = '192.168.1.70';
  let status = { app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.9.1',
    buildId: 'b'.repeat(40), runtimePhase: 'ready', cardId, bootId: 'boot-1', knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true, projectId: 'tree', projectHead: 'a'.repeat(64),
    capabilities: { controllerLease: 1, exactWrites: { version: 1 } }, controller: { active: false, generation: 0, busy: false } };
  const values = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, name: 'Bonsai', address: host,
    buildId: status.buildId, firmwareVersion: status.firmwareVersion, exactWritesRequired: true, pickerSelectionId: 'one' })]]);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } });
  const before = globalThis.fetch;
  t.after(() => {
    revokeActiveCardTransportAuthority();
    getSharedCardLink().destroy();
    globalThis.fetch = before;
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  const connect = () => {
    reportDirectCardStatus({ connected: true, host, card: { id: cardId }, status });
    observeCardController(getCardLinkState());
  };
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/status' && status.bootId === 'boot-2') onProbe?.();
    if (path === '/api/wiring/status') return Response.json({ state: 'known-good' });
    if (init.method !== 'POST') return Response.json(status.bootId === 'boot-2' && path === '/api/status'
      ? { ...status, ...probe } : status);
    if (path === '/api/controller') {
      const body = JSON.parse(init.body);
      status = { ...status, controller: { active: true, generation: 1, busy: false, expiresInMs: 15000 } };
      return Response.json({ ok: true, cardId, bootId: status.bootId, controller: status.controller });
    }
    writes.push([path, new Headers(init.headers).get('X-Lightweaver-Boot-Id')]);
    if (path.endsWith('/reboot')) {
      if (rebootReply) return rebootReply();
      status = { ...status, ...afterReboot, bootId: 'boot-2', controller: { active: false, generation: 0, busy: false } };
      return Response.json({ ok: true, message: 'rebooting' });
    }
    if (change) { status = { ...status, ...change }; connect(); }
    return Response.json({ ok: true, accepted: true, cardId,
      diagnostics: { rendered: true, frameSubmitted: true, nonBlackPixels: 5, brightnessByte: 120 } });
  };
  globalThis.fetch = fetchImpl;
  getSharedCardLink().dispatch({ type: 'user-disconnect', expectedCard: { id: cardId } });
  getSharedCardLink().dispatch({ type: 'user-reconnect' });
  connect();
  assert.equal(getCardLinkState().state, 'connected-direct');
  if (retain) {
    const authority = activateCardTransport({ connected: true, card: { id: cardId }, host, readiness: status },
      { fetchImpl, expectedCardId: cardId, acknowledge: false });
    assert.equal(authority.connected, true);
  }
  const send = () => recoverCardLights({ patternId: 'warm-white' }, {
    host, transport: 'direct', restartCard: true, autoDiscover: false, reclaimFrameStreams: async () => {},
    setTimeoutImpl: callback => setImmediate(() => { now += 1; connect(); callback(); }), restartTimeoutMs: 110, fetchImpl,
  });
  return { writes, send };
}

test('Recover lights sends a verified restart before retiring the old link and waits for a stable matching new boot', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231111');
  const result = await send();
  assert.equal(result.restarted, true);
  assert.deepEqual(writes, [
    ['/api/exact/v1/recover-lights', 'boot-1'], ['/api/exact/v1/reboot', 'boot-1'], ['/api/exact/v1/recover-lights', 'boot-2'],
  ]);
  assert.equal(getCardLinkState().state, 'connected-direct');
  assert.equal(getCardLinkState().validatedBootId, 'boot-2');
});

test('an acknowledged reboot with only the original boot answering cannot replay recovery', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231151', {
    rebootReply: () => Response.json({ ok: true }),
  });
  await assert.rejects(send(), { reason: 'recovery-timeout' });
  assert.deepEqual(writes, [
    ['/api/exact/v1/recover-lights', 'boot-1'], ['/api/exact/v1/reboot', 'boot-1'],
  ]);
});

test('a refused reboot cannot strand a connected card in Restarting or replay its recovery', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231112', {
    rebootReply: () => Response.json({ ok: false }, { status: 409 }),
  });
  await assert.rejects(send(), { status: 409 });
  assert.equal(getCardLinkState().state, 'connected-direct');
  assert.equal(getCardLinkState().plannedRestartUntil, 0);
  assert.deepEqual(writes.map(([path]) => path), ['/api/exact/v1/recover-lights', '/api/exact/v1/reboot']);
});

test('a retained old transport can deliver the recovery only on the verified replacement boot', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231115', { retain: true });
  await send();
  assert.deepEqual(writes, [
    ['/api/exact/v1/recover-lights', 'boot-1'], ['/api/exact/v1/reboot', 'boot-1'], ['/api/exact/v1/recover-lights', 'boot-2'],
  ]);
});

test('a revoked route does not get replaced by recovery', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231116', { retain: true, onProbe: revokeActiveCardTransportAuthority });
  await assert.rejects(send(), { reason: 'binding-changed' });
  assert.deepEqual(writes.map(([path]) => path), ['/api/exact/v1/recover-lights', '/api/exact/v1/reboot']);
});

for (const [index, probe] of [{ cardId: 'lw-10aa20231130' }, { projectHead: 'c'.repeat(64) },
  { bootId: 'boot-3' }, { controller: { active: true, generation: 8, busy: false, expiresInMs: 3000 } }].entries()) {
  test('a fresh recovery probe refuses a changed ' + Object.keys(probe)[0], async t => {
    const { writes, send } = await recover(t, 'lw-10aa2023112' + index, { retain: true, probe });
    await assert.rejects(send(), { reason: 'binding-changed' });
    assert.deepEqual(writes.map(([path]) => path), ['/api/exact/v1/recover-lights', '/api/exact/v1/reboot']);
  });
}

test('a replacement after the first recovery cannot be restarted', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231113', { change: { projectId: 'another' } });
  await assert.rejects(send(), { reason: 'binding-changed' });
  assert.deepEqual(writes.map(([path]) => path), ['/api/exact/v1/recover-lights']);
});

test('the next boot cannot receive a recovery for a different installation', async t => {
  const { writes, send } = await recover(t, 'lw-10aa20231114', { afterReboot: { projectHead: 'f'.repeat(64) } });
  await assert.rejects(send(), { reason: 'binding-changed' });
  assert.deepEqual(writes.map(([path]) => path), ['/api/exact/v1/recover-lights', '/api/exact/v1/reboot']);
});
