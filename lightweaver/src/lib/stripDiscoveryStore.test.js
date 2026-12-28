import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from './stripDiscoveryStore.js';
const sky = 'lw-40402bad4f7c';
const spirit = 'lw-283e4e8fee68';

function storage(t) {
  const prior = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null, setItem: (key, raw) => values.set(key, raw), removeItem: key => values.delete(key),
  } };
  t.after(() => { if (prior) globalThis.window = prior; else delete globalThis.window; });
  return values;
}
const strip = (pin, pixelCount) => ({ pin, pixelCount, role: 'strip' });
const count = id => store.readDiscoveredPortRoles(id).find(port => port.pin === 16)?.pixelCount || 0;

test('counts stay with one full verified card and do not adopt an unassigned legacy count', t => {
  const values = storage(t);
  const old = JSON.stringify([strip(16, 200), strip(15, 286)]);
  values.set(store.PORT_ROLES_STORAGE_KEY, old);
  assert.equal(count(spirit), 0);
  store.writeDiscoveredPortRoles([strip(16, 12)], spirit);
  store.writeDiscoveredPortRoles([strip(16, 150)], sky);
  assert.equal(count(spirit), 12);
  assert.equal(count(sky), 150);
  for (const id of ['', 'fee68', 'Spirit']) assert.equal(count(id), 0);
  assert.equal(values.get(store.PORT_ROLES_STORAGE_KEY), old);
});
test('a different card on the same address cannot take or erase an interrupted count', t => {
  const values = storage(t);
  const run = { host: 'lightweaver.local', session: { phase: 'probe', ports: [] } };
  const old = JSON.stringify({ ...run, version: 1 });
  values.set(store.DISCOVERY_RUN_STORAGE_KEY, old);
  assert.equal(store.readDiscoveryRun(spirit), null);
  store.writeDiscoveryRun({ ...run, cardId: sky });
  store.clearDiscoveryRun(spirit);
  assert.equal(store.readDiscoveryRun(spirit), null);
  assert.equal(store.readDiscoveryRun(sky)?.cardId, sky);
  store.clearDiscoveryRun(sky);
  assert.equal(store.readDiscoveryRun(sky), null);
  assert.equal(values.get(store.DISCOVERY_RUN_STORAGE_KEY), old);
});
test('a connection placeholder, a new boot and a swapped selection do not identify the measured card', () => {
  const link = { state: 'connected-direct', card: { id: sky }, validatedBootId: '123',
    readiness: { cardId: sky, bootId: '123' } };
  assert.equal(store.discoveryCardId(link), sky);
  for (const change of [{ validatedBootId: '124' }, { card: { id: spirit } }, { expectedCard: { id: spirit } },
    { state: 'connecting' }, { readiness: null }, { requiresStableRevalidation: true }]) {
    assert.equal(store.discoveryCardId({ ...link, ...change }), '');
  }
});
