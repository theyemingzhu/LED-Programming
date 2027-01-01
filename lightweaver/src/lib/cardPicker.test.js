import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accountPickerRecords,
  automaticPickupCurrent,
  canOpenPickerCard,
  captureReinstalledSelection,
  directProbingBlocked,
  forgetPickerCard,
  holdCardPickup,
  keepProjectForCardControls,
  mergeAccountCards,
  openPickerCard,
  pickerCardFromStatus,
  pickerCardOpenAddress,
  pickerCardName,
  readCardPickerRecords,
  readPickerLabel,
  rememberPickerCard,
  renamePickerCard,
  searchPickerCards,
  selectPickerCard,
  syncAccountLabels,
} from './cardPicker.js';
import { cardElement } from './cardElements.js';
import { CARD_IDENTITY_STORAGE_KEY, persistCardIdentity, readPersistedCardIdentity } from './cardIdentity.js';
import { readStoredCardHost, writeStoredCardHost } from './cardConnection.js';
import { adoptDiscoveredDirectCard, disconnectCardLink, getSharedCardLink, isCardLinkUserDisconnected, resumeCardLink } from './cardLink.js';
import { pairDiscoveredCard } from './cardPairing.js';
import { getActiveCardTransportAuthority, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { createDefaultProject } from './projectModel.js';
import { createProjectLibraryRecord, createRecentProjectReader, PROJECT_LIBRARY_STORAGE_KEY } from './projectStorage.js';
import { canReuseUsbHello, captureUsbSelection, connectHelloCardOverWifi, otherUsbCardChoice, switchToUsbCard } from './usbCardHelloFollowUp.js';
import { beginCardCommissioning, interruptedNewCardInspection, readCardCommissioning, writeCardCommissioning } from './cardCommissioningFlow.js';
import { beginStudioHardwareOperation } from './studioHardwareOperation.js';
import { saveFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import { clearActiveUsbInspection, registerActiveUsbInspection } from './usbInspection.js';
import * as picker from './cardPicker.js';

const cardA = 'lw-11111111a123';
const cardB = 'lw-22222222b123';
const cardC = 'lw-33333333c123';
const hostA = '192.168.33.10';
const hostB = '192.168.33.11';
const hostC = '192.168.33.12';

test('a chosen artwork retires even an earlier automatic pickup that answers after the choice ends', () => {
  const link = { card: { id: cardA } };
  const current = automaticPickupCurrent(link);
  const unrelated = automaticPickupCurrent({ card: { id: cardB } });
  assert.equal(current(), true);
  const finish = holdCardPickup(cardA);
  const during = automaticPickupCurrent(link);
  assert.equal(current(), false);
  assert.equal(unrelated(), true);
  finish();
  assert.equal(current(), false);
  assert.equal(during(), false);
  assert.equal(unrelated(), true);
  assert.equal(automaticPickupCurrent(link)(), true);
});

test('an explicit independent drawing read pauses automatic pickup only on that returning card', () => {
  const controller = new AbortController();
  const finish = holdCardPickup(cardA, controller.signal);
  const finishAgain = holdCardPickup(cardA);
  assert.equal(keepProjectForCardControls({ card: { id: cardA } }), true);
  assert.equal(keepProjectForCardControls({ card: { id: cardB } }), false);
  finishAgain();
  assert.equal(keepProjectForCardControls({ card: { id: cardA } }), true);
  controller.abort();
  assert.equal(keepProjectForCardControls({ card: { id: cardA } }), false);
  finish();
});

function storageFixture(t) {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network request'); });
  const previous = globalThis.window;
  globalThis.window = { localStorage: storage };
  t.after(() => {
    resetCardWriteLeaseRegistryForTests();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return storage;
}

function status(cardId, fields = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId, firmwareVersion: '1.2.15', buildId: 'test-build', bootId: 'boot-1',
    runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, outputReady: true, projectId: 'evening-loop',
    piece: { name: 'Device nickname', hostname: 'lightweaver' },
    ...fields,
  };
}

function routeStatuses(routes, requests) {
  return async (url, init) => {
    requests.push({ url, init });
    const body = routes[new URL(url).hostname];
    return { ok: !!body, status: body ? 200 : 404, json: async () => body };
  };
}

async function switchAfterDirectPair(t, scenario) {
  const storage = storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); link.destroy(); });
  const capabilities = { exactWrites: { version: 1 } };
  const prior = status(cardA, { projectId: 'mandala', capabilities });
  const current = scenario === 'wrong boot' ? { ...prior, bootId: 'other-boot' }
    : scenario === 'pending' ? { ...prior, wifi: { transitionPending: true } } : prior;
  const requests = [];
  const fetchImpl = routeStatuses({ [hostA]: current, [hostB]: status(cardB, { projectId: 'tree', capabilities }) }, requests);
  const card = { id: cardA, host: hostA, firmwareVersion: prior.firmwareVersion, buildId: prior.buildId };
  link.dispatch({ type: 'direct-status', connected: true, card, host: hostA, readiness: prior });
  assert.equal(link.getState().reason, 'found-unpaired');
  assert.equal(storage.getItem('lw_card_picker_card_v1:' + cardA), null);
  if (scenario === 'existing') rememberPickerCard({ id: cardA, host: hostC, address: hostC, projectId: 'prior' });
  const result = await pairDiscoveredCard(link.getState(), {
    adoptDirect: options => adoptDiscoveredDirectCard({ ...options, fetchImpl }), retryLimit: 0,
  });
  if (scenario === 'wrong boot') {
    assert.equal(result.reason, 'wrong-card');
    assert.equal(readPersistedCardIdentity(), null);
  } else {
    assert.equal(result.ok, true, result.message);
    assert.equal(readPersistedCardIdentity().id, cardA);
  }
  if (scenario === 'forget') assert.ok(forgetPickerCard(cardA));
  const selected = await selectPickerCard({ id: cardB, host: hostB }, { connect: true, keepProject: true, fetchImpl });
  assert.equal(selected.connected, true, selected.reason);
  assert.equal(readPersistedCardIdentity().id, cardB);
  assert.equal(link.getState().card.id, cardB);
  assert.ok(requests.every(({ url, init }) => url.endsWith('/api/status') && (init?.method || 'GET') === 'GET'));
  return readCardPickerRecords();
}

test('a direct first pairing by IP keeps a separate tab after opening another card', async t => {
  const records = await switchAfterDirectPair(t, 'first');
  assert.deepEqual(records.map(({ id }) => id).sort(), [cardA, cardB]);
  const prior = records.find(row => row.id === cardA);
  assert.equal(prior.address, hostA);
  assert.equal(prior.host, hostA);
  assert.equal(prior.projectId, 'mandala');
});

for (const scenario of ['existing', 'forget', 'pending', 'wrong boot']) {
  test('direct first pairing respects the previous card record: ' + scenario, async t => {
    const records = await switchAfterDirectPair(t, scenario);
    const prior = records.find(row => row.id === cardA);
    if (scenario === 'existing') {
      assert.equal(prior.host, hostC);
      assert.equal(prior.projectId, 'prior');
    } else assert.equal(prior, undefined);
  });
}

async function foundWifiTarget(t) {
  const storage = storageFixture(t);
  globalThis.window.dispatchEvent = () => {};
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); resumeCardLink(); link.destroy(); });
  const capabilities = { exactWrites: { version: 1 } };
  const before = status(cardA, { projectId: 'tree', capabilities });
  const next = status(cardB, { projectId: 'mandala', projectRevision: 7, projectFingerprint: 'a'.repeat(16),
    projectHead: 'b'.repeat(64), capabilities });
  assert.ok((await selectPickerCard({ id: cardA, host: hostA }, {
    connect: true, explicitReconnect: true, fetchImpl: routeStatuses({ [hostA]: before }, []),
  })).connected);
  let selected;
  await searchPickerCards({ hosts: [hostB], fetchImpl: routeStatuses({ [hostB]: next }, []), onCard(card, wifiChoice) {
    rememberPickerCard(card);
    selected = { ...card, wifiChoice };
  } });
  assert.equal(readPersistedCardIdentity().id, cardA);
  assert.equal(readCardPickerRecords().find(card => card.id === cardB).wifiChoice, undefined);
  const choose = (fetchImpl, signal) => selectPickerCard(selected, { connect: true, explicitReconnect: true, signal, fetchImpl });
  return { storage, link, next, selected, choose };
}

test('a selected Wi-Fi result recovers a single dropped status at its exact address before switching', async t => {
  const { choose, link, next } = await foundWifiTarget(t);
  const reads = [];
  const result = await choose(async (url, init) => {
    reads.push([url, init.method, init.redirect]);
    assert.equal(readPersistedCardIdentity().id, cardA);
    if (reads.length === 1) throw new TypeError('connection reset');
    return Response.json(next);
  });
  assert.equal(result.connected, true, result.reason);
  assert.deepEqual(reads, Array(2).fill(['http://' + hostB + '/api/status', 'GET', 'error']));
  assert.equal(link.getState().card.id, cardB);
  assert.equal(readPersistedCardIdentity().id, cardB);
});

test('a selected Wi-Fi result never retries a refusal, malformed reply, redirect or changed target', async t => {
  const { choose, link, next } = await foundWifiTarget(t);
  for (const [reason, respond] of [
    ['wrong-card', () => Response.json({ ...next, cardId: cardC })],
    ['direct-unavailable', () => new Response('refused', { status: 403 })],
    ['direct-unavailable', () => new Response('{')],
    ['direct-unavailable', () => ({ ok: true, json: async () => { throw new TypeError('malformed body'); } })],
    ['identity-missing', () => ({ ok: true, redirected: true, json: async () => next })],
    ['wifi-pending', () => Response.json({ ...next, wifi: { transitionPending: true } })],
    ...[{ bootId: 'other' }, { projectId: 'another' }, { projectRevision: 8 }, { projectHead: '' },
      { projectFingerprint: 'd'.repeat(16) }].map(patch => ['card-project-mismatch', () => Response.json({ ...next, ...patch })]),
  ]) {
    let reads = 0;
    const result = await choose(async () => { reads++; return respond(); });
    assert.equal(result.reason, reason);
    assert.equal(reads, 1, reason);
    assert.equal(readPersistedCardIdentity().id, cardA);
    assert.equal(link.getState().card.id, cardA);
  }
});

for (const outcome of ['silent', 'new boot', 'new project', 'wrong card', 'cancelled', 'superseded', 'forgotten', 'late Forget', 'busy', 'disconnected']) {
  test('a selected Wi-Fi result cannot switch after an interruption: ' + outcome, async t => {
    const { choose, link, next } = await foundWifiTarget(t);
    const controller = new AbortController();
    let reads = 0;
    const result = await choose(async (url, init) => {
      reads++;
      assert.equal(url, 'http://' + hostB + '/api/status');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'error');
      if (reads === 1) {
        if (outcome === 'cancelled') controller.abort();
        if (outcome === 'superseded') persistCardIdentity({ id: cardC, address: hostC });
        if (outcome === 'forgotten') forgetPickerCard(cardB);
        if (outcome === 'busy') t.after(beginStudioHardwareOperation('install-project'));
        if (outcome === 'disconnected') disconnectCardLink();
        throw new TypeError('connection reset');
      }
      if (outcome === 'silent') throw new TypeError('connection reset');
      if (outcome === 'late Forget') forgetPickerCard(cardB);
      if (outcome === 'new boot') return Response.json({ ...next, bootId: 'new-boot' });
      if (outcome === 'new project') return Response.json({ ...next, projectRevision: 8 });
      if (outcome === 'wrong card') return Response.json({ ...next, cardId: cardC });
      return Response.json(next);
    }, controller.signal);
    assert.equal(result.ok, false, outcome);
    assert.equal(reads, ['silent', 'new boot', 'new project', 'wrong card', 'late Forget'].includes(outcome) ? 2 : 1);
    if (outcome === 'silent') assert.equal(result.reason, 'wifi-no-reply');
    assert.notEqual(link.getState().card?.id, cardB);
    assert.equal(readPersistedCardIdentity().id, outcome === 'superseded' ? cardC : cardA);
  });
}

