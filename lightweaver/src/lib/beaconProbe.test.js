import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { persistCardIdentity } from './cardIdentity.js';
import { pinBeaconPort, releaseBeaconPort } from './beaconProbe.js';

const host = 'bench-card.local';
const cardId = 'lw-001122aabbcc';

function slowCard(t, observed = cardId) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const entries = new Map();
  const localStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  const previous = globalThis.window;
  globalThis.window = { localStorage, location: { hostname: 'localhost', protocol: 'http:' } };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  assert.equal(persistCardIdentity({ id: cardId, host }), true);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push(body || new URL(url).pathname);
    await new Promise((resolve, reject) => {
      init.signal.throwIfAborted();
      const timer = setTimeout(resolve, 5000);
      init.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal.reason);
      }, { once: true });
    });
    const payload = body ? { ok: true, pinned: !body.release, litPixels: 8 } : { cardId: observed };
    return { ok: true, json: async () => payload };
  });
  return calls;
}

test('a five-second identity read and a five-second beacon reply need one pin command', async t => {
  const calls = slowCard(t);
  const press = pinBeaconPort(host, 18);
  assert.deepEqual(calls, ['/api/firmware-info']);
  t.mock.timers.tick(5000);
  await nextTurn();
  assert.deepEqual(calls, ['/api/firmware-info', { gpio: 18 }]);
  t.mock.timers.tick(5000);
  assert.deepEqual(await press, { ok: true, litPixels: 8 });
  const release = releaseBeaconPort(host);
  t.mock.timers.tick(5000);
  await nextTurn();
  t.mock.timers.tick(5000);
  assert.equal(await release, true);
  assert.deepEqual(calls, ['/api/firmware-info', { gpio: 18 }, '/api/firmware-info', { release: true }]);
});

test('a late reply from a different card never lights a port', async t => {
  const calls = slowCard(t, 'lw-111111111111');
  const refused = assert.rejects(pinBeaconPort(host, 18), { reason: 'wrong-card' });
  t.mock.timers.tick(5000);
  await refused;
  assert.deepEqual(calls, ['/api/firmware-info']);
});

test('leaving the probe before the identity reply prevents a late pin', async t => {
  const calls = slowCard(t);
  const controller = new AbortController();
  const cancelled = assert.rejects(pinBeaconPort(host, 18, { signal: controller.signal }), { name: 'AbortError' });
  t.mock.timers.tick(2000);
  controller.abort();
  t.mock.timers.tick(3000);
  await nextTurn();
  t.mock.timers.tick(5000);
  await cancelled;
  assert.deepEqual(calls, ['/api/firmware-info']);
});
