import assert from 'node:assert/strict';
import test from 'node:test';
import * as setup from './cardCommissioningFlow.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { getSharedCardLink } from './cardLink.js';
import { pickerCardFromStatus, readCardPickerRecords, rememberPickerCard, selectPickerCard } from './cardPicker.js';
import { revokeActiveCardTransportAuthority } from './cardTransport.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { releaseEspTransport, serialPortCleanupState } from './flashConnection.js';
import { flashFirmwareAndRelease } from './flashWorkflow.js';
import { createDefaultProject } from './projectModel.js';
import { beginStudioHardwareOperation } from './studioHardwareOperation.js';

const sky = 'lw-11111111a123';
const spirit = 'lw-22222222b123';
const station = '192.168.18.40';
const manifest = { firmwareVersion: '1.9.1', buildId: 'd'.repeat(40), buildNumber: 3500 };
const ready = { app: 'Lightweaver', provisioningContractVersion: 1, ...manifest, cardId: spirit, bootId: 'before',
  runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true, projectId: 'mandala',
  capabilities: { exactWrites: { version: 1 } } };
const blank = { ...ready, bootId: 'after', mode: 'factory-flash', runtimePhase: 'factory', knownGoodProject: false,
  configValid: false, commandReady: false, outputReady: false, projectId: '', projectFingerprint: '',
  wifi: { ip: station, stationIp: station, transport: 'station', transition: 'station',
    transitionPending: false, apActive: false, networkBindingsPending: false } };
const locks = { request: (_, __, work) => work() };