function inspectedStation(t, access = addressPermission('granted')) {
  storageFixture(t);
  const previous = Object.getOwnPropertyDescriptor(globalThis.navigator, 'permissions');
  Object.defineProperty(globalThis.navigator, 'permissions', { configurable: true, value: { query: async () => access } });
  const link = getSharedCardLink();
  t.after(() => {
    revokeActiveCardTransportAuthority();
    link.destroy();
    if (previous) Object.defineProperty(globalThis.navigator, 'permissions', previous);
    else delete globalThis.navigator.permissions;
  });
  // Remembered tabs without a selected card. The inspector has just read
  // one fresh hello. No startup guide, second port open or typed address.
  rememberPickerCard({ id: cardA, host: hostA, address: hostA });
  rememberPickerCard({ id: cardB, host: hostB, address: hostB });
  const hello = { cardId: cardB, bootId: 'boot-1', firmwareVersion: '1.9.1', buildNumber: 3500,
    buildId: 'd'.repeat(40), hasProject: true, projectId: 'evening-loop', projectRevision: 2,
    projectFingerprint: 'b'.repeat(32), wifi: { transition: 'station', stationIp: hostB } };
  const fresh = status(cardB, { ...hello, capabilities: { exactWrites: { version: 1 } } });
  const inspect = (fetchImpl, signal) => connectHelloCardOverWifi(hello, { signal,
    select: (record, options) => selectPickerCard(record, { ...options, fetchImpl }),
  });
  return { fresh, inspect };
}

test('Inspect card over USB allows a three-second station reply after one lost status read', async t => {
  const { fresh, inspect } = inspectedStation(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reads = [];
  const result = inspect((url, init) => new Promise((resolve, reject) => {
    reads.push([url, init.method, init.redirect, init.credentials]);
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
    if (reads.length === 2) setTimeout(() => resolve(Response.json(fresh)), 3000);
  }));
  for (const elapsed of [1800, 220, 3000]) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(elapsed);
  }
  const joined = await result;
  assert.equal(joined.ok, true, joined.message);
  assert.deepEqual(reads, Array(2).fill(['http://' + hostB + '/api/status', 'GET', 'error', 'omit']));
  assert.equal(readPersistedCardIdentity()?.id, cardB);
  assert.equal(joined.authority.readiness.bootId, fresh.bootId);
});

test('Inspect card over USB never calls a refused or malformed answer a missing station', async t => {
  const { inspect } = inspectedStation(t);
  for (const [answer, reason] of [
    [new Response('rejected', { status: 403 }), 'status-http'],
    [new Response('{'), 'invalid-status'],
    [{ ok: true, json: async () => { throw new TypeError('broken body'); } }, 'invalid-status'],
  ]) {
    let reads = 0;
    const result = await inspect(async () => { reads++; return answer; });
    assert.equal(result.reason, reason);
    assert.equal(reads, 1);
    assert.doesNotMatch(result.message, /same Wi-Fi|rejected|broken body/i);
    assert.equal(result.host, undefined);
    assert.equal(canReuseUsbHello(result), false);
    assert.equal(readPersistedCardIdentity(), null);
  }
});

test('Inspect card over USB refuses changed evidence on the settling read and never sends a command', async t => {
  const { fresh, inspect } = inspectedStation(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [change, reason] of [
    [{ cardId: cardC }, 'wrong-card'], [{ bootId: 'rebooted' }, 'boot-changed'],
    [{ projectRevision: 3 }, 'controls-changed'], [{ projectFingerprint: 'c'.repeat(32) }, 'controls-changed'],
    [{ buildNumber: 3501 }, 'controls-changed'], [{ wifi: { transitionPending: true } }, 'wifi-pending'],
    [{ capabilities: {} }, 'exact-writes-unavailable'],
  ]) {
    const reads = [];
    const result = inspect(async (url, init) => {
      reads.push([url, init.method]);
      if (reads.length === 1) throw new TypeError('no reply');
      return Response.json({ ...fresh, ...change });
    });
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(220);
    const rejected = await result;
    assert.equal(rejected.reason, reason);
    assert.deepEqual(reads, Array(2).fill(['http://' + hostB + '/api/status', 'GET']));
    assert.equal(canReuseUsbHello(rejected), false);
    assert.equal(readPersistedCardIdentity(), null);
  }
});

test('Inspect card over USB respects permission, abort and a newer selection on the same address', async t => {
  const permission = addressPermission('denied');
  const { inspect, fresh } = inspectedStation(t, permission);
  let reads = 0;
  const read = async () => { reads++; return Response.json(fresh); };
  assert.equal((await inspect(read)).reason, 'network-denied');
  assert.equal(reads, 0);
  permission.change('granted');
  const controller = new AbortController();
  assert.equal((await inspect(async () => { controller.abort(); return read(); }, controller.signal)).reason, 'cancelled');
  const disconnected = await inspect(async () => {
    disconnectCardLink();
    resumeCardLink();
    return read();
  });
  assert.equal(disconnected.reason, 'connection-superseded');
  assert.equal(readPersistedCardIdentity(), null);
  const late = await inspect(async () => {
    persistCardIdentity({ id: cardA, address: hostB, pickerSelectionId: 'newer' });
    return read();
  });
  assert.equal(late.reason, 'connection-superseded');
  assert.equal(reads, 3);
  assert.equal(readPersistedCardIdentity().id, cardA);
});

test('Inspect card over USB ends a silent station check in two reads with an address recovery path', async t => {
  const { inspect } = inspectedStation(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  const result = inspect((_, init) => new Promise((resolve, reject) => {
    reads++;
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  }));
  for (const elapsed of [1800, 220, 4500]) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(elapsed);
  }
  const missing = await result;
  assert.equal(missing.reason, 'direct-unavailable');
  assert.match(missing.message, /Connect a new card.*Check address.*full.card.ID/i);
  assert.equal(missing.host, hostB);
  assert.equal(reads, 2);
  assert.equal(readPersistedCardIdentity(), null);
});

test('USB status recovery is limited to one lost reply on the selected cable', async t => {
  storageFixture(t);
  for (const scenario of ['silent', 'refusal', 'abort', 'invalid JSON', 'redirect', 'different boot', 'different card', 'ordinary search']) {
    const requests = [];
    const controller = new AbortController();
    const result = await selectPickerCard({ id: cardA, host: hostA }, {
      connect: true, signal: controller.signal, expectedBootId: scenario === 'ordinary search' ? '' : 'boot-1',
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        if (scenario === 'invalid JSON') return { ok: true, json: async () => JSON.parse('{') };
        if (scenario === 'redirect') return { ok: true, redirected: true, json: async () => status(cardA) };
        if (scenario === 'refusal') return { ok: false, status: 403, json: async () => ({}) };
        if (scenario === 'abort') controller.abort();
        if (requests.length === 1 || scenario === 'silent') throw new TypeError('connection reset');
        return { ok: true, json: async () => scenario === 'different boot' ? status(cardA, { bootId: 'new' }) : status(cardB) };
      },
    });
    assert.equal(result.ok, false);
    assert.equal(requests.length, ['silent', 'different boot', 'different card'].includes(scenario) ? 2 : 1, scenario);
    for (const { url, init } of requests) {
      assert.equal(url, 'http://' + hostA + '/api/status');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'error');
    }
    if (scenario === 'different boot') assert.equal(result.reason, 'boot-changed');
    if (scenario === 'different card') assert.equal(result.reason, 'wrong-card');
    assert.ok(!readPersistedCardIdentity());
  }
});

test('a superseded first USB choice cannot retry a lost reply or save a late exact match', async t => {
  storageFixture(t);
  for (const reply of ['lost', 'late exact match']) {
    let current = true;
    let reads = 0;
    const result = await selectPickerCard({ id: cardA, host: hostA }, {
      connect: true, expectedBootId: 'boot-1',
      firstUse: { permission: { state: 'prompt' }, current: () => current },
      fetchImpl: async () => {
        reads++;
        current = false;
        if (reply === 'lost') throw new TypeError('interrupted');
        return { ok: true, json: async () => status(cardA, { capabilities: { exactWrites: { version: 1 } } }) };
      },
    });
    assert.equal(reads, 1);
    assert.equal(result.ok, false);
    if (reply === 'late exact match') assert.equal(result.reason, 'connection-superseded');
    assert.ok(!readPersistedCardIdentity());
  }
});

test('a USB handoff cannot pair a different boot of the same card', async t => {
  storageFixture(t);
  const requests = [];
  const result = await selectPickerCard({ id: cardA, host: hostA }, {
    connect: true, expectedBootId: 'boot-from-usb', fetchImpl: routeStatuses({ [hostA]: status(cardA) }, requests),
  });
  assert.equal(result.reason, 'boot-changed');
  assert.equal(requests.length, 1);
  assert.ok(!readPersistedCardIdentity());
});

test('reads the single-card pairing and keeps duplicate labels with their original hardware through a project and address change', t => {
  storageFixture(t);
  persistCardIdentity({ id: cardA, address: hostA, name: 'Existing label' });
  assert.equal(readCardPickerRecords()[0].id, cardA);
  assert.ok(renamePickerCard(cardA, 'Lotus'));
  assert.ok(rememberPickerCard({ id: cardB, host: hostB, address: hostB }));
  assert.ok(renamePickerCard(cardB, 'Lotus'));
  assert.ok(rememberPickerCard({ id: cardA, host: hostC, address: hostC, projectId: 'next-project' }));
  const cards = readCardPickerRecords();
  assert.deepEqual(cards.map(card => card.label), ['Lotus', 'Lotus']);
  assert.equal(cards.find(card => card.id === cardA).address, hostC);
  assert.equal(cards.find(card => card.id === cardA).projectId, 'next-project');
  assert.equal(cards.find(card => card.id === cardB).address, hostB);
  assert.equal(readPersistedCardIdentity().address, hostA);
  assert.ok(renamePickerCard(cardA, ''));
  assert.equal(readCardPickerRecords().find(card => card.id === cardA).label, '');
});

