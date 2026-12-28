import test from 'node:test';
import assert from 'node:assert/strict';
import { findCardQuietly, stopQuietCardSearch } from './cardFindById.js';
import { getSharedCardLink, initialCardLinkState, noteCardCheckHold, noteCardCheckRelease } from './cardLink.js';
import { beginCardSwitch } from './cardSwitch.js';
import { beginStudioHardwareOperation } from './studioHardwareOperation.js';
import { persistCardIdentity, readPersistedCardIdentity } from './cardIdentity.js';
import { revokeActiveCardTransportAuthority } from './cardTransport.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

const sky = 'lw-11111111a123';
const spirit = 'lw-22222222b123';
const host = '192.168.33.10';
const accountCards = [{ cardId: sky, address: host }];

function fixture(t, onRead) {
  const previous = globalThis.window;
  const values = new Map();
  globalThis.window = Object.assign(new EventTarget(), {
    location: { protocol: 'https:' },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([new URL(url).hostname, init.method || 'GET']);
    if (new URL(url).hostname !== host) return new Response('{}', { status: 404 });
    await onRead?.(requests.filter(([address]) => address === host).length);
    return Response.json({
      app: 'Lightweaver', provisioningContractVersion: 1, cardId: sky, bootId: 'boot-1',
      firmwareVersion: '1.2.15', buildId: 'test-build', runtimePhase: 'ready', knownGoodProject: true,
      commandReady: true, outputReady: true, projectId: 'tree', capabilities: { exactWrites: { version: 1 } },
    });
  });
  t.after(() => {
    stopQuietCardSearch();
    revokeActiveCardTransportAuthority();
    getSharedCardLink().dispatch({ type: 'user-disconnect', expectedCard: {} });
    getSharedCardLink().dispatch({ type: 'user-reconnect' });
    resetCardWriteLeaseRegistryForTests();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return requests;
}

test('a design cannot seek Sky while Spirit is restarting for its wiring check', async t => {
  const requests = fixture(t);
  const link = { ...initialCardLinkState(), state: 'revalidating', reason: 'card-restarting',
    expectedCard: { id: spirit }, card: { id: spirit }, plannedRestartUntil: Date.now() + 10_000 };
  const result = await findCardQuietly(sky, { link, accountCards });
  assert.equal(result.ok, false);
  assert.deepEqual(requests, []);
  assert.equal(readPersistedCardIdentity()?.id, undefined);
});

test('an existing connection to a blank card or an active switch blocks a new quiet search', async t => {
  const requests = fixture(t);
  const link = { ...initialCardLinkState(), state: 'connected-direct', card: { id: spirit }, cardBlank: true };
  assert.equal((await findCardQuietly(sky, { link, accountCards })).ok, false);
  const finish = beginCardSwitch(spirit, 'Opening Mandala');
  try {
    assert.equal((await findCardQuietly(sky, { accountCards })).ok, false);
  } finally {
    finish();
  }
  assert.deepEqual(requests, []);
});

for (const step of ['manual switch', 'hardware operation', 'manual Find', 'save verification']) {
  test('a pending design search yields to a ' + step + ' throughout its head start', async t => {
    const requests = fixture(t);
    const search = findCardQuietly(sky, { accountCards, headStartMs: 30 });
    if (step === 'manual switch') beginCardSwitch(spirit, 'Opening Mandala')();
    if (step === 'hardware operation') beginStudioHardwareOperation('wiring')();
    if (step === 'manual Find') stopQuietCardSearch();
    if (step === 'save verification') {
      noteCardCheckHold();
      noteCardCheckRelease();
    }
    assert.equal((await search).ok, false);
    assert.deepEqual(requests, []);
  });
}

test('an automatic permission check cannot resume a cancelled search after switching', async t => {
  const requests = fixture(t);
  const answer = await findCardQuietly(sky, { accountCards, maySearch: async () => {
    beginCardSwitch(spirit, 'Opening Mandala')();
    return true;
  } });
  assert.equal(answer.ok, false);
  assert.deepEqual(requests, []);
});

test('a late answer after a save starts and finishes cannot select Sky', async t => {
  fixture(t, count => {
    if (count === 1) beginStudioHardwareOperation('save-project')();
  });
  assert.equal((await findCardQuietly(sky, { accountCards })).ok, false);
  assert.equal(readPersistedCardIdentity()?.id, undefined);
});

test('a different selection saved during an automatic search survives the late discovery', async t => {
  const requests = fixture(t, count => {
    if (count === 1) persistCardIdentity({ id: spirit, pickerSelectionId: 'manual-spirit', exactWritesRequired: true });
  });
  assert.equal((await findCardQuietly(sky, { accountCards })).ok, false);
  assert.equal(readPersistedCardIdentity()?.id, spirit);
  assert.equal(requests.filter(([address]) => address === host).length, 1);
});

for (const at of [1, 2]) {
  test('a manual switch beats delayed automatic response ' + at, async t => {
    const requests = fixture(t, async count => {
      if (count !== at) return;
      const done = beginCardSwitch(spirit, 'Opening Mandala');
      await new Promise(resolve => setImmediate(resolve));
      done();
    });
    const answer = await findCardQuietly(sky, { accountCards });
    assert.equal(answer.ok, false);
    assert.equal(requests.filter(([address]) => address === host).length, at);
    assert.equal(readPersistedCardIdentity()?.id, undefined);
  });
}

test('an unpaired first open can still find and select the exact card for a design', async t => {
  const requests = fixture(t);
  const answer = await findCardQuietly(sky, { accountCards });
  assert.equal(answer.connected, true);
  assert.equal(readPersistedCardIdentity()?.id, sky);
  assert.equal(getSharedCardLink().getState().card?.id, sky);
  assert.ok(requests.every(([, method]) => method === 'GET'));
});

test('an idle paired card still reconnects quietly, with no change to the selection', async t => {
  const requests = fixture(t);
  assert.ok(persistCardIdentity({ id: sky, address: host, pickerSelectionId: 'chosen-sky', exactWritesRequired: true }));
  const answer = await findCardQuietly(sky, {
    accountCards, findOptions: { preferredHost: host, exactHost: true, timeoutMs: 600 },
  });
  assert.equal(answer.connected, true);
  assert.equal(getSharedCardLink().getState().card?.id, sky);
  assert.equal(readPersistedCardIdentity()?.pickerSelectionId, 'chosen-sky');
  assert.ok(requests.every(([, method]) => method === 'GET'));
});