function storage() {
  const data = new Map();
  return { data, get length() { return data.size; }, key: i => [...data.keys()][i],
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

async function setupReturn(t) {
  const old = globalThis.window;
  const tab = storage();
  globalThis.window = { localStorage: storage(), sessionStorage: tab, location: { hash: '#screen=card' }, dispatchEvent() {} };
  t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network access'); });
  const link = getSharedCardLink();
  t.after(() => {
    setup.observeReinstallRelease(null);
    resetCardWriteLeaseRegistryForTests();
    revokeActiveCardTransportAuthority();
    link.destroy();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  const requests = [];
  const respond = (status, during) => async (url, init) => {
    requests.push([init.method || 'GET', url]);
    await during?.();
    return Response.json(status);
  };
  rememberPickerCard(pickerCardFromStatus('192.168.18.50', { ...ready, cardId: sky, projectId: 'tree' }));
  const selected = await selectPickerCard({ id: spirit, host: '192.168.18.22' }, { connect: true, fetchImpl: respond(ready) });
  assert.equal(selected.connected, true);
  rememberPickerCard(selected.card);
  requests.length = 0;
  const flow = setup.beginCardCommissioning({
    source: 'web-serial', operation: 'install-current-release', strategy: 'clean-recovery',
    projectRecord: { id: 'draft', project: { ...createDefaultProject(), name: 'Private Mandala' } },
    installTarget: { id: spirit, previousBootId: ready.bootId, ...manifest },
    now: Math.floor(performance.timeOrigin) - 1000,
  });
  await setup.writeCardCommissioning(flow, { locks });
  const markWrite = (release = manifest, outcome = {}) => setup.noteCompletedFactoryWrite(flow, release, {
    writeStarted: true, writeFinished: true, released: true, resetSource: ready, ...outcome,
  });
  const reload = () => {
    window.sessionStorage = { ...tab };
    setup.observeReinstallRelease(manifest);
  };
  const choose = (status = blank, during) => selectPickerCard({ id: spirit, host: station, noProject: true }, {
    connect: true, explicitReconnect: true, keepProject: true, expectedProject: { projectId: '', bootId: blank.bootId },
    fetchImpl: respond(status, during),
  });
  return { flow, tab, requests, markWrite, reload, choose };
}

test('verified factory write with a refused USB close keeps the port blocked but can find the blank station after reload', async t => {
  const { flow, tab, requests, markWrite, reload, choose } = await setupReturn(t);
  const events = [];
  const transport = { device: {}, async disconnect() { events.push('close'); throw Error('port unavailable'); } };
  let writeFinished = false;
  await assert.rejects(flashFirmwareAndRelease({
    transport,
    flashFirmware: async () => { events.push('verified'); writeFinished = true; },
    resetESP: async () => { events.push('reset'); },
    disconnectESP: async (_, port) => {
      const released = await releaseEspTransport(port);
      assert.equal(markWrite(manifest, { writeFinished, released }), true);
      return released;
    },
  }), /USB release could not be confirmed/);
  assert.equal(serialPortCleanupState(transport.device), 'failed');
  assert.match(JSON.stringify([...tab.data]), /usb-unconfirmed/);
  setup.observeReinstallRelease(manifest);
  assert.equal(setup.factoryWriteReturn(flow), '');
  assert.equal((await choose()).reason, 'card-busy');
  assert.deepEqual(requests, []);
  reload();
  setup.observeReinstallRelease(null);
  assert.equal(setup.factoryWriteReturn(flow), 'check-release');
  assert.equal((await choose()).reason, 'card-busy');
  setup.observeReinstallRelease(manifest);
  assert.equal(setup.factoryWriteReturn(flow), 'find');
  assert.equal((await choose()).connected, true);
  assert.deepEqual(requests, [['GET', 'http://' + station + '/api/status']]);
  assert.equal(setup.readCardCommissioning(), null);
  assert.equal(tab.data.size, 0);
  assert.equal(serialPortCleanupState(transport.device), 'failed');
  assert.deepEqual(events, ['verified', 'reset', 'close']);
});

test('a failed close is no evidence of a completed write or of the original reset target', async t => {
  const { markWrite, reload, choose, requests, flow } = await setupReturn(t);
  for (const change of [
    { writeStarted: false }, { writeFinished: false }, { writeFinished: undefined },
    { resetSource: null }, { resetSource: { ...ready, cardId: sky } }, { resetSource: { ...ready, bootId: 'other' } },
  ]) assert.equal(markWrite(manifest, { released: false, ...change }), false);
  reload();
  assert.equal(setup.factoryWriteReturn(flow), '');
  assert.equal((await choose()).reason, 'card-busy');
  assert.deepEqual(requests, []);
});

test('an unconfirmed release cannot bypass controller, boot, project or station checks after reload', async t => {
  const { markWrite, reload, choose, requests, flow } = await setupReturn(t);
  assert.equal(markWrite(manifest, { released: false }), true);
  reload();
  const capabilities = { ...blank.capabilities, controllerLease: { version: 1 } };
  for (const change of [
    { controller: { active: true, busy: false } }, { controller: { active: false, busy: true } },
    { capabilities }, { capabilities, controller: { busy: false } },
    { cardId: sky }, { bootId: 'before' }, { projectId: 'tree' }, { knownGoodProject: true },
    { buildNumber: 3499 }, { wifi: { ...blank.wifi, transitionPending: true } },
  ]) {
    assert.equal((await choose({ ...blank, ...change })).ok, false, JSON.stringify(change));
    assert.equal(setup.readCardCommissioning().flowId, flow.flowId);
  }
  assert.equal((await choose({ ...blank, capabilities, controller: { active: false, busy: false } })).connected, true);
  assert.ok(requests.every(([method]) => method === 'GET'));
});

test('a completed same-build write can return through Put after reload and USB loss with only one exact read', async t => {
  const { flow, tab, requests, markWrite, reload, choose } = await setupReturn(t);
  assert.equal(markWrite(), true);
  assert.equal(JSON.stringify([...tab.data]).includes('Private Mandala'), false);
  reload();
  const result = await choose();
  assert.equal(result.connected, true, result.reason);
  assert.equal(setup.factoryWriteReturn(flow), '');
  assert.deepEqual(requests, [['GET', 'http://' + station + '/api/status']]);
  assert.equal(readPersistedCardIdentity().address, station);
  assert.equal(getSharedCardLink().getState().validatedBootId, blank.bootId);
  assert.equal(getSharedCardLink().getState().cardBlank, true);
  assert.deepEqual(readCardPickerRecords().map(r => r.id).sort(), [sky, spirit]);
  assert.equal(setup.readCardCommissioning(), null);
  const preserved = setup.readCardCommissioning({ flowId: flow.flowId });
  assert.equal(preserved.project.snapshot.name, 'Private Mandala');
  assert.equal(preserved.stage, 'install-safely');
  assert.equal(setup.commissioningInitialConfigAuthority(preserved, getSharedCardLink().getState()), false);
  assert.deepEqual(setup.preflightCardCommissioningMutation(preserved, blank, { allowInitialConfig: true }),
    { ok: false, reason: 'mutation-not-authorized' });
  assert.equal(tab.data.size, 0);
});

test('the written marker cannot replace a verified release, a reload, or an idle installer', async t => {
  const { markWrite, reload, choose, requests, flow } = await setupReturn(t);
  const blocked = async () => {
    assert.equal((await choose()).reason, 'card-busy');
    assert.equal(setup.readCardCommissioning().flowId, flow.flowId);
    assert.equal(requests.length, 0);
  };
  setup.observeReinstallRelease(manifest);
  assert.equal(markWrite({ ...manifest, buildNumber: 3499 }), false);
  assert.equal(setup.factoryWriteReturn(flow), '');
  await blocked();
  assert.equal(markWrite(), true);
  await blocked();
  reload();
  for (const release of [null, { ...manifest, firmwareVersion: '1.9.2' },
    { ...manifest, buildNumber: 3501 }, { ...manifest, buildId: 'a'.repeat(40) }]) {
    setup.observeReinstallRelease(release);
    assert.equal(setup.factoryWriteReturn(flow), 'check-release');
    await blocked();
  }
  setup.observeReinstallRelease(manifest);
  assert.equal(setup.factoryWriteReturn(flow), 'find');
  window.location.hash = '#screen=card&section=install';
  await blocked();
  window.location.hash = '#screen=card';
  const release = beginStudioHardwareOperation('save-project');
  try { await blocked(); } finally { release(); }
  assert.equal(setup.interruptedNewCardInspection(sky), null);
  assert.equal(setup.interruptedNewCardInspection(spirit)?.flowId, flow.flowId);
});

test('an unverified factory station, another card or a changed release cannot leave the setup', async t => {
  const { markWrite, reload, choose, requests, flow } = await setupReturn(t);
  assert.equal(markWrite(), true);
  reload();
  for (const change of [
    { cardId: sky }, { bootId: 'before' }, { bootId: 'another' }, { bootId: '' }, { configValid: true },
    { buildId: 'a'.repeat(40) }, { buildNumber: 3499 }, { firmwareVersion: '1.8.0' },
    { projectId: 'tree' }, { knownGoodProject: true }, { safeMode: true }, { runtimePhase: 'ready' },
    { firmwareUpdate: { phase: 'verifying' } },
    { controller: { busy: true } }, { wiringProbation: { active: true } }, { productionJobId: 'in-progress' },
    ...[{ stationIp: '192.168.18.50' }, { ip: '192.168.18.50' }, { networkBindingsPending: true },
      { apActive: true }, { transitionPending: true }, { transition: 'joining' }, { transport: 'ap' }]
      .map(wifi => ({ wifi: { ...blank.wifi, ...wifi } })),
  ]) {
    assert.equal((await choose({ ...blank, ...change })).ok, false, JSON.stringify(change));
    assert.equal(setup.readCardCommissioning().flowId, flow.flowId);
    assert.equal(readPersistedCardIdentity().address, '192.168.18.22');
  }
  assert.ok(requests.length > 0);
  assert.ok(requests.every(([method]) => method === 'GET'));
  assert.equal((await choose(blank, () => setup.observeReinstallRelease(null))).ok, false);
  assert.equal(setup.readCardCommissioning().flowId, flow.flowId);
});

test('a pending USB join supersedes a completed write during the station check', async t => {
  const { markWrite, reload, choose, requests, flow, tab } = await setupReturn(t);
  assert.equal(markWrite(), true);
  reload();
  const attempt = setup.recordCardUsbWifiAttempt(flow, { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', bootId: 'after' });
  const result = await choose(blank, () => setup.writeCardCommissioning(attempt, { locks }));
  assert.equal(result.ok, false);
  assert.equal(requests.length, 1);
  assert.deepEqual(setup.readCardCommissioning()?.usbWifiAttempt, attempt.usbWifiAttempt);
  assert.deepEqual([...tab.data.keys()], [setup.CARD_COMMISSIONING_ACTIVE_KEY]);
  assert.equal((await choose()).reason, 'card-busy');
  assert.equal(requests.length, 1);
});

test('a copied or stale receipt cannot follow another tab or a different installation generation', async t => {
  const { markWrite, reload, choose, requests, flow, tab } = await setupReturn(t);
  assert.equal(markWrite(), true);
  const original = [...tab.data];
  reload();
  const otherTab = storage();
  otherTab.setItem(setup.CARD_COMMISSIONING_ACTIVE_KEY, flow.flowId);
  window.sessionStorage = otherTab;
  assert.equal((await choose()).reason, 'card-busy');
  await setup.writeCardCommissioning(setup.readCardCommissioning(), { locks });
  reload();
  assert.deepEqual([...tab.data], original);
  assert.equal(markWrite(), false);
  assert.equal((await choose()).reason, 'card-busy');
  assert.equal(requests.length, 0);
  await setup.clearCardCommissioning({ locks });
  assert.equal(tab.data.size, 0);
});

test('receipt storage failure does not throw or retire pending software recovery', async t => {
  const { markWrite, reload, choose, requests, tab, flow } = await setupReturn(t);
  const fail = t.mock.method(tab, 'setItem', () => { throw Error('storage unavailable'); });
  assert.equal(markWrite(), false);
  fail.mock.restore();
  reload();
  assert.equal((await choose()).reason, 'card-busy');
  assert.equal(requests.length, 0);
  assert.equal(setup.readCardCommissioning()?.flowId, flow.flowId);
});