test('collects three hardware IDs in one search and deduplicates shared hostname replies', async t => {
  storageFixture(t);
  const requests = [];
  const found = [];
  const result = await searchPickerCards({
    hosts: [hostA], sweep: true, onCard: card => found.push(card.id),
    fetchImpl: routeStatuses({
      [hostA]: status(cardA),
      [hostB]: status(cardB, { provisioningContractVersion: 0 }),
      [hostC]: status(cardC),
      'lightweaver.local': status(cardA),
    }, requests),
  });
  assert.deepEqual(result.cards.map(card => card.id).sort(), [cardA, cardB, cardC]);
  assert.deepEqual(found.sort(), [cardA, cardB, cardC]);
  assert.equal(result.cards.find(card => card.id === cardB).incompatible, true);
  assert.equal(result.cards.find(card => card.id === cardA).projectId, 'evening-loop');
  assert.equal(result.cards.find(card => card.id === cardA).projectTitle, '');
  assert.ok(requests.every(({ url, init }) => (
    new URL(url).pathname === '/api/status' && init.method === 'GET' &&
    init.cache === 'no-store' && init.redirect === 'error'
  )));
  assert.equal(readPersistedCardIdentity(), null);
});

function addressPermission(initial = 'prompt') {
  return Object.assign(new EventTarget(), {
    state: initial,
    change(state) { this.state = state; this.dispatchEvent(new Event('change')); },
  });
}

test('first Find cards waits for Allow without starting over or expanding the search', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const search = async delay => {
    const access = addressPermission(delay ? 'prompt' : 'granted');
    const events = [], reads = [];
    let reply;
    const pending = searchPickerCards({
      sweep: true, firstFind: true, permission: async () => access, onPermission: state => events.push(state),
      fetchImpl: (url, init) => new Promise((resolve, reject) => {
        reads.push({ url, init });
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
        reply = () => resolve({ ok: true, json: async () => status(cardA) });
      }),
    });
    await new Promise(resolve => setImmediate(resolve));
    if (delay) {
      t.mock.timers.tick(5000);
      await new Promise(resolve => setImmediate(resolve));
      access.change('granted');
    }
    t.mock.timers.tick(3999);
    reply();
    const result = await pending;
    assert.deepEqual(result.cards.map(card => card.id), [cardA]);
    assert.deepEqual(events, delay ? ['prompt', 'granted'] : []);
    assert.deepEqual(reads.map(({ url, init }) => [url, init.method, init.redirect]),
      [['http://lightweaver.local/api/status', 'GET', 'error']]);
    assert.equal(readPersistedCardIdentity(), null);
  };
  await search(false);
  await search(true);
});

test('first Find cards distinguishes a blocked network, a pending question and a silent shared name', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [scenario, reason, count] of [
    ['blocked', 'network-denied', 0], ['denied', 'network-denied', 1],
    ['timeout', 'network-prompt-timeout', 1], ['cancel', null, 1], ['no API', 'default-not-found', 1],
  ]) {
    const access = addressPermission(scenario === 'blocked' ? 'denied' : 'prompt');
    const task = new AbortController();
    const reads = [];
    const pending = searchPickerCards({
      sweep: true, firstFind: true, signal: task.signal, permission: async () => scenario === 'no API' ? null : access,
      fetchImpl: (url, init) => new Promise((_, reject) => {
        reads.push(init.signal);
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }),
    });
    await new Promise(resolve => setImmediate(resolve));
    if (scenario === 'cancel') task.abort();
    if (scenario === 'denied') access.change('denied');
    t.mock.timers.tick(scenario === 'no API' ? 4000 : 45000);
    const result = await pending;
    access.change('granted');
    assert.deepEqual(result.cards, [], scenario);
    assert.equal(reads.length, count, scenario);
    if (reason) assert.equal(result.reason, reason, scenario);
    assert.equal(reads.every(signal => signal.aborted), true);
  }
});

test('first Find cards retries only a dropped GET at Allow and only once', async t => {
  storageFixture(t);
  for (const scenario of ['lost', 'lost twice', 'malformed', 'refused', 'redirected', 'cancelled', 'unreachable']) {
    const task = new AbortController();
    const access = addressPermission(scenario === 'unreachable' ? 'granted' : 'prompt');
    const seen = [], reads = [];
    const result = await searchPickerCards({
      firstFind: true, sweep: true, signal: task.signal, permission: async () => access,
      onCard: card => seen.push(card.id),
      fetchImpl: async (url, init) => {
        reads.push([url, init.method, init.redirect]);
        access.change('granted');
        if (scenario === 'malformed') return { ok: true, json: async () => { throw new TypeError('bad body'); } };
        if (scenario === 'refused') return { ok: false, status: 403 };
        if (scenario === 'cancelled') task.abort();
        if (scenario === 'redirected' || scenario === 'cancelled' || (scenario === 'lost' && reads.length === 2)) {
          return { ok: true, redirected: scenario === 'redirected', json: async () => status(cardA) };
        }
        throw new TypeError('no response');
      },
    });
    const count = scenario.startsWith('lost') ? 2 : 1;
    assert.deepEqual(reads, Array(count).fill(['http://lightweaver.local/api/status', 'GET', 'error']), scenario);
    assert.deepEqual(seen, scenario === 'lost' ? [cardA] : [], scenario);
    assert.deepEqual(result.cards.map(card => card.id), seen, scenario);
    assert.equal(readPersistedCardIdentity(), null);
    assert.deepEqual(readCardPickerRecords(), []);
  }
});

test('a delayed first Find cards discovers the same two stations with the existing search scope', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scan = async firstFind => {
    const reads = [];
    const station = { transport: 'station', transition: 'station', transitionPending: false, stationIp: hostA };
    const respond = routeStatuses({
      'lightweaver.local': status(cardA, { wifi: station }), [hostA]: status(cardA), [hostB]: status(cardB),
    }, reads);
    const access = addressPermission();
    const result = await searchPickerCards({
      firstFind, sweep: true, permission: async () => access,
      fetchImpl: async (url, init) => {
        if (firstFind && !reads.length) {
          t.mock.timers.tick(5000);
          access.change('granted');
        }
        return respond(url, init);
      },
    });
    assert.deepEqual(result.cards.map(card => card.id).sort(), [cardA, cardB]);
    assert.equal(readPersistedCardIdentity(), null);
    assert.ok(reads.every(({ url, init }) => init.method === 'GET' && new URL(url).pathname === '/api/status'));
    return reads.map(({ url }) => url);
  };
  assert.deepEqual(await scan(true), await scan(false));
});

test('Check address reads one station for a full card ID or four characters, without connecting or sweeping', async t => {
  storageFixture(t);
  const numeric = 'lw-111111110073';
  for (const [input, host, id] of [
    ['  ' + cardA.toUpperCase() + ' ', 'lightweaver-a123.local', cardA],
    ['A123', 'lightweaver-a123.local', cardA],
    ['0073', 'lightweaver-0073.local', numeric],
    ['a123.local', 'a123.local', cardB],
    ['gallery-west', 'gallery-west.local', cardB],
    [hostB, hostB, cardB],
  ]) {
    const requests = [], seen = [];
    const result = await searchPickerCards({
      hosts: [input], typedAddress: true, permission: async () => ({ state: 'granted' }),
      fetchImpl: routeStatuses({ [host]: status(id, { wifi: {
        transport: 'station', transition: 'station', transitionPending: false, stationIp: hostC,
      } }) }, requests),
      onCard: card => seen.push(card.id),
    });
    assert.deepEqual(requests.map(({ url, init }) => [url, init.method, init.redirect]),
      [['http://' + host + '/api/status', 'GET', 'error']], input);
    assert.deepEqual(seen, [id]);
    assert.deepEqual(result.cards.map(card => [card.id, card.host]), [[id, host]]);
    assert.equal(readPersistedCardIdentity(), null);
  }
});

test('Check address never publishes or remembers a different chip, even with a matching suffix or incompatible reply', async t => {
  storageFixture(t);
  persistCardIdentity({ id: cardC, address: hostC });
  const collision = 'lw-22222222a123';
  for (const [input, id] of [[cardA, collision], ['a123', cardB]]) {
    for (const fields of [{}, { provisioningContractVersion: 0 }]) {
      const requests = [], seen = [];
      const result = await searchPickerCards({
        hosts: [input], typedAddress: true, permission: async () => null,
        fetchImpl: routeStatuses({ 'lightweaver-a123.local': status(id, fields) }, requests),
        onCard: card => { seen.push(card.id); rememberPickerCard(card); },
      });
      assert.equal(result.reason, 'wrong-card');
      assert.deepEqual(result.cards, []);
      assert.deepEqual(seen, []);
      assert.deepEqual(readCardPickerRecords().map(card => card.id), [cardC]);
      assert.equal(readPersistedCardIdentity().id, cardC);
      assert.equal(requests.length, 1);
    }
  }
});

test('ID shorthand is only for manual checks, and a cancelled lookup ignores its late matching reply', async t => {
  storageFixture(t);
  const requests = [];
  await searchPickerCards({
    hosts: ['a123'], fetchImpl: routeStatuses({}, requests),
  });
  assert.deepEqual(requests.map(r => new URL(r.url).hostname), ['a123.local']);

  const task = new AbortController();
  const seen = [];
  const result = await searchPickerCards({
    hosts: [cardA], typedAddress: true, signal: task.signal, permission: async () => null,
    onCard: card => seen.push(card),
    fetchImpl: async url => {
      requests.push({ url });
      task.abort();
      return { ok: true, json: async () => status(cardA) };
    },
  });
  assert.deepEqual(requests.map(r => new URL(r.url).hostname), ['a123.local', 'lightweaver-a123.local']);
  assert.deepEqual(result.cards, []);
  assert.deepEqual(seen, []);
  assert.deepEqual(readCardPickerRecords(), []);
});

test('Check address lets Chrome wait for Allow, then gives the card its full read budget', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const question = addressPermission();
  const events = [], reads = [];
  let respond;
  const result = searchPickerCards({
    hosts: ['lightweaver-test.local'], typedAddress: true, permission: async () => question,
    onPermission: state => events.push(state),
    fetchImpl: (url, init) => new Promise((resolve, reject) => {
      reads.push({ url, init });
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
      respond = () => resolve({ ok: true, json: async () => status(cardB) });
    }),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.length, 1);
  t.mock.timers.tick(5200);
  assert.equal(reads[0].init.signal.aborted, false, 'a pending browser decision is not a card timeout');
  assert.deepEqual(events, ['prompt']);
  t.mock.timers.tick(44999 - 5200);
  assert.equal(reads[0].init.signal.aborted, false, 'a genuinely pending GET keeps the whole permission window');
  question.change('granted');
  t.mock.timers.tick(3999);
  assert.equal(reads[0].init.signal.aborted, false);
  respond();
  assert.deepEqual((await result).cards.map(card => card.id), [cardB]);
  assert.deepEqual(events, ['prompt', 'granted']);
  assert.equal(reads.length, 1);
  assert.equal(readPersistedCardIdentity(), null);
});

test('Check address bounds the native prompt, handles denial and never waits on a cancelled read', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const outcome of ['denied', 'blocked', 'timeout', 'cancel']) {
    const question = addressPermission(outcome === 'blocked' ? 'denied' : 'prompt');
    const task = new AbortController();
    const reads = [];
    const pending = searchPickerCards({
      hosts: [hostB], typedAddress: true, permission: async () => question, signal: task.signal,
      fetchImpl: (_, init) => new Promise((resolve, reject) => {
        reads.push(init.signal);
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }),
    });
    await new Promise(resolve => setImmediate(resolve));
    if (outcome === 'cancel') task.abort();
    if (outcome === 'denied') question.change('denied');
    t.mock.timers.tick(45000);
    const result = await pending;
    assert.equal(result.cards.length, 0);
    assert.equal(reads.length, outcome === 'blocked' ? 0 : 1);
    if (outcome !== 'cancel') assert.equal(result.reason, outcome === 'timeout' ? 'network-prompt-timeout' : 'network-denied');
    if (reads.length) assert.equal(reads[0].aborted, true);
    question.change('granted');
    assert.equal(reads.length, outcome === 'blocked' ? 0 : 1);
  }
});

