import assert from 'node:assert/strict';
import test from 'node:test';
import { persistCardIdentity, readPersistedCardIdentity } from './cardIdentity.js';
import { findPairedCardUsbAddress } from './cardUsbReconnect.js';

const paired = { id: 'lw-123', firmwareVersion: '1.2.2', buildId: 'build-2320', buildNumber: 2320 };

test('USB reconnect remembers only the exact card station IP and closes the read-only session', async () => {
  const priorWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  } };
  try {
    persistCardIdentity(paired);
    let closed = false;
    const address = await findPairedCardUsbAddress({ port: {}, pairedCard: paired,
      openSession: async ({ expected }) => {
        assert.deepEqual(expected, { cardId: paired.id, firmwareVersion: paired.firmwareVersion,
          buildId: paired.buildId, buildNumber: paired.buildNumber });
        return { identity: { ...expected, stationIp: '192.168.18.50' }, close: async () => { closed = true; } };
      },
    });
    assert.equal(address, '192.168.18.50');
    assert.equal(readPersistedCardIdentity().address, address);
    assert.equal(closed, true);
  } finally { globalThis.window = priorWindow; }
});

test('USB reconnect closes a late session without storing its address after cancellation', async () => {
  const priorWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  } };
  try {
    persistCardIdentity(paired);
    const controller = new AbortController();
    let closed = 0;
    const find = findPairedCardUsbAddress({ port: {}, pairedCard: paired, signal: controller.signal,
      openSession: async ({ expected }) => {
        controller.abort();
        return { identity: { ...expected, stationIp: '192.168.18.50' }, close: async () => { closed++; } };
      },
    });
    await assert.rejects(find, { name: 'AbortError' });
    assert.equal(readPersistedCardIdentity().address, '');
    assert.equal(closed, 1);
  } finally { globalThis.window = priorWindow; }
});

test('late USB address cannot replace the newer selection of the same card', async () => {
  const priorWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  } };
  try {
    persistCardIdentity(paired);
    let closed = 0;
    let current = true;
    const find = findPairedCardUsbAddress({ port: {}, pairedCard: paired, selectionCurrent: () => current,
      openSession: async ({ expected }) => {
        persistCardIdentity({ ...paired, address: '192.168.18.77', pickerSelectionId: 'newer' });
        current = false;
        return { identity: { ...expected, stationIp: '192.168.18.50' }, close: async () => { closed++; } };
      },
    });
    await assert.rejects(find, /saved card changed/);
    assert.equal(readPersistedCardIdentity().address, '192.168.18.77');
    assert.equal(closed, 1);
  } finally { globalThis.window = priorWindow; }
});

test('USB reconnect refuses an unpaired card and a missing station address', async () => {
  const priorWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  } };
  try {
    persistCardIdentity(paired);
    let closed = 0;
    const openSession = async () => ({ identity: { cardId: 'lw-other', stationIp: '192.168.18.99' },
      close: async () => { closed += 1; } });
    await assert.rejects(findPairedCardUsbAddress({ port: {}, pairedCard: paired, openSession }), /different card/);
    assert.equal(readPersistedCardIdentity().address, '');
    await assert.rejects(findPairedCardUsbAddress({ port: {}, pairedCard: paired,
      openSession: async () => ({ identity: { cardId: paired.id, firmwareVersion: paired.firmwareVersion,
        buildId: paired.buildId, buildNumber: paired.buildNumber, stationIp: '' }, close: async () => { closed += 1; } }),
    }), /no home Wi-Fi address/);
    assert.equal(closed, 2);
  } finally { globalThis.window = priorWindow; }
});
