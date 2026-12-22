import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';

import { loadVerifiedFirmwareUpdateRelease } from './firmwareUpdateRelease.js';

const BUILD = 'a'.repeat(40);
const ticket = {
  schemaVersion: 1, firmwareVersion: '1.2.0', buildId: BUILD, buildNumber: 1300,
  target: 'esp32-s3-n16r8', image: { size: 3, sha256: createHash('sha256').update(Uint8Array.from([0xe9, 1, 2])).digest('hex') },
  partition: { layout: 'default_16MB.csv', tableSha256: 'b'.repeat(64), app0Offset: 0x10000, app1Offset: 0x650000, slotSize: 0x640000 },
  compatibility: { firmwareApiMin: 2, firmwareApiMax: 2, projectSchemaMin: 3, projectSchemaMax: 3, minimumUpdaterVersion: 1, minimumBootstrapBuild: 1198 },
  preservation: { dataPartitionsIncluded: false },
};
const ticketBytes = new TextEncoder().encode(JSON.stringify(ticket));
const ticketSha256 = createHash('sha256').update(ticketBytes).digest('hex');

function fixture(changes = {}) {
  return {
    manifest: { firmwareVersion: '1.2.0', buildId: BUILD, buildNumber: 1300, target: 'esp32-s3-n16r8' },
    ticket, ticketBytes, ticketSha256,
    ticketSignature: new Uint8Array(64).fill(1),
    imageBytes: Uint8Array.from([0xe9, 1, 2]),
    ...changes,
  };
}

test('Studio retains only a short-lived exact verified update identity chain', async () => {
  const loaded = await loadVerifiedFirmwareUpdateRelease({ loadRelease: async () => fixture() });
  assert.equal(loaded.ticketSha256, ticketSha256);
  assert.equal(loaded.ticket, ticket);
  assert.equal(loaded.imageBytes.byteLength, 3);
  assert.equal(Object.isFrozen(loaded), true);
});

test('Studio rejects identity or byte drift even after the shared loader returns', async () => {
  await assert.rejects(
    () => loadVerifiedFirmwareUpdateRelease({ loadRelease: async () => fixture({ manifest: { ...fixture().manifest, buildId: 'c'.repeat(40) } }) }),
    /identity/i,
  );
  await assert.rejects(
    () => loadVerifiedFirmwareUpdateRelease({ loadRelease: async () => fixture({ imageBytes: Uint8Array.from([0xe9, 9, 9]) }) }),
    /SHA-256/i,
  );
  await assert.rejects(
    () => loadVerifiedFirmwareUpdateRelease({ loadRelease: async () => fixture({ ticketBytes: new TextEncoder().encode('{}') }) }),
    /ticket SHA-256/i,
  );
});

test('reuse only the exact signed application range and still verify the separate update ticket', async () => {
  const url = '/firmware/application.bin';
  const app = fixture().imageBytes;
  const bytes = new Uint8Array(ticket.partition.app0Offset + app.length + 16).fill(0xff);
  bytes.set(app, ticket.partition.app0Offset);
  const factoryRelease = { manifest: { update: { image: { ...ticket.image, url } } }, bytes };
  const requests = [];
  const load = (path, changes) => loadVerifiedFirmwareUpdateRelease({
    factoryRelease,
    async loadRelease(fetch) {
      const result = await fetch(path);
      return fixture({ imageBytes: new Uint8Array(await result.arrayBuffer()), ...changes });
    },
    fetchImpl(path) {
      requests.push(path);
      return new Response(app);
    },
  });
  assert.deepEqual((await load(url)).imageBytes, app);
  await assert.rejects(load(url, { ticketBytes: new Uint8Array([0]) }), /ticket SHA-256/);
  assert.deepEqual(requests, []);
  await load('/firmware/next-application.bin');
  bytes[ticket.partition.app0Offset] ^= 1;
  await load(url);
  assert.deepEqual(requests, ['/firmware/next-application.bin', url]);
});

test('leaving the installer cancels a pending application read without reporting a timeout', async () => {
  const controller = new AbortController();
  const loading = loadVerifiedFirmwareUpdateRelease({
    signal: controller.signal,
    loadRelease: fetch => fetch('/firmware/application.bin'),
    fetchImpl(url, { signal }) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  controller.abort();
  await assert.rejects(loading, { name: 'AbortError' });
});

test('the signed manifest and application share a download deadline', async context => {
  const controller = new AbortController();
  const deadline = context.mock.method(AbortSignal, 'timeout', () => controller.signal);
  const received = [];
  const loading = loadVerifiedFirmwareUpdateRelease({
    async loadRelease(fetch) {
      await fetch('/firmware/release-manifest.json', { cache: 'no-store' });
      await fetch('/firmware/application.bin', { redirect: 'error' });
      return fixture();
    },
    async fetchImpl(url, options) {
      received.push({ url, options });
      if (!url.endsWith('.bin')) return {};
      queueMicrotask(() => controller.abort(new DOMException('Timed out', 'TimeoutError')));
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    },
  });
  await assert.rejects(loading, /signed firmware download timed out/i);
  assert.equal(deadline.mock.callCount(), 1);
  assert.deepEqual(received, [
    { url: '/firmware/release-manifest.json', options: { cache: 'no-store', signal: controller.signal } },
    { url: '/firmware/application.bin', options: { redirect: 'error', signal: controller.signal } },
  ]);
});