test('Check address finishes a rejected GET promptly even if Chrome still reports prompt', async t => {
  storageFixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const outcome of ['no decision', 'shortly late Allow', 'denied', 'cancel', 'too late Allow']) {
    const question = addressPermission();
    const task = new AbortController();
    const reads = [], events = [];
    let result;
    const pending = searchPickerCards({
      hosts: ['sky.local'], typedAddress: true, signal: task.signal, permission: async () => question,
      onPermission: state => events.push(state),
      fetchImpl: async (url, init) => {
        reads.push([url, init.method, init.redirect]);
        if (reads.length === 1) throw new TypeError('address did not answer');
        return { ok: true, json: async () => status(cardA) };
      },
    }).then(value => { result = value; });
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(499);
    assert.equal(result, undefined);
    if (outcome === 'shortly late Allow') question.change('granted');
    if (outcome === 'denied') question.change('denied');
    if (outcome === 'cancel') task.abort();
    t.mock.timers.tick(1);
    if (outcome === 'too late Allow') question.change('granted');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(result, outcome + ' should finish within 500ms after rejection');
    await pending;
    assert.equal(result.reason, outcome === 'denied' ? 'network-denied' : undefined, outcome);
    assert.deepEqual(result.cards.map(card => card.id), outcome === 'shortly late Allow' ? [cardA] : [], outcome);
    const before = events.slice();
    question.change('granted');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, before);
    assert.deepEqual(reads, Array(outcome === 'shortly late Allow' ? 2 : 1).fill(['http://sky.local/api/status', 'GET', 'error']), outcome);
    assert.equal(readPersistedCardIdentity(), null);
  }
});

test('Check address rechecks only that host once on a lost read at Allow and never after a reply or supersession', async t => {
  storageFixture(t);
  for (const outcome of ['lost', 'twice', 'already granted', 'ordinary', 'denied', 'rejected', 'redirect', 'malformed',
    'wrong app', 'other error', 'cancel', 'USB', 'late success']) {
    const question = addressPermission(outcome === 'already granted' ? 'granted' : 'prompt');
    const task = new AbortController();
    const reads = [], found = [];
    let usb;
    try {
      const result = await searchPickerCards({
        hosts: [hostB], typedAddress: outcome !== 'ordinary', permission: async () => question, signal: task.signal,
        onCard: card => found.push(card.id),
        fetchImpl: async (url, init) => {
          reads.push([url, init.method, init.redirect]);
          question.change(outcome === 'denied' ? 'denied' : 'granted');
          if (outcome === 'cancel' || outcome === 'late success') task.abort();
          if (outcome === 'USB') usb = registerActiveUsbInspection({ cardId: cardA, release() {} });
          if (outcome === 'rejected') return { ok: false, status: 403 };
          if (outcome === 'redirect') return { ok: true, redirected: true, json: async () => status(cardA) };
          if (outcome === 'wrong app') return { ok: true, json: async () => ({ app: 'other' }) };
          if (outcome === 'malformed') return { ok: true, json: async () => { throw new TypeError('bad reply'); } };
          if (outcome === 'other error') throw new Error('refused');
          if ((outcome === 'lost' && reads.length === 2) || outcome === 'late success') return { ok: true, json: async () => status(cardB) };
          throw new TypeError('no response');
        },
      });
      assert.deepEqual(reads, Array(['lost', 'twice'].includes(outcome) ? 2 : 1).fill(['http://' + hostB + '/api/status', 'GET', 'error']), outcome);
      assert.deepEqual(found, outcome === 'lost' ? [cardB] : [], outcome);
      assert.deepEqual(result.cards.map(card => card.id), found);
      assert.equal(readPersistedCardIdentity(), null);
    } finally { if (usb) clearActiveUsbInspection(usb); }
  }
});

test('the open picker holds each ID in place after Connect, label changes and new arrivals', () => {
  const sky = { id: cardA, cardName: 'Sky' }, spirit = { id: cardB, cardName: 'Spirit' };
  const ids = list => list.map(card => card.id);
  const first = picker.orderedPickerCards([spirit, sky], cardA, []);
  assert.deepEqual(ids(first), [cardA, cardB]);
  const renamed = { ...spirit, cardName: 'Art' };
  const second = picker.orderedPickerCards([renamed, sky], cardB, ids(first));
  assert.deepEqual(ids(second), ids(first));
  assert.equal(second[1], renamed);
  const third = picker.orderedPickerCards([sky, { id: cardC }, renamed], cardB, ids(second));
  assert.deepEqual(ids(third), [cardC, cardA, cardB], 'rows in a bottom-anchored picker stay at the same distance from the bottom');
  assert.deepEqual(ids(picker.orderedPickerCards([sky, renamed], cardB, [])), [cardB, cardA], 'reopening can put the active card first');
});

test('manual address verification sends only fresh reads and leaves the active card pairing intact', async t => {
  storageFixture(t);
  persistCardIdentity({ id: cardA, address: hostA });
  const requests = [];
  const fetchImpl = routeStatuses({ [hostB]: status(cardB), [hostC]: status(cardC) }, requests);
  const card = { id: cardB, host: hostB };
  const selected = await selectPickerCard(card, { fetchImpl });
  assert.equal(selected.ok, true);
  assert.equal(selected.card.id, cardB);
  assert.equal(readPersistedCardIdentity().id, cardA);

  const wrong = await selectPickerCard({ ...card, host: hostC }, { fetchImpl });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, 'wrong-card');
  assert.equal(readPersistedCardIdentity().address, hostA);
  assert.deepEqual(requests.map(({ init }) => init.method), ['GET', 'GET']);
});

test('a live Wi-Fi choice keeps the answering boot only until it is remembered', async t => {
  const storage = storageFixture(t);
  const reply = status(cardA, { capabilities: { exactWrites: { version: 1 } } });
  const seen = [];
  const result = await searchPickerCards({
    hosts: [hostA], fetchImpl: routeStatuses({ [hostA]: reply }, []),
    onCard: card => seen.push(card),
  });
  for (const card of [seen[0], result.cards[0], pickerCardFromStatus(hostA, reply)]) {
    assert.equal(card.bootId, reply.bootId);
    assert.equal(rememberPickerCard(card), true);
    assert.equal(JSON.parse(storage.getItem('lw_card_picker_card_v1:' + cardA)).bootId, undefined);
    assert.equal(readCardPickerRecords()[0].bootId, undefined);
  }
});

test('discovery distinguishes an unfinished Wi-Fi join without acknowledging it or selecting it', async t => {
  storageFixture(t);
  const requests = [];
  const reply = wifi => status(cardA, { wifi, capabilities: { exactWrites: { version: 1 } } });
  for (const wifi of [
    { transition: 'handoff-ready', transitionPending: true, handoffGeneration: 7 },
    { transition: 'handoff-ready' },
    { transition: 'station', transitionPending: true },
  ]) {
    const seen = [];
    const result = await searchPickerCards({
      hosts: [hostA], fetchImpl: routeStatuses({ [hostA]: reply(wifi) }, requests),
      onCard: card => seen.push(card),
    });
    for (const card of [seen[0], result.cards[0], pickerCardFromStatus(hostA, reply(wifi))]) {
      assert.equal(card.id, cardA);
      assert.equal(card.wifiPending, true);
      assert.equal(card.exactWrites, false);
    }
  }
  const result = await searchPickerCards({
    hosts: [hostA], fetchImpl: routeStatuses({ [hostA]: reply({ transition: 'station', transitionPending: false }) }, requests),
  });
  assert.equal(result.cards[0].exactWrites, true);
  assert.ok(!result.cards[0].wifiPending);
  assert.equal(readPersistedCardIdentity(), null);
  assert.deepEqual(requests.map(({ url, init }) => [new URL(url).pathname, init.method]), Array(4).fill(['/api/status', 'GET']));
});

test('a card with a name of its own shows it ahead of this browser label, and the project name stays the project name', async t => {
  storageFixture(t);
  const requests = [];
  const fetchImpl = routeStatuses({
    [hostA]: status(cardA, { capabilities: { cardName: 1 }, cardName: 'Hallway' }),
    [hostB]: status(cardB, { cardName: 'Old project name' }),
    [hostC]: status(cardC, { capabilities: { cardName: 1 }, cardName: '' }),
  }, requests);
  const result = await searchPickerCards({ hosts: [hostA, hostB, hostC], fetchImpl });
  const byId = id => result.cards.find(card => card.id === id);
  assert.equal(byId(cardA).cardName, 'Hallway');
  assert.equal(byId(cardA).name, 'Device nickname');
  assert.equal(pickerCardName({ ...byId(cardA), label: 'My label' }), 'Hallway');
  // A card without the capability never has a card name, whatever it sends.
  assert.equal(byId(cardB).cardName, '');
  assert.equal(pickerCardName({ ...byId(cardB), label: 'My label' }), 'My label');
  assert.equal(byId(cardC).cardName, '');
  // A card nobody named goes by its element. What it plays is another line.
  assert.equal(pickerCardName(byId(cardC)), cardElement(cardC));
  // It is remembered with the card, so the name still shows before the next probe.
  assert.ok(rememberPickerCard(byId(cardA)));
  assert.equal(readCardPickerRecords().find(card => card.id === cardA).cardName, 'Hallway');
  // Account rows lend a label; the card's own name still wins over it.
  const merged = mergeAccountCards(readCardPickerRecords(), [{ cardId: cardA, name: 'Account name' }]);
  assert.equal(pickerCardName(merged.find(card => card.id === cardA)), 'Hallway');
});

test('failed, cancelled, or non-Lightweaver replies cannot create verified rows', async t => {
  storageFixture(t);
  const requests = [];
  const fetchImpl = routeStatuses({
    [hostA]: status(cardA, { app: 'Other' }),
    [hostB]: status('not-a-hardware-id'),
  }, requests);
  const result = await searchPickerCards({ hosts: [hostA, hostB, 'example.com'], fetchImpl });
  assert.deepEqual(result.cards, []);
  assert.ok(requests.every(({ url }) => !url.includes('example.com')));
  const controller = new AbortController();
  controller.abort();
  const selected = await selectPickerCard({ id: cardC, host: hostC }, { fetchImpl, signal: controller.signal });
  assert.equal(selected.reason, 'cancelled');
  assert.ok(!requests.some(({ url }) => url.includes(hostC)));
});

test('a fresh gallery can seed discovery from the station IP behind the shared hostname', async t => {
  storageFixture(t);
  const requests = [];
  const station = { transport: 'station', transition: 'station', transitionPending: false, stationIp: hostA };
  const result = await searchPickerCards({
    sweep: true,
    fetchImpl: routeStatuses({
      'lightweaver.local': status(cardA, { wifi: station }),
      [hostA]: status(cardA),
      [hostB]: status(cardB),
      [hostC]: status(cardC),
    }, requests),
  });
  assert.deepEqual(result.cards.map(card => card.id).sort(), [cardA, cardB, cardC]);
  assert.equal(result.cards.find(card => card.id === cardA).host, hostA);
});

