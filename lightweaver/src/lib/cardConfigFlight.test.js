import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { getSharedCardLink } from './cardLink.js';
import { createCardController, observeCardController, requestCardControl, releaseCardControl } from './cardController.js';
import { createTransportAuthority, fetchCardMutation } from './cardTransport.js';
import { openCardBridge, sendCardBridgeRequest } from './cardBridge.js';
import { createCardWriteLeaseRegistry, resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

const win = new EventTarget();
const store = new Map();
const previous = globalThis.window;
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
win.location = { search: '' };
win.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
};
before(() => {
  globalThis.window = win;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: win.localStorage });
});
after(() => {
  getSharedCardLink().destroy();
  resetCardWriteLeaseRegistryForTests();
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
  else delete globalThis.localStorage;
  if (previous === undefined) delete globalThis.window;
  else globalThis.window = previous;
});

const config = { piece: { id: 'tree' }, projectRevision: 3, projectFingerprint: 'b'.repeat(64) };
const tick = () => new Promise(resolve => setImmediate(resolve));
let sequence = 0;
async function setup(t, route) {
  const id = 'lw-57ad10c0' + (++sequence).toString().padStart(4, '0');
  const host = '192.168.70.' + sequence;
  const status = { app: 'Lightweaver', provisioningContractVersion: 1, ok: true, cardId: id,
    bootId: 'first', runtimePhase: 'ready', firmwareVersion: '1.0.0', buildId: 'build',
    commandReady: true, outputReady: true, knownGoodProject: true, playbackReady: true,
    projectId: 'tree', projectRevision: 2, projectFingerprint: 'a'.repeat(64) };
  const transport = route === 'bridge' ? 'bridge' : 'direct';
  const link = { host, transport, state: 'connected-' + transport, card: { id },
    validatedBootId: status.bootId, operationGeneration: 3, readiness: status };
  win.localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, buildId: status.buildId, firmwareVersion: status.firmwareVersion }));
  const wire = getSharedCardLink();
  t.mock.method(wire, 'getState', () => link);
  const controller = new AbortController();
  const init = { method: 'POST', body: config, signal: controller.signal };
  let finish, sent = 0;
  const fetchImpl = (url, options) => new Promise((resolve, reject) => {
    assert.equal(url, 'http://' + host + '/api/config');
    sent++;
    finish = outcome => {
      if (outcome === 'cancel') controller.abort();
      else resolve(Response.json({ ok: outcome !== 'reject' }, { status: outcome === 'reject' ? 409 : 200 }));
    };
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  });
  let post;
  if (route === 'bridge') {
    const tab = { closed: false, focus() {}, postMessage(message) {
      if (message.type !== 'config') {
        queueMicrotask(() => reply({ id: message.id, ok: true, response: status }));
        return;
      }
      sent++;
      finish = outcome => reply({ id: message.id, ok: outcome !== 'cancel',
        reason: outcome === 'cancel' ? 'bridge-timeout' : '', response: { ok: outcome !== 'reject' } });
    } };
    const reply = fields => win.dispatchEvent(Object.assign(new Event('message'), {
      origin: 'http://' + host, source: tab, data: { app: 'LightweaverCardBridge', version: 6, ...fields },
    }));
    win.open = () => tab;
    assert.equal(openCardBridge(host), tab);
    reply({ type: 'ready', host });
    await tick();
    await sendCardBridgeRequest('status', {}, { host, timeoutMs: 500 });
    post = () => sendCardBridgeRequest('config', config, { host, retryOnTimeout: false, timeoutMs: 1000 });
  } else if (route === 'authority') {
    const authority = createTransportAuthority({ transport, host, status, link: wire, fetchImpl });
    post = () => authority.request('/api/config', init);
  } else {
    post = () => fetchCardMutation('http://' + host + '/api/config', { ...init, body: JSON.stringify(config) }, fetchImpl);
  }
  observeCardController(link);
  assert.equal((await requestCardControl(link, { save: true })).ok, true);
  const result = post().catch(error => ({ error }));
  await tick();
  if (!sent) assert.fail((await result).error?.message || 'did not dispatch');
  const settle = async outcome => {
    finish(outcome);
    const reply = await result;
    assert.equal(sent, 1);
    return reply;
  };
  const leave = (readiness = status) => {
    win.dispatchEvent(new Event('pagehide'));
    const next = createCardController({ storage: win.localStorage, tabId: 'new document', schedule: false, events: null });
    next.observe({ ...link, readiness });
    const state = next.get(id).state;
    next.close();
    win.dispatchEvent(new Event('pageshow'));
    return state;
  };
  return { link, settle, leave };
}

for (const route of ['raw', 'authority', 'bridge']) {
  test(route + ' config: another window sees the save until it finishes, then the exact verified install is free', async t => {
    const { link, settle, leave } = await setup(t, route);
    const writes = createCardWriteLeaseRegistry({ storage: win.localStorage, BroadcastChannel: null });
    const other = createCardController({ storage: win.localStorage, events: null, schedule: false,
      blocked: id => !!writes.readOwner(id) });
    t.after(() => { other.close(); writes.close(); });
    const rival = await other.request(link, { take: true });
    const reply = await settle('accept');
    assert.equal(rival.reason, 'controller-busy');
    assert.equal(writes.readOwner(link.card.id), null);
    assert.equal(reply.ok, true);
    if (route === 'raw') assert.deepEqual(await reply.json(), { ok: true });
    assert.equal(leave({ ...link.readiness, projectRevision: 3, projectFingerprint: config.projectFingerprint }), 'free');
  });
  test(route + ' config: a save cannot release its grant before the reply, a refusal clears the hold', async t => {
    const { link, settle, leave } = await setup(t, route);
    const result = await releaseCardControl(link);
    const refused = await settle('reject');
    assert.equal(result.reason, 'controller-busy');
    assert.ok(refused.ok === false || refused.error?.status === 409);
    assert.equal(leave(), 'free');
  });
  test(route + ' config: reload while sending protects the exact grant even after a late response', async t => {
    const { settle, leave } = await setup(t, route);
    const after = leave();
    await settle('accept');
    assert.equal(after, 'other');
  });
  test(route + ' config: an aborted or lost reply does not announce an idle card on reload', async t => {
    const { settle, leave } = await setup(t, route);
    const { error } = await settle('cancel');
    assert.ok(error?.name === 'AbortError' || error?.reason === 'bridge-timeout');
    assert.equal(leave(), 'other');
  });
}