test('checks the station address in a shared-name reply against that exact card before scanning', async t => {
  storageFixture(t);
  const requests = [];
  const station = { transport: 'station', transition: 'station', transitionPending: false, stationIp: hostB };
  const result = await searchPickerCards({
    sweep: true,
    fetchImpl: routeStatuses({
      'lightweaver.local': status(cardA, { wifi: station }),
      [hostB]: status(cardB),
    }, requests),
  });
  assert.deepEqual(result.cards.map(card => card.id), [cardA]);
  assert.deepEqual(requests.map(({ url }) => new URL(url).hostname), ['lightweaver.local', hostB]);
});

test('a tab rechecks the label against live bytes without parsing an unchanged library again', async t => {
  const storage = storageFixture(t);
  const saved = createProjectLibraryRecord({ ...createDefaultProject(), id: 'evening-loop', name: 'Evening Loop' });
  const write = (...records) => storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, JSON.stringify({ records }));
  write(saved);
  let current = true;
  const read = createRecentProjectReader(() => current);
  const readTabLabels = () => read({ storage });
  const [snapshot] = readTabLabels();
  const answer = status(cardA, { projectRevision: 3, capabilities: { exactWrites: { version: 1 } },
    projectFingerprint: cardProjectFingerprint(snapshot.project) });
  let parses = 0;
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (value, ...args) => {
    if (value === storage.getItem(PROJECT_LIBRARY_STORAGE_KEY)) parses++;
    return parse(value, ...args);
  });
  const requests = [];
  const choose = async (reply = answer, options = { readTabLabels }) => {
    const result = await selectPickerCard({ id: cardA, host: hostA }, {
      fetchImpl: routeStatuses({ [hostA]: reply }, requests), ...options,
    });
    return result.card?.projectTitle;
  };
  assert.equal(await choose(), 'Evening Loop');
  assert.equal(parses, 0, 'the tab parsed and migrated the preloaded library again');
  assert.equal(await choose({ ...answer, projectFingerprint: 'f'.repeat(16) }), '');
  assert.equal(await choose({ ...answer, cardId: cardB }), undefined);
  assert.equal(parses, 0);
  const changed = { ...saved, name: 'New name', project: { ...saved.project, name: 'New name' } };
  write(changed); // Same record ID and timestamps.
  assert.equal(await choose(), '');
  assert.equal(parses, 1);
  write(saved, { ...saved, id: 'duplicate' });
  assert.equal(await choose(), '', 'several exact browser copies stay ambiguous');
  write(saved);
  assert.equal(await choose(), 'Evening Loop');
  current = false;
  assert.equal(await choose(), '', 'do not reuse a previous session');
  assert.equal(await choose(answer, {}), 'Evening Loop', 'ordinary selection has its own read');
  assert.equal(requests.length, 8, 'each selection still probes the card');
});

test('uses the installed project title only when the browser project matches card evidence', async t => {
  const storage = storageFixture(t);
  const project = { ...createDefaultProject(), id: 'evening-loop', name: 'Evening Loop' };
  storage.setItem(PROJECT_LIBRARY_STORAGE_KEY, JSON.stringify({ records: [{ id: 'saved', project }] }));
  const fingerprint = cardProjectFingerprint(project);
  assert.ok(fingerprint);
  const result = await searchPickerCards({
    hosts: [hostA, hostB],
    fetchImpl: routeStatuses({
      [hostA]: status(cardA, { projectRevision: 3, projectFingerprint: fingerprint }),
      [hostB]: status(cardB, { projectRevision: 4, projectFingerprint: 'f'.repeat(16) }),
    }, []),
  });
  assert.equal(result.cards.find(card => card.id === cardA).projectTitle, 'Evening Loop');
  assert.equal(result.cards.find(card => card.id === cardB).projectTitle, '');
});

test('a fresh pending Wi-Fi reply cannot verify or select another card even with the same boot and project', async t => {
  storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => link.destroy());
  persistCardIdentity({ id: cardA, address: hostA });
  const before = link.getState();
  const requests = [];
  const record = { id: cardB, host: hostB, exactWrites: true };
  const probe = wifi => routeStatuses({ [hostB]: status(cardB, { wifi, capabilities: { exactWrites: { version: 1 } } }) }, requests);
  for (const wifi of [{ transition: 'handoff-ready' }, { transitionPending: true }, { transition: 'handoff-abandoned' }]) {
    for (const connect of [false, true]) {
      const result = await selectPickerCard(record, {
        connect, explicitReconnect: true, expectedProject: { projectId: 'evening-loop', bootId: 'boot-1' },
        fetchImpl: probe(wifi),
      });
      assert.equal(result.reason, 'wifi-pending');
      assert.equal(result.ok, false);
      assert.equal(readPersistedCardIdentity().id, cardA);
      assert.equal(link.getState(), before);
    }
  }
  assert.ok(requests.every(({ init }) => init.method === 'GET'));
  const ready = await selectPickerCard({ ...record, wifiPending: true }, {
    connect: true, fetchImpl: probe({ transition: 'station', transitionPending: false }),
  });
  assert.equal(ready.connected, true);
  assert.equal(readPersistedCardIdentity().id, cardB);
});

test('an explicit exact-capable switch selects the fresh hardware and persists its write protection', async t => {
  const storage = storageFixture(t);
  const { getSharedCardLink } = await import('./cardLink.js');
  const link = getSharedCardLink();
  t.after(() => link.destroy());
  persistCardIdentity({ id: cardA, address: hostA });
  const result = await selectPickerCard({ id: cardB, host: hostB }, {
    connect: true,
    fetchImpl: routeStatuses({
      [hostB]: status(cardB, { capabilities: { exactWrites: { version: 1 } } }),
    }, []),
  });
  assert.equal(result.ok, true);
  assert.equal(result.connected, true);
  assert.equal(link.getState().card.id, cardB);
  assert.equal(link.getState().validatedBootId, 'boot-1');
  assert.equal(readPersistedCardIdentity().id, cardB);
  assert.equal(readPersistedCardIdentity().exactWritesRequired, true);

  persistCardIdentity({ id: cardB, address: hostC });
  assert.equal(readPersistedCardIdentity().exactWritesRequired, true);
  persistCardIdentity({ id: cardA, address: hostA });
  assert.equal(readPersistedCardIdentity().exactWritesRequired, undefined);
  persistCardIdentity({ id: cardB, address: hostB }, { storage });
  assert.equal(readPersistedCardIdentity().exactWritesRequired, true);
});

test('a verified factory reset of the selected card replaces only its own old live boot with the empty card', async t => {
  storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); link.destroy(); });
  const capabilities = { exactWrites: { version: 1 } };
  const old = status(cardB, { bootId: 'before-erase', capabilities });
  const prior = await selectPickerCard({ id: cardB, host: hostA }, {
    connect: true, fetchImpl: routeStatuses({ [hostA]: old }, []),
  });
  assert.equal(prior.connected, true);
  const fresh = status(cardB, { bootId: 'after-erase', buildNumber: 3511, mode: 'factory-flash',
    projectId: '', knownGoodProject: false, configValid: false, commandReady: false, outputReady: false,
    capabilities, runtimePhase: 'factory', wifi: { stationIp: hostB, ip: hostB, transport: 'station',
      transition: 'station', transitionPending: false, networkBindingsPending: false, apActive: false } });
  const joined = { cardId: cardB, host: hostB, previousBootId: old.bootId, bootId: fresh.bootId,
    buildNumber: fresh.buildNumber, firmwareVersion: fresh.firmwareVersion, buildId: fresh.buildId };
  const requests = [];
  const resync = async (handoff, current = fresh) => {
    const verify = captureReinstalledSelection(handoff);
    return verify?.({ fetchImpl: routeStatuses({ [hostB]: current }, requests) });
  };
  for (const changed of [{ cardId: cardA }, { previousBootId: '' }, { previousBootId: 'another' }]) {
    assert.ok(!(await resync({ ...joined, ...changed }))?.ok);
  }
  assert.equal(requests.length, 0);
  for (const changed of [{ bootId: 'wrong-boot' }, { cardId: cardA }, { projectId: 'wrong' }, { configValid: true },
    { buildId: 'wrong-build' }, { wifi: { ...fresh.wifi, transitionPending: true } }]) {
    assert.ok(!(await resync(joined, { ...fresh, ...changed }))?.ok);
    assert.equal(link.getState().host, hostA);
    assert.equal(readPersistedCardIdentity().address, hostA);
  }
  await resync(joined);
  assert.equal(link.getState().host, hostB);
  assert.equal(link.getState().validatedBootId, fresh.bootId);
  assert.equal(link.getState().cardBlank, true);
  assert.equal(readPersistedCardIdentity().id, cardB);
  assert.equal(readPersistedCardIdentity().address, hostB);
  assert.ok(requests.every(({ init }) => (init.method || 'GET') === 'GET'));
});

async function interruptedNewCard(t, overrides = {}) {
  const storage = storageFixture(t);
  // Control wall-clock skew independently of the document's time origin.
  const clock = { now: Date.now() };
  t.mock.method(Date, 'now', () => clock.now);
  const tab = new Map();
  window.sessionStorage = {
    getItem: key => tab.get(key) ?? null, setItem: (key, value) => tab.set(key, value),
    removeItem: key => tab.delete(key),
  };
  const link = getSharedCardLink();
  t.after(() => link.destroy());
  const capabilities = { exactWrites: { version: 1 } };
  const sky = status(cardA, { projectId: 'tree', ledCount: 553, capabilities });
  const connected = await selectPickerCard({ id: cardA, host: hostA }, {
    connect: true, fetchImpl: routeStatuses({ [hostA]: sky }, []),
  });
  assert.equal(connected.connected, true);
  const spirit = status(cardB, {
    capabilities, buildNumber: 3511, mode: 'factory-flash', knownGoodProject: false,
    projectId: '', commandReady: false, outputReady: false,
    wifi: { transport: 'station', stationIp: hostB, transitionPending: false },
  });
  const flow = beginCardCommissioning({
    source: 'web-serial', operation: 'inspect-card', now: Math.floor(performance.timeOrigin) - 1000,
    projectRecord: { id: 'draft', project: { ...createDefaultProject(), name: 'Mandala Test' } },
    installTarget: { id: cardB, buildNumber: spirit.buildNumber, buildId: spirit.buildId,
      firmwareVersion: spirit.firmwareVersion, previousBootId: 'before-erase' },
    ...overrides,
  });
  const write = () => writeCardCommissioning(flow, { storage, locks: { request: (_, __, work) => work() } });
  await write();
  // A reload retains the backing store but gives the new document a fresh
  // Storage object. A supplied creation time models a local inspection.
  if (!Object.hasOwn(overrides, 'now')) window.sessionStorage = { ...window.sessionStorage };
  assert.equal(readCardCommissioning()?.flowId, flow.flowId);
  const requests = [];
  const choose = (fields = {}, options = {}) => selectPickerCard({ id: cardB, host: hostB, noProject: true }, {
    connect: true, explicitReconnect: true, keepProject: true, expectedProject: { projectId: '' },
    fetchImpl: routeStatuses({ [hostB]: { ...spirit, ...fields } }, requests), ...options,
  });
  return { flow, link, choose, requests, write, spirit, clock };
}

for (const action of ['Find card Create a new piece', 'tab Put Mandala Test']) {
  test(action + ' can select verified blank Spirit after interrupted USB inspection and reload', async t => {
    const { flow, link, choose, requests, spirit } = await interruptedNewCard(t);
    const result = await choose({}, action.startsWith('tab') ? { expectedProject: { projectId: '', bootId: spirit.bootId } } : {});
    assert.equal(result.connected, true, result.reason);
    assert.equal(link.getState().card.id, cardB);
    assert.equal(link.getState().cardBlank, true);
    assert.equal(readCardCommissioning(), null);
    assert.equal(readCardCommissioning({ flowId: flow.flowId }).project.snapshot.name, 'Mandala Test');
    assert.deepEqual(requests.map(({ init, url }) => [init.method || 'GET', new URL(url).pathname]), [['GET', '/api/status']]);
  });
}

test('interrupted USB inspection never releases a real operation or unverified blank card', async t => {
  const { flow, link, choose, requests, spirit, write } = await interruptedNewCard(t);
  const stays = async (fields, options) => {
    assert.equal((await choose(fields, options)).ok, false);
    assert.equal(link.getState().card.id, cardA);
    assert.equal(readPersistedCardIdentity().id, cardA);
    assert.equal(readCardCommissioning()?.flowId, flow.flowId);
  };
  window.dispatchEvent = () => {};
  const finish = beginStudioHardwareOperation('save-project');
  await stays();
  finish();
  await stays({}, { explicitReconnect: false });
  window.location = { hash: '#screen=card&section=install&intent=new-card' };
  await stays();
  window.location.hash = '#screen=card&section=setup&task=install-project';
  assert.equal(requests.length, 0);
  for (const fields of [
    { cardId: cardC }, { buildId: 'other' }, { buildNumber: 3510 }, { firmwareVersion: 'older' },
    { bootId: 'before-erase' }, { bootId: '' }, { safeMode: true }, { knownGoodProject: true },
    { projectId: 'tree' }, { provisionalSetup: true }, { firmwareUpdate: { phase: 'verifying' } },
    { wifi: { ...spirit.wifi, transitionPending: true } }, { wifi: { ...spirit.wifi, stationIp: hostC } },
  ]) await stays(fields);
  await stays({}, { fetchImpl: async (...args) => {
    window.location.hash = '#screen=flash&mode=install';
    return routeStatuses({ [hostB]: spirit }, requests)(...args);
  } });
  window.location.hash = '';
  let finishWrite;
  await stays({}, { fetchImpl: async (...args) => {
    finishWrite = beginStudioHardwareOperation('save-project');
    return routeStatuses({ [hostB]: spirit }, requests)(...args);
  } });
  finishWrite();
  await stays({}, { fetchImpl: async (...args) => {
    await write();
    return routeStatuses({ [hostB]: spirit }, requests)(...args);
  } });
  assert.equal(flow.registryGeneration, 2);
});

test('recovery after USB inspection cannot override a firmware update even when the same card is paired', async t => {
  const { choose, requests, flow } = await interruptedNewCard(t);
  persistCardIdentity({ id: cardB, address: hostB });
  assert.ok(saveFirmwareUpdateSession({
    cardId: cardB, previousBootId: 'boot-old', expectedProjectHead: 'a'.repeat(64),
    targetFirmwareVersion: '1.2.15', targetBuildId: 'b'.repeat(40),
    targetBuildNumber: 3511, ticketSha256: 'c'.repeat(64), phase: 'restarting',
  }));
  assert.equal((await choose()).reason, 'card-busy');
  assert.equal(readCardCommissioning()?.flowId, flow.flowId);
  assert.equal(requests.length, 0);
});

for (const overrides of [{ now: Date.now() }, { operation: 'install-current-release' }]) {
  test('current inspection or a real restore remains locked: ' + Object.keys(overrides)[0], async t => {
    const { choose, requests } = await interruptedNewCard(t, overrides);
    assert.equal((await choose()).reason, 'card-busy');
    assert.equal(requests.length, 0);
  });
}

for (const [reason, skew] of [['clock rounding', 0], ['an earlier wall clock', 3000]]) {
  test('a local USB inspection stays locked despite ' + reason, async t => {
    const { choose, requests, flow } = await interruptedNewCard(t, { now: Math.floor(performance.timeOrigin) - skew });
    assert.equal((await choose()).reason, 'card-busy');
    assert.equal(requests.length, 0);
    assert.equal(interruptedNewCardInspection(cardB), null);
    assert.equal(readCardCommissioning()?.flowId, flow.flowId);
  });
}

test('a clock rollback cannot bypass a live USB inspection when the registry rejects its timestamp', async t => {
  const { choose, requests, flow, clock } = await interruptedNewCard(t, { now: Date.now() });
  const savedTime = clock.now;
  clock.now -= 60_000;
  assert.equal(readCardCommissioning(), null);
  assert.equal((await choose()).reason, 'card-busy');
  assert.equal(requests.length, 0);
  clock.now = savedTime;
  assert.equal(readCardCommissioning()?.flowId, flow.flowId);
});

test('an old tab cannot release a newer USB inspection while checking its blank card', async t => {
  const { choose, requests, flow, spirit } = await interruptedNewCard(t);
  const values = new Map();
  const otherTab = {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const outcome = await choose({}, { fetchImpl: async (...args) => {
    await writeCardCommissioning(flow, { sessionStorage: otherTab, locks: { request: (_, __, work) => work() } });
    return routeStatuses({ [hostB]: spirit }, requests)(...args);
  } });
  assert.equal(outcome.reason, 'card-busy');
  assert.deepEqual(requests.map(({ init }) => init.method || 'GET'), ['GET']);
  assert.equal(readPersistedCardIdentity().id, cardA);
  assert.equal(readCardCommissioning()?.registryGeneration, 2);
  window.sessionStorage = otherTab;
  assert.equal(readCardCommissioning()?.registryGeneration, 2);
  assert.equal(interruptedNewCardInspection(cardB), null);
});

test('a changed or unsupported route cannot switch the active card', async t => {
  storageFixture(t);
  persistCardIdentity({ id: cardA, address: hostA });
  const selected = await selectPickerCard({ id: cardB, host: hostB }, {
    connect: true,
    fetchImpl: routeStatuses({ [hostB]: status(cardB) }, []),
  });
  assert.equal(selected.ok, false);
  assert.equal(selected.reason, 'exact-writes-unavailable');
  assert.equal(readPersistedCardIdentity().id, cardA);
});

test('a delayed Save to another card checks the previously seen project and boot before pairing', async t => {
  storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => link.destroy());
  const expectedProject = { projectId: 'evening-loop', bootId: 'boot-1', projectRevision: 7,
    projectFingerprint: 'a'.repeat(32), projectHead: 'd'.repeat(32) };
  for (const changed of [{ projectId: 'other' }, { bootId: 'boot-2' }, { projectRevision: 8 },
    { projectFingerprint: 'b'.repeat(32) }, { projectHead: 'f'.repeat(32) }]) {
    persistCardIdentity({ id: cardA, address: hostA });
    const reply = status(cardB, { ...expectedProject, ...changed, capabilities: { exactWrites: { version: 1 } } });
    const result = await selectPickerCard({ id: cardB, host: hostB }, {
      connect: true, expectedProject, fetchImpl: routeStatuses({ [hostB]: reply }, []),
    });
    assert.equal(result.ok, false, JSON.stringify(changed));
    assert.equal(result.reason, 'card-project-mismatch');
    assert.equal(readPersistedCardIdentity().id, cardA);
  }
});

test('returning to a card with a verified empty layout head rejects a new or missing head before pairing', async t => {
  storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => link.destroy());
  const expectedProject = { projectId: 'evening-loop', bootId: 'boot-1', projectRevision: 7,
    projectFingerprint: 'a'.repeat(32), projectHead: '' };
  persistCardIdentity({ id: cardA, address: hostA });
  for (const projectHead of ['f'.repeat(32), undefined]) {
    const reply = status(cardB, { ...expectedProject, projectHead, capabilities: { exactWrites: { version: 1 } } });
    const calls = [];
    const result = await selectPickerCard({ id: cardB, host: hostB }, {
      connect: true, expectedProject, fetchImpl: routeStatuses({ [hostB]: reply }, calls),
    });
    assert.equal(result.reason, 'card-project-mismatch');
    assert.equal(readPersistedCardIdentity().id, cardA);
    assert.deepEqual(calls.map(({ init }) => init.method || 'GET'), ['GET']);
  }
  assert.equal(picker.matchesPickerProject(status(cardB, expectedProject), expectedProject), true);
  assert.equal(picker.matchesPickerProject(status(cardB), { projectId: expectedProject.projectId }), true);
});

test('a live tab overlaps one destination GET with stop but cannot pair or activate until release', async t => {
  storageFixture(t);
  globalThis.window.dispatchEvent = () => true;
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); link.destroy(); });
  const capabilities = { exactWrites: { version: 1 } };
  const next = status(cardB, { capabilities, projectHead: 'h', projectFingerprint: 'fp', projectRevision: 3 });
  const first = await selectPickerCard({ id: cardA, host: hostA }, {
    connect: true, fetchImpl: routeStatuses({ [hostA]: status(cardA, { capabilities }) }, []),
  });
  assert.ok(first.connected);
  const outgoing = getActiveCardTransportAuthority(hostA);
  assert.ok(outgoing);
  for (const scenario of ['cancel', 'lost owner', 'new selection', 'busy', 'changed boot', 'changed head', 'success']) {
    const requests = [];
    const controller = new AbortController();
    let drain;
    const stopped = new Promise(resolve => { drain = resolve; });
    let current = true;
    const reply = scenario === 'changed boot' ? { ...next, bootId: 'new' }
      : scenario === 'changed head' ? { ...next, projectHead: 'other' } : next;
    const old = readPersistedCardIdentity();
    const choosing = selectPickerCard({ id: cardB, host: hostB }, {
      connect: true, keepProject: true, explicitReconnect: true, signal: controller.signal,
      expectedProject: next, liveSwitch: { stopped, current: () => current },
      fetchImpl: routeStatuses({ [hostB]: reply }, requests),
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests.map(({ url, init }) => [url, init.method, init.redirect]),
      [[`http://${hostB}/api/status`, 'GET', 'error']]);
    assert.equal(readPersistedCardIdentity().id, cardA, 'early reply cannot pair the new card');
    assert.equal(link.getState().card.id, cardA);
    assert.equal(getActiveCardTransportAuthority(hostA), outgoing);
    if (scenario === 'cancel') controller.abort();
    if (scenario === 'lost owner') current = false;
    if (scenario === 'new selection') persistCardIdentity({ id: cardC, address: hostC });
    const end = scenario === 'busy' && beginStudioHardwareOperation('save-project');
    drain();
    const result = await choosing.finally(() => { if (end) end(); });
    assert.equal(requests.length, 1);
    assert.equal(result.ok, scenario === 'success', scenario);
    if (scenario === 'new selection') {
      assert.equal(readPersistedCardIdentity().id, cardC);
      persistCardIdentity(old);
    }
    const expected = scenario === 'success' ? cardB : cardA;
    assert.equal(readPersistedCardIdentity().id, expected);
    assert.equal(link.getState().card.id, expected);
  }
});

test('an exact selection cannot replace a newer active pairing after a late response', async t => {
  storageFixture(t);
  persistCardIdentity({ id: cardA, address: hostA });
  const compatible = status(cardB, { capabilities: { exactWrites: { version: 1 } } });
  let releaseResponse;
  const pending = new Promise(resolve => { releaseResponse = resolve; });
  const selected = selectPickerCard({ id: cardB, host: hostB }, {
    connect: true,
    fetchImpl: async () => { await pending; return { ok: true, json: async () => compatible }; },
  });
  persistCardIdentity({ id: cardC, address: hostC });
  releaseResponse();
  assert.equal((await selected).reason, 'connection-superseded');
  assert.equal(readPersistedCardIdentity().id, cardC);
});

test('an exact selection leaves the previous pairing intact when storage refuses the selected identity', async t => {
  const storage = storageFixture(t);
  persistCardIdentity({ id: cardA, address: hostA });
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === CARD_IDENTITY_STORAGE_KEY) throw new Error('storage full');
    return setItem(key, value);
  };
  const selected = await selectPickerCard({ id: cardB, host: hostB }, {
    connect: true,
    fetchImpl: routeStatuses({
      [hostB]: status(cardB, { capabilities: { exactWrites: { version: 1 } } }),
    }, []),
  });
  assert.equal(selected.reason, 'storage-unavailable');
  assert.equal(readPersistedCardIdentity().id, cardA);
});

const accountRow = (cardId, fields = {}) => ({
  cardId, name: null, hostname: null, address: null, firmwareVersion: null, buildNumber: null,
  projectId: null, projectTitle: null, lastSeenAt: '2026-12-01T10:00:00.000Z', createdAt: '2026-11-01T10:00:00.000Z',
  ...fields,
});

test('account cards join the list as known cards this browser has not seen', t => {
  storageFixture(t);
  const merged = mergeAccountCards([], [
    accountRow(cardA, { name: 'Hall', address: hostA, projectTitle: 'Hallway' }),
    accountRow('not-a-card'),
    accountRow('lw-bad', { address: hostB }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, cardA);
  assert.equal(merged[0].label, 'Hall');
  assert.equal(merged[0].address, hostA);
  assert.equal(merged[0].projectTitle, 'Hallway');
  assert.equal(merged[0].lastSeenAt, '2026-12-01T10:00:00.000Z');
  assert.equal(merged[0].fromAccount, true);
  assert.equal(merged[0].exactWrites, false);
});

test('account rows never carry a setup, public or URL address into the picker', () => {
  const [record] = accountPickerRecords([accountRow(cardA, { address: '192.168.4.1', hostname: 'http://evil.example' })]);
  assert.equal(record.address, '');
  assert.equal(record.hostname, '');
  assert.equal(accountPickerRecords([accountRow(cardA, { address: '8.8.8.8' })])[0].address, '');
});

test('a card this browser already knows keeps its own record and only borrows what is missing', t => {
  storageFixture(t);
  rememberPickerCard({ id: cardA, name: 'Firmware name', host: hostA, address: hostA, projectTitle: 'Local title' });
  renamePickerCard(cardA, 'My label');
  const merged = mergeAccountCards(readCardPickerRecords(), [
    accountRow(cardA, { name: 'Account name', address: hostB, hostname: 'hall.local', projectTitle: 'Account title' }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].label, 'My label');
  assert.equal(merged[0].address, hostA);
  assert.equal(merged[0].hostname, 'hall.local');
  assert.equal(merged[0].projectTitle, 'Local title');
  assert.equal(merged[0].fromAccount, undefined);
});

test('account names sync into the label store only where this browser has none', t => {
  storageFixture(t);
  renamePickerCard(cardA, 'Mine', { allowUnrecorded: true });
  syncAccountLabels([
    accountRow(cardA, { name: 'Account A' }),
    accountRow(cardB, { name: 'Account B' }),
    accountRow(cardC, { name: null }),
  ]);
  assert.equal(readPickerLabel(cardA), 'Mine');
  assert.equal(readPickerLabel(cardB), 'Account B');
  assert.equal(readPickerLabel(cardC), '');
});

test('an unrecorded card can only be renamed on request, and forgetting clears record and label', t => {
  storageFixture(t);
  assert.equal(renamePickerCard(cardA, 'x'), false);
  assert.equal(renamePickerCard(cardA, 'x', { allowUnrecorded: true }), true);
  rememberPickerCard({ id: cardB, name: 'B', host: hostB, address: hostB });
  renamePickerCard(cardB, 'Label B');
  assert.equal(forgetPickerCard(cardB), true);
  assert.equal(readPickerLabel(cardB), '');
  assert.deepEqual(readCardPickerRecords().map(card => card.id), []);
});

test('Find cards reads the full account ID’s local name without pairing or broadening an explicit search', async t => {
  storageFixture(t);
  const host = 'lightweaver-b123.local';
  const accountCards = [accountRow(cardB), accountRow('b123'), accountRow('lw-1234')];
  const requests = [];
  const fetchImpl = routeStatuses({ [host]: status(cardB) }, requests);
  const { cards } = await searchPickerCards({ accountCards, fetchImpl });
  assert.deepEqual(cards.map(row => [row.id, row.host]), [[cardB, host]]);
  assert.deepEqual(requests.map(row => new URL(row.url).hostname).sort(), ['lightweaver.local', host].sort());
  assert.ok(requests.every(({ init }) => init.method === 'GET' && init.redirect === 'error'));
  assert.equal(readPersistedCardIdentity(), null);
  assert.deepEqual(readCardPickerRecords(), []);
  requests.length = 0;
  await searchPickerCards({ accountCards, hosts: [hostA], fetchImpl });
  assert.deepEqual(requests.map(row => new URL(row.url).hostname), [hostA]);
});

test('Find cards rejects a different full ID on a remembered suffix and forget retires the hint', async t => {
  storageFixture(t);
  const host = 'lightweaver-b123.local';
  rememberPickerCard({ id: cardB, address: hostB });
  const requests = [];
  const fetchImpl = routeStatuses({ [host]: status('lw-ffffffffb123') }, requests);
  const found = [];
  const { cards } = await searchPickerCards({ fetchImpl, onCard: row => found.push(row) });
  assert.ok(requests.some(row => new URL(row.url).hostname === host), 'checked a name for the remembered full ID');
  assert.deepEqual(cards, []);
  assert.deepEqual(found, []);
  assert.equal(readPersistedCardIdentity(), null);
  assert.ok(forgetPickerCard(cardB));
  requests.length = 0;
  await searchPickerCards({ fetchImpl });
  assert.deepEqual(requests.map(row => new URL(row.url).hostname), ['lightweaver.local']);
});

test('an ambiguous remembered suffix is not queried and a good address needs no name lookup', async t => {
  storageFixture(t);
  const requests = [];
  const fetchImpl = routeStatuses({ [hostA]: status(cardA), 'lightweaver-b123.local': status(cardB) }, requests);
  const accountCards = [accountRow(cardA, { address: hostA }), accountRow(cardB), accountRow('lw-ffffffffb123')];
  const { cards } = await searchPickerCards({ accountCards, fetchImpl });
  assert.deepEqual(cards.map(row => row.id), [cardA]);
  assert.deepEqual(requests.map(row => new URL(row.url).hostname), [hostA, 'lightweaver.local']);
});

test('Find cards probes account addresses first and sweeps the subnet they name', async t => {
  storageFixture(t);
  const requests = [];
  const result = await searchPickerCards({
    sweep: true,
    accountCards: [accountRow(cardA, { address: '10.20.30.40', name: 'Hall' })],
    fetchImpl: routeStatuses({ '10.20.30.40': status(cardA), '10.20.30.41': status(cardB) }, requests),
  });
  const hosts = requests.map(({ url }) => new URL(url).hostname);
  assert.equal(hosts[0], '10.20.30.40');
  assert.ok(hosts.includes('10.20.30.41'));
  assert.deepEqual(result.cards.map(card => card.id).sort(), [cardA, cardB]);
  assert.equal(readPersistedCardIdentity(), null);
});

test('a verified second card on a known station ends the initial connected search before the wider search', async t => {
  storageFixture(t);
  const exact = { capabilities: { exactWrites: { version: 1 } } };
  const peer = status(cardB, exact);
  const accountCards = [accountRow(cardA, { address: hostA }), accountRow(cardB, { address: hostB })];
  for (const [description, reply, knownPeerIds, shouldWiden] of [
    ['known peer answered', peer, [cardB], false],
    ['explicit wider search', peer, [], true],
    ['no peer answered', null, [cardB], true],
    ['the connected card answered twice', status(cardA, exact), [cardB], true],
    ['no exact targeting support', status(cardB), [cardB], true],
    ['missing boot', { ...peer, bootId: '' }, [cardB], true],
    ['pending Wi-Fi', { ...peer, wifi: { transition: 'joining', transitionPending: true } }, [cardB], true],
  ]) {
    const requests = [];
    let widened = false;
    const result = await searchPickerCards({
      sweep: true, knownPeerIds, accountCards,
      fetchImpl: routeStatuses({ [hostA]: status(cardA, exact), [hostB]: reply }, requests),
      runSweepBatch: async () => { widened = true; },
    });
    assert.equal(widened, shouldWiden, description);
    if (!shouldWiden) assert.deepEqual(result.cards.map(card => card.id).sort(), [cardA, cardB]);
    assert.ok(requests.some(r => new URL(r.url).hostname === hostB));
    assert.ok(requests.every(r => r.init.method === 'GET'));
    assert.equal(readPersistedCardIdentity(), null);
  }
});

test('stopping Find before a queued batch starts issues no late requests or replacement offers', async t => {
  storageFixture(t);
  const search = new AbortController();
  const requests = [];
  const offered = [];
  let beforeStop;
  await searchPickerCards({
    signal: search.signal, sweep: true,
    accountCards: [accountRow(cardA, { address: hostA })],
    fetchImpl: routeStatuses({ [hostA]: status(cardA) }, requests),
    onCard: row => offered.push(row.id),
    runSweepBatch: async batch => {
      assert.equal(search.signal.aborted, false);
      beforeStop = requests.length;
      search.abort();
      await batch();
    },
  });
  assert.ok(beforeStop > 0);
  assert.equal(requests.length, beforeStop);
  assert.deepEqual(offered, [cardA]);
  assert.equal(readPersistedCardIdentity(), null);
});

test('switching to an account card still runs the fresh card check and refuses a different card', async t => {
  storageFixture(t);
  const requests = [];
  const [record] = accountPickerRecords([accountRow(cardA, { address: hostA })]);
  const result = await selectPickerCard(record, {
    connect: true,
    fetchImpl: routeStatuses({ [hostA]: status(cardB) }, requests),
  });
  assert.equal(result.ok, false);
  assert.ok(requests.length > 0);
  assert.equal(readPersistedCardIdentity(), null);
});

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Safari/537.36';

test('direct probing is blocked for Safari and every iPhone browser on https, and not for Chrome', () => {
  assert.equal(directProbingBlocked({ userAgent: SAFARI, protocol: 'https:' }), true);
  assert.equal(directProbingBlocked({ userAgent: IPHONE_CHROME, protocol: 'https:' }), true);
  assert.equal(directProbingBlocked({ userAgent: CHROME, protocol: 'https:' }), false);
  assert.equal(directProbingBlocked({ userAgent: SAFARI, protocol: 'http:' }), false);
});

test('Open this card is offered for account cards when probing is blocked or found nothing', () => {
  const [card] = accountPickerRecords([accountRow(cardA, { address: hostA })]);
  assert.equal(canOpenPickerCard(card, { blocked: true }), true);
  assert.equal(canOpenPickerCard(card, { searchFailed: true }), true);
  assert.equal(canOpenPickerCard(card, {}), false);
  assert.equal(canOpenPickerCard({ ...card, fromAccount: false }, { blocked: true }), false);
  const [nowhere] = accountPickerRecords([accountRow(cardA)]);
  assert.equal(canOpenPickerCard(nowhere, { blocked: true }), false);
});

test('a card opens at its remembered address, else its hostname', () => {
  const [byAddress] = accountPickerRecords([accountRow(cardA, { address: hostA, hostname: 'lightweaver-a123.local' })]);
  assert.equal(pickerCardOpenAddress(byAddress), hostA);
  const [byName] = accountPickerRecords([accountRow(cardA, { hostname: 'lightweaver-a123.local' })]);
  assert.equal(pickerCardOpenAddress(byName), 'lightweaver-a123.local');
});

test('opening a card opens the bridge in the click, then verifies that the right card answered', async () => {
  const [card] = accountPickerRecords([accountRow(cardA, { address: hostA })]);
  const opened = [];
  let verifiedHost = '';
  const started = openPickerCard(card, {
    openBridge: host => { opened.push(host); return {}; },
    bridgeState: () => ({ connected: true, verified: true }),
    verifyIdentity: async host => { verifiedHost = host; return { id: cardA }; },
  });
  // Opened before any await: the popup belongs to the click.
  assert.deepEqual(opened, [hostA]);
  assert.equal(started.ok, true);
  const result = await started.verified;
  assert.equal(result.ok, true);
  assert.equal(verifiedHost, hostA);
});

test('opening refuses a different card, a blocked popup and a bridge that never answers', async () => {
  const [card] = accountPickerRecords([accountRow(cardA, { address: hostA })]);
  const wrong = openPickerCard(card, {
    openBridge: () => ({}),
    bridgeState: () => ({ connected: true, verified: true }),
    verifyIdentity: async () => ({ id: cardB }),
  });
  assert.equal((await wrong.verified).reason, 'wrong-card');
  assert.deepEqual(openPickerCard(card, { openBridge: () => null }), { ok: false, reason: 'popup-blocked' });
  const silent = openPickerCard(card, {
    openBridge: () => ({}),
    bridgeState: () => ({ connected: false, verified: false }),
    sleep: async () => {},
    timeoutMs: 0,
  });
  assert.equal((await silent.verified).reason, 'bridge-timeout');
});

test('a controls switch requires unchanged USB and Wi-Fi evidence before changing the saved card', async t => {
  const storage = storageFixture(t);
  globalThis.window.sessionStorage = storage;
  revokeActiveCardTransportAuthority();
  disconnectCardLink();
  resumeCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); disconnectCardLink(); resumeCardLink(); });
  const previous = { id: cardA, address: hostA, exactWritesRequired: true, pickerSelectionId: 'original' };
  assert.equal(persistCardIdentity(previous), true);
  writeStoredCardHost(hostA);
  const saved = readPersistedCardIdentity();
  const first = {
    cardId: cardB, bootId: 'boot-1', firmwareVersion: '1.2.15', buildId: 'test-build', buildNumber: 2000,
    wifi: { transition: 'station', stationIp: hostB }, hasProject: true, projectName: 'Device nickname',
    projectId: 'evening-loop', projectRevision: 3, projectFingerprint: 'a'.repeat(32),
  };
  const link = getSharedCardLink().getState();
  const verify = async (usb, wifi) => {
    const requests = [];
    const port = {};
    const choice = otherUsbCardChoice({ port, selection: captureUsbSelection(), hello: first });
    assert.equal(choice.canSwitch, true);
    const card = status(cardB, { buildNumber: 2000, projectRevision: 3, projectFingerprint: first.projectFingerprint,
      capabilities: { exactWrites: { version: 1 } }, ...wifi });
    const result = await switchToUsbCard(choice, {
      read: async options => {
        assert.equal(options.port, port);
        assert.equal(options.requireOpen, true);
        return { ...first, ...usb };
      },
      select: (record, options) => selectPickerCard(record, {
        ...options, fetchImpl: routeStatuses({ [hostB]: card }, requests),
      }),
    });
    const change = JSON.stringify({ usb, wifi }, (_, value) => value === undefined ? 'missing' : value);
    assert.equal(result.ok, false, change);
    assert.equal(requests.length, usb ? 0 : 1, change);
    assert.deepEqual(readPersistedCardIdentity(), saved, change);
    assert.equal(readStoredCardHost(), hostA, change);
    assert.deepEqual(getSharedCardLink().getState(), link, change);
    assert.equal(getActiveCardTransportAuthority(), null, change);
  };
  const changed = [
    { cardId: cardC }, { bootId: 'boot-2' }, { buildId: 'changed' }, { buildNumber: 2100 },
    { firmwareVersion: '1.3.0' }, { projectId: 'daylight' }, { projectRevision: 4 },
    { projectFingerprint: 'b'.repeat(32) }, { projectFingerprint: undefined },
  ];
  for (const usb of [...changed, { hasProject: false }, { projectName: 'New title' },
    { wifi: { transition: 'station', stationIp: hostC } }]) await verify(usb, null);
  for (const wifi of [...changed, { knownGoodProject: false }, { knownGoodProject: undefined },
    { commandReady: undefined }, { outputReady: undefined }, { projectRevision: undefined },
    { piece: { name: 'New title' } }, { safeMode: true }]) await verify(null, wifi);
  for (const phase of ['preflight', 'sending', 'verifying', 'restarting', 'probation', 'recovering']) {
    await verify(null, { firmwareUpdate: { phase } });
  }
});

test('the original pairing reconnecting during either read retires a USB controls choice', async t => {
  const storage = storageFixture(t);
  globalThis.window.sessionStorage = storage;
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); disconnectCardLink(); resumeCardLink(); });
  for (const stage of ['USB', 'Wi-Fi']) {
    revokeActiveCardTransportAuthority();
    disconnectCardLink();
    resumeCardLink();
    const original = { id: cardA, address: hostA, exactWritesRequired: true, pickerSelectionId: 'original' };
    assert.equal(persistCardIdentity(original), true);
    link.dispatch({ type: 'picker-identity-selected', expectedCard: original, host: hostA });
    const selection = captureUsbSelection();
    const hello = { cardId: cardB, firmwareVersion: '1.2.15', bootId: 'boot-1', buildId: 'test-build', buildNumber: 2000,
      wifi: { transition: 'station', stationIp: hostB } };
    const choice = otherUsbCardChoice({ port: {}, hello, selection });
    assert.equal(choice.canSwitch, true);
    const healthy = { buildNumber: 2000, capabilities: { exactWrites: { version: 1 } } };
    const foundOriginal = () => {
      link.dispatch({ type: 'direct-status', connected: true, expectedCard: original, card: original,
        readiness: status(cardA, healthy), host: hostA });
    };
    const requests = [];
    const result = await switchToUsbCard(choice, {
      read: async () => { if (stage === 'USB') foundOriginal(); return hello; },
      select: (record, options) => selectPickerCard(record, {
        ...options, fetchImpl: async (...args) => {
          foundOriginal();
          return routeStatuses({ [hostB]: status(cardB, healthy) }, requests)(...args);
        },
      }),
    });
    assert.equal(link.getState().state, 'connected-direct', stage);
    assert.equal(link.getState().operationGeneration, selection.operationGeneration, stage);
    assert.equal(link.getState().card.id, cardA, stage);
    assert.equal(result.ok, false, stage);
    assert.equal(requests.length, stage === 'USB' ? 0 : 1);
    assert.equal(readPersistedCardIdentity().id, cardA);
  }
});

test('after Disconnect only an explicit verified choice can move the stored card and controls together', async t => {
  const storage = storageFixture(t);
  globalThis.window.sessionStorage = storage;
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); disconnectCardLink(); resumeCardLink(); });
  const old = { id: cardA, address: hostA, exactWritesRequired: true, pickerSelectionId: 'original' };
  assert.equal(persistCardIdentity(old), true);
  writeStoredCardHost(hostA);
  link.dispatch({ type: 'picker-identity-selected', expectedCard: old, host: hostA });
  // Match the Studio Disconnect action, including retiring any old authority.
  revokeActiveCardTransportAuthority();
  disconnectCardLink();
  const saved = readPersistedCardIdentity();
  const originalLink = link.getState();
  const compatible = status(cardB, { capabilities: { exactWrites: { version: 1 } } });
  const requested = [];
  const select = options => selectPickerCard({ id: cardB, host: hostB }, {
    connect: true, expectedBootId: 'boot-1', fetchImpl: routeStatuses({ [hostB]: compatible }, requested), ...options,
  });
  const stillDisconnected = () => {
    assert.deepEqual(readPersistedCardIdentity(), saved);
    assert.equal(readStoredCardHost(), hostA);
    assert.deepEqual(link.getState(), originalLink);
    assert.equal(isCardLinkUserDisconnected(), true);
    assert.equal(getActiveCardTransportAuthority(), null);
  };
  assert.equal((await select({})).ok, false);
  stillDisconnected();
  assert.equal(requested.length, 0);
  assert.equal((await select({ explicitReconnect: true, expectedBootId: 'older-boot' })).reason, 'boot-changed');
  stillDisconnected();
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === CARD_IDENTITY_STORAGE_KEY) throw new Error('storage full');
    return setItem(key, value);
  };
  assert.equal((await select({ explicitReconnect: true })).reason, 'storage-unavailable');
  stillDisconnected();
  storage.setItem = setItem;
  const chosen = await select({ explicitReconnect: true });
  assert.equal(chosen.connected, true);
  assert.equal(readPersistedCardIdentity()?.id, cardB);
  assert.equal(readStoredCardHost(), hostB);
  assert.equal(isCardLinkUserDisconnected(), false);
  assert.equal(link.getState().card?.id, cardB);
  assert.equal(link.getState().host, hostB);
  assert.equal(getActiveCardTransportAuthority(), chosen.authority);
});

test('a newer Disconnect wins over a selection whose verification was already pending', async t => {
  storageFixture(t);
  const link = getSharedCardLink();
  t.after(() => { revokeActiveCardTransportAuthority(); disconnectCardLink(); resumeCardLink(); });
  revokeActiveCardTransportAuthority();
  const old = { id: cardA, address: hostA, exactWritesRequired: true, pickerSelectionId: 'before' };
  assert.equal(persistCardIdentity(old), true);
  writeStoredCardHost(hostA);
  link.dispatch({ type: 'picker-identity-selected', expectedCard: old, host: hostA });
  const saved = readPersistedCardIdentity();
  const result = await selectPickerCard({ id: cardB, host: hostB }, {
    connect: true, explicitReconnect: true,
    fetchImpl: async () => {
      disconnectCardLink();
      return { ok: true, json: async () => status(cardB, { capabilities: { exactWrites: { version: 1 } } }) };
    },
  });
  assert.equal(result.reason, 'connection-superseded');
  assert.equal(isCardLinkUserDisconnected(), true);
  assert.deepEqual(readPersistedCardIdentity(), saved);
  assert.equal(readStoredCardHost(), hostA);
  assert.equal(getActiveCardTransportAuthority(), null);
});
